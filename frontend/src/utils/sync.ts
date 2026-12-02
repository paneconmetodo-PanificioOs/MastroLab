import { intentKey, refFor, releaseRef } from "@/src/utils/pending-ref";
import { foldRecalls, recallRef, type Recall, type RecallEvent, type RecallRow } from "@/src/utils/recall";
import { storage } from "@/src/utils/storage";
import { AppState, TempLog, emptyState } from "@/src/mastrolab-data";
import type { ConsumeLine } from "@/src/utils/lab-automation";
import { supabase } from "@/src/utils/supabase";

// Salvataggio del laboratorio su Supabase.
//  - lab_items: una riga per ricetta, lotto, articolo di magazzino, reso, nota, rinfresco.
//    Due persone che modificano elementi diversi non si sovrascrivono; le giacenze si salvano come variazioni (adjust_stock).
//  - haccp_records: registri HACCP immutabili (controlli di temperatura).
// Ogni modifica passa da una coda salvata sul dispositivo: se manca la rete resta lì; se il server la rifiuta
// non viene mai buttata via, ma finisce tra i "dati non salvati" (getSyncIssues) e l'operatore lo vede.

type Kind = "recipe" | "batch" | "stock" | "return" | "note" | "feeding";
type Row = Record<string, any>;
type Collection = "recipes" | "batches" | "stock" | "returns" | "notes" | "feedings";

const KINDS: { kind: Kind; key: Collection; newestFirst: boolean; label: string }[] = [
  { kind: "recipe", key: "recipes", newestFirst: false, label: "Ricetta" },
  { kind: "batch", key: "batches", newestFirst: false, label: "Lotto" },
  { kind: "stock", key: "stock", newestFirst: true, label: "Magazzino" },
  { kind: "return", key: "returns", newestFirst: true, label: "Reso" },
  { kind: "note", key: "notes", newestFirst: true, label: "Nota" },
  { kind: "feeding", key: "feedings", newestFirst: true, label: "Rinfresco" },
];

type Op =
  | { op: "upsert"; kind: Kind; id: string; data: Row; deleted: boolean }
  | { op: "adjust"; id: string; delta: number }
  | { op: "consume"; batchId: string; lines: ConsumeLine[]; operator: string; queuedAt?: number };



type PendingRecord = {
  clientRef: string;
  kind: string;
  recordedAt: string;
  operator: string;
  payload: { area: string; value: number; min: number; max: number };
};

export type SyncIssue = { id: string; type: "dati" | "registro"; summary: string; message: string; at: string; op?: Op; record?: PendingRecord };
export type SyncStatus = "syncing" | "online" | "offline" | "error";

const CACHE_PREFIX = "panificio_state_cache";
const OPS_PREFIX = "panificio_pending_ops";
const ISSUES_PREFIX = "panificio_sync_issues";
const PENDING_PREFIX = "panificio_pending_records";
const TEMP_KIND = "temperatura";
const TEMP_WINDOW_STEP = 120;
const TEMP_WINDOW_MAX = 3660;
let tempWindowDays = TEMP_WINDOW_STEP;
const PAGE = 1000;
const POLL_OVERLAP_MS = 10000;

let tenantId: string | null = null;
let ops: Op[] = [];
let issues: SyncIssue[] = [];
let pendingRecords: PendingRecord[] = [];
let synced: Record<Kind, Map<string, { canon: string; data: Row }>> = freshSynced();
let positions = new Map<string, number>();
let since: string | null = null;
let forceReload = false;
let knownRefs = new Set<string>();
let flushingOps = false;
let flushingRecords = false;
let opsRetryTimer: ReturnType<typeof setTimeout> | null = null;
let recordRetryTimer: ReturnType<typeof setTimeout> | null = null;
let localEditEpoch = 0;
let connectionOk = true;

function freshSynced(): Record<Kind, Map<string, { canon: string; data: Row }>> {
  return { recipe: new Map(), batch: new Map(), stock: new Map(), return: new Map(), note: new Map(), feeding: new Map() };
}

export function setSyncTenant(id: string | null): void {
  tenantId = id;
  ops = [];
  issues = [];
  pendingRecords = [];
  synced = freshSynced();
  positions = new Map();
  since = null;
  forceReload = false;
  tempWindowDays = TEMP_WINDOW_STEP;
  knownRefs = new Set();
  if (opsRetryTimer) { clearTimeout(opsRetryTimer); opsRetryTimer = null; }
  if (recordRetryTimer) { clearTimeout(recordRetryTimer); recordRetryTimer = null; }
}

const cacheKey = () => `${CACHE_PREFIX}_${tenantId ?? "none"}`;
const opsKey = () => `${OPS_PREFIX}_${tenantId ?? "none"}`;
const issuesKey = () => `${ISSUES_PREFIX}_${tenantId ?? "none"}`;
const pendingKey = () => `${PENDING_PREFIX}_${tenantId ?? "none"}`;

/* ---------------- stato della connessione ---------------- */

type Listener = (status: SyncStatus) => void;
const listeners = new Set<Listener>();
let currentStatus: SyncStatus = "syncing";

function setStatus(status: SyncStatus): void {
  if (currentStatus === status) return;
  currentStatus = status;
  listeners.forEach((listener) => listener(status));
}

function refreshStatus(): void {
  if (!connectionOk) return setStatus("offline");
  if (ops.length > 0 || pendingRecords.length > 0) return setStatus("syncing");
  setStatus(issues.length > 0 ? "error" : "online");
}

export function subscribeSync(listener: Listener): () => void {
  listeners.add(listener);
  listener(currentStatus);
  return () => {
    listeners.delete(listener);
  };
}

export function getSyncStatus(): SyncStatus {
  return currentStatus;
}

/* ---------------- dati non salvati ---------------- */

const issueListeners = new Set<() => void>();
let localSaveFailed = false;
const writeChain = new Map<string, Promise<unknown>>();

/** Vero se l'ultima scrittura sul dispositivo è fallita: le modifiche in coda non sarebbero al sicuro se l'app si chiudesse. */
export function getLocalSaveError(): boolean {
  return localSaveFailed;
}

// Ogni chiave si scrive una alla volta e nell'ordine in cui è stata chiesta; il risultato si controlla sempre.
function persist(key: string, value: unknown): void {
  const previous = writeChain.get(key) ?? Promise.resolve();
  const next = previous
    .then(() => storage.setItem(key, value as never))
    .then((ok) => ok !== false, () => false)
    .then((ok) => {
      if (localSaveFailed === !ok) return;
      localSaveFailed = !ok;
      issueListeners.forEach((listener) => listener());
    });
  writeChain.set(key, next);
}
const notifyIssues = () => issueListeners.forEach((listener) => listener());

export function subscribeIssues(listener: () => void): () => void {
  issueListeners.add(listener);
  return () => {
    issueListeners.delete(listener);
  };
}

export function getSyncIssues(): SyncIssue[] {
  return issues;
}

function saveIssues(): void {
  persist(issuesKey(), issues);
  notifyIssues();
}

function addIssue(issue: Omit<SyncIssue, "id" | "at">): void {
  issues = [...issues, { ...issue, id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, at: new Date().toISOString() }];
  saveIssues();
  refreshStatus();
}

/** Rimette in coda tutto ciò che il server aveva rifiutato. */
export function retryIssues(): void {
  const retry = issues;
  issues = [];
  saveIssues();
  retry.forEach((issue) => {
    if (issue.op) ops.push(issue.op);
    if (issue.record) pendingRecords.push(issue.record);
  });
  saveOps();
  savePendingRecords();
  refreshStatus();
  void flushOps();
  void flushRecords();
}

/** Scarta i dati non accettati: al prossimo aggiornamento l'app ricarica lo stato dal server. */
export function discardIssues(): void {
  issues = [];
  saveIssues();
  forceReload = true;
  refreshStatus();
}

/* ---------------- utilità ---------------- */

function canon(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canon).join(",")}]`;
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj).filter((key) => obj[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${canon(obj[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function hashId(text: string): string {
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  return `h${(hash >>> 0).toString(36)}`;
}

const itemId = (item: Row): string => (typeof item.id === "string" && item.id ? item.id : hashId(canon(item)));

async function withTimeout<T>(run: (signal: AbortSignal) => PromiseLike<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    return await run(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

/** Errori del database (permessi, dati non validi): inutile riprovare. Gli altri (rete, sessione) si ritentano. */
function isPermanent(error: any): boolean {
  return typeof error?.code === "string" && /^(42|23|22|P0)/.test(error.code);
}

function describe(op: Op): string {
  if (op.op === "adjust") return `Variazione di giacenza (${op.delta > 0 ? "+" : ""}${op.delta})`;
  if (op.op === "consume") return `Scarico magazzino del lotto ${op.batchId}`;
  const label = KINDS.find((item) => item.kind === op.kind)?.label ?? "Dato";
  const name = op.data.name ?? op.data.product ?? op.data.text ?? "";
  return `${label}${name ? ` «${String(name).slice(0, 40)}»` : ""}${op.deleted ? " (eliminazione)" : ""}`;
}

/* ---------------- ordine e fusione delle righe ---------------- */

type DbRow = { kind: Kind; id: string; data: Row; deleted: boolean; pos: number; updated_at: string };

function normalize(state: AppState): AppState {
  return {
    notes: state.notes ?? [],
    batches: state.batches ?? [],
    stock: state.stock ?? [],
    returns: state.returns ?? [],
    recipes: state.recipes ?? [],
    feedings: state.feedings ?? [],
    tempLogs: state.tempLogs ?? [],
  };
}

function applyRows(current: AppState, rows: DbRow[]): AppState {
  const next: Row = { ...normalize(current) };
  for (const row of rows) {
    positions.set(`${row.kind}:${row.id}`, row.pos);
    const table = synced[row.kind];
    if (row.deleted) table.delete(row.id);
    else {
      const data = { ...row.data, id: row.id };
      table.set(row.id, { canon: canon(data), data });
    }
  }
  for (const item of KINDS) {
    const touched = rows.filter((row) => row.kind === item.kind);
    if (touched.length === 0) continue;
    const items = new Map<string, Row>();
    ((current as Row)[item.key] as Row[] | undefined ?? []).forEach((entry) => items.set(itemId(entry), entry));
    for (const row of touched) {
      if (row.deleted) items.delete(row.id);
      else items.set(row.id, { ...row.data, id: row.id });
    }
    const order = (id: string) => positions.get(`${item.kind}:${id}`) ?? Infinity;
    next[item.key] = Array.from(items.entries())
      .sort(([a], [b]) => {
        const pa = order(a);
        const pb = order(b);
        if (pa === pb) return 0;
        return item.newestFirst ? pb - pa : pa - pb;
      })
      .map(([, entry]) => entry);
  }
  return next as AppState;
}

async function fetchRows(after: string | null): Promise<DbRow[]> {
  if (!tenantId) throw new Error("Nessun laboratorio selezionato");
  const id = tenantId;
  const out: DbRow[] = [];
  for (let page = 0; page < 40; page += 1) {
    let query = supabase.from("lab_items").select("kind, id, data, deleted, pos, updated_at").eq("tenant_id", id);
    query = after ? query.gt("updated_at", after) : query.eq("deleted", false);
    const { data, error } = await withTimeout((signal) => query.order("updated_at", { ascending: true }).order("pos", { ascending: true }).order("id", { ascending: true }).range(page * PAGE, page * PAGE + PAGE - 1).abortSignal(signal));
    if (error) throw error;
    const rows = (data ?? []) as DbRow[];
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

function advanceSince(rows: DbRow[]): void {
  for (const row of rows) if (!since || row.updated_at > since) since = row.updated_at;
}

function sinceWithOverlap(): string | null {
  if (!since) return null;
  const ms = new Date(since).getTime();
  return Number.isFinite(ms) ? new Date(ms - POLL_OVERLAP_MS).toISOString() : since;
}

/* ---------------- coda delle modifiche ---------------- */

function saveOps(): void {
  persist(opsKey(), ops);
}

function queueUpsert(kind: Kind, id: string, data: Row, deleted: boolean): void {
  ops = ops.filter((op) => !(op.op === "upsert" && op.kind === kind && op.id === id));
  ops.push({ op: "upsert", kind, id, data, deleted });
}

function enqueueDiff(state: AppState): void {
  for (const item of KINDS) {
    const list = ((state as Row)[item.key] ?? []) as Row[];
    const seen = new Set<string>();
    for (const entry of list) {
      const id = itemId(entry);
      seen.add(id);
      const data: Row = { ...entry, id };
      const known = synced[item.kind].get(id);
      if (!known) { queueUpsert(item.kind, id, data, false); continue; }
      if (canon(data) === known.canon) continue;
      if (item.kind === "stock") {
        // La giacenza la cambia solo il database (carichi, scarichi, inventari, produzione): una differenza di sola
        // quantità è un valore locale in attesa di aggiornamento e non si invia mai.
        const { qty: newQty, ...restNew } = data;
        const { qty: oldQty, ...restOld } = known.data;
        void newQty; void oldQty;
        if (canon(restNew) === canon(restOld)) continue;
      }
      queueUpsert(item.kind, id, data, false);
    }
    for (const [id, known] of synced[item.kind]) if (!seen.has(id)) queueUpsert(item.kind, id, known.data, true);
    // Elementi creati e poi tolti prima ancora di essere salvati: non vanno mandati.
    ops = ops.filter((op) => !(op.op === "upsert" && op.kind === item.kind && !op.deleted && !seen.has(op.id) && !synced[item.kind].has(op.id)));
  }
  saveOps();
}

async function sendOp(op: Op): Promise<void> {
  if (!tenantId) throw new Error("Nessun laboratorio selezionato");
  const id = tenantId;
  if (op.op === "upsert") {
    const { error } = await withTimeout((signal) =>
      supabase.from("lab_items").upsert({ tenant_id: id, kind: op.kind, id: op.id, data: op.data, deleted: op.deleted }, { onConflict: "tenant_id,kind,id" }).abortSignal(signal),
    );
    if (error) throw error;
    if (op.deleted) synced[op.kind].delete(op.id);
    else synced[op.kind].set(op.id, { canon: canon(op.data), data: op.data });
    return;
  }
  if (op.op === "consume") {
    const { error } = await withTimeout((signal) => supabase.rpc("consume_for_batch", { p_batch_id: op.batchId, p_lines: op.lines, p_operator: op.operator }).abortSignal(signal));
    if (error) throw error;
    return;
  }
  const { error } = await withTimeout((signal) => supabase.rpc("adjust_stock", { p_id: op.id, p_delta: op.delta }).abortSignal(signal));
  if (error) throw error;
}

const CONSUME_WAIT_MS = 5 * 60 * 1000;
function isReady(op: Op): boolean {
  if (op.op !== "consume") return true;
  return synced.batch.has(op.batchId) || Date.now() - (op.queuedAt ?? 0) > CONSUME_WAIT_MS;
}

async function flushOps(): Promise<void> {
  if (flushingOps || ops.length === 0 || !tenantId) return;
  flushingOps = true;
  if (opsRetryTimer) { clearTimeout(opsRetryTimer); opsRetryTimer = null; }
  const startedFor = tenantId;
  try {
    while (ops.length > 0 && tenantId === startedFor) {
      const index = ops.findIndex(isReady);
      if (index < 0) {
        // Lo scarico aspetta che il lotto sia sul server: si riprova tra poco.
        opsRetryTimer = setTimeout(() => {
          opsRetryTimer = null;
          void flushOps();
        }, 3000);
        break;
      }
      const op = ops[index];
      try {
        await sendOp(op);
        if (tenantId !== startedFor) return; // laboratorio cambiato durante l'invio: la coda ora è di un altro laboratorio
        const at = ops.indexOf(op);
        if (at >= 0) ops.splice(at, 1);
        saveOps();
      } catch (error: any) {
        if (tenantId !== startedFor) return;
        if (!isPermanent(error)) throw error;
        const at = ops.indexOf(op);
        if (at >= 0) ops.splice(at, 1);
        saveOps();
        addIssue({ type: "dati", summary: describe(op), message: String(error?.message ?? "Rifiutato dal server"), op });
      }
    }
    connectionOk = true;
  } catch {
    if (tenantId === startedFor) {
      connectionOk = false;
      opsRetryTimer = setTimeout(() => {
        opsRetryTimer = null;
        void flushOps();
      }, 10000);
    }
  } finally {
    flushingOps = false;
    refreshStatus();
    // Se nel frattempo è cambiato laboratorio, la coda del nuovo laboratorio riparte da sola.
    if (tenantId !== startedFor && ops.length > 0) void flushOps();
  }
}

/** Chiede lo scarico del magazzino per un lotto di produzione. Si può ripetere senza rischi: il database scarica una sola volta per lotto. */
export function requestConsumption(batchId: string, lines: ConsumeLine[], operator: string): void {
  if (lines.length === 0) return;
  if (ops.some((op) => op.op === "consume" && op.batchId === batchId)) return; // già in coda o in invio: il database scarica una sola volta per lotto
  ops.push({ op: "consume", batchId, lines, operator, queuedAt: Date.now() });
  saveOps();
  refreshStatus();
  void flushOps();
}

/* ---------------- registri HACCP ---------------- */

async function fetchTempLogs(): Promise<TempLog[]> {
  if (!tenantId) throw new Error("Nessun laboratorio selezionato");
  const id = tenantId;
  const from = new Date(Date.now() - tempWindowDays * 86400000).toISOString();
  const rows: Row[] = [];
  for (let page = 0; page < 200; page += 1) {
    const { data, error } = await withTimeout((signal) =>
      supabase
        .from("haccp_records")
        .select("id, kind, client_ref, payload, recorded_at, declared_operator, supersedes_id, reason")
        .eq("tenant_id", id)
        .in("kind", [TEMP_KIND, "non_conformita"])
        .gte("recorded_at", from)
        .order("recorded_at", { ascending: false })
        .range(page * PAGE, page * PAGE + PAGE - 1)
        .abortSignal(signal),
    );
    if (error) throw error;
    const batch = (data ?? []) as Row[];
    rows.push(...batch);
    if (batch.length < PAGE) break;
  }
  // Un controllo rettificato non compare più come valido: al suo posto c'è la rettifica, che ricorda il valore precedente.
  const tempRows = rows.filter((row) => row.kind !== "non_conformita");
  const actionRows = rows.filter((row) => row.kind === "non_conformita");
  const superseded = new Set(tempRows.map((row) => row.supersedes_id).filter(Boolean));
  const byId = new Map<string, Row>(tempRows.map((row) => [String(row.id), row]));
  const byRef = new Map<string, Row>(tempRows.map((row) => [String(row.client_ref), row]));
  const nextOf = new Map<string, Row>(tempRows.filter((row) => row.supersedes_id).map((row) => [String(row.supersedes_id), row]));
  // Le azioni correttive restano legate al controllo anche dopo una rettifica: si segue la catena fino al controllo visibile.
  const actionsByRecord = new Map<string, { text: string; operator: string; at: string }[]>();
  for (const row of actionRows) {
    let target = byRef.get(String(row.payload?.logRef));
    while (target && nextOf.has(String(target.id))) target = nextOf.get(String(target.id));
    if (!target) continue;
    const list = actionsByRecord.get(String(target.id)) ?? [];
    list.push({ text: row.payload?.note ? `${row.payload?.action}: ${row.payload.note}` : String(row.payload?.action ?? ""), operator: String(row.declared_operator ?? ""), at: new Date(row.recorded_at).toISOString() });
    actionsByRecord.set(String(target.id), list);
  }
  return tempRows
    .filter((row) => !superseded.has(row.id))
    .map((row) => ({
      id: String(row.client_ref),
      area: String(row.payload?.area ?? ""),
      value: Number(row.payload?.value),
      min: Number(row.payload?.min),
      max: Number(row.payload?.max),
      at: new Date(row.recorded_at).toISOString(),
      operator: String(row.declared_operator ?? ""),
      recordId: String(row.id),
      ...(row.reason ? { reason: String(row.reason) } : {}),
      ...(row.supersedes_id && byId.get(String(row.supersedes_id)) ? { previousValue: Number(byId.get(String(row.supersedes_id))!.payload?.value) } : {}),
      ...(actionsByRecord.has(String(row.id)) ? { actions: (actionsByRecord.get(String(row.id)) ?? []).sort((x, y) => x.at.localeCompare(y.at)) } : {}),
    }));
}

/** Registra l'azione correttiva per un controllo fuori soglia (non conformità). Richiede connessione. */
export async function recordAction(log: TempLog, action: string, note: string, operator: string): Promise<{ ok: true; log: TempLog } | { ok: false; message: string }> {
  if (!tenantId) return { ok: false, message: "Nessun laboratorio selezionato." };
  if (!log.recordId) return { ok: false, message: "Il controllo non è ancora stato salvato nei registri: attendi la sincronizzazione." };
  if (action.trim().length < 3) return { ok: false, message: "Scegli o descrivi l'azione svolta." };
  const intent = intentKey("nc", log.recordId, action, note);
  const clientRef = await refFor(intent, "nc");
  const at = new Date().toISOString();
  try {
    const { error } = await withTimeout((signal) =>
      supabase
        .rpc("add_haccp_record", {
          p_kind: "non_conformita",
          p_client_ref: clientRef,
          p_payload: { logRef: log.id, area: log.area, value: log.value, action: action.trim(), note: note.trim() },
          p_recorded_at: at,
          p_declared_operator: operator,
        })
        .abortSignal(signal),
    );
    await releaseRef(intent);
    if (error) return { ok: false, message: String(error.message) };
    const text = note.trim() ? `${action.trim()}: ${note.trim()}` : action.trim();
    return { ok: true, log: { ...log, actions: [...(log.actions ?? []), { text, operator, at }] } };
  } catch {
    return { ok: false, message: "Connessione assente: l'azione correttiva richiede la rete. Riprova." };
  }
}

/** Scrive un evento del richiamo (apertura, comunicazione all'ASL, chiusura) nel registro immutabile. Richiede connessione. */
export async function recordRecallEvent(recallId: string, event: RecallEvent, data: Record<string, unknown>, note: string, operator: string): Promise<{ ok: true; at: string } | { ok: false; message: string }> {
  if (!tenantId) return { ok: false, message: "Nessun laboratorio selezionato." };
  const intent = intentKey("rcl", recallId, event, note);
  const clientRef = await refFor(intent, "rcl");
  const at = new Date().toISOString();
  try {
    const { error } = await withTimeout((signal) =>
      supabase
        .rpc("add_haccp_record", {
          p_kind: "non_conformita",
          p_client_ref: clientRef,
          p_payload: { logRef: recallRef(recallId), type: "richiamo", recallId, event, note: note.trim(), action: `Richiamo: ${event}`, data },
          p_recorded_at: at,
          p_declared_operator: operator,
        })
        .abortSignal(signal),
    );
    await releaseRef(intent);
    if (error) return { ok: false, message: String(error.message) };
    return { ok: true, at };
  } catch {
    return { ok: false, message: "Connessione assente: il richiamo va nel registro e richiede la rete. Riprova." };
  }
}

/** Legge tutti i richiami dal registro, senza limite di giorni (restano consultabili finché il registro è conservato). */
export async function fetchRecalls(): Promise<Recall[]> {
  if (!tenantId) throw new Error("Nessun laboratorio selezionato");
  const id = tenantId;
  const rows: RecallRow[] = [];
  for (let page = 0; page < 50; page += 1) {
    const { data, error } = await withTimeout((signal) =>
      supabase
        .from("haccp_records")
        .select("client_ref, payload, recorded_at, declared_operator")
        .eq("tenant_id", id)
        .eq("kind", "non_conformita")
        .eq("payload->>type", "richiamo")
        .order("recorded_at", { ascending: false })
        .range(page * PAGE, page * PAGE + PAGE - 1)
        .abortSignal(signal),
    );
    if (error) throw error;
    const batch = (data ?? []) as Row[];
    rows.push(...batch.map((row) => ({ clientRef: String(row.client_ref), payload: (row.payload ?? {}) as Record<string, unknown>, recordedAt: new Date(row.recorded_at).toISOString(), operator: String(row.declared_operator ?? "") })));
    if (batch.length < PAGE) break;
  }
  return foldRecalls(rows);
}

/** Rettifica un controllo già registrato: il record originale resta, la rettifica lo sostituisce nell'elenco. Richiede connessione. */
export async function correctTempLog(original: TempLog, newValue: number, reason: string, operator: string): Promise<{ ok: true; log: TempLog } | { ok: false; message: string }> {
  if (!tenantId) return { ok: false, message: "Nessun laboratorio selezionato." };
  if (!original.recordId) return { ok: false, message: "Il controllo non è ancora stato salvato nei registri: attendi la sincronizzazione." };
  if (reason.trim().length < 3) return { ok: false, message: "Scrivi il motivo della rettifica." };
  const intent = intentKey("c", original.recordId, newValue, reason);
  const clientRef = await refFor(intent, "c");
  try {
    const { data, error } = await withTimeout((signal) =>
      supabase
        .rpc("add_haccp_record", {
          p_kind: TEMP_KIND,
          p_client_ref: clientRef,
          p_payload: { area: original.area, value: newValue, min: original.min, max: original.max },
          p_recorded_at: original.at,
          p_declared_operator: operator,
          p_supersedes: original.recordId,
          p_reason: reason.trim(),
        })
        .abortSignal(signal),
    );
    await releaseRef(intent);
    if (error) return { ok: false, message: String(error.message) };
    knownRefs.add(clientRef);
    return { ok: true, log: { id: clientRef, area: original.area, value: newValue, min: original.min, max: original.max, at: original.at, operator, recordId: String(data), reason: reason.trim(), previousValue: original.value, ...(original.actions?.length ? { actions: original.actions } : {}) } };
  } catch {
    return { ok: false, message: "Connessione assente: la rettifica richiede la rete. Riprova." };
  }
}

function pendingToTempLog(record: PendingRecord): TempLog {
  return { id: record.clientRef, area: record.payload.area, value: record.payload.value, min: record.payload.min, max: record.payload.max, at: record.recordedAt, operator: record.operator };
}

function withPending(server: TempLog[]): TempLog[] {
  const ids = new Set(server.map((log) => log.id));
  const extra = pendingRecords.filter((record) => record.kind === TEMP_KIND && !ids.has(record.clientRef)).map(pendingToTempLog);
  return [...extra, ...server].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
}

function savePendingRecords(): void {
  persist(pendingKey(), pendingRecords);
}

function collectNewRecords(state: AppState): void {
  let added = false;
  for (const log of state.tempLogs ?? []) {
    if (knownRefs.has(log.id)) continue;
    knownRefs.add(log.id);
    pendingRecords.push({ clientRef: log.id, kind: TEMP_KIND, recordedAt: log.at, operator: log.operator, payload: { area: log.area, value: log.value, min: log.min, max: log.max } });
    added = true;
  }
  if (added) {
    savePendingRecords();
    void flushRecords();
  }
}

async function flushRecords(): Promise<void> {
  if (flushingRecords || pendingRecords.length === 0 || !tenantId) return;
  flushingRecords = true;
  if (recordRetryTimer) { clearTimeout(recordRetryTimer); recordRetryTimer = null; }
  const startedFor = tenantId;
  try {
    while (pendingRecords.length > 0 && tenantId === startedFor) {
      const next = pendingRecords[0];
      const { error } = await withTimeout((signal) =>
        supabase
          .rpc("add_haccp_record", { p_kind: next.kind, p_client_ref: next.clientRef, p_payload: next.payload, p_recorded_at: next.recordedAt, p_declared_operator: next.operator })
          .abortSignal(signal),
      );
      if (tenantId !== startedFor) return;
      if (error) {
        // Rifiutata dal server: non si perde, resta tra i dati non salvati e l'operatore la vede.
        if (!isPermanent(error)) throw error;
        pendingRecords.shift();
        savePendingRecords();
        addIssue({ type: "registro", summary: `Controllo temperatura · ${next.payload.area} ${next.payload.value}°C`, message: String(error.message), record: next });
        continue;
      }
      pendingRecords.shift();
      savePendingRecords();
    }
    connectionOk = true;
  } catch {
    connectionOk = false;
    recordRetryTimer = setTimeout(() => {
      recordRetryTimer = null;
      void flushRecords();
    }, 10000);
  } finally {
    flushingRecords = false;
    refreshStatus();
    if (tenantId !== startedFor && pendingRecords.length > 0) void flushRecords();
  }
}

/* ---------------- caricamento, salvataggio, aggiornamento ---------------- */

async function loadPersisted(): Promise<void> {
  const rawOps = (await storage.getItem(opsKey(), [] as never)) as unknown as Op[];
  const rawIssues = (await storage.getItem(issuesKey(), [] as never)) as unknown as SyncIssue[];
  const rawRecords = (await storage.getItem(pendingKey(), [] as never)) as unknown as PendingRecord[];
  ops = Array.isArray(rawOps) ? rawOps : [];
  issues = Array.isArray(rawIssues) ? rawIssues : [];
  pendingRecords = Array.isArray(rawRecords) ? rawRecords : [];
  notifyIssues();
}

export async function loadInitialState(_seed?: AppState): Promise<AppState> {
  const base = emptyState();
  await loadPersisted();
  const cached = (await storage.getItem(cacheKey(), null as never)) as unknown as AppState | null;
  try {
    synced = freshSynced();
    positions = new Map();
    const [rows, temps] = await Promise.all([fetchRows(null), fetchTempLogs()]);
    knownRefs = new Set([...temps.map((log) => log.id), ...pendingRecords.map((record) => record.clientRef)]);
    advanceSince(rows);
    let state = applyRows(base, rows);
    state = { ...state, tempLogs: withPending(temps) };
    // Modifiche fatte offline e non ancora inviate: si rimettono sopra i dati del server.
    if (cached && Array.isArray(cached.recipes) && ops.length > 0) state = overlayPending(state, cached);
    await storage.setItem(cacheKey(), state as never);
    connectionOk = true;
    refreshStatus();
    void flushOps();
    void flushRecords();
    return state;
  } catch {
    connectionOk = false;
    if (cached && Array.isArray(cached.recipes)) {
      const offline = normalize(cached);
      synced = freshSynced();
      for (const item of KINDS) {
        const list = ((offline as Row)[item.key] ?? []) as Row[];
        list.forEach((entry) => {
          const id = itemId(entry);
          const data = { ...entry, id };
          synced[item.kind].set(id, { canon: canon(data), data });
        });
      }
      knownRefs = new Set([...offline.tempLogs.map((log) => log.id), ...pendingRecords.map((record) => record.clientRef)]);
      refreshStatus();
      return { ...offline, tempLogs: withPending(offline.tempLogs) };
    }
    knownRefs = new Set(pendingRecords.map((record) => record.clientRef));
    refreshStatus();
    return { ...base, tempLogs: withPending([]) };
  }
}

/** Le modifiche in coda (fatte offline) prevalgono sui dati appena scaricati. */
function overlayPending(server: AppState, local: AppState): AppState {
  const next: Row = { ...server };
  for (const op of ops) {
    if (op.op !== "upsert") continue;
    const item = KINDS.find((entry) => entry.kind === op.kind);
    if (!item) continue;
    const list = [...(((next as Row)[item.key] ?? []) as Row[])];
    const index = list.findIndex((entry) => itemId(entry) === op.id);
    if (op.deleted) { if (index >= 0) list.splice(index, 1); }
    else if (index >= 0) list[index] = op.data;
    else if (item.newestFirst) list.unshift(op.data);
    else list.push(op.data);
    next[item.key] = list;
  }
  for (const op of ops) {
    if (op.op !== "adjust") continue;
    const list = [...((next.stock ?? []) as Row[])];
    const index = list.findIndex((entry) => itemId(entry) === op.id);
    if (index >= 0) list[index] = { ...list[index], qty: Math.max(0, Math.round((Number(list[index].qty) + op.delta) * 10) / 10) };
    next.stock = list;
  }
  void local;
  return next as AppState;
}

export function enqueueSave(state: AppState): void {
  collectNewRecords(state);
  enqueueDiff(state);
  localEditEpoch += 1;
  persist(cacheKey(), state);
  refreshStatus();
  void flushOps();
}

export function getTempWindowDays(): number {
  return tempWindowDays;
}

/** Carica altri 120 giorni di storico delle temperature (fino a 10 anni). */
export async function extendTempHistory(current: AppState): Promise<AppState> {
  tempWindowDays = Math.min(TEMP_WINDOW_MAX, tempWindowDays + TEMP_WINDOW_STEP);
  const temps = await fetchTempLogs();
  return { ...current, tempLogs: withPending(temps) };
}

export async function pollRemote(current: AppState): Promise<AppState | null> {
  if (!tenantId || ops.length > 0 || flushingOps || flushingRecords) return null;
  const epoch = localEditEpoch;
  try {
    const reload = forceReload;
    const [rows, temps] = await Promise.all([fetchRows(reload ? null : sinceWithOverlap()), fetchTempLogs()]);
    if (ops.length > 0 || flushingOps || epoch !== localEditEpoch) return null;
    connectionOk = true;
    void flushRecords();
    let next: AppState;
    if (reload) {
      synced = freshSynced();
      positions = new Map();
      since = null;
      forceReload = false;
      next = applyRows(emptyState(), rows);
    } else {
      next = applyRows(current, rows);
    }
    advanceSince(rows);
    next = { ...next, tempLogs: withPending(temps) };
    refreshStatus();
    if (canon(normalize(next)) === canon(normalize(current))) return null;
    await storage.setItem(cacheKey(), next as never);
    return next;
  } catch {
    connectionOk = false;
    refreshStatus();
    return null;
  }
}

/** Sostituisce ricette, lotti, scorte, resi e note con i dati di esempio. I registri HACCP non si toccano. */
export async function resetRemote(demo: AppState): Promise<AppState> {
  ops = [];
  localEditEpoch += 1;
  const target: AppState = { ...normalize(demo), tempLogs: [] };
  // Tutto ciò che c'è sul server e non è nell'esempio viene eliminato; il resto si scrive.
  enqueueDiff(target);
  let logs: TempLog[] = [];
  try {
    logs = withPending(await fetchTempLogs());
  } catch {
    logs = withPending([]);
  }
  const clean: AppState = { ...target, tempLogs: logs };
  await storage.setItem(cacheKey(), clean as never);
  await flushOps();
  localEditEpoch += 1;
  return clean;
}

export function remainingFromIso(iso?: string): { label: string; progress: number; expired: boolean } | null {
  if (!iso) return null;
  const end = new Date(iso).getTime();
  if (Number.isNaN(end)) return null;
  const now = Date.now();
  const diffMs = end - now;
  const expired = diffMs <= 0;
  const totalMin = Math.max(Math.ceil(Math.abs(diffMs) / 60000), 0);
  const hours = Math.floor(totalMin / 60);
  const minutes = totalMin % 60;
  const label = expired
    ? "Pronto"
    : `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
  const assumedWindowMin = 180;
  const elapsedMin = assumedWindowMin - Math.min(totalMin, assumedWindowMin);
  const progress = expired ? 1 : Math.min(Math.max(elapsedMin / assumedWindowMin, 0.05), 0.95);
  return { label, progress, expired };
}
