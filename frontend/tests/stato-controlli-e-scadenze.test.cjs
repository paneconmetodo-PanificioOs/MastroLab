const assert = require("assert");
const hs = require(__dirname + "/.build/src/utils/haccp-status.js");
const st = require(__dirname + "/.build/src/utils/stock.js");
let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  ok  ", name); } catch (e) { fail++; console.log("  FAIL", name, "\n       ", e.message.split("\n")[0]); } };
const now = new Date("2026-11-30T12:00:00Z").getTime();
const log = (area, value, hoursAgo, extra = {}) => ({ id: area + hoursAgo, area, value, min: 0, max: 5, at: new Date(now - hoursAgo * 3600000).toISOString(), operator: "M", ...extra });
console.log("Stato dei controlli HACCP");
t("senza nessun controllo registrato la cella NON risulta conforme", () => {
  const r = hs.areaStatuses([{ area: "Cella 1", min: 0, max: 5 }], [], now); assert.strictEqual(r[0].state, "missing");
  assert.ok(hs.summarizeAreas(r).text.includes("Cella 1")); assert.ok(!hs.summarizeAreas(r).text.includes("nelle soglie"));
});
t("nessuna cella impostata: lo dice, non dichiara conformità", () => {
  assert.ok(hs.summarizeAreas(hs.areaStatuses([], [], now)).text.includes("Nessuna cella impostata"));
});
t("controllo di due mesi fa regolare ma frequenza impostata: risulta da registrare", () => {
  const r = hs.areaStatuses([{ area: "Cella 1", min: 0, max: 5, everyHours: 12 }], [log("Cella 1", 3, 24 * 60)], now); assert.strictEqual(r[0].state, "late");
});
t("senza frequenza impostata l'età non viene valutata", () => {
  assert.strictEqual(hs.areaStatuses([{ area: "Cella 1", min: 0, max: 5 }], [log("Cella 1", 3, 24 * 60)], now)[0].state, "ok");
});
t("valore fuori soglia: allarme; controllo recente e nelle soglie: ok", () => {
  assert.strictEqual(hs.areaStatuses([{ area: "A", min: 0, max: 5 }], [log("A", 9, 1)], now)[0].state, "alarm");
  assert.strictEqual(hs.areaStatuses([{ area: "A", min: 0, max: 5, everyHours: 12 }], [log("A", 3, 1)], now)[0].state, "ok");
});
t("si usano le soglie ATTUALI della cella, non quelle salvate nella vecchia lettura", () => {
  assert.strictEqual(hs.areaStatuses([{ area: "A", min: 0, max: 4 }], [log("A", 4.5, 1, { max: 99 })], now)[0].state, "alarm");
});
t("conta l'ultima lettura per cella", () => {
  assert.strictEqual(hs.areaStatuses([{ area: "A", min: 0, max: 5 }], [log("A", 9, 5), log("A", 3, 1)], now)[0].state, "ok");
});
console.log("Scadenze");
t("scaduto, in scadenza entro 7 giorni, regolare, illeggibile", () => {
  assert.strictEqual(st.expiryState("01/11/2026", now), "expired"); assert.strictEqual(st.expiryState("05/12/2026", now), "soon");
  assert.strictEqual(st.expiryState("30/03/2027", now), "ok"); assert.strictEqual(st.expiryState("boh", now), "unknown");
});
console.log(`\n${pass} superati, ${fail} falliti`); process.exit(fail ? 1 : 0);
