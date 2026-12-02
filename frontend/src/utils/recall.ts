// Richiami e ritiri: dal lotto di una materia prima si risale agli impasti e ai rinfreschi che l'hanno usata
// (rintracciabilità in avanti, Reg. CE 178/2002 art. 18) e si prepara la comunicazione all'autorità sanitaria (art. 19).
// Il richiamo si salva nel registro HACCP immutabile (kind "non_conformita", logRef "richiamo:<id>"): niente tabelle nuove.
import { Batch, Feeding, FlourUsage, StockItem, formatDateTime, starterLabel, starterOf } from "@/src/mastrolab-data";

export type RecallHazard = "allergene" | "microbiologico" | "fisico" | "chimico" | "altro";
export const hazardLabels: Record<RecallHazard, string> = {
  allergene: "Allergene non dichiarato",
  microbiologico: "Contaminazione microbiologica",
  fisico: "Corpo estraneo",
  chimico: "Contaminante chimico",
  altro: "Altro motivo",
};

export type RecallBatchHit = { batchId: string; product: string; at: string; kg: number; quantity: string; produced?: string };
export type RecallFeedingHit = { feedingId: string; starter: string; at: string; kg: number };
export type RecallImpact = {
  stockId: string; name: string; lot: string; expiry: string; unit: string; supplier?: string; ddt?: string; receivedAt?: string;
  qtyReceived?: number; qtyRemaining: number;
  /** Righe di magazzino con lo stesso lotto del fornitore (una seconda consegna dello stesso lotto è lo stesso lotto). */
  stockRows: { id: string; qty: number }[];
  batches: RecallBatchHit[]; feedings: RecallFeedingHit[];
  usedKg: number;
  /** Impasti creati dopo l'arrivo del lotto senza alcun scarico di magazzino: da controllare a mano. */
  untracked: { batchId: string; product: string; at: string }[];
};

const sameLot = (use: FlourUsage, item: StockItem) => use.stockId === item.id || (!!use.lot && use.lot === item.lot && use.name === item.name);

export function recallImpact(item: StockItem, batches: Batch[], feedings: Feeding[], stock: StockItem[] = [item]): RecallImpact {
  const related = stock.filter((row) => row.id === item.id || (!!item.lot && row.lot === item.lot && row.name === item.name));
  if (!related.some((row) => row.id === item.id)) related.push(item);
  const batchHits: RecallBatchHit[] = [];
  const untracked: RecallImpact["untracked"] = [];
  for (const batch of batches) {
    const lines = (batch.flourUsage ?? []).filter((use) => !use.unmatched && sameLot(use, item));
    if (lines.length > 0) {
      const kg = lines.reduce((sum, use) => sum + use.kg, 0);
      batchHits.push({
        batchId: batch.id, product: batch.product, at: batch.createdAt ?? "", kg: Math.round(kg * 1000) / 1000, quantity: batch.quantity,
        ...(batch.producedQty ? { produced: `${batch.producedQty} ${batch.producedUnit ?? ""}`.trim() } : {}),
      });
    } else if (!(batch.flourUsage && batch.flourUsage.length > 0) && batch.createdAt && (!item.receivedAt || batch.createdAt >= item.receivedAt)) {
      untracked.push({ batchId: batch.id, product: batch.product, at: batch.createdAt });
    }
  }
  const feedingHits: RecallFeedingHit[] = [];
  for (const feeding of feedings) {
    const lines = (feeding.flourUsage ?? []).filter((use) => !use.unmatched && sameLot(use, item));
    if (lines.length === 0) continue;
    feedingHits.push({ feedingId: feeding.id, starter: starterLabel(starterOf(feeding)), at: feeding.at, kg: Math.round(lines.reduce((sum, use) => sum + use.kg, 0) * 1000) / 1000 });
  }
  batchHits.sort((a, b) => a.at.localeCompare(b.at));
  feedingHits.sort((a, b) => a.at.localeCompare(b.at));
  const usedKg = Math.round([...batchHits, ...feedingHits].reduce((sum, hit) => sum + hit.kg, 0) * 1000) / 1000;
  return {
    stockId: item.id, name: item.name, lot: item.lot, expiry: item.expiry, unit: item.unit, supplier: item.supplier, ddt: item.ddt, receivedAt: item.receivedAt,
    qtyReceived: related.every((row) => row.qtyReceived !== undefined) ? related.reduce((sum, row) => sum + (row.qtyReceived ?? 0), 0) : item.qtyReceived,
    qtyRemaining: Math.round(related.reduce((sum, row) => sum + row.qty, 0) * 1000) / 1000, stockRows: related.map((row) => ({ id: row.id, qty: row.qty })), batches: batchHits, feedings: feedingHits, usedKg, untracked,
  };
}

/* ---------------- registro ---------------- */

export type RecallEvent = "apertura" | "comunicazione_asl" | "chiusura";
export type Recall = {
  id: string; openedAt: string; operator: string;
  impact: RecallImpact;
  hazard: RecallHazard; reason: string; source: string;
  /** Già venduto/consegnato a clienti o altri operatori? Dove? */
  distribution: string; actions: string;
  communicatedAt?: string; communicatedNote?: string;
  closedAt?: string; closeNote?: string;
};

export type RecallDraft = { hazard: RecallHazard; reason: string; source: string; distribution: string; actions: string };

export const recallRef = (id: string) => `richiamo:${id}`;
export const newRecallId = () => `RCL-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

export type RecallRow = { clientRef: string; payload: Record<string, unknown>; recordedAt: string; operator: string };

/** Ricostruisce i richiami dal registro: l'apertura dà il contenuto, gli eventi successivi aggiornano lo stato. */
export function foldRecalls(rows: RecallRow[]): Recall[] {
  const sorted = [...rows].filter((row) => row.payload?.type === "richiamo" && typeof row.payload?.recallId === "string").sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
  const byId = new Map<string, Recall>();
  for (const row of sorted) {
    const id = String(row.payload.recallId);
    const event = row.payload.event as RecallEvent;
    if (event === "apertura") {
      const data = (row.payload.data ?? {}) as Partial<Recall> & { impact?: RecallImpact };
      if (!data.impact) continue;
      byId.set(id, {
        id, openedAt: row.recordedAt, operator: row.operator, impact: data.impact,
        hazard: (data.hazard && data.hazard in hazardLabels ? data.hazard : "altro") as RecallHazard,
        reason: String(data.reason ?? ""), source: String(data.source ?? ""), distribution: String(data.distribution ?? ""), actions: String(data.actions ?? ""),
      });
      continue;
    }
    const recall = byId.get(id);
    if (!recall) continue;
    const note = String(row.payload.note ?? "");
    if (event === "comunicazione_asl") { recall.communicatedAt = row.recordedAt; recall.communicatedNote = note; }
    if (event === "chiusura") { recall.closedAt = row.recordedAt; recall.closeNote = note; }
  }
  return [...byId.values()].sort((a, b) => b.openedAt.localeCompare(a.openedAt));
}

/* ---------------- comunicazione all'ASL ---------------- */

/** Dati del laboratorio per la comunicazione (salvati nelle impostazioni del laboratorio). */
export type RecallProfile = {
  businessName: string; address: string; vatNumber: string; registration: string; phone: string; email: string; responsible: string;
  aslName: string; aslPec: string;
  /** Testo personalizzato; se vuoto si usa il modello generico. */
  template: string;
};
export const emptyRecallProfile = (): RecallProfile => ({ businessName: "", address: "", vatNumber: "", registration: "", phone: "", email: "", responsible: "", aslName: "", aslPec: "", template: "" });

export function parseRecallProfile(raw: unknown): RecallProfile {
  const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const base = emptyRecallProfile();
  const out = { ...base };
  (Object.keys(base) as (keyof RecallProfile)[]).forEach((key) => { if (typeof data[key] === "string") out[key] = (data[key] as string).slice(0, key === "template" ? 6000 : 300); });
  return out;
}

export const DEFAULT_RECALL_TEMPLATE = `Oggetto: Comunicazione di ritiro/richiamo di prodotto alimentare ai sensi dell'art. 19 del Reg. (CE) n. 178/2002 - lotto {{lotto}}

Spett.le {{asl_nome}}
Servizio competente per territorio (Igiene degli Alimenti e della Nutrizione / Servizio Veterinario)
{{asl_pec}}

Il sottoscritto {{responsabile}}, in qualità di responsabile dell'operatore del settore alimentare {{ragione_sociale}}, con sede in {{indirizzo}}, P. IVA {{partita_iva}}, registrazione/riconoscimento n. {{registrazione}}, tel. {{telefono}}, e-mail {{email}},

COMUNICA

di aver avviato in data {{data}} la procedura di ritiro/richiamo prevista dall'art. 19 del Reg. (CE) n. 178/2002 per il seguente prodotto:

- Prodotto/materia prima: {{prodotto}}
- Lotto: {{lotto}}   Scadenza/TMC: {{scadenza}}
- Fornitore: {{fornitore}}   Documento di trasporto: {{ddt}}
- Quantità ricevuta: {{quantita_ricevuta}}   Giacenza residua a magazzino all'apertura del richiamo: {{quantita_residua}}

Motivo: {{pericolo}}. {{motivo}}
Origine della segnalazione: {{riferimento_allerta}}

Prodotti ottenuti con il lotto (rintracciabilità in avanti):
{{prodotti_derivati}}

Rinfreschi di lievito madre/licoli con il lotto:
{{rinfreschi}}

Distribuzione dei prodotti: {{distribuzione}}

Misure adottate: {{azioni}}

Si resta a disposizione per ogni ulteriore informazione e per fornire la documentazione di rintracciabilità.

{{luogo}}, {{data}}

Il responsabile
{{responsabile}}`;

const PLACEHOLDER = "[da completare]";
const orBlank = (value: string | undefined) => (value && value.trim() ? value.trim() : PLACEHOLDER);
const qty = (value: number | undefined, unit: string) => (value === undefined ? PLACEHOLDER : `${value.toLocaleString("it-IT", { maximumFractionDigits: 3 })} ${unit}`);
const day = (iso: string) => (iso ? new Date(iso).toLocaleDateString("it-IT") : "");

export function recallFields(recall: Recall, profile: RecallProfile, now = new Date()): Record<string, string> {
  const { impact } = recall;
  const derived = impact.batches.length
    ? impact.batches.map((hit) => `- ${hit.product}: impasto del ${day(hit.at)}, ${hit.kg.toLocaleString("it-IT", { maximumFractionDigits: 3 })} kg del lotto${hit.produced ? `, prodotti ${hit.produced}` : ""}`).join("\n")
    : "- nessun impasto registrato con questo lotto";
  const feed = impact.feedings.length
    ? impact.feedings.map((hit) => `- ${hit.starter}: rinfresco del ${day(hit.at)}, ${hit.kg.toLocaleString("it-IT", { maximumFractionDigits: 3 })} kg`).join("\n")
    : "- nessun rinfresco registrato con questo lotto";
  const address = profile.address.trim();
  const place = address.includes(",") ? address.split(",").pop()!.trim() : "";
  return {
    ragione_sociale: orBlank(profile.businessName), indirizzo: orBlank(profile.address), partita_iva: orBlank(profile.vatNumber), registrazione: orBlank(profile.registration),
    telefono: orBlank(profile.phone), email: orBlank(profile.email), responsabile: orBlank(profile.responsible),
    asl_nome: orBlank(profile.aslName) === PLACEHOLDER ? "Azienda Sanitaria Locale competente per territorio" : profile.aslName.trim(), asl_pec: profile.aslPec.trim() ? `PEC: ${profile.aslPec.trim()}` : "",
    data: now.toLocaleDateString("it-IT"), luogo: place || PLACEHOLDER,
    prodotto: impact.name, lotto: impact.lot || PLACEHOLDER, scadenza: orBlank(impact.expiry), fornitore: orBlank(impact.supplier), ddt: orBlank(impact.ddt),
    quantita_ricevuta: qty(impact.qtyReceived, impact.unit), quantita_residua: qty(impact.qtyRemaining, impact.unit),
    pericolo: hazardLabels[recall.hazard], motivo: recall.reason.trim(), riferimento_allerta: orBlank(recall.source),
    prodotti_derivati: derived, rinfreschi: feed, distribuzione: orBlank(recall.distribution), azioni: orBlank(recall.actions),
  };
}

/** Sostituisce i campi {{nome}} del modello; i campi sconosciuti restano com'erano così si vedono. */
export function renderRecallText(recall: Recall, profile: RecallProfile, now = new Date()): string {
  const fields = recallFields(recall, profile, now);
  const template = profile.template.trim() ? profile.template : DEFAULT_RECALL_TEMPLATE;
  return template.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (whole, key: string) => (key in fields ? fields[key] : whole)).replace(/\n{3,}/g, "\n\n");
}

export const recallFieldNames = Object.keys(recallFields({ id: "", openedAt: "", operator: "", impact: { stockId: "", name: "", lot: "", expiry: "", unit: "", qtyRemaining: 0, stockRows: [], batches: [], feedings: [], usedKg: 0, untracked: [] }, hazard: "altro", reason: "", source: "", distribution: "", actions: "" }, emptyRecallProfile()));

export const recallStatus = (recall: Recall): "aperto" | "comunicato" | "chiuso" => (recall.closedAt ? "chiuso" : recall.communicatedAt ? "comunicato" : "aperto");
export const recallWhen = (recall: Recall) => formatDateTime(recall.openedAt);

const esc = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Documento stampabile: lettera per l'ASL + allegato di rintracciabilità. */
export function recallPrintHtml(recall: Recall, text: string): string {
  const { impact } = recall;
  const rows = (items: string[][]) => items.map((row) => `<tr>${row.map((cell) => `<td>${esc(cell)}</td>`).join("")}</tr>`).join("");
  const batches = rows(impact.batches.map((hit) => [hit.product, day(hit.at), `${hit.kg.toLocaleString("it-IT", { maximumFractionDigits: 3 })} kg`, hit.produced ?? hit.quantity]));
  const feeds = rows(impact.feedings.map((hit) => [hit.starter, day(hit.at), `${hit.kg.toLocaleString("it-IT", { maximumFractionDigits: 3 })} kg`]));
  return `<!DOCTYPE html><html lang="it"><head><meta charset="utf-8"/><style>
  @page { size: A4 portrait; margin: 18mm; }
  body { font-family: Helvetica, Arial, sans-serif; color: #1E293B; font-size: 12px; line-height: 1.5; }
  pre { font-family: inherit; white-space: pre-wrap; margin: 0; }
  h2 { font-size: 13px; text-transform: uppercase; letter-spacing: 1px; color: #D97706; margin: 22px 0 6px; }
  table { width: 100%; border-collapse: collapse; } th { background: #1E293B; color: #fff; text-align: left; padding: 5px; font-size: 10px; } td { border-bottom: 1px solid #CBD5E1; padding: 5px; }
  .foot { color: #64748B; font-size: 10px; margin-top: 18px; }
  </style></head><body>
  <pre>${esc(text)}</pre>
  <div style="page-break-before: always"></div>
  <h2>Allegato - rintracciabilità del lotto ${esc(impact.lot || "")}</h2>
  <p>Richiamo ${esc(recall.id)} aperto il ${esc(day(recall.openedAt))} da ${esc(recall.operator || "operatore non indicato")}. Prodotto: ${esc(impact.name)}, scadenza ${esc(impact.expiry || "-")}, fornitore ${esc(impact.supplier || "-")}, DDT ${esc(impact.ddt || "-")}.</p>
  <h2>Impasti ottenuti con il lotto</h2>${impact.batches.length ? `<table><thead><tr><th>Prodotto</th><th>Data impasto</th><th>Lotto usato</th><th>Quantità</th></tr></thead><tbody>${batches}</tbody></table>` : "<p>Nessun impasto registrato.</p>"}
  <h2>Rinfreschi di lievito</h2>${impact.feedings.length ? `<table><thead><tr><th>Lievito</th><th>Data</th><th>Lotto usato</th></tr></thead><tbody>${feeds}</tbody></table>` : "<p>Nessun rinfresco registrato.</p>"}
  ${impact.untracked.length ? `<h2>Impasti senza scarico di magazzino (da verificare)</h2><p>${esc(impact.untracked.map((item) => `${item.product} (${day(item.at)})`).join(", "))}</p>` : ""}
  <p class="foot">Generato da MastroLab il ${esc(new Date().toLocaleString("it-IT"))}. Il richiamo è registrato nel registro HACCP non modificabile del laboratorio.</p>
  </body></html>`;
}
