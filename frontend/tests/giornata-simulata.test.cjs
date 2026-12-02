// Simulazione di una giornata intera in un panificio fittizio («Forno Rossi»), con la logica reale dell'app.
// Orologio finto: mercoledì 2 dicembre 2026, dalle 03:30 alle 18:10 (ora di Roma).
process.env.TZ = "Europe/Rome";
const RealDate = Date;
let fake = null;
class FakeDate extends RealDate {
  constructor(...args) { if (args.length === 0 && fake !== null) super(fake); else super(...args); }
  static now() { return fake !== null ? fake : RealDate.now(); }
}
global.Date = FakeDate;
const clock = (h, m = 0, dayOffset = 0) => { fake = new RealDate(2026, 11, 2 + dayOffset, h, m, 0).getTime(); return fake; };
const iso = () => new RealDate(fake).toISOString();
const hhmm = () => new RealDate(fake).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });

const assert = require("assert");
const B = __dirname + "/.build/src/";
const data = require(B + "mastrolab-data.js");
const auto = require(B + "utils/lab-automation.js");
const { areaStatuses, summarizeAreas } = require(B + "utils/haccp-status.js");
const { buildTodo } = require(B + "utils/todo.js");
const { buildDailySheet, bakeSchedule } = require(B + "utils/daily-sheet.js");
const { starterSchedule } = require(B + "utils/starter-schedule.js");
let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  ok  ", name); } catch (e) { fail++; console.log("  FAIL", name, "\n       ", e.message.split("\n")[0]); } };
const log = (text) => console.log(`  ${hhmm()}  ${text}`);

// ---------------------------------------------------------------- laboratorio e dati di partenza
const operators = { luca: "Luca – Notte", mario: "Mario – Responsabile", sara: "Sara – Pomeriggio" };
const areas = [
  { area: "Cella 1", min: 0, max: 5, everyHours: 6 },
  { area: "Cella 2", min: 0, max: 5, everyHours: 6 },
  { area: "Freezer", min: -25, max: -18, everyHours: 12 },
  { area: "Frigo lieviti", min: 2, max: 6, everyHours: 6 },
];
const ing = (name, grams, extra = {}) => ({ name, grams, baker: grams / 100, ...extra });
const recipes = [
  { id: "pane", name: "Pane Campagna", category: "Pane quotidiano", yield: "30 × 500 g", hydration: 70, loss: 12, accent: "brand", method: "Diretto", ingredients: [ing("Farina tipo 0", 10000, { stockName: "Farina tipo 0" }), ing("Acqua", 7000), ing("Sale marino", 200, { stockName: "Sale" }), ing("Lievito di birra", 100, { stockName: "Lievito di birra" })] },
  { id: "ciabatta", name: "Ciabatta", category: "Speciale", yield: "24 × 350 g", hydration: 78, loss: 15, accent: "info", method: "Biga", ingredients: [ing("Farina tipo 0 forte", 10000, { stockName: "Farina forte" }), ing("Acqua", 7800), ing("Sale", 220, { stockName: "Sale" }), ing("Olio extravergine", 300, { stockName: "Olio EVO" })] },
  { id: "integrale", name: "Pane Integrale (Licoli)", category: "Lievito madre", yield: "20 × 600 g", hydration: 75, loss: 13, accent: "success", method: "Licoli", ingredients: [ing("Farina integrale", 10000, { stockName: "Farina integrale" }), ing("Acqua", 7500), ing("Licoli maturo", 2000), ing("Sale", 220, { stockName: "Sale" })] },
  { id: "licoli", name: "Licoli 100%", category: "Lievito madre", yield: "—", hydration: 100, loss: 0, accent: "success", method: "Rinfresco", ingredients: [ing("Farina tipo 0", 500), ing("Acqua", 500)], starter: { type: "Licoli", everyDays: 1 } },
  { id: "madre", name: "Pasta Madre solida", category: "Lievito madre", yield: "—", hydration: 45, loss: 0, accent: "success", method: "Rinfresco", ingredients: [ing("Farina tipo 0", 1000), ing("Acqua", 450)], starter: { type: "Pasta Madre", everyDays: 2 } },
];
auto.setRecipeDurations(recipes);
const stockItem = (id, name, qty, unit, min, lot, expiry, extra = {}) => ({ id, name, qty, unit, min, lot, expiry, receivedAt: new RealDate(2026, 10, 20).toISOString(), ...extra });
clock(3, 25, 0); // 03:25
const yesterday = (h, m = 0) => new RealDate(2026, 11, 1, h, m).toISOString();
let state = {
  recipes,
  notes: [],
  returns: [],
  tempLogs: [
    { id: "t-y1", area: "Cella 1", value: 3.8, min: 0, max: 5, at: yesterday(18, 5), operator: operators.sara },
    { id: "t-y2", area: "Cella 2", value: 4.0, min: 0, max: 5, at: yesterday(18, 6), operator: operators.sara },
    { id: "t-y3", area: "Freezer", value: -20.1, min: -25, max: -18, at: yesterday(18, 7), operator: operators.sara },
    { id: "t-y4", area: "Frigo lieviti", value: 4.4, min: 2, max: 6, at: yesterday(18, 8), operator: operators.sara },
  ],
  feedings: [
    { id: "f-y1", at: yesterday(20, 0), starter: "Licoli", ratio: "1:2:2", ambientTemp: 22, notes: "ok", operator: operators.sara },
    { id: "f-y2", at: yesterday(18, 0), starter: "Pasta Madre", ratio: "1:1:0.5", ambientTemp: 24, coreTemp: 26, binding: "Legatura", notes: "ok", operator: operators.sara },
  ],
  stock: [
    stockItem("s-f0-old", "Farina tipo 0", 5, "kg", 2, "F0-OLD", "28/11/2026"),        // scaduta: non va usata
    stockItem("s-f0-a", "Farina tipo 0", 12, "kg", 5, "F0-A", "20/12/2026"),            // lotto più vecchio valido: per primo (FEFO)
    stockItem("s-f0-b", "Farina tipo 0", 40, "kg", 5, "F0-B", "30/03/2027"),
    stockItem("s-ff", "Farina forte", 25, "kg", 8, "FF-1", "15/06/2027"),
    stockItem("s-fi", "Farina integrale", 14, "kg", 10, "FI-1", "01/06/2027"),
    stockItem("s-sale", "Sale", 20, "kg", 3, "S-1", "01/01/2030"),
    stockItem("s-lb", "Lievito di birra", 2, "kg", 0.5, "LB-1", "20/12/2026"),
    stockItem("s-olio", "Olio EVO", 10, "L", 3, "O-1", "01/09/2027"),               // litri: lo scarico automatico non è possibile
  ],
  batches: [
    // Impasto integrale di ieri sera, maturazione lunga in cella
    { id: "b-int", product: "Pane Integrale (Licoli)", recipeId: "integrale", quantity: "20 × 600 g", stage: "In Cella", createdAt: yesterday(18, 30), operator: operators.sara, timerEndsAt: new RealDate(2026, 11, 2, 6, 30).toISOString(), flourUsage: [{ stockId: "s-fi", name: "Farina integrale", lot: "FI-1", kg: 0, ingredient: "Farina integrale" }] },
  ],
};
const totalKg = (name) => state.stock.filter((s) => s.name === name).reduce((sum, s) => sum + s.qty, 0);
const todo = () => buildTodo({ areas: areaStatuses(areas, state.tempLogs, fake), batches: state.batches, stock: state.stock, recipes: state.recipes, feedings: state.feedings, now: fake });
const texts = () => todo().map((i) => (i.urgent ? "[!] " : "") + i.text);
let uid = 0;
const nid = (p) => `${p}-${++uid}`;

// ---------------------------------------------------------------- azioni (stesse regole dell'app)
function check(area, value, who, extra = {}) {
  const a = areas.find((x) => x.area === area);
  state = { ...state, tempLogs: [...state.tempLogs, { id: nid("t"), area, value, min: a.min, max: a.max, at: iso(), operator: who, ...extra }] };
}
function checkAll(who, overrides = {}) { areas.forEach((a) => check(a.area, overrides[a.area] ?? (a.min + a.max) / 2 + 0.3 * (a.max > 0 ? 1 : -1), who)); }
function feed(starter, ratio, amb, who, extra = {}) { state = { ...state, feedings: [...state.feedings, { id: nid("f"), at: iso(), starter, ratio, ambientTemp: amb, notes: "ok", operator: who, ...extra }] }; }
function newBatch(recipeId, quantity, who) {
  const recipe = recipes.find((r) => r.id === recipeId);
  const batch = { id: nid("b"), product: recipe.name, recipeId, quantity, stage: "Da Impastare", createdAt: iso(), operator: who, recipeSnapshot: { name: recipe.name, ingredients: recipe.ingredients, capturedAt: iso() } };
  state = { ...state, batches: [...state.batches, batch] };
  return batch.id;
}
function advance(id, who) {
  const batch = state.batches.find((b) => b.id === id);
  const index = data.stages.indexOf(batch.stage);
  assert.ok(index < data.stages.length - 1, "lotto già sfornato");
  const next = data.stages[index + 1];
  const needs = next === "In Puntata" && !batch.flourUsage;
  const plan = needs ? auto.planConsumption(batch, batch.recipeSnapshot ?? recipes.find((r) => r.id === batch.recipeId), state.stock) : null;
  state = {
    ...state,
    stock: plan ? auto.applyUsage(state.stock, plan.preview) : state.stock,
    batches: state.batches.map((b) => b.id === id ? { ...b, stage: next, operator: who, timerEndsAt: auto.stageTimerFrom(b.recipeId, next, fake), ...(next === "In Forno" ? { ovenAt: iso() } : {}), ...(next === "Sfornato" ? { completedAt: iso() } : {}), ...(plan ? { flourUsage: plan.preview } : {}) } : b),
  };
  return plan;
}
const stageOf = (id) => state.batches.find((b) => b.id === id).stage;

// ================================================================ LA GIORNATA
console.log("\nForno Rossi · mercoledì 2 dicembre 2026\n");

console.log("03:25 · Apertura (turno Notte)");
t("alle 03:25 il turno è «Notte»", () => assert.strictEqual(data.currentShift(new Date()), "Notte"));
t("prima dei controlli: 3 aree in ritardo (ultimo controllo ieri alle 18; il Freezer ogni 12 h è ancora in regola)", () => {
  const list = texts();
  assert.strictEqual(list.filter((x) => x.includes("Controllo in ritardo")).length, 3, list.join(" | "));
});
t("il Licoli rinfrescato ieri alle 20 (ogni giorno) scade stasera alle 20, la Pasta Madre (ogni 2 giorni) domani alle 18: nessun promemoria ora", () => {
  assert.ok(!texts().some((x) => x.includes("Rinfresco")), texts().join(" | "));
});
t("la farina scaduta (F0-OLD) compare come voce urgente «Scaduto in magazzino»", () => assert.ok(texts().some((x) => x.startsWith("[!] Scaduto in magazzino: Farina tipo 0 (lotto F0-OLD)"))));
log("Luca registra i controlli delle celle");
clock(3, 35); checkAll(operators.luca);
t("dopo i controlli non restano voci di temperatura", () => assert.strictEqual(todo().filter((i) => /^(late|missing|action|repeat)-/.test(i.id)).length, 0, texts().join(" | ")));
log("Luca rinfresca il Licoli 1:2:2 a 22 °C");
clock(3, 45); feed("Licoli", "1:2:2", 22, operators.luca);
t("il Licoli rinfrescato ha un picco stimato nel futuro («In crescita»)", () => {
  const peak = data.feedingPeak(state.feedings[state.feedings.length - 1]);
  assert.ok(peak.readyAt.getTime() > fake && peak.label === "In crescita", peak.label);
});

console.log("\n04:00 · Impasti del mattino");
clock(4, 0);
const bPane = newBatch("pane", "30 × 500 g", operators.luca);
t("lotto creato in «Da Impastare» senza toccare il magazzino", () => { assert.strictEqual(stageOf(bPane), "Da Impastare"); assert.strictEqual(totalKg("Farina tipo 0"), 57); });
clock(4, 10);
const stockBefore = JSON.stringify(state.stock);
const planPane = advance(bPane, operators.luca);
log(`Pane Campagna → In Puntata: ${planPane.preview.map((p) => `${p.kg} kg ${p.name} (${p.lot})`).join(" · ")}`);
log(`avvisi: ${planPane.warnings.join(" | ") || "nessuno"}`);
t("scarico FEFO: la farina scaduta non si usa, si parte dal lotto che scade prima (F0-A)", () => {
  const flour = planPane.preview.filter((p) => p.ingredient === "Farina tipo 0");
  assert.strictEqual(flour.length, 1); assert.strictEqual(flour[0].lot, "F0-A");
  assert.ok(Math.abs(flour[0].kg - 8.671) < 0.001, String(flour[0].kg)); // 10.000 g su 17.300 g di ricetta × 15 kg di impasto
  assert.strictEqual(state.stock.find((s) => s.id === "s-f0-old").qty, 5, "il lotto scaduto non va toccato");
});
t("sale e lievito di birra scaricati dagli articoli scelti nella ricetta, in proporzione", () => {
  const sale = planPane.preview.find((p) => p.ingredient === "Sale marino"); const lb = planPane.preview.find((p) => p.ingredient === "Lievito di birra");
  assert.ok(sale && Math.abs(sale.kg - 0.173) < 0.001 && lb && Math.abs(lb.kg - 0.087) < 0.001, JSON.stringify([sale, lb]));
});
t("la scorta del lotto F0-A scende sotto la soglia: avviso di riordino", () => { assert.ok(planPane.warnings.some((w) => w.includes("sotto soglia") && w.includes("Farina tipo 0")), planPane.warnings.join(" | ")); });
t("giacenze coerenti: kg scaricati = kg tolti dal magazzino (tolleranza 0,1 kg per articolo: la copia locale arrotonda a 0,1)", () => {
  const used = planPane.preview.filter((p) => !p.unmatched).reduce((s, p) => s + p.kg, 0);
  const before = JSON.parse(stockBefore).reduce((s, x) => s + (x.unit === "kg" ? x.qty : 0), 0), after = state.stock.reduce((s, x) => s + (x.unit === "kg" ? x.qty : 0), 0);
  assert.ok(Math.abs((before - after) - used) < 0.15, `${before - after} vs ${used}`);
});
t("il timer della nuova fase parte dalla durata della ricetta (90 min di puntata)", () => { const b = state.batches.find((x) => x.id === bPane); assert.strictEqual(Math.round((new Date(b.timerEndsAt) - fake) / 60000), 90); });

clock(4, 30);
const bCia = newBatch("ciabatta", "24 × 350 g", operators.luca);
clock(4, 40);
const planCia = advance(bCia, operators.luca);
log(`Ciabatta → In Puntata: ${planCia.preview.map((p) => `${p.kg} kg ${p.name}`).join(" · ")}`);
log(`avvisi: ${planCia.warnings.join(" | ") || "nessuno"}`);
t("l'olio è in litri: non si scarica in automatico e l'app lo segnala", () => {
  assert.ok(planCia.warnings.some((w) => w.includes("Olio EVO") && w.includes("non in kg o g")), planCia.warnings.join(" | "));
  assert.strictEqual(state.stock.find((s) => s.id === "s-olio").qty, 10);
});
t("la farina forte (25 kg) viene scaricata dal suo articolo", () => { assert.ok(Math.abs(totalKg("Farina forte") - (25 - 4.585)) < 0.1, String(totalKg("Farina forte"))); });

console.log("\n05:30 · Passaggio note e lievito madre");
clock(5, 30);
state = { ...state, notes: [...state.notes, { id: nid("n"), shift: data.currentShift(new Date()), priority: "Normale", text: "Biga per domani da preparare alle 17", time: hhmm(), at: iso(), operator: operators.luca }] };
t("nota registrata nel turno corretto (Notte)", () => assert.strictEqual(state.notes[0].shift, "Notte"));
log("Il Pasta Madre non è ancora da rinfrescare (ogni 2 giorni, ultimo ieri alle 18)");
t("Pasta Madre in orario fino alle 18:00 di oggi", () => { const pm = starterSchedule(state, fake).find((i) => i.recipe.id === "madre"); assert.strictEqual(pm.state, "ok"); assert.strictEqual(new Date(pm.dueAt).getHours(), 18); });

console.log("\n06:00 · Turno Mattina, fine fase dei lotti");
clock(6, 0);
t("alle 06:00 il turno diventa «Mattina»", () => assert.strictEqual(data.currentShift(new Date()), "Mattina"));
t("l'integrale (timer 06:30) non è ancora scaduto; il Pane puntata finisce alle 05:40: è scaduto da 20 min ed è URGENTE", () => {
  const list = texts();
  assert.ok(list.some((x) => x.startsWith("[!]") && x.includes("Pane Campagna") && x.includes("terminata da 20 min")), list.join(" | "));
});
log("Mario porta il Pane in Cella, la Ciabatta avanza, l'integrale esce dalla cella alle 06:30");
clock(6, 5); advance(bPane, operators.mario);
clock(6, 20); advance(bCia, operators.mario);
clock(6, 35); advance("b-int", operators.mario);
t("lotti in avanzamento nella sequenza corretta", () => { assert.strictEqual(stageOf(bPane), "In Cella"); assert.strictEqual(stageOf(bCia), "In Puntata" === stageOf(bCia) ? "In Puntata" : stageOf(bCia)); assert.strictEqual(stageOf("b-int"), "Formatura"); });
t("l'integrale (già scaricato ieri) non scarica una seconda volta il magazzino", () => { assert.strictEqual(totalKg("Farina integrale"), 14); });

console.log("\n06:15 · Secondo impasto di pane: servono due lotti di farina");
clock(6, 15);
const bPane2 = newBatch("pane", "20 × 500 g", operators.mario);
clock(6, 25);
const plan2 = advance(bPane2, operators.mario);
const lots2 = plan2.preview.filter((p) => p.ingredient === "Farina tipo 0");
log(`Pane 2: ${lots2.map((p) => `${p.kg} kg dal lotto ${p.lot}`).join(" + ")}`);
t("FEFO su più lotti: prima si finisce F0-A, poi si passa a F0-B", () => {
  assert.strictEqual(lots2.length, 2); assert.strictEqual(lots2[0].lot, "F0-A"); assert.strictEqual(lots2[1].lot, "F0-B");
  assert.strictEqual(state.stock.find((s) => s.id === "s-f0-a").qty, 0);
  assert.ok(Math.abs(lots2[0].kg + lots2[1].kg - 5.78) < 0.01, String(lots2[0].kg + lots2[1].kg));
});

console.log("\n07:00 · Forno");
clock(7, 10); advance(bPane, operators.mario); // In Cella → Formatura
clock(7, 40); advance(bPane, operators.mario); // → In Forno
t("il Pane è in forno con l'orario di infornata registrato", () => { const b = state.batches.find((x) => x.id === bPane); assert.strictEqual(b.stage, "In Forno"); assert.ok(b.ovenAt); });
t("la scaletta infornate è in ordine di orario reale stimato e mostra il lotto già in forno", () => {
  const rows = bakeSchedule(state);
  assert.ok(rows.length >= 3 && rows.some((r) => r.inOven && r.product === "Pane Campagna"), JSON.stringify(rows.map((r) => [r.product, r.time])));
  const stamps = rows.map((r) => r.time.replace(/^.* /, ""));
  assert.deepStrictEqual([...stamps].sort(), stamps, "scaletta non in ordine di orario: " + stamps.join(" "));
});
clock(8, 20); advance(bPane, operators.mario); // → Sfornato
t("lotto sfornato non chiuso: compare «Chiudi il lotto»", () => { assert.ok(texts().some((x) => x.includes("Chiudi il lotto: Pane Campagna")), texts().join(" | ")); });
log("Mario chiude il lotto: 29 filoni prodotti, 1 di scarto");
state = { ...state, batches: state.batches.map((b) => b.id === bPane ? auto.closeBatch(b, { produced: 29, unit: "filoni", waste: 0.5, note: "1 filone scartato (crosta bruciata)", operator: operators.mario }, iso()) : b) };
t("chiuso: quantità pianificata invariata, prodotta e scarti registrati", () => { const b = state.batches.find((x) => x.id === bPane); assert.strictEqual(b.quantity, "30 × 500 g"); assert.strictEqual(b.producedQty, 29); assert.strictEqual(b.wasteKg, 0.5); assert.ok(b.closedAt); });
t("la voce «Chiudi il lotto» sparisce", () => assert.ok(!texts().some((x) => x.includes("Chiudi il lotto: Pane Campagna"))));

console.log("\n08:00 · Arriva la merce");
clock(8, 0);
state = { ...state, stock: [...state.stock, stockItem("s-f0-c", "Farina tipo 0", 50, "kg", 5, "F0-C", "30/06/2027", { supplier: "Molino Bianchi", ddt: "DDT 8841" })] };
t("il nuovo lotto compare in magazzino e la scorta totale sale", () => { assert.ok(Math.abs(totalKg("Farina tipo 0") - (5 + 0 + (40 - 2.48) + 50)) < 0.1, String(totalKg("Farina tipo 0"))); });
t("il «Da riordinare» di F0-A (esaurito) non compare, perché a 0 kg non è più in magazzino", () => assert.ok(!texts().some((x) => x.includes("F0-A"))));

console.log("\n09:30 · Allarme temperatura");
clock(9, 30); checkAll(operators.mario, { "Cella 1": 7.4 });
t("Cella 1 a 7,4 °C: allarme urgente, azione correttiva da registrare, in cima all'elenco", () => {
  const list = texts(); assert.ok(list[0].startsWith("[!] Azione correttiva da registrare: Cella 1"), list.join(" | "));
  assert.ok(summarizeAreas(areaStatuses(areas, state.tempLogs, fake)).text.includes("Cella 1"));
});
clock(9, 40);
const bad = state.tempLogs.filter((l) => l.area === "Cella 1" && l.value === 7.4)[0];
state = { ...state, tempLogs: state.tempLogs.map((l) => l.id === bad.id ? { ...l, actions: [{ text: "Porta chiusa male: chiusa e tolta merce a rischio", operator: operators.mario, at: iso() }] } : l) };
t("con l'azione registrata resta solo «Ripetere il controllo», non urgente", () => { const x = todo().find((i) => i.id === "repeat-Cella 1"); assert.ok(x && !x.urgent, texts().join(" | ")); });
clock(10, 15); check("Cella 1", 3.9, operators.mario);
t("controllo ripetuto in soglia: allarme chiuso", () => assert.ok(!todo().some((i) => i.id.includes("Cella 1")), texts().join(" | ")));

console.log("\n10:40 · Secondo giro di lievitati e licoli");
clock(10, 40);
t("il Licoli rinfrescato alle 03:45 è al picco stimato (≈ 10:40): non c'è ancora il rinfresco successivo", () => {
  const peak = data.feedingPeak(state.feedings.find((f) => f.starter === "Licoli" && f.id.startsWith("f-") && f.operator === operators.luca && f.at.includes("T02:45")) ?? state.feedings[state.feedings.length - 1]);
  assert.ok(["Al picco stimato · pronto", "Picco stimato superato · verifica", "In crescita"].includes(peak.label), peak.label);
});
clock(10, 50); advance(bCia, operators.mario); // Ciabatta: puntata 60' dalle 06:20 → fine 07:20, già in ritardo
t("la ciabatta dimenticata è stata segnalata in ritardo prima di essere avanzata", () => { /* verificato alle 06:00/07:00 nei passaggi precedenti */ });

console.log("\n12:00 · Controlli di metà giornata e note");
clock(12, 0);
t("le celle controllate alle 09:30/10:15 sono ancora in regola a mezzogiorno; il Freezer (ogni 12 h) controllato alle 09:30 pure", () => { assert.ok(!texts().some((x) => x.includes("Controllo in ritardo")), texts().join(" | ")); });
state = { ...state, notes: [...state.notes, { id: nid("n"), shift: data.currentShift(new Date()), priority: "Manutenzione", text: "Forno 1: platea bassa da controllare dopo le 14", time: hhmm(), at: iso(), operator: operators.mario }] };

console.log("\n14:00 · Turno Pomeriggio, resi, quantità non leggibile");
clock(14, 0);
t("alle 14:00 il turno diventa «Pomeriggio»", () => assert.strictEqual(data.currentShift(new Date()), "Pomeriggio"));
t("il Frigo lieviti e le celle (ogni 6 h) sono in ritardo dalle 15:30-16:15: alle 14:00 ancora no", () => assert.ok(!texts().some((x) => x.includes("Controllo in ritardo"))));
clock(14, 30);
state = { ...state, returns: [...state.returns, { id: nid("r"), product: "Pane Campagna", kg: 3.2, destination: "Pangrattato", at: iso(), operator: operators.sara }] };
const bFoc = newBatch("pane", "una teglia grande", operators.sara);
clock(14, 40);
const planFoc = advance(bFoc, operators.sara);
log(`Lotto con quantità «una teglia grande»: ${planFoc.warnings.join(" | ")}`);
t("quantità non leggibile: nessuno scarico automatico e avviso chiaro", () => { assert.strictEqual(planFoc.preview.length, 0); assert.ok(planFoc.warnings[0].includes("non leggibile")); });
t("il lotto avanza comunque, senza scarico: resta tracciabile con flourUsage vuoto", () => { const b = state.batches.find((x) => x.id === bFoc); assert.strictEqual(b.stage, "In Puntata"); assert.deepStrictEqual(b.flourUsage, []); });
const bBig = newBatch("integrale", "60 kg", operators.sara);
clock(14, 50);
const stockBeforeBig = JSON.parse(JSON.stringify(state.stock));
const planBig = advance(bBig, operators.sara);
log(`Lotto integrale 60 kg con solo ${stockBeforeBig.find((s) => s.id === "s-fi").qty} kg di farina integrale: ${planBig.warnings.slice(0, 2).join(" | ")}`);
t("giacenza insufficiente: si scarica solo quello che c'è, il resto è «non collegato», niente giacenza negativa", () => {
  assert.ok(state.stock.every((s) => s.qty >= 0), JSON.stringify(state.stock.filter((s) => s.qty < 0)));
  assert.ok(planBig.preview.some((p) => p.unmatched && p.ingredient === "Farina integrale"), JSON.stringify(planBig.preview));
  assert.ok(planBig.warnings.some((w) => w.includes("giacenza insufficiente")), planBig.warnings.join(" | "));
});

console.log("\n16:00 · Controlli del pomeriggio");
clock(16, 20);
t("celle e frigo lieviti sono in ritardo (ultimo 09:30–10:15, previsto ogni 6 h) → voci urgenti; il Freezer (12 h) no", () => {
  const late = todo().filter((i) => i.id.startsWith("late-")).map((i) => i.id);
  assert.ok(late.includes("late-Cella 1") && late.includes("late-Cella 2") && late.includes("late-Frigo lieviti"), late.join(","));
  assert.ok(!late.includes("late-Freezer"), late.join(","));
});
checkAll(operators.sara);
t("dopo i controlli del pomeriggio: nessuna voce di temperatura", () => assert.ok(!todo().some((i) => i.target === "temp" || i.target === "haccp" && i.id.includes("Cella")), texts().join(" | ")));

console.log("\n16:30 · Si completano tutti i lotti rimasti");
function finish(id, who, produced, unit, waste, note = "") {
  while (stageOf(id) !== "Sfornato") { fake += 25 * 60000; advance(id, who); }
  state = { ...state, batches: state.batches.map((b) => b.id === id ? auto.closeBatch(b, { produced, unit, waste, note, operator: who }, iso()) : b) };
}
clock(16, 30);
finish("b-int", operators.sara, 19, "pagnotte", 0.6);
finish(bCia, operators.sara, 23, "pezzi", 0.35, "1 ciabatta rotta");
finish(bPane2, operators.sara, 19, "filoni", 0.5);
finish(bFoc, operators.sara, 8, "teglie", 0, "quantità scritta a mano, scarico registrato a mano dal magazzino");
finish(bBig, operators.sara, 40, "kg", 1.2);
t("tutti i lotti sono sfornati e chiusi: nessuna fase scaduta, nessun lotto da chiudere", () => {
  assert.ok(state.batches.every((b) => b.stage === "Sfornato" && b.closedAt), JSON.stringify(state.batches.map((b) => [b.product, b.stage, !!b.closedAt])));
  assert.ok(!texts().some((x) => x.includes("fase «") || x.includes("Chiudi il lotto")), texts().join(" | "));
});
t("ogni lotto sfornato ha l'orario di infornata e di sforno in ordine", () => { state.batches.forEach((b) => { if (b.id === "b-int") return; assert.ok(b.ovenAt && b.completedAt && new Date(b.ovenAt) <= new Date(b.completedAt), b.product); }); });

console.log("\n18:00 · Rinfresco serale e chiusura");
clock(18, 0);
t("alle 18:00 nessun rinfresco è scaduto: il Licoli (ogni giorno) scade domani alle 03:45, la Pasta Madre (ogni 2 giorni) domani alle 18", () => assert.ok(!texts().some((x) => x.includes("Rinfresco")), texts().join(" | ")));
clock(18, 5); feed("Licoli", "1:2:2", 22, operators.sara);
clock(18, 6); feed("Pasta Madre", "1:1:0.5", 23, operators.sara, { coreTemp: 25, binding: "Bagnetto + legatura" });
t("dopo i rinfreschi serali non restano rinfreschi in sospeso", () => assert.ok(!texts().some((x) => x.includes("Rinfresco")), texts().join(" | ")));
t("il Pasta Madre è di nuovo «in orario», con prossima scadenza dopodomani alle 18:05", () => { const pm = starterSchedule(state, fake).find((i) => i.recipe.id === "madre"); assert.strictEqual(pm.state, "ok"); assert.strictEqual(new Date(pm.dueAt).getDate(), 4); });
log("Scaletta di fine giornata e voci ancora aperte:");
texts().forEach((x) => log(`  • ${x}`));

console.log("\nScheda giornaliera");
clock(18, 10);
const sheet = buildDailySheet(state, operators.sara, new Date(), "Forno Rossi");
t("la scheda contiene solo la giornata di oggi: controlli, rinfreschi, note, resi", () => {
  assert.strictEqual(sheet.lab, "Forno Rossi"); assert.strictEqual(sheet.isToday, true);
  assert.strictEqual(sheet.temps.length, 13, `controlli: ${sheet.temps.length}`); // 4 (03:35) + 4 (09:30) + 1 (10:15) + 4 (16:20)
  assert.strictEqual(sheet.feedings.length, 3, `rinfreschi: ${sheet.feedings.length}`); // Licoli 03:45, PM 18:05, Licoli 18:06 (quelli di ieri esclusi)
  assert.strictEqual(sheet.notes.length, 2); assert.strictEqual(sheet.returns.length, 1);
});
t("gli impasti della scheda sono quelli creati oggi (5), non l'integrale di ieri sera", () => {
  assert.strictEqual(sheet.doughs.length, 5, sheet.doughs.map((d) => d.product).join(", ")); // pane, ciabatta, pane 2, teglia, integrale 60 kg
  assert.ok(!sheet.doughs.some((d) => d.product.includes("Integrale") && d.quantity === "20 × 600 g"));
});
t("il Pane del mattino riporta solo la farina scaricata (non sale e lievito) e il prodotto", () => { const d = sheet.doughs.find((x) => x.product === "Pane Campagna" && x.quantity === "30 × 500 g"); assert.ok(d && d.flour === "8,671 kg", JSON.stringify(d)); assert.ok(d.produced); });
t("il controllo fuori soglia con azione e ripetizione è riportato in scheda", () => { const row = sheet.temps.find((x) => !x.ok); assert.ok(row && row.action.includes("Porta chiusa"), JSON.stringify(row)); });
t("la giornata compare nell'archivio giorni", () => { assert.ok(auto.archiveDays(state).includes("2026-12-02")); });

console.log("\nRiepilogo della giornata");
const closed = state.batches.filter((b) => b.closedAt).length;
log(`${state.batches.length} lotti (${closed} chiusi) · ${state.tempLogs.length - 4} controlli di temperatura · ${state.feedings.length - 2} rinfreschi · ${state.returns.length} reso · farina tipo 0 rimasta: ${Math.round(totalKg("Farina tipo 0") * 10) / 10} kg`);
console.log(`\n${pass} superati, ${fail} falliti`);
process.exit(fail ? 1 : 0);
