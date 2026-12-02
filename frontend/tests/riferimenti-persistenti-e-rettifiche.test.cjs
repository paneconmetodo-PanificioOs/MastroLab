const assert = require("assert");
const { __cfg } = require(__dirname + "/mocks/supabase.js");
const storageMock = require(__dirname + "/mocks/storage.js");
const data = require(__dirname + "/.build/src/mastrolab-data.js");
const sync = require(__dirname + "/.build/src/utils/sync.js");
const pending = require(__dirname + "/.build/src/utils/pending-ref.js");
const daily = require(__dirname + "/.build/src/utils/daily-sheet.js");
let pass = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); pass++; console.log("  ok  ", name); } catch (e) { fail++; console.log("  FAIL", name, "\n       ", e.message.split("\n")[0]); } };
const log = { id: "t-1", area: "Cella 1", value: 9, min: 0, max: 5, at: new Date().toISOString(), operator: "Mario", recordId: "rec-1" };

(async () => {
  console.log("Riferimenti che sopravvivono a un'interruzione");
  await t("azione correttiva: risposta persa, anche dopo il riavvio si riusa lo stesso riferimento", async () => {
    sync.setSyncTenant("T");
    const seen = [];
    __cfg.rpc = async (_n, args) => { seen.push(args.p_client_ref); throw new Error("rete"); };
    const first = await sync.recordAction(log, "Spostata merce", "", "Mario");
    assert.strictEqual(first.ok, false);
    pending.resetPendingRefs(); // come dopo la chiusura e la riapertura dell'app: lo stato in memoria sparisce, quello sul dispositivo resta
    await sync.recordAction(log, "Spostata merce", "", "Mario");
    assert.strictEqual(seen.length, 2); assert.strictEqual(seen[0], seen[1]);
  });
  await t("azione correttiva confermata: la successiva uguale è una nuova registrazione", async () => {
    sync.setSyncTenant("T");
    const seen = [];
    __cfg.rpc = async (_n, args) => { seen.push(args.p_client_ref); return { data: "id", error: null }; };
    await sync.recordAction(log, "Controllata cella", "", "Mario");
    await sync.recordAction(log, "Controllata cella", "", "Mario");
    assert.notStrictEqual(seen[0], seen[1]);
  });
  await t("azione con testo diverso: riferimento diverso", async () => {
    sync.setSyncTenant("T");
    const seen = [];
    __cfg.rpc = async (_n, args) => { seen.push(args.p_client_ref); throw new Error("rete"); };
    await sync.recordAction(log, "Azione A", "", "Mario");
    await sync.recordAction(log, "Azione B", "", "Mario");
    assert.notStrictEqual(seen[0], seen[1]);
  });
  await t("rettifica: risposta persa, il secondo tentativo usa lo stesso riferimento; rifiuto del server lo libera", async () => {
    sync.setSyncTenant("T");
    const seen = [];
    __cfg.rpc = async (_n, args) => { seen.push(args.p_client_ref); throw new Error("rete"); };
    await sync.correctTempLog(log, 4, "errore di digitazione", "Mario");
    await sync.correctTempLog(log, 4, "errore di digitazione", "Mario");
    assert.strictEqual(seen[0], seen[1]);
    __cfg.rpc = async (_n, args) => { seen.push(args.p_client_ref); return { data: null, error: { message: "non valida" } }; };
    const rejected = await sync.correctTempLog(log, 4, "errore di digitazione", "Mario");
    assert.strictEqual(rejected.ok, false);
    await sync.correctTempLog(log, 4, "errore di digitazione", "Mario");
    assert.notStrictEqual(seen[2], seen[3]);
  });
  await t("operazione di magazzino: stessa operazione = stesso riferimento; importo diverso = riferimento nuovo", async () => {
    pending.resetPendingRefs();
    const a = await pending.refFor(pending.intentKey("m", "s1", "carico", 5, ""), "m");
    const b = await pending.refFor(pending.intentKey("m", "s1", "carico", 5, ""), "m");
    const c = await pending.refFor(pending.intentKey("m", "s1", "carico", 6, ""), "m");
    assert.strictEqual(a, b); assert.notStrictEqual(a, c);
    await pending.releaseRef(pending.intentKey("m", "s1", "carico", 5, ""));
    const d = await pending.refFor(pending.intentKey("m", "s1", "carico", 5, ""), "m");
    assert.notStrictEqual(a, d);
  });
  await t("i riferimenti più vecchi di 7 giorni non si riusano", async () => {
    pending.resetPendingRefs();
    const key = pending.intentKey("m", "s9", "scarico", 1, "x");
    const old = await pending.refFor(key, "m", Date.now() - 8 * 86400000);
    const fresh = await pending.refFor(key, "m");
    assert.notStrictEqual(old, fresh);
  });

  console.log("Foglio di lavoro e PDF: rettifiche");
  await t("un controllo rettificato mostra motivo e valore precedente nel foglio", async () => {
    const state = { ...data.emptyState(), tempLogs: [{ id: "c-1", area: "Cella 1", value: 4, min: 0, max: 5, at: new Date().toISOString(), operator: "Luca", recordId: "r2", reason: "errore di digitazione", previousValue: 40 }] };
    const sheet = daily.buildDailySheet(state, "Luca");
    assert.strictEqual(sheet.temps.length, 1);
    assert.ok(sheet.temps[0].ok);
    assert.ok(/Rettificato/.test(sheet.temps[0].correction) && /errore di digitazione/.test(sheet.temps[0].correction) && /40/.test(sheet.temps[0].correction));
  });
  await t("un controllo non rettificato non ha testo di rettifica", async () => {
    const state = { ...data.emptyState(), tempLogs: [{ id: "t-9", area: "Cella 1", value: 3, min: 0, max: 5, at: new Date().toISOString(), operator: "Mario" }] };
    assert.strictEqual(daily.buildDailySheet(state, "Mario").temps[0].correction, "");
  });

  console.log("Foglio di lavoro e PDF: lotti delle materie prime");
  await t("il foglio riporta lotti, scadenza, fornitore e DDT delle materie prime scaricate", async () => {
    const now = new Date().toISOString();
    const state = { ...data.emptyState(),
      stock: [{ id: "s-1", name: "Farina Tipo 0", qty: 80, unit: "kg", min: 10, lot: "F0-A", expiry: "30/06/2027", receivedAt: now, operator: "Mario", supplier: "Molino Rossi", ddt: "1234", qtyReceived: 100, allergens: ["GLUTINE"] }],
      batches: [{ id: "b-1", product: "Pane", quantity: "24 filoni", stage: "In Puntata", createdAt: now, flourUsage: [
        { stockId: "s-1", name: "Farina Tipo 0", lot: "F0-A", kg: 20, expiry: "30/06/2027", ingredient: "Farina" },
        { stockId: "", name: "Sale", lot: "non collegato", kg: 0.4, unmatched: true, ingredient: "Sale" } ] }] };
    const sheet = daily.buildDailySheet(state, "Mario");
    assert.strictEqual(sheet.ingredientLots.length, 2);
    const flour = sheet.ingredientLots[0];
    assert.strictEqual(flour.lot, "F0-A");
    assert.strictEqual(flour.expiry, "30/06/2027");
    assert.ok(/Molino Rossi/.test(flour.supplier) && /1234/.test(flour.supplier));
    assert.ok(/non collegato/i.test(sheet.ingredientLots[1].lot));
    assert.strictEqual(sheet.receipts.length, 1);
    assert.ok(/100/.test(sheet.receipts[0].qty) && sheet.receipts[0].allergens === "GLUTINE" && sheet.receipts[0].ddt === "1234");
  });
  await t("un impasto senza scarico lo dice, e le merci ricevute altri giorni non compaiono", async () => {
    const now = new Date().toISOString();
    const state = { ...data.emptyState(),
      stock: [{ id: "s-2", name: "Sale", qty: 5, unit: "kg", min: 1, lot: "S-1", expiry: "31/12/2027", receivedAt: new Date(Date.now() - 3 * 86400000).toISOString() }],
      batches: [{ id: "b-2", product: "Pane", quantity: "10 kg", stage: "Da Impastare", createdAt: now }] };
    const sheet = daily.buildDailySheet(state, "Mario");
    assert.strictEqual(sheet.receipts.length, 0);
    assert.ok(/non ancora effettuato/.test(sheet.ingredientLots[0].lot));
  });
  await t("il nome del file inizia con la data (ordine cronologico)", async () => {
    const sheet = daily.buildDailySheet(data.emptyState(), "Mario");
    assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(sheet.fileDate));
  });

  await t("i rinfreschi con farina compaiono tra i lotti usati e nella colonna farina", async () => {
    const now = new Date().toISOString();
    const state = { ...data.emptyState(),
      stock: [{ id: "s-9", name: "Farina Tipo 0", qty: 50, unit: "kg", min: 5, lot: "F0-Z", expiry: "30/06/2027", supplier: "Molino Rossi", ddt: "77" }],
      feedings: [
        { id: "f-1", at: now, starter: "Pasta Madre", ratio: "1:1:0.5", ambientTemp: 23, coreTemp: 25, binding: "Nessuno", notes: "ok", operator: "Mario", starterG: 200, flourG: 200, waterG: 100, flourUsage: [{ stockId: "s-9", name: "Farina Tipo 0", lot: "F0-Z", kg: 0.2, expiry: "30/06/2027", ingredient: "Farina" }] },
        { id: "f-2", at: now, starter: "Licoli", ratio: "1:2:2", ambientTemp: 24, notes: "ok", operator: "Mario" } ] };
    const sheet = daily.buildDailySheet(state, "Mario");
    const rows = sheet.ingredientLots.filter((row) => /Rinfresco/.test(row.batch));
    assert.strictEqual(rows.length, 1);
    assert.ok(/Pasta Madre/.test(rows[0].batch) && rows[0].lot === "F0-Z" && /0,2 kg/.test(rows[0].kg) && /Molino Rossi/.test(rows[0].supplier));
    const withFlour = sheet.feedings.find((f) => f.starter === "Pasta Madre");
    const without = sheet.feedings.find((f) => f.starter === "Licoli");
    assert.ok(/200 g/.test(withFlour.flour) && /F0-Z/.test(withFlour.flour));
    assert.strictEqual(without.flour, "non registrata");
  });

  console.log(`\n${pass} superati, ${fail} falliti`);
  process.exit(fail ? 1 : 0);
})();
