const assert = require("assert");
const { buildTodo } = require(__dirname + "/.build/src/utils/todo.js");
const { areaStatuses } = require(__dirname + "/.build/src/utils/haccp-status.js");
let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  ok  ", name); } catch (e) { fail++; console.log("  FAIL", name, "\n       ", e.message.split("\n")[0]); } };

const NOW = new Date("2026-12-02T10:00:00.000Z").getTime();
const hoursAgo = (h) => new Date(NOW - h * 3600000).toISOString();
const areas = [{ area: "Cella 1", min: 0, max: 5, everyHours: 6 }, { area: "Cella 2", min: 0, max: 5, everyHours: 6 }, { area: "Freezer", min: -25, max: -18, everyHours: 12 }];
const log = (area, value, h, extra = {}) => ({ id: `${area}-${h}`, area, value, min: 0, max: 5, at: hoursAgo(h), operator: "Mario", recordId: "r", ...extra });
const todo = (o = {}) => buildTodo({ areas: areaStatuses(areas, o.logs ?? [], NOW), batches: o.batches ?? [], stock: o.stock ?? [], now: NOW });
const stock = (extra) => ({ id: "s1", name: "Farina tipo 0", qty: 50, unit: "kg", min: 10, lot: "F0-2611", expiry: "30/06/2027", ...extra });

console.log("Controlli");
t("ogni voce di temperatura porta la cella indicata (il modulo si apre su quella)", () => {
  const items = todo({ logs: [log("Cella 1", 3, 8), log("Freezer", -20, 1)] });
  const late = items.find((i) => i.id === "late-Cella 1"), missing = items.find((i) => i.id === "missing-Cella 2");
  assert.strictEqual(late.area, "Cella 1"); assert.strictEqual(missing.area, "Cella 2");
  const repeat = todo({ logs: [log("Cella 1", 9, 1, { actions: [{ text: "x", operator: "M", at: hoursAgo(0.5) }] }), log("Cella 2", 3, 1), log("Freezer", -20, 1)] })[0];
  assert.strictEqual(repeat.area, "Cella 1");
});
t("controllo fuori soglia senza azione: voce urgente, la prima, verso i registri", () => {
  const items = todo({ logs: [log("Cella 1", 9, 1), log("Cella 2", 3, 1), log("Freezer", -20, 1)] });
  assert.strictEqual(items.length, 1); assert.ok(items[0].urgent); assert.ok(items[0].text.startsWith("Azione correttiva da registrare: Cella 1")); assert.strictEqual(items[0].target, "haccp");
});
t("con l'azione registrata resta solo «ripetere il controllo», non urgente", () => {
  const items = todo({ logs: [log("Cella 1", 9, 1, { actions: [{ text: "Ripetuto il controllo", operator: "M", at: hoursAgo(0.5) }] }), log("Cella 2", 3, 1), log("Freezer", -20, 1)] });
  assert.strictEqual(items.length, 1); assert.ok(items[0].text.startsWith("Ripetere il controllo: Cella 1")); assert.strictEqual(items[0].urgent, false); assert.strictEqual(items[0].target, "temp");
});
t("controllo in ritardo (urgente) e cella mai controllata", () => {
  const items = todo({ logs: [log("Cella 1", 3, 8), log("Freezer", -20, 1)] });
  const late = items.find((i) => i.id === "late-Cella 1"), missing = items.find((i) => i.id === "missing-Cella 2");
  assert.ok(late.urgent && late.text.includes("8 h fa")); assert.ok(missing && !missing.urgent);
});
t("tutto in regola: nessuna voce", () => { assert.strictEqual(todo({ logs: [log("Cella 1", 3, 1), log("Cella 2", 3, 1), log("Freezer", -20, 1)] }).length, 0); });
console.log("Produzione");
const batch = (extra) => ({ id: "b1", product: "Pane Campagna", quantity: "30 kg", stage: "In Puntata", ...extra });
const ok3 = [log("Cella 1", 3, 1), log("Cella 2", 3, 1), log("Freezer", -20, 1)];
t("fase terminata: urgente; entro 10 minuti: non urgente; più lontana: nessuna voce", () => {
  const ended = todo({ logs: ok3, batches: [batch({ timerEndsAt: new Date(NOW - 5 * 60000).toISOString() })] })[0];
  const soon = todo({ logs: ok3, batches: [batch({ timerEndsAt: new Date(NOW + 7 * 60000).toISOString() })] })[0];
  const far = todo({ logs: ok3, batches: [batch({ timerEndsAt: new Date(NOW + 60 * 60000).toISOString() })] });
  assert.ok(ended.urgent && ended.text.includes("terminata da 5 min")); assert.ok(!soon.urgent && soon.text.includes("tra 7 min")); assert.strictEqual(far.length, 0);
});
t("lotto sfornato non chiuso: da chiudere; chiuso o con timer vecchio dopo lo sfornato: nulla", () => {
  assert.ok(todo({ logs: ok3, batches: [batch({ stage: "Sfornato" })] })[0].text.startsWith("Chiudi il lotto"));
  assert.strictEqual(todo({ logs: ok3, batches: [batch({ stage: "Sfornato", closedAt: hoursAgo(1), timerEndsAt: hoursAgo(5) })] }).length, 0);
});
console.log("Magazzino");
t("scaduto (urgente), in scadenza, sotto scorta minima; quantità zero ignorata", () => {
  const items = todo({ logs: ok3, stock: [stock({ id: "a", expiry: "01/12/2026" }), stock({ id: "b", expiry: "05/12/2026" }), stock({ id: "c", qty: 3 }), stock({ id: "d", qty: 0, expiry: "01/01/2020" })] });
  assert.ok(items.find((i) => i.id === "exp-a").urgent); assert.ok(items.find((i) => i.id === "soon-b")); assert.ok(items.find((i) => i.id === "low-c"));
  assert.ok(!items.some((i) => i.id.endsWith("-d")));
});
console.log("Ordine");
t("le voci urgenti vengono prima delle altre", () => {
  const items = todo({ logs: [log("Cella 1", 3, 1), log("Cella 2", 3, 1), log("Freezer", -20, 1)], batches: [batch({ stage: "Sfornato" }), batch({ id: "b2", timerEndsAt: new Date(NOW - 60000).toISOString() })], stock: [stock({ id: "c", qty: 3 })] });
  const urgentIndexes = items.map((i, n) => (i.urgent ? n : -1)).filter((n) => n >= 0);
  assert.deepStrictEqual(urgentIndexes, [0]); assert.strictEqual(items.length, 3);
});
console.log(`\n${pass} superati, ${fail} falliti`); process.exit(fail ? 1 : 0);
