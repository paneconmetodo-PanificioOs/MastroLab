import { storage } from "@/src/utils/storage";

/**
 * Riferimenti delle operazioni «a richiesta» (movimenti di magazzino, azioni correttive, rettifiche).
 * Un'operazione identica (stessi dati) riusa lo stesso riferimento finché non è stata confermata o rifiutata dal
 * server: se la risposta si perde, anche chiudendo la scheda o riavviando l'app, riprovare non registra due volte.
 * Se l'utente cambia i dati (importo, motivo, valore) la richiesta è un'altra e riceve un riferimento nuovo.
 */
const KEY = "panificio.pendingRefs.v1";
const MAX_AGE_MS = 7 * 86400000;
const MAX_ENTRIES = 200;

type Entry = { ref: string; at: number };
type Table = Record<string, Entry>;

let cache: Table | null = null;
let chain: Promise<unknown> = Promise.resolve();

const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** Chiave stabile dei dati dell'operazione (nessun valore è considerato uguale a un altro per caso). */
export const intentKey = (...parts: Array<string | number | null | undefined>): string => parts.map((part) => String(part ?? "").trim()).join("|");

async function load(): Promise<Table> {
  if (cache) return cache;
  const raw = (await storage.getItem(KEY, {} as never)) as unknown as Table | null;
  const table: Table = raw && typeof raw === "object" ? raw : {};
  cache = table;
  return table;
}

async function save(table: Table, now: number): Promise<void> {
  const fresh = Object.entries(table).filter(([, entry]) => now - entry.at < MAX_AGE_MS).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_ENTRIES);
  cache = Object.fromEntries(fresh);
  await storage.setItem(KEY, cache as never);
}

/** Serializza le operazioni sulla tabella per evitare scritture sovrapposte. */
function queued<T>(job: () => Promise<T>): Promise<T> {
  const next = chain.then(job, job);
  chain = next.catch(() => undefined);
  return next;
}

/** Restituisce il riferimento già assegnato a questa operazione oppure ne crea uno nuovo e lo salva. */
export function refFor(intent: string, prefix: string, now: number = Date.now()): Promise<string> {
  return queued(async () => {
    const table = await load();
    const existing = table[intent];
    if (existing && now - existing.at < MAX_AGE_MS) return existing.ref;
    const ref = newId(prefix);
    table[intent] = { ref, at: now };
    await save(table, now);
    return ref;
  });
}

/** Da chiamare quando il server ha risposto (confermato o rifiutato): la prossima operazione uguale è nuova. */
export function releaseRef(intent: string): Promise<void> {
  return queued(async () => {
    const table = await load();
    if (!(intent in table)) return;
    delete table[intent];
    await save(table, Date.now());
  });
}

/** Solo per le prove: dimentica lo stato in memoria. */
export function resetPendingRefs(): void {
  cache = null;
  chain = Promise.resolve();
}
