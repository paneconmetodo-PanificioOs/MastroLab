const assert = require("assert");
const rm = require(__dirname + "/.build/src/utils/recipe-math.js");
let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  ok  ", name); } catch (e) { fail++; console.log("  FAIL", name, "\n       ", e.message.split("\n")[0]); } };
const ing = (name, baker, extra = {}) => ({ name, grams: baker * 100, baker, ...extra });

console.log("Farine e idratazione");
t("pane semplice: farina 100 e acqua 70 → idratazione 70%, farine a posto", () => {
  const a = rm.analyzeRecipe([ing("Farina tipo 0", 100), ing("Acqua", 70), ing("Sale", 2)]);
  assert.strictEqual(a.hydration, 70); assert.strictEqual(a.flourOk, true); assert.strictEqual(a.flourTotal, 100);
});
t("due farine al 100% ciascuna: la somma è 200% e la ricetta viene respinta", () => {
  const a = rm.analyzeRecipe([ing("Farina tipo 0", 100), ing("Semola rimacinata", 100), ing("Acqua", 70)]);
  assert.strictEqual(a.flourOk, false); assert.strictEqual(a.flourTotal, 200);
});
t("farine ripartite 70 + 30: ok", () => {
  assert.strictEqual(rm.analyzeRecipe([ing("Farina tipo 0", 70), ing("Semola rimacinata", 30), ing("Acqua", 72)]).flourOk, true);
});
t("licoli al 100% di idratazione: la sua farina e la sua acqua entrano nel conto", () => {
  // farina 90 + licoli 20 (10 farina + 10 acqua) = 100 di farina; acqua 55 + 10 = 65
  const a = rm.analyzeRecipe([ing("Farina tipo 0", 90), ing("Licoli", 20, { preHydration: 100 }), ing("Acqua", 55)]);
  assert.strictEqual(a.flourTotal, 100); assert.strictEqual(a.flourOk, true); assert.strictEqual(a.waterTotal, 65); assert.strictEqual(a.hydration, 65);
});
t("biga al 44%: la quota di acqua e farina segue la sua idratazione", () => {
  // biga 30 → farina 30/1.44 = 20.83, acqua 9.17
  const a = rm.analyzeRecipe([ing("Farina tipo 0", 79.17), ing("Biga", 30, { preHydration: 44 }), ing("Acqua", 55)]);
  assert.ok(Math.abs(a.flourTotal - 100) < 0.01); assert.ok(Math.abs(a.waterTotal - 64.17) < 0.01);
});
t("senza prefermento l'idratazione sarebbe sottostimata: stessa ricetta con e senza", () => {
  const con = rm.analyzeRecipe([ing("Farina", 90), ing("Licoli", 20, { preHydration: 100 }), ing("Acqua", 55)]).hydration;
  const senza = rm.analyzeRecipe([ing("Farina", 90), ing("Licoli", 20), ing("Acqua", 55)]).hydration;
  assert.ok(con > senza);
});
t("ricetta senza farine (es. crema): nessun controllo da fare", () => {
  const a = rm.analyzeRecipe([ing("Latte", 100), ing("Zucchero", 20)]);
  assert.strictEqual(a.applicable, false); assert.strictEqual(a.flourOk, true); assert.strictEqual(a.hydration, 0);
});
console.log("Allergeni");
t("allergeni multipli e ricette vecchie con un solo allergene", () => {
  assert.deepStrictEqual(rm.ingredientAllergens(ing("Cioccolato", 5, { allergens: ["LATTE", "SOIA"] })), ["LATTE", "SOIA"]);
  assert.deepStrictEqual(rm.ingredientAllergens(ing("Farina", 100, { allergen: "GLUTINE" })), ["GLUTINE"]);
  assert.deepStrictEqual(rm.ingredientAllergens(ing("Acqua", 70)), []);
});
t("allergeni della ricetta senza doppioni e in ordine", () => {
  const list = rm.recipeAllergens([ing("Farina", 100, { allergen: "GLUTINE" }), ing("Cioccolato", 5, { allergens: ["SOIA", "LATTE"] }), ing("Burro", 5, { allergens: ["LATTE"] })]);
  assert.deepStrictEqual(list, ["GLUTINE", "LATTE", "SOIA"]);
});
console.log("Duplica ricetta");
t("nome della copia: «(copia)», poi «(copia 2)»", () => {
  assert.strictEqual(rm.copyName("Pane", ["Pane"]), "Pane (copia)");
  assert.strictEqual(rm.copyName("Pane", ["Pane", "Pane (copia)"]), "Pane (copia 2)");
  assert.strictEqual(rm.copyName("Pane (copia)", ["Pane", "Pane (copia)"]), "Pane (copia 2)");
});
t("flourKgUsed somma solo farine e semole, non sale e lievito", () => {
  const usage = [
    { kg: 5, name: "Farina 0", ingredient: "Farina 0" },
    { kg: 0.5, name: "Semola rimacinata", ingredient: "Semola rimacinata" },
    { kg: 0.1, name: "Sale", ingredient: "Sale" },
    { kg: 0.03, name: "Lievito", ingredient: "Lievito" },
    { kg: 9, name: "Farina", ingredient: "Farina", unmatched: true },
  ];
  assert.strictEqual(Math.round(rm.flourKgUsed(usage) * 1000) / 1000, 5.5);
  assert.strictEqual(rm.flourKgUsed(undefined), 0);
});
t("il sale si riconosce per nome (lieviti madre e licoli non lo usano)", () => {
  for (const name of ["Sale", "sale fino", "Sale marino", "SALE grosso"]) assert.ok(rm.isSaltName(name), name);
  for (const name of ["Salame", "Farina", "Acqua", "Salsa"]) assert.ok(!rm.isSaltName(name), name);
});
console.log(`\n${pass} superati, ${fail} falliti`); process.exit(fail ? 1 : 0);
