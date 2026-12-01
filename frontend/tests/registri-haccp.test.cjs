const assert = require("assert");
const { __cfg } = require(__dirname + "/mocks/supabase.js");
const data = require(__dirname + "/.build/src/panificio-data.js");
const sync = require(__dirname + "/.build/src/utils/sync.js");
let pass = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); pass++; console.log("  ok  ", name); } catch (e) { fail++; console.log("  FAIL", name, "\n       ", e.message.split("\n")[0]); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (id) => ({ id, area: "Cella 1", value: 3, min: 0, max: 5, at: new Date().toISOString(), operator: "Mario" });
let rpcCalls = [];
const base = () => { __cfg.tables.app_state = () => ({ data: null, error: null }); __cfg.tables.lab_items = () => ({ data: [], error: null }); };

(async () => {
  console.log("Registri HACCP e rettifiche");
  await t("registrazione rifiutata: resta tra i dati non salvati, «Riprova» la rimanda", async () => {
    base(); sync.setSyncTenant("A"); __cfg.tables.haccp_records = () => ({ data: [], error: null });
    __cfg.rpc = async () => ({ data: null, error: { code: "P0001", message: "non valida" } });
    let s = await sync.loadInitialState(data.emptyState()); s = { ...s, tempLogs: [log("t-1")] }; sync.enqueueSave(s); await wait(300);
    assert.strictEqual(sync.getSyncIssues().length, 1); assert.strictEqual(sync.getSyncStatus(), "error");
    __cfg.rpc = async () => ({ data: "id", error: null }); sync.retryIssues(); await wait(300);
    assert.strictEqual(sync.getSyncIssues().length, 0); assert.strictEqual(sync.getSyncStatus(), "online");
  });
  await t("lo storico mostra la rettifica al posto dell'originale, con il valore precedente", async () => {
    base(); sync.setSyncTenant("B");
    const at = new Date().toISOString();
    __cfg.tables.haccp_records = () => ({ data: [
      { id: "u2", client_ref: "c-1", payload: { area: "Cella 1", value: 4, min: 0, max: 5 }, recorded_at: at, declared_operator: "Luca", supersedes_id: "u1", reason: "errore di digitazione" },
      { id: "u1", client_ref: "t-1", payload: { area: "Cella 1", value: 40, min: 0, max: 5 }, recorded_at: at, declared_operator: "Mario", supersedes_id: null, reason: null },
      { id: "u3", client_ref: "t-2", payload: { area: "Cella 2", value: 3, min: 0, max: 5 }, recorded_at: at, declared_operator: "Mario", supersedes_id: null, reason: null },
    ], error: null });
    __cfg.rpc = async () => ({ data: "id", error: null });
    const s = await sync.loadInitialState(data.emptyState());
    assert.strictEqual(s.tempLogs.length, 2);
    const fixed = s.tempLogs.find((l) => l.id === "c-1");
    assert.strictEqual(fixed.value, 4); assert.strictEqual(fixed.previousValue, 40); assert.strictEqual(fixed.reason, "errore di digitazione");
    assert.ok(!s.tempLogs.some((l) => l.id === "t-1"));
  });
  await t("rettifica: manda originale e motivo, e non crea un doppione del controllo", async () => {
    base(); sync.setSyncTenant("C"); rpcCalls = [];
    const at = new Date().toISOString();
    __cfg.tables.haccp_records = () => ({ data: [{ id: "u1", client_ref: "t-1", payload: { area: "Cella 1", value: 40, min: 0, max: 5 }, recorded_at: at, declared_operator: "Mario", supersedes_id: null, reason: null }], error: null });
    __cfg.rpc = async (name, args) => { rpcCalls.push([name, args]); return { data: "u-new", error: null }; };
    let s = await sync.loadInitialState(data.emptyState());
    const result = await sync.correctTempLog(s.tempLogs[0], 4, "errore di digitazione", "Luca");
    assert.strictEqual(result.ok, true);
    const call = rpcCalls.find((c) => c[0] === "add_haccp_record")[1];
    assert.strictEqual(call.p_supersedes, "u1"); assert.strictEqual(call.p_reason, "errore di digitazione"); assert.strictEqual(call.p_payload.value, 4); assert.strictEqual(call.p_recorded_at, at);
    rpcCalls = [];
    s = { ...s, tempLogs: s.tempLogs.map((l) => (l.id === "t-1" ? result.log : l)) }; sync.enqueueSave(s); await wait(300);
    assert.strictEqual(rpcCalls.filter((c) => c[0] === "add_haccp_record").length, 0);
  });
  await t("rettifica: l'azione correttiva già registrata resta visibile sul controllo rettificato", async () => {
    base(); sync.setSyncTenant("F"); __cfg.rpc = async () => ({ data: "u-new", error: null });
    const orig = { ...log("t-1"), recordId: "u1", actions: [{ text: "Prodotti spostati in altra cella", operator: "Mario", at: new Date().toISOString() }] };
    const r = await sync.correctTempLog(orig, 4, "errore di digitazione", "Luca");
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.log.actions.length, 1); assert.strictEqual(r.log.actions[0].text, "Prodotti spostati in altra cella");
    const senza = await sync.correctTempLog({ ...log("t-9"), recordId: "u9" }, 4, "errore di digitazione", "Luca");
    assert.strictEqual(senza.log.actions, undefined);
  });
  await t("rettifica: motivo mancante, controllo non ancora salvato e assenza di rete danno messaggi chiari", async () => {
    base(); sync.setSyncTenant("D"); __cfg.tables.haccp_records = () => ({ data: [], error: null });
    const orig = { ...log("t-1"), recordId: "u1" };
    assert.strictEqual((await sync.correctTempLog(orig, 4, "x", "Luca")).ok, false);
    assert.strictEqual((await sync.correctTempLog(log("t-2"), 4, "motivo valido", "Luca")).ok, false);
    __cfg.rpc = async () => ({ data: null, error: { message: "Failed to fetch" } });
    const r = await sync.correctTempLog(orig, 4, "motivo valido", "Luca"); assert.strictEqual(r.ok, false);
  });
  await t("storico lungo: legge tutte le pagine (1000 + 5)", async () => {
    base(); sync.setSyncTenant("E");
    const row = (i) => ({ id: "u" + i, client_ref: "r" + i, payload: { area: "Cella 1", value: 3, min: 0, max: 5 }, recorded_at: new Date(Date.now() - i * 60000).toISOString(), declared_operator: "Mario", supersedes_id: null, reason: null });
    __cfg.tables.haccp_records = (calls) => { const r = calls.find((c) => c[0] === "range")[1]; return { data: Array.from({ length: 1005 }, (_, i) => row(i)).slice(r[0], r[1] + 1), error: null }; };
    __cfg.rpc = async () => ({ data: "id", error: null });
    const s = await sync.loadInitialState(data.emptyState()); assert.strictEqual(s.tempLogs.length, 1005);
  });
  console.log(`\n${pass} superati, ${fail} falliti`); process.exit(fail ? 1 : 0);
})();
