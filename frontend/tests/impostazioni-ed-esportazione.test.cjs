const assert = require("assert");
const { __cfg } = require(__dirname + "/mocks/supabase.js");
const exp = require(__dirname + "/.build/src/utils/export-data.js");
const ls = require(__dirname + "/.build/src/utils/lab-settings.js");
let pass = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); pass++; console.log("  ok  ", name); } catch (e) { fail++; console.log("  FAIL", name, "\n       ", e.message.split("\n")[0]); } };
(async () => {
  console.log("Impostazioni, profili e moduli");
  await t("laboratorio esistente senza impostazioni: moduli tutti attivi come prima", () => {
    const s = ls.parseSettings({ operators: ["Mario"], tempAreas: [{ area: "Cella", min: 0, max: 4 }] });
    assert.deepStrictEqual(s.modules, { lieviti: true, resi: true, richiami: true }); assert.strictEqual(s.profile, "panificio");
  });
  await t("profilo e moduli salvati vengono letti; valori strani tornano ai predefiniti", () => {
    const s = ls.parseSettings({ profile: "pasticceria", modules: { lieviti: false, resi: "boh" } });
    assert.strictEqual(s.profile, "pasticceria"); assert.deepStrictEqual(s.modules, { lieviti: false, resi: true, richiami: true });
    assert.strictEqual(ls.parseSettings({ profile: "xxx" }).profile, "panificio");
    assert.strictEqual(ls.parseSettings({ modules: { richiami: false } }).modules.richiami, false);
    for (const profile of Object.keys(ls.profileModules)) assert.strictEqual(ls.profileModules[profile].richiami, true);
    assert.deepStrictEqual(ls.parseSettings(null), ls.emptySettings());
  });
  await t("primo avvio: la scelta delle funzioni risulta fatta solo se salvata o se il laboratorio era già configurato", () => {
    assert.strictEqual(ls.parseSettings({}).profileChosen, false);
    assert.strictEqual(ls.parseSettings(null).profileChosen, false);
    assert.strictEqual(ls.parseSettings({ profileChosen: true }).profileChosen, true);
    assert.strictEqual(ls.parseSettings({ modules: { lieviti: true, resi: true } }).profileChosen, true);
    assert.strictEqual(ls.parseSettings({ operators: ["Mario"] }).profileChosen, true);
  });
  await t("la pasticceria parte senza lievito madre, il panificio con", () => {
    assert.strictEqual(ls.profileModules.pasticceria.lieviti, false); assert.strictEqual(ls.profileModules.panificio.lieviti, true);
  });
  console.log("Esportazione");
  const rec = (seq, id, over = {}) => ({ id, seq, kind: "temperatura", client_ref: "r" + seq, payload: { area: "Cella 1", value: 3.5, min: 0, max: 5 }, recorded_at: "2026-11-29T08:00:00.000Z", received_at: "2026-11-29T08:00:05.000Z", declared_operator: "Mario", account_name: "Admin", supersedes_id: null, reason: null, prev_hash: "p", hash: "h" + seq, ...over });
  await t("CSV: intestazione, decimali con la virgola, BOM e rettifica che rimanda al numero originale", () => {
    const csv = exp.haccpCsv([rec(1, "u1", { payload: { area: "Cella 1", value: 40, min: 0, max: 5 } }), rec(2, "u2", { supersedes_id: "u1", reason: "errore; di \"digitazione\"" })]);
    assert.ok(csv.startsWith("\uFEFFn_registro;")); const lines = csv.trim().split("\r\n"); assert.strictEqual(lines.length, 3);
    assert.ok(lines[1].includes(";40;0;5;")); assert.ok(lines[2].includes(";3,5;0;5;"));
    assert.ok(lines[2].includes(";1;\"errore; di \"\"digitazione\"\"\";")); // rettifica del n. 1 con motivo tra virgolette
  });
  await t("CSV: solo i registri di temperatura", () => {
    const csv = exp.haccpCsv([rec(1, "u1"), rec(2, "u2", { kind: "sanificazione" })]);
    assert.strictEqual(csv.trim().split("\r\n").length, 2);
  });
  await t("esportazione completa: tutte le raccolte e tutte le pagine dei registri", async () => {
    const items = [{ kind: "recipe", id: "r1", data: { name: "Pane" }, deleted: false, pos: 1 }, { kind: "stock", id: "s1", data: { name: "Farina", qty: 5 }, deleted: false, pos: 2 }, { kind: "note", id: "n1", data: { text: "ciao" }, deleted: false, pos: 3 }, { kind: "note", id: "n2", data: { text: "vecchia" }, deleted: true, pos: 4 }];
    __cfg.tables.stock_movements = () => ({ data: [{ id: "m1", stock_id: "s1", kind: "carico", delta: 5, qty_after: 5, created_at: "2026-11-01" }], error: null });
    __cfg.tables.members = () => ({ data: [{ display_name: "Admin", role: "admin", created_at: "2026-11-01" }], error: null });
    __cfg.tables.tenants = () => ({ data: { name: "Panificio Rossi", settings: { operators: ["Mario"] } }, error: null });
    const records = Array.from({ length: 1003 }, (_, i) => rec(i + 1, "u" + i));
    __cfg.tables.lab_items = () => ({ data: items, error: null });
    __cfg.tables.haccp_records = (calls) => { const r = calls.find((c) => c[0] === "range")[1]; return { data: records.slice(r[0], r[1] + 1), error: null }; };
    const out = await exp.exportAllData("T", "Panificio Rossi");
    assert.strictEqual(out.laboratorio, "Panificio Rossi"); assert.strictEqual(out.ricette[0].id, "r1"); assert.strictEqual(out.magazzino[0].qty, 5);
    assert.strictEqual(out.note.length, 1); assert.strictEqual(out.lotti.length, 0); assert.strictEqual(out.registri_haccp.length, 1003);
    assert.strictEqual(out.movimenti_magazzino.length, 1); assert.strictEqual(out.movimenti_magazzino[0].kind, "carico");
    assert.strictEqual(out.elementi_eliminati.length, 1); assert.strictEqual(out.elementi_eliminati[0].tipo, "note"); assert.strictEqual(out.membri[0].role, "admin"); assert.deepStrictEqual(out.impostazioni.operators, ["Mario"]);
  });
  await t("esportazione: un errore del server diventa un messaggio, non un'esportazione vuota", async () => {
    __cfg.tables.lab_items = () => ({ data: null, error: { message: "permesso negato" } });
    await assert.rejects(() => exp.exportAllData("T", "X"), /permesso negato/);
  });
  console.log(`\n${pass} superati, ${fail} falliti`); process.exit(fail ? 1 : 0);
})();
