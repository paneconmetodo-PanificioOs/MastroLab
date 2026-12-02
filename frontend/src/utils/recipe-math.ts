import type { Ingredient } from "@/src/mastrolab-data";

export const isFlourName = (name: string) => /farina|semola/i.test(name);
// Chili di farina davvero scaricati: lo scarico comprende anche sale, lievito e altri ingredienti, che qui non contano.
export const flourKgUsed = (usage?: { kg: number; name: string; ingredient?: string; unmatched?: boolean }[]) => (usage ?? []).filter((use) => !use.unmatched && isFlourName(use.ingredient ?? use.name)).reduce((sum, use) => sum + use.kg, 0);
const isWaterName = (name: string) => /acqua/i.test(name);
/** Il sale non si usa nei lieviti madre né nei licoli. */
export const isSaltName = (name: string) => /\bsale\b/i.test(name);

/** Allergeni di un ingrediente: l'elenco nuovo, oppure l'allergene singolo delle ricette salvate in precedenza. */
export function ingredientAllergens(item: Ingredient): string[] {
  if (item.allergens && item.allergens.length > 0) return item.allergens;
  return item.allergen ? [item.allergen] : [];
}

/** Allergeni dell'intera ricetta, senza doppioni, in ordine alfabetico. */
export function recipeAllergens(ingredients: Ingredient[]): string[] {
  return Array.from(new Set(ingredients.flatMap(ingredientAllergens))).sort((a, b) => a.localeCompare(b, "it"));
}

const preShares = (hydration: number) => ({ flour: 1 / (1 + hydration / 100), water: hydration / 100 / (1 + hydration / 100) });

export type RecipeAnalysis = {
  /** Farina totale in % (la farina dei prefermenti compresa): deve fare 100. */
  flourTotal: number;
  waterTotal: number;
  /** Idratazione effettiva in %, con l'acqua dei prefermenti. */
  hydration: number;
  /** false se la ricetta non contiene farine (nessun controllo da fare). */
  applicable: boolean;
  flourOk: boolean;
};

export function analyzeRecipe(ingredients: Ingredient[]): RecipeAnalysis {
  let flour = 0;
  let water = 0;
  for (const item of ingredients) {
    if (item.preHydration !== undefined) {
      const share = preShares(item.preHydration);
      flour += item.baker * share.flour;
      water += item.baker * share.water;
    } else if (isFlourName(item.name)) flour += item.baker;
    else if (isWaterName(item.name)) water += item.baker;
  }
  const applicable = flour > 0;
  return {
    flourTotal: Math.round(flour * 100) / 100,
    waterTotal: Math.round(water * 100) / 100,
    hydration: applicable ? Math.round((water / flour) * 1000) / 10 : 0,
    applicable,
    flourOk: !applicable || Math.abs(flour - 100) <= 0.5,
  };
}

/** Nome per la copia di una ricetta: «Pane (copia)», «Pane (copia 2)»… */
export function copyName(name: string, existing: string[]): string {
  const base = name.replace(/\s*\(copia( \d+)?\)$/, "");
  const taken = new Set(existing.map((item) => item.toLowerCase()));
  let candidate = `${base} (copia)`;
  for (let n = 2; taken.has(candidate.toLowerCase()); n += 1) candidate = `${base} (copia ${n})`;
  return candidate;
}
