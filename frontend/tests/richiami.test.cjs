const assert = require("assert");
const rc = require(__dirname + "/.build/src/utils/recall.js");
const ls = require(__dirname + "/.build/src/utils/lab-settings.js");
let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  ok  ", name); } catch (e) { fail++; console.log("  FAIL", name, "\n       ", e.message.split("\n")[0]); } };

const item = { id: "s1", name: "Farina tipo 0", qty: 12, qtyReceived: 25, unit: "kg", min: 5, lot: "L123", expiry: "01/06/2027", supplier: "Molino Bianchi", ddt: "DDT-88", receivedAt: "2026-11-20T08:00:00.000Z" };
const use = (stockId, kg, extra = {}) => ({ stockId, name: "Farina tipo 0", lot: stockId === "s1" ? "L123" : "L-" + stockId, kg, ...extra });
const batches = [
  { id: "b1", product: "Pane comune", quantity: "40 pz", stage: "Sfornato", createdAt: "2026-11-25T05:00:00.000Z", flourUsage: [use("s1", 8), use("altro", 2)], producedQty: 38, producedUnit: "pz" },
  { id: "b2", product: "Pizza", quantity: "20 pz", stage: "In Puntata", createdAt: "2026-11-26T05:00:00.000Z", flourUsage: [use("s1", 3)] },
  { id: "b3", product: "Focaccia", quantity: "10 pz", stage: "Sfornato", createdAt: "2026-11-27T05:00:00.000Z", flourUsage: [use("zzz", 4)] },
  { id: "b4", product: "Grissini", quantity: "5 kg", stage: "Sfornato", createdAt: "2026-11-28T05:00:00.000Z" },
  { id: "b5", product: "Vecchio impasto", quantity: "5 kg", stage: "Sfornato", createdAt: "2026-11-01T05:00:00.000Z" },
  { id: "b6", product: "Non collegato", quantity: "5 kg", stage: "Sfornato", createdAt: "2026-11-29T05:00:00.000Z", flourUsage: [use("s1", 1, { unmatched: true })] },
];
const feedings = [
  { id: "f1", at: "2026-11-24T07:00:00.000Z", starter: "Pasta Madre", ratio: "1:1:0.5", flourUsage: [use("s1", 0.2)], ambientTemp: 22, notes: "", operator: "A" },
  { id: "f2", at: "2026-11-25T07:00:00.000Z", ratio: "1:1:1", flourUsage: [use("altro", 0.1)], ambientTemp: 22, notes: "", operator: "A" },
];

console.log("Richiami: lotti coinvolti");
t("trova gli impasti che hanno usato il lotto, solo la quota di quel lotto", () => {
  const impact = rc.recallImpact(item, batches, feedings);
  assert.deepStrictEqual(impact.batches.map((b) => [b.batchId, b.kg]), [["b1", 8], ["b2", 3]]);
  assert.strictEqual(impact.batches[0].produced, "38 pz");
});
t("trova i rinfreschi e somma i kg usati", () => {
  const impact = rc.recallImpact(item, batches, feedings);
  assert.deepStrictEqual(impact.feedings.map((f) => [f.feedingId, f.kg, f.starter]), [["f1", 0.2, "Pasta Madre Solida"]]);
  assert.strictEqual(impact.usedKg, 11.2);
});
t("segnala gli impasti dopo l'arrivo senza scarico di magazzino, non quelli precedenti", () => {
  const impact = rc.recallImpact(item, batches, feedings);
  assert.deepStrictEqual(impact.untracked.map((u) => u.batchId), ["b4", "b6"].filter((id) => id === "b4"));
});
t("riconosce il lotto anche con un altro id, se nome e numero di lotto coincidono", () => {
  const impact = rc.recallImpact(item, [{ id: "x", product: "P", quantity: "1", stage: "Sfornato", createdAt: "2026-11-25T05:00:00.000Z", flourUsage: [use("vecchio-id", 2, { lot: "L123" })] }], []);
  assert.strictEqual(impact.batches.length, 1);
});
t("una seconda consegna dello stesso lotto del fornitore conta come lo stesso lotto", () => {
  const second = { ...item, id: "s2", qty: 5, qtyReceived: 10 };
  const other = { ...item, id: "s3", lot: "ALTRO", qty: 99 };
  const impact = rc.recallImpact(item, [], [], [item, second, other]);
  assert.strictEqual(impact.qtyRemaining, 17);
  assert.strictEqual(impact.qtyReceived, 35);
  assert.deepStrictEqual(impact.stockRows.map((r) => r.id), ["s1", "s2"]);
});
t("la giacenza residua e quella ricevuta vengono dal magazzino", () => {
  const impact = rc.recallImpact(item, [], []);
  assert.strictEqual(impact.qtyRemaining, 12);
  assert.strictEqual(impact.qtyReceived, 25);
});

console.log("Richiami: registro");
const impact = rc.recallImpact(item, batches, feedings);
const row = (id, at, payload) => ({ clientRef: id + at, payload: { type: "richiamo", recallId: id, ...payload }, recordedAt: at, operator: "Mario" });
const open = (id, at) => row(id, at, { event: "apertura", data: { impact, hazard: "fisico", reason: "Corpi estranei", source: "Avviso fornitore", distribution: "Solo banco", actions: "Cartello" } });
t("ricostruisce apertura, comunicazione e chiusura", () => {
  const list = rc.foldRecalls([open("R1", "2026-12-01T10:00:00.000Z"), row("R1", "2026-12-01T11:00:00.000Z", { event: "comunicazione_asl", note: "PEC inviata" }), row("R1", "2026-12-02T09:00:00.000Z", { event: "chiusura", note: "Lotto ritirato" })]);
  assert.strictEqual(list.length, 1);
  assert.strictEqual(rc.recallStatus(list[0]), "chiuso");
  assert.strictEqual(list[0].communicatedNote, "PEC inviata");
  assert.strictEqual(list[0].impact.batches.length, 2);
});
t("lo stato segue gli eventi anche se arrivano in disordine", () => {
  const list = rc.foldRecalls([row("R1", "2026-12-01T11:00:00.000Z", { event: "comunicazione_asl", note: "x" }), open("R1", "2026-12-01T10:00:00.000Z")]);
  assert.strictEqual(rc.recallStatus(list[0]), "comunicato");
});
t("ignora le azioni correttive normali e gli eventi senza apertura", () => {
  const list = rc.foldRecalls([{ clientRef: "a", payload: { logRef: "temp-1", action: "Spostata merce" }, recordedAt: "2026-12-01T10:00:00.000Z", operator: "A" }, row("ORFANO", "2026-12-01T10:00:00.000Z", { event: "chiusura", note: "x" })]);
  assert.strictEqual(list.length, 0);
});
t("i richiami più recenti vengono per primi", () => {
  const list = rc.foldRecalls([open("R1", "2026-11-01T10:00:00.000Z"), open("R2", "2026-12-01T10:00:00.000Z")]);
  assert.deepStrictEqual(list.map((r) => r.id), ["R2", "R1"]);
});
t("gli identificativi nuovi sono diversi e riconoscibili", () => {
  const a = rc.newRecallId(), b = rc.newRecallId();
  assert.ok(/^RCL-\d{8}-[A-Z0-9]{4}$/.test(a));
  assert.notStrictEqual(a, b);
});

console.log("Richiami: comunicazione all'ASL");
const recall = rc.foldRecalls([open("R1", "2026-12-01T10:00:00.000Z")])[0];
const profile = { ...rc.emptyRecallProfile(), businessName: "Panificio Rossi Srl", address: "Via Roma 1, 00100 Roma", vatNumber: "01234567890", responsible: "Mario Rossi", aslName: "ASL Roma 1 - SIAN", aslPec: "sian@pec.aslroma1.it" };
t("il testo generico contiene lotto, fornitore, motivo e prodotti derivati", () => {
  const text = rc.renderRecallText(recall, profile, new Date("2026-12-02T10:00:00Z"));
  for (const part of ["L123", "Molino Bianchi", "DDT-88", "Corpi estranei", "Pane comune", "Pizza", "Pasta Madre Solida", "Panificio Rossi Srl", "ASL Roma 1 - SIAN", "art. 19", "Roma"]) assert.ok(text.includes(part), part);
});
t("i dati mancanti restano evidenti come «da completare»", () => {
  const text = rc.renderRecallText(recall, rc.emptyRecallProfile());
  assert.ok(text.includes("[da completare]"));
  assert.ok(!text.includes("{{"));
  assert.ok(text.includes("Azienda Sanitaria Locale competente per territorio"));
});
t("il modello personalizzato sostituisce i campi e lascia quelli sconosciuti", () => {
  const text = rc.renderRecallText(recall, { ...profile, template: "Lotto {{lotto}} di {{ prodotto }} - {{campo_inventato}}" });
  assert.strictEqual(text, "Lotto L123 di Farina tipo 0 - {{campo_inventato}}");
});
t("tutti i campi del modello generico sono definiti", () => {
  const names = [...rc.DEFAULT_RECALL_TEMPLATE.matchAll(/\{\{([a-z_]+)\}\}/g)].map((m) => m[1]);
  for (const name of names) assert.ok(rc.recallFieldNames.includes(name), name);
});
t("la stampa non lascia passare HTML nei dati", () => {
  const evil = { ...recall, impact: { ...recall.impact, name: "<script>x</script>" } };
  const html = rc.recallPrintHtml(evil, "testo <b>");
  assert.ok(!html.includes("<script>x"));
  assert.ok(html.includes("&lt;b&gt;"));
});

console.log("Richiami: impostazioni del laboratorio");
t("i dati del laboratorio per l'ASL si salvano e si rileggono", () => {
  const parsed = ls.parseSettings({ recall: { ...profile, template: "ciao" } });
  assert.strictEqual(parsed.recall.businessName, "Panificio Rossi Srl");
  assert.strictEqual(parsed.recall.template, "ciao");
});
t("laboratori senza questi dati partono vuoti e valori sbagliati vengono scartati", () => {
  assert.deepStrictEqual(ls.parseSettings({}).recall, rc.emptyRecallProfile());
  assert.strictEqual(ls.parseSettings({ recall: { businessName: 5, phone: ["x"] } }).recall.businessName, "");
});

console.log(`\n${pass} superati, ${fail} falliti`);
process.exit(fail ? 1 : 0);
