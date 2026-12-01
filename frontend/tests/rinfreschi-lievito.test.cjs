const assert = require("assert");
const { starterSchedule, starterTodo, parseEveryDays, planLabel } = require(__dirname + "/.build/src/utils/starter-schedule.js");
const { buildTodo } = require(__dirname + "/.build/src/utils/todo.js");
let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  ok  ", name); } catch (e) { fail++; console.log("  FAIL", name, "\n       ", e.message.split("\n")[0]); } };

const NOW = new Date("2026-12-02T10:00:00.000Z").getTime();
const hoursAgo = (h) => new Date(NOW - h * 3600000).toISOString();
const recipe = (id, name, type, everyDays) => ({ id, name, category: "Lievito madre", yield: "—", hydration: 100, loss: 0, ingredients: [], method: "—", accent: "success", starter: { type, everyDays } });
const feed = (starter, h) => ({ id: `f-${starter}-${h}`, at: hoursAgo(h), starter, ratio: "1:2:2", ambientTemp: 22, notes: "ok", operator: "Mario" });
const pane = { id: "pane", name: "Pane Campagna", category: "Pane quotidiano", yield: "—", hydration: 70, loss: 12, ingredients: [], method: "—", accent: "brand" };

console.log("Frequenza");
t("giornaliero, alterni, settimanale e personalizzato", () => {
  assert.strictEqual(planLabel(1), "ogni giorno"); assert.strictEqual(planLabel(2), "a giorni alterni"); assert.strictEqual(planLabel(7), "ogni settimana"); assert.strictEqual(planLabel(3), "ogni 3 giorni");
});
t("giorni personalizzati: solo interi da 1 a 60", () => {
  assert.strictEqual(parseEveryDays("3"), 3); assert.strictEqual(parseEveryDays(" 14 "), 14); assert.strictEqual(parseEveryDays("0"), null); assert.strictEqual(parseEveryDays("61"), null); assert.strictEqual(parseEveryDays("1,5"), null); assert.strictEqual(parseEveryDays(""), null); assert.strictEqual(parseEveryDays("abc"), null);
});
console.log("Scadenze");
t("rinfresco di ieri sera, ricetta giornaliera: in orario fino a oggi sera", () => {
  const [item] = starterSchedule({ recipes: [recipe("l", "Licoli 100%", "Licoli", 1)], feedings: [feed("Licoli", 14)] }, NOW);
  assert.strictEqual(item.state, "ok"); assert.strictEqual(new Date(item.dueAt).toISOString(), new Date(NOW + 10 * 3600000).toISOString());
});
t("rinfresco di 30 ore fa, ricetta giornaliera: scaduto da 6 ore, non urgente", () => {
  const [todo] = starterTodo({ recipes: [recipe("l", "Licoli 100%", "Licoli", 1)], feedings: [feed("Licoli", 30)] }, NOW);
  assert.ok(todo.text.includes("Rinfresco da fare: Licoli 100%") && todo.text.includes("in ritardo di 6 h")); assert.strictEqual(todo.urgent, false); assert.strictEqual(todo.target, "feeding-licoli");
});
t("ritardo di 12 ore o più: urgente", () => {
  const [todo] = starterTodo({ recipes: [recipe("m", "Pasta Madre", "Pasta Madre", 1)], feedings: [feed("Pasta Madre", 40)] }, NOW);
  assert.strictEqual(todo.urgent, true); assert.strictEqual(todo.target, "feeding-madre");
});
t("giorni alterni: 30 ore fa è ancora in orario; 50 ore fa è scaduto", () => {
  assert.strictEqual(starterTodo({ recipes: [recipe("l", "Licoli", "Licoli", 2)], feedings: [feed("Licoli", 30)] }, NOW).length, 0);
  assert.strictEqual(starterTodo({ recipes: [recipe("l", "Licoli", "Licoli", 2)], feedings: [feed("Licoli", 50)] }, NOW).length, 1);
});
t("settimanale personalizzato a 3 giorni: scade dopo 72 ore", () => {
  assert.strictEqual(starterTodo({ recipes: [recipe("l", "Licoli", "Licoli", 3)], feedings: [feed("Licoli", 71)] }, NOW).length, 0);
  assert.strictEqual(starterTodo({ recipes: [recipe("l", "Licoli", "Licoli", 3)], feedings: [feed("Licoli", 73)] }, NOW).length, 1);
});
t("mai registrato: voce non urgente", () => {
  const [todo] = starterTodo({ recipes: [recipe("l", "Licoli", "Licoli", 1)], feedings: [] }, NOW);
  assert.ok(todo.text.startsWith("Rinfresco da registrare: Licoli")); assert.strictEqual(todo.urgent, false);
});
t("conta l'ultimo rinfresco del proprio tipo, non quello dell'altro lievito", () => {
  const items = starterSchedule({ recipes: [recipe("l", "Licoli", "Licoli", 1)], feedings: [feed("Pasta Madre", 1), feed("Licoli", 30)] }, NOW);
  assert.strictEqual(items[0].state, "due");
});
t("le ricette senza piano (pane) non generano voci", () => {
  assert.strictEqual(starterTodo({ recipes: [pane], feedings: [] }, NOW).length, 0);
});
console.log("Da fare adesso");
t("buildTodo include i rinfreschi, in ordine di urgenza", () => {
  const items = buildTodo({ areas: [], batches: [], stock: [], recipes: [recipe("l", "Licoli", "Licoli", 1), recipe("m", "Pasta Madre", "Pasta Madre", 1)], feedings: [feed("Licoli", 30), feed("Pasta Madre", 40)], now: NOW });
  assert.strictEqual(items.length, 2); assert.strictEqual(items[0].urgent, true); assert.ok(items[0].text.includes("Pasta Madre"));
});
t("buildTodo senza ricette né rinfreschi resta come prima", () => {
  assert.strictEqual(buildTodo({ areas: [], batches: [], stock: [], now: NOW }).length, 0);
});

console.log(`\n${pass} superati, ${fail} falliti`);
process.exit(fail ? 1 : 0);
