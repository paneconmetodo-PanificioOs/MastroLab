const assert = require("assert");
const data = require(__dirname + "/.build/src/mastrolab-data.js");
const lab = require(__dirname + "/.build/src/utils/lab-automation.js");
let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  ok  ", name); } catch (e) { fail++; console.log("  FAIL", name, "\n       ", e.message.split("\n")[0]); } };

const stock = (id, name, qty, expiry, unit = "kg") => ({ id, name, qty, unit, min: 1, lot: "L-" + id, expiry });

console.log("Abbinamento ingredienti e FEFO");
t("sceglie il lotto con la scadenza più vicina", () => {
  const m = lab.matchStockForIngredient("Farina tipo 0", [stock("a", "Farina Tipo 0 W260", 50, "30/12/2035"), stock("b", "Farina tipo 0", 50, "15/10/2035")]);
  assert.strictEqual(m.id, "b");
});
t("salta i lotti esauriti", () => {
  const m = lab.matchStockForIngredient("Farina tipo 0", [stock("a", "Farina tipo 0", 0, "01/01/2035"), stock("b", "Farina tipo 0", 5, "01/01/2035")]);
  assert.strictEqual(m.id, "b");
});
t("nuova ricetta: farina di kamut trova «Farina kamut bio»", () => {
  assert.strictEqual(lab.matchStockForIngredient("Farina di kamut", [stock("k", "Farina kamut bio", 10, "01/01/2035")]).id, "k");
});
t("tipo 00 non prende un lotto tipo 0", () => {
  assert.strictEqual(lab.matchStockForIngredient("Farina tipo 00", [stock("a", "Farina tipo 0", 10, "01/01/2035")]), undefined);
});
t("semola non prende farina e viceversa", () => {
  assert.strictEqual(lab.matchStockForIngredient("Semola integrale", [stock("a", "Farina integrale", 10, "01/01/2035")]), undefined);
  assert.strictEqual(lab.matchStockForIngredient("Farina integrale", [stock("a", "Semola integrale", 10, "01/01/2035")]), undefined);
});
t("le ricette demo trovano ancora i lotti demo", () => {
  const demo = data.makeDemoState();
  const flours = demo.recipes.flatMap((r) => r.ingredients.filter((i) => /farina|semola/i.test(i.name)).map((i) => [r.name, i.name]));
  assert.ok(flours.length > 0);
  const missing = flours.filter(([, name]) => !lab.matchStockForIngredient(name, demo.stock));
  assert.deepStrictEqual(missing, []);
});

console.log("Pianificazione dello scarico");
const recipe = { id: "r", name: "Pane", ingredients: [{ name: "Farina tipo 0", grams: 10000, baker: 100 }, { name: "Acqua", grams: 6500, baker: 65 }, { name: "Burro", grams: 500, baker: 5, stockName: "Burro" }] };
const batch = { id: "b1", product: "Pane", recipeId: "r", quantity: "17 kg", stage: "Da Impastare" };
t("quantità non leggibile: NESSUNO scarico, avviso chiaro (non si scarica l'intera ricetta)", () => {
  const p = lab.planConsumption({ ...batch, quantity: "boh" }, recipe, [stock("a", "Farina tipo 0", 50, "01/01/2035")]);
  assert.strictEqual(p.lines.length, 0); assert.strictEqual(p.preview.length, 0); assert.ok(p.warnings[0].includes("non leggibile"));
});
t("scala sul peso d'impasto, quantità in kg con tre decimali", () => {
  const p = lab.planConsumption(batch, recipe, [stock("a", "Farina tipo 0", 50, "01/01/2035"), { ...stock("b", "Burro", 5, "01/01/2035"), name: "Burro" }]);
  const flour = p.lines.find((l) => l.ingredient === "Farina tipo 0"); const butter = p.lines.find((l) => l.ingredient === "Burro");
  assert.strictEqual(flour.kg, 10); assert.strictEqual(butter.kg, 0.5); assert.strictEqual(flour.product, "Farina tipo 0");
});
t("FEFO su più lotti: lotto A 8 kg + lotto B 25 kg per 20 kg → 8 dal primo e 12 dal secondo", () => {
  const big = { ...batch, quantity: "34 kg" }; // farina 20 kg
  const p = lab.planConsumption(big, recipe, [stock("b", "Farina Tipo 0", 25, "30/12/2035"), stock("a", "Farina Tipo 0", 8, "10/12/2035")]);
  const flour = p.preview.filter((u) => u.ingredient === "Farina tipo 0");
  assert.deepStrictEqual(flour.map((u) => [u.stockId, u.kg]), [["a", 8], ["b", 12]]);
  assert.ok(!p.warnings.some((w) => w.includes("Farina") && w.includes("insufficiente")), "con 33 kg disponibili non deve segnalare mancanze di farina");
});
t("giacenza totale insufficiente: consuma il disponibile e segnala solo ciò che manca davvero", () => {
  const p = lab.planConsumption({ ...batch, quantity: "34 kg" }, recipe, [stock("a", "Farina tipo 0", 8, "10/12/2035")]);
  assert.ok(p.warnings.some((w) => w.includes("mancano 12")));
  assert.strictEqual(p.preview.find((u) => u.unmatched).kg, 12);
});
t("articolo scelto nella ricetta: vale anche per ingredienti che non sono farine", () => {
  const p = lab.planConsumption(batch, recipe, [{ ...stock("b", "Burro", 5, "01/01/2035") }]);
  assert.ok(p.lines.some((l) => l.ingredient === "Burro" && l.product === "Burro"));
});
t("articolo in unità diversa dai kg: nessuno scarico automatico e avviso", () => {
  const p = lab.planConsumption(batch, recipe, [stock("a", "Farina tipo 0", 50, "01/01/2035", "pz")]);
  assert.ok(p.warnings.some((w) => w.includes("non in kg o g")), p.warnings.join(" | "));
});
t("lotto SCADUTO escluso dallo scarico automatico: si usa quello valido, anche se scade dopo", () => {
  const big = { ...batch, quantity: "17 kg" }; // farina 10 kg
  const p = lab.planConsumption(big, recipe, [stock("old", "Farina tipo 0", 10, "01/01/2025"), stock("new", "Farina tipo 0", 20, "01/01/2035")]);
  const flour = p.preview.filter((u) => u.ingredient === "Farina tipo 0");
  assert.deepStrictEqual(flour.map((u) => [u.stockId, u.kg]), [["new", 10]]);
  assert.ok(p.warnings.some((w) => w.includes("scaduti non usati")));
});
t("solo lotti scaduti: nulla da scaricare e l'avviso dice quanti kg sono scaduti", () => {
  const p = lab.planConsumption(batch, recipe, [stock("old", "Farina tipo 0", 10, "01/01/2025")]);
  assert.ok(p.preview.every((u) => u.unmatched || u.ingredient !== "Farina tipo 0" || false) || p.preview.find((u) => u.ingredient === "Farina tipo 0").unmatched);
  assert.ok(p.warnings.some((w) => w.includes("lotti scaduti")));
});
t("senza ricetta collegata: niente scarico", () => {
  assert.strictEqual(lab.planConsumption(batch, undefined, []).lines.length, 0);
});
t("due scarichi consecutivi sulle giacenze attuali si sommano; mai sotto zero; i non collegati sono ignorati", () => {
  const s0 = [stock("a", "Farina tipo 0", 50, "01/01/2035")];
  const u = lab.planConsumption(batch, recipe, s0).preview;
  assert.strictEqual(lab.applyUsage(lab.applyUsage(s0, u), u)[0].qty, 30);
  assert.strictEqual(lab.applyUsage([stock("a", "x", 3, "01/01/2035")], [{ stockId: "a", name: "x", lot: "l", kg: 10 }])[0].qty, 0);
  assert.strictEqual(lab.applyUsage([stock("a", "x", 3, "01/01/2035")], [{ stockId: "a", name: "x", lot: "l", kg: 10, unmatched: true }])[0].qty, 3);
});

console.log("Orario di cottura e tempi");
t("in forno: l'inizio cottura NON si sposta dopo la scadenza del timer", () => {
  const ovenAt = new Date("2026-11-29T08:00:00Z").toISOString();
  const b = { id: "x", product: "P", quantity: "1 kg", stage: "In Forno", ovenAt, timerEndsAt: new Date("2026-11-29T08:40:00Z").toISOString() };
  const early = lab.estimateBakeTime(b, new Date("2026-11-29T08:10:00Z").getTime());
  const late = lab.estimateBakeTime(b, new Date("2026-11-29T11:00:00Z").getTime());
  assert.strictEqual(early.at.toISOString(), ovenAt); assert.strictEqual(late.at.toISOString(), ovenAt);
  assert.strictEqual(late.inOven, true);
});
t("senza ovenAt (lotti vecchi) usa fine timer − durata, stabile nel tempo", () => {
  const b = { id: "x", product: "P", quantity: "1 kg", stage: "In Forno", timerEndsAt: "2026-11-29T08:40:00.000Z" };
  const a = lab.estimateBakeTime(b, new Date("2026-11-29T08:10:00Z").getTime()).at.getTime();
  const c = lab.estimateBakeTime(b, new Date("2026-11-29T12:00:00Z").getTime()).at.getTime();
  assert.strictEqual(a, c);
});
t("tempi impostati sulla ricetta valgono per le nuove ricette", () => {
  lab.setRecipeDurations([{ ...recipe, id: "nuova", stageMinutes: { "In Puntata": 45, "In Forno": 33 } }]);
  assert.strictEqual(lab.stageDuration("nuova", "In Puntata"), 45);
  assert.strictEqual(lab.stageDuration("nuova", "In Forno"), 33);
  assert.strictEqual(lab.stageDuration("nuova", "In Cella"), 60);
  assert.strictEqual(lab.stageDuration("pane-0", "In Puntata"), 90);
});
t("doughGrams interpreta i formati di quantità", () => {
  assert.strictEqual(lab.doughGrams("30 × 500 g"), 15000); assert.strictEqual(lab.doughGrams("8 kg"), 8000); assert.strictEqual(lab.doughGrams("boh"), null);
});
console.log("Unità in grammi, litri e pezzi");
const plan10 = (items) => lab.planConsumption(batch, recipe, items); // 17 kg d'impasto: farina 10 kg, burro 0,5 kg
t("unitsPerKg: kg e g sì, litri/pezzi/altro no", () => {
  assert.strictEqual(lab.unitsPerKg("kg"), 1); assert.strictEqual(lab.unitsPerKg(" G "), 1000);
  assert.strictEqual(lab.unitsPerKg("L"), null); assert.strictEqual(lab.unitsPerKg("pz"), null); assert.strictEqual(lab.unitsPerKg(""), null);
});
t("lotto in grammi: 20000 g coprono 10 kg di farina, nessun avviso di mancanza", () => {
  const p = plan10([stock("a", "Farina tipo 0", 20000, "01/01/2035", "g")]);
  const flour = p.preview.filter((u) => u.ingredient === "Farina tipo 0");
  assert.deepStrictEqual(flour.map((u) => [u.stockId, u.kg]), [["a", 10]]);
  assert.ok(!p.warnings.some((w) => w.startsWith("Farina") && w.includes("insufficiente")), p.warnings.join(" | "));
});
t("lotti misti: 3000 g (scade prima) + 20 kg → 3 kg dal primo e 7 dal secondo", () => {
  const p = plan10([stock("b", "Farina tipo 0", 20, "30/12/2035"), stock("a", "Farina tipo 0", 3000, "10/12/2035", "g")]);
  assert.deepStrictEqual(p.preview.filter((u) => u.ingredient === "Farina tipo 0").map((u) => [u.stockId, u.kg]), [["a", 3], ["b", 7]]);
});
t("giacenza in grammi insufficiente: mancano i kg giusti", () => {
  const p = plan10([stock("a", "Farina tipo 0", 4000, "01/01/2035", "g")]);
  assert.ok(p.warnings.some((w) => w.includes("mancano 6")), p.warnings.join(" | "));
  assert.strictEqual(p.preview.find((u) => u.unmatched).kg, 6);
});
t("soglia minima valutata nell'unità del lotto (g)", () => {
  const p = plan10([{ ...stock("a", "Farina tipo 0", 10500, "01/01/2035", "g"), min: 1000 }]);
  assert.ok(p.warnings.some((w) => w.includes("sotto soglia") && w.includes("1000 g")), p.warnings.join(" | "));
});
t("lotto scaduto in grammi: non usato e segnalato in kg", () => {
  const p = plan10([stock("a", "Farina tipo 0", 5000, "01/01/2020", "g")]);
  assert.strictEqual(p.preview.filter((u) => !u.unmatched).length, 0);
  assert.ok(p.warnings.some((w) => w.includes("mancano 10") && w.includes("5 kg sono in lotti scaduti")), p.warnings.join(" | "));
});
t("articolo in litri o pezzi: non si scarica e l'avviso lo dice", () => {
  const liters = lab.planConsumption(batch, recipe, [stock("a", "Farina tipo 0", 50, "01/01/2035"), { ...stock("b", "Burro", 5, "01/01/2035", "L"), name: "Burro" }]);
  assert.ok(liters.preview.some((u) => u.unmatched && u.ingredient === "Burro"));
  assert.ok(liters.warnings.some((w) => w.startsWith("Burro") && w.includes("non in kg o g")), liters.warnings.join(" | "));
  const pieces = lab.planConsumption(batch, recipe, [stock("a", "Farina tipo 0", 50, "01/01/2035"), { ...stock("b", "Burro", 5, "01/01/2035", "pz"), name: "Burro" }]);
  assert.ok(pieces.warnings.some((w) => w.includes("non in kg o g")));
  assert.strictEqual(pieces.preview.filter((u) => !u.unmatched && u.ingredient === "Burro").length, 0);
});


console.log("Farina dei rinfreschi");
t("farina e acqua dal peso del lievito e dal rapporto", () => {
  assert.deepStrictEqual(lab.feedingAmounts(200, "1:1:0.5"), { flourG: 200, waterG: 100 });
  assert.deepStrictEqual(lab.feedingAmounts(100, "1:2:2"), { flourG: 200, waterG: 200 });
  assert.deepStrictEqual(lab.feedingAmounts(150, "1:1:0,45"), { flourG: 150, waterG: 67.5 });
  assert.strictEqual(lab.feedingAmounts(200, "1:1"), null);
  assert.strictEqual(lab.feedingAmounts(200, "0:1:1"), null);
  assert.strictEqual(lab.feedingAmounts(0, "1:1:1"), null);
});
t("le farine disponibili escludono scadute, esaurite, in pezzi e il sale", () => {
  const items = [stock("a", "Farina Tipo 0", 10, "01/01/2099"), stock("b", "Farina Manitoba", 5, "01/01/2000"), stock("c", "Semola rimacinata", 0, "01/01/2099"), stock("d", "Sale fino", 5, "01/01/2099"), stock("e", "Farina integrale", 3, "01/01/2099", "pz"), stock("f", "Farina di segale", 800, "01/01/2099", "g")];
  assert.deepStrictEqual(lab.flourProducts(items), ["Farina di segale", "Farina Tipo 0"]);
});
t("la farina del rinfresco esce dal lotto con la scadenza più vicina e passa al successivo", () => {
  const items = [stock("tardi", "Farina Tipo 0", 10, "01/06/2099"), stock("presto", "Farina Tipo 0", 0.15, "01/03/2099"), stock("scaduto", "Farina Tipo 0", 50, "01/01/2000")];
  const plan = lab.planFeedingFlour("Farina Tipo 0", 0.4, items);
  assert.deepStrictEqual(plan.allocations.map((u) => [u.stockId, u.kg, u.lot, u.ingredient]), [["presto", 0.15, "L-presto", "Farina"], ["tardi", 0.25, "L-tardi", "Farina"]]);
  assert.strictEqual(plan.shortKg, 0);
});
t("farina in grammi: si scarica in kg e il mancante è segnalato", () => {
  const items = [stock("g1", "Farina di segale", 300, "01/01/2099", "g")];
  const plan = lab.planFeedingFlour("Farina di segale", 0.5, items);
  assert.strictEqual(plan.allocations[0].kg, 0.3);
  assert.strictEqual(plan.shortKg, 0.2);
  assert.strictEqual(lab.planFeedingFlour("Farina Tipo 0", 1, []).shortKg, 1);
});
console.log(`\n${pass} superati, ${fail} falliti`);
process.exit(fail ? 1 : 0);
