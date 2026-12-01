const assert = require("assert");
const { __cfg } = require(__dirname + "/mocks/supabase.js");
const data = require(__dirname + "/.build/src/panificio-data.js");
const lab = require(__dirname + "/.build/src/utils/lab-automation.js");
const guardMod = require(__dirname + "/.build/src/utils/submit-guard.js");
const sync = require(__dirname + "/.build/src/utils/sync.js");
let pass = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); pass++; console.log("  ok  ", name); } catch (e) { fail++; console.log("  FAIL", name, "\n       ", e.message.split("\n")[0]); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  console.log("Antidoppio tocco");
  await t("un secondo tocco entro la finestra non ripete l'azione", () => {
    let clock = 1000; let count = 0;
    const guard = guardMod.createSubmitGuard(900, () => clock);
    assert.strictEqual(guard(() => { count += 1; }), true);
    clock += 200; assert.strictEqual(guard(() => { count += 1; }), false);
    clock += 800; assert.strictEqual(guard(() => { count += 1; }), true);
    assert.strictEqual(count, 2);
  });
  console.log("Chiusura del lotto");
  await t("la chiusura registra quantità prodotta, scarti, nota e operatore, senza toccare la quantità pianificata", () => {
    const batch = { id: "b1", product: "Pane", quantity: "30 kg", stage: "Sfornato" };
    const closed = lab.closeBatch(batch, { produced: 27.5, unit: "kg", waste: 1.2, note: "  lievitazione lenta ", operator: "Mario" }, "2026-12-02T10:00:00.000Z");
    assert.strictEqual(closed.quantity, "30 kg"); assert.strictEqual(closed.producedQty, 27.5); assert.strictEqual(closed.wasteKg, 1.2);
    assert.strictEqual(closed.closedAt, "2026-12-02T10:00:00.000Z"); assert.strictEqual(closed.closedBy, "Mario"); assert.strictEqual(closed.closeNote, "lievitazione lenta");
  });
  await t("senza nota non si salva una nota vuota", () => {
    const closed = lab.closeBatch({ id: "b", product: "P", quantity: "1 kg", stage: "Sfornato" }, { produced: 1, unit: "kg", waste: 0, note: "  ", operator: "M" });
    assert.ok(!("closeNote" in closed));
  });
  console.log("Azioni correttive");
  const log = (extra = {}) => ({ id: "t-1", area: "Cella 1", value: 9, min: 0, max: 5, at: "2026-12-02T08:00:00.000Z", operator: "Mario", recordId: "u1", ...extra });
  await t("registra l'azione come non conformità legata al controllo e la mostra sul controllo", async () => {
    __cfg.tables.app_state = () => ({ data: null, error: null }); __cfg.tables.lab_items = () => ({ data: [], error: null }); __cfg.tables.haccp_records = () => ({ data: [], error: null });
    const calls = []; __cfg.rpc = async (name, args) => { calls.push([name, args]); return { data: "u-nc", error: null }; };
    sync.setSyncTenant("G"); await sync.loadInitialState(data.emptyState());
    const result = await sync.recordAction(log(), "Prodotti spostati in altra cella", "alle 14:30", "Luca");
    assert.strictEqual(result.ok, true);
    const args = calls.find((c) => c[0] === "add_haccp_record")[1];
    assert.strictEqual(args.p_kind, "non_conformita"); assert.strictEqual(args.p_payload.logRef, "t-1"); assert.strictEqual(args.p_payload.action, "Prodotti spostati in altra cella"); assert.strictEqual(args.p_declared_operator, "Luca");
    assert.strictEqual(result.log.actions[0].text, "Prodotti spostati in altra cella: alle 14:30");
  });
  await t("controllo non ancora salvato o azione vuota: messaggio chiaro, nessuna chiamata", async () => {
    let called = 0; __cfg.rpc = async () => { called += 1; return { data: "x", error: null }; };
    assert.strictEqual((await sync.recordAction(log({ recordId: undefined }), "Ripetuto il controllo", "", "L")).ok, false);
    assert.strictEqual((await sync.recordAction(log(), " ", "", "L")).ok, false);
    assert.strictEqual(called, 0);
  });
  await t("le azioni tornano sul controllo giusto, anche dopo una rettifica", async () => {
    sync.setSyncTenant("G2");
    const at = "2026-12-02T08:00:00.000Z";
    __cfg.tables.haccp_records = () => ({ data: [
      { id: "u1", kind: "temperatura", client_ref: "t-1", payload: { area: "Cella 1", value: 9, min: 0, max: 5 }, recorded_at: at, declared_operator: "Mario", supersedes_id: null, reason: null },
      { id: "u3", kind: "temperatura", client_ref: "c-1", payload: { area: "Cella 1", value: 4, min: 0, max: 5 }, recorded_at: at, declared_operator: "Luca", supersedes_id: "u1", reason: "errore di lettura" },
      { id: "u2", kind: "non_conformita", client_ref: "nc-1", payload: { logRef: "t-1", area: "Cella 1", value: 9, action: "Ripetuto il controllo", note: "" }, recorded_at: "2026-12-02T08:05:00.000Z", declared_operator: "Mario", supersedes_id: null, reason: null },
      { id: "u4", kind: "temperatura", client_ref: "t-2", payload: { area: "Cella 2", value: 8, min: 0, max: 5 }, recorded_at: at, declared_operator: "Mario", supersedes_id: null, reason: null },
      { id: "u5", kind: "non_conformita", client_ref: "nc-2", payload: { logRef: "t-2", area: "Cella 2", value: 8, action: "Altro", note: "tecnico chiamato" }, recorded_at: "2026-12-02T08:10:00.000Z", declared_operator: "Luca", supersedes_id: null, reason: null },
    ], error: null });
    const s = await sync.loadInitialState(data.emptyState());
    const corrected = s.tempLogs.find((l) => l.id === "c-1"); const second = s.tempLogs.find((l) => l.id === "t-2");
    assert.ok(!s.tempLogs.some((l) => l.id === "t-1"), "l'originale rettificato non compare");
    assert.strictEqual(corrected.actions.length, 1); assert.strictEqual(corrected.actions[0].text, "Ripetuto il controllo");
    assert.strictEqual(second.actions[0].text, "Altro: tecnico chiamato");
    assert.strictEqual(s.tempLogs.length, 2, "le non conformità non diventano controlli");
  });
  console.log(`\n${pass} superati, ${fail} falliti`); process.exit(fail ? 1 : 0);
})();
