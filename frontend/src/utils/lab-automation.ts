import { AppState, Batch, FlourUsage, Ingredient, ProductionStage, Recipe, StockItem, stages } from "@/src/mastrolab-data";

/* ------------------------------------------------------------------ */
/* Date: confronto per giorno locale (non UTC) e chiavi d'archivio      */
/* ------------------------------------------------------------------ */

/** Chiave AAAA-MM-GG nel fuso orario locale del laboratorio. */
export const dayKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** Converte una chiave AAAA-MM-GG in Date locale (mezzanotte). */
export const dateFromKey = (key: string) => { const [y, m, d] = key.split("-").map(Number); return new Date(y, m - 1, d); };

/**
 * Vero se il record cade nel giorno indicato.
 * I record demo/storici senza data vengono attribuiti alla giornata odierna.
 */
export function onDay(iso: string | undefined, day: Date): boolean {
  if (!iso) return dayKey(day) === dayKey(new Date());
  return dayKey(new Date(iso)) === dayKey(day);
}

/** Giornate con almeno un registro (note, HACCP, rinfreschi, resi, lotti), dalla più recente. Oggi è sempre incluso. */
export function archiveDays(state: AppState): string[] {
  const keys = new Set<string>([dayKey(new Date())]);
  const add = (iso?: string) => { if (iso) keys.add(dayKey(new Date(iso))); };
  state.notes.forEach((item) => add(item.at));
  state.tempLogs.forEach((item) => add(item.at));
  state.feedings.forEach((item) => add(item.at));
  state.returns.forEach((item) => add(item.at));
  state.batches.forEach((item) => add(item.createdAt));
  return Array.from(keys).sort().reverse();
}

/* ------------------------------------------------------------------ */
/* Tempi standard delle fasi e stima dell'orario reale di infornata    */
/* ------------------------------------------------------------------ */

type Durations = Record<ProductionStage, number>;
const defaultDurations: Durations = { "Da Impastare": 20, "In Puntata": 90, "In Cella": 60, Formatura: 30, "In Forno": 40, Sfornato: 0 };

/** Minuti standard per fase, specifici per ricetta (es. integrale con lunga maturazione in cella). */
const recipeDurations: Record<string, Partial<Durations>> = {
  "pane-0": { "In Puntata": 90, "In Cella": 60, Formatura: 30, "In Forno": 40 },
  ciabatta: { "In Puntata": 60, "In Cella": 45, Formatura: 20, "In Forno": 25 },
  integrale: { "In Puntata": 120, "In Cella": 720, Formatura: 30, "In Forno": 50 },
  focaccia: { "In Puntata": 120, "In Cella": 0, Formatura: 30, "In Forno": 25 },
};

let customDurations: Record<string, Partial<Durations>> = {};

/** Registra i tempi impostati dall'amministratore sulle ricette (da richiamare quando le ricette cambiano). */
export function setRecipeDurations(recipes: Recipe[]): void {
  customDurations = {};
  recipes.forEach((recipe) => { if (recipe.stageMinutes) customDurations[recipe.id] = recipe.stageMinutes; });
}

export const stageDuration = (recipeId: string | undefined, stage: ProductionStage) =>
  customDurations[recipeId ?? ""]?.[stage] ?? recipeDurations[recipeId ?? ""]?.[stage] ?? defaultDurations[stage];

/** Fine della fase appena iniziata: usata per riavviare il conto alla rovescia all'avanzamento. */
export function stageTimerFrom(recipeId: string | undefined, stage: ProductionStage, now = Date.now()): string | undefined {
  const minutes = stageDuration(recipeId, stage);
  return minutes > 0 ? new Date(now + minutes * 60000).toISOString() : undefined;
}

/**
 * Orario reale stimato di infornata:
 * fine della fase attuale (dal timer o dalla durata standard) + durata standard di tutte le fasi
 * intermedie fino a "In Forno". Per i lotti già in forno restituisce l'inizio cottura stimato.
 */
export function estimateBakeTime(batch: Batch, now = Date.now()): { at: Date; inOven: boolean } | null {
  const index = stages.indexOf(batch.stage);
  const ovenIndex = stages.indexOf("In Forno");
  if (index < 0 || index > ovenIndex) return null;
  if (index === ovenIndex) {
    // In forno: l'inizio cottura è l'orario reale di ingresso (non si sposta più quando il timer scade).
    const started = batch.ovenAt
      ? new Date(batch.ovenAt).getTime()
      : batch.timerEndsAt
        ? new Date(batch.timerEndsAt).getTime() - stageDuration(batch.recipeId, "In Forno") * 60000
        : now;
    return { at: new Date(started), inOven: true };
  }
  const currentEnd = batch.timerEndsAt ? Math.max(new Date(batch.timerEndsAt).getTime(), now) : now + stageDuration(batch.recipeId, batch.stage) * 60000;
  let minutes = 0;
  for (let i = index + 1; i < ovenIndex; i += 1) minutes += stageDuration(batch.recipeId, stages[i]);
  return { at: new Date(currentEnd + minutes * 60000), inOven: false };
}

/* ------------------------------------------------------------------ */
/* Magazzino: abbinamento ingrediente ↔ lotto e scarico farine         */
/* ------------------------------------------------------------------ */

const stopWords = new Set(["di", "del", "della", "da", "e", "il", "la", "tipo", "farina"]);

function tokens(text: string): string[] {
  return text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9]+/).filter((token) => token && !stopWords.has(token));
}

/** Scadenza gg/mm/aaaa → millisecondi (senza data valida: in fondo alla fila). */
function expiryTime(value: string): number {
  const [d, m, y] = value.split("/").map(Number);
  const time = new Date(y, (m ?? 1) - 1, d ?? 1).getTime();
  return Number.isFinite(time) ? time : Number.MAX_SAFE_INTEGER;
}

/**
 * Abbina un ingrediente a un lotto di magazzino: il nome dell'articolo deve contenere tutte le parole significative
 * dell'ingrediente. Tra i lotti compatibili con giacenza si sceglie quello con la scadenza più vicina (FEFO).
 */
export function matchStockForIngredient(ingredientName: string, stock: StockItem[]): StockItem | undefined {
  const candidates = stock.filter((item) => item.qty > 0 && sameIngredient(ingredientName, item.name));
  return candidates.sort((a, b) => expiryTime(a.expiry) - expiryTime(b.expiry))[0];
}

/** Vero se tutte le parole significative dell'ingrediente compaiono nel nome dell'articolo di magazzino. */
export function sameIngredient(ingredientName: string, stockName: string): boolean {
  // Una semola non è una farina e viceversa: non si scambiano.
  const wantsSemola = /semola/i.test(ingredientName);
  const hasSemola = /semola/i.test(stockName);
  if (wantsSemola && !hasSemola) return false;
  if (!wantsSemola && /farina/i.test(ingredientName) && hasSemola && !/farina/i.test(stockName)) return false;
  const wanted = tokens(ingredientName);
  const have = new Set(tokens(stockName));
  return wanted.length > 0 ? wanted.every((token) => have.has(token)) : /farina/i.test(stockName);
}

/** Applica lo scarico alle giacenze ATTUALI (non a una copia vecchia): le variazioni si sommano. */
export function applyUsage(stock: StockItem[], usage: FlourUsage[]): StockItem[] {
  return stock.map((item) => {
    const used = usage.filter((entry) => entry.stockId === item.id && !entry.unmatched).reduce((sum, entry) => sum + entry.kg, 0);
    return used > 0 ? { ...item, qty: Math.max(0, Math.round((item.qty - used) * 10) / 10) } : item;
  });
}

const isFlour = (name: string) => /farina|semola/i.test(name);

/** Grammi totali di impasto indicati nella quantità del lotto ("30 × 500 g", "8 kg"), se interpretabili. */
export function doughGrams(quantity: string): number | null {
  const pieces = quantity.match(/(\d+(?:[.,]\d+)?)\s*[×x]\s*(\d+(?:[.,]\d+)?)\s*(kg|g)/i);
  if (pieces) return Number(pieces[1].replace(",", ".")) * Number(pieces[2].replace(",", ".")) * (pieces[3].toLowerCase() === "kg" ? 1000 : 1);
  const total = quantity.match(/^\s*(\d+(?:[.,]\d+)?)\s*(kg|g)\b/i);
  if (total) return Number(total[1].replace(",", ".")) * (total[2].toLowerCase() === "kg" ? 1000 : 1);
  return null;
}

/**
 * Farina e acqua (g) di un rinfresco, dal peso del lievito di partenza e dal rapporto «lievito : farina : acqua»
 * (es. 1:1:0.5 su 200 g → 200 g di farina e 100 g di acqua). Rapporto non leggibile: null.
 */
export function feedingAmounts(starterG: number, ratio: string): { flourG: number; waterG: number } | null {
  const parts = ratio.trim().split(":").map((part) => Number(part.replace(",", ".")));
  if (parts.length !== 3 || parts.some((part) => !Number.isFinite(part) || part < 0) || parts[0] <= 0) return null;
  if (!Number.isFinite(starterG) || starterG <= 0) return null;
  const round = (value: number) => Math.round(value * 10) / 10;
  return { flourG: round(starterG * parts[1] / parts[0]), waterG: round(starterG * parts[2] / parts[0]) };
}

/** Articoli di magazzino che si possono usare come farina: farine e semole in kg o g, con giacenza e non scadute. */
export function flourProducts(stock: StockItem[], today: Date = new Date()): string[] {
  const start = new Date(today); start.setHours(0, 0, 0, 0);
  const names = new Set<string>();
  for (const item of stock) {
    if (isFlour(item.name) && item.qty > 0 && unitsPerKg(item.unit) !== null && expiryTime(item.expiry) >= start.getTime()) names.add(item.name);
  }
  return Array.from(names).sort((a, b) => a.localeCompare(b, "it"));
}

export type FeedingFlourPlan = { allocations: FlourUsage[]; shortKg: number };

/** Scarico della farina di un rinfresco: lotti non scaduti dell'articolo scelto, dalla scadenza più vicina (FEFO). */
export function planFeedingFlour(product: string, kg: number, stock: StockItem[], today: Date = new Date()): FeedingFlourPlan {
  const start = new Date(today); start.setHours(0, 0, 0, 0);
  const key = product.trim().toLowerCase();
  const lots = stock
    .filter((item) => item.name.trim().toLowerCase() === key && item.qty > 0 && unitsPerKg(item.unit) !== null && expiryTime(item.expiry) >= start.getTime())
    .sort((a, b) => expiryTime(a.expiry) - expiryTime(b.expiry));
  const allocations: FlourUsage[] = [];
  let need = Math.round(kg * 1000) / 1000;
  for (const lot of lots) {
    if (need <= 0) break;
    const available = Math.round((lot.qty / (unitsPerKg(lot.unit) ?? 1)) * 1000) / 1000;
    const take = Math.min(need, available);
    if (take <= 0) continue;
    allocations.push({ stockId: lot.id, name: lot.name, lot: lot.lot, kg: take, expiry: lot.expiry, ingredient: "Farina" });
    need = Math.round((need - take) * 1000) / 1000;
  }
  return { allocations, shortKg: need > 0.0005 ? need : 0 };
}

/** Quantità di un ingrediente da scaricare dal magazzino per un lotto; l'articolo (product) lo sceglie il responsabile nella ricetta. */
export type ConsumeLine = { ingredient: string; product: string; kg: number };

export type ConsumptionPlan = { lines: ConsumeLine[]; preview: FlourUsage[]; warnings: string[] };

const fmtKg = (value: number) => value.toLocaleString("it-IT", { maximumFractionDigits: 3 });

/** Quante unità dell'articolo entrano in 1 kg: kg → 1, g → 1000. Litri, pezzi e altro NON si scaricano in automatico (null). */
export const unitsPerKg = (unit: string): number | null => {
  const value = unit.trim().toLowerCase();
  if (value === "kg") return 1;
  if (value === "g") return 1000;
  return null;
};

/**
 * Prepara lo scarico del magazzino per un lotto. Si scaricano le farine e gli ingredienti con un articolo di magazzino
 * scelto nella ricetta. Se la quantità del lotto non è leggibile NON si scarica nulla. L'anteprima mostra i lotti
 * (FEFO, anche più di uno) che il database userà davvero; il calcolo definitivo lo fa il database.
 */
export function planConsumption(batch: Batch, recipe: { ingredients: Ingredient[] } | undefined, stock: StockItem[]): ConsumptionPlan {
  if (!recipe) return { lines: [], preview: [], warnings: [`${batch.product}: ricetta non collegata, scarico del magazzino non eseguito.`] };
  const grams = doughGrams(batch.quantity);
  const recipeTotal = recipe.ingredients.reduce((sum, item) => sum + item.grams, 0);
  if (!grams || recipeTotal <= 0) {
    return { lines: [], preview: [], warnings: [`${batch.product}: quantità «${batch.quantity}» non leggibile (esempio: «30 × 500 g» o «8 kg»). Scarico del magazzino non eseguito: registralo a mano dal magazzino.`] };
  }
  const scale = grams / recipeTotal;
  const lines: ConsumeLine[] = [];
  const preview: FlourUsage[] = [];
  const warnings: string[] = [];
  for (const ingredient of recipe.ingredients) {
    const explicit = ingredient.stockName?.trim();
    if (!explicit && !isFlour(ingredient.name)) continue;
    const kg = Math.round(ingredient.grams * scale) / 1000;
    const product = explicit || matchStockForIngredient(ingredient.name, stock)?.name;
    if (!product) {
      preview.push({ stockId: "", name: ingredient.name, lot: "non collegato", kg, unmatched: true, ingredient: ingredient.name });
      warnings.push(`${ingredient.name}: nessun articolo di magazzino collegato (${fmtKg(kg)} kg non scaricati). Scegli la materia prima nella ricetta.`);
      continue;
    }
    lines.push({ ingredient: ingredient.name, product, kg });
    const key = product.trim().toLowerCase();
    const sameProduct = stock.filter((item) => item.name.trim().toLowerCase() === key);
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const scalable = sameProduct.filter((item) => item.qty > 0 && unitsPerKg(item.unit) !== null);
    // Quantità del lotto espressa in kg, qualunque sia l'unità dell'articolo (kg o g).
    const lotKg = (item: StockItem) => item.qty / (unitsPerKg(item.unit) ?? 1);
    // I lotti scaduti non si usano in automatico (la decisione su un termine superato spetta al laboratorio).
    const lots = scalable.filter((item) => expiryTime(item.expiry) >= startOfToday.getTime()).sort((a, b) => expiryTime(a.expiry) - expiryTime(b.expiry));
    const expiredKg = Math.round(scalable.filter((item) => expiryTime(item.expiry) < startOfToday.getTime()).reduce((sum, item) => sum + lotKg(item), 0) * 1000) / 1000;
    let need = kg;
    for (const lot of lots) {
      if (need <= 0) break;
      const available = Math.round(lotKg(lot) * 1000) / 1000;
      const take = Math.min(need, available);
      if (take <= 0) continue;
      preview.push({ stockId: lot.id, name: lot.name, lot: lot.lot, kg: take, expiry: lot.expiry, ingredient: ingredient.name });
      const remaining = Math.round((available - take) * (unitsPerKg(lot.unit) ?? 1) * 1000) / 1000;
      if (remaining < lot.min) warnings.push(`${lot.name}: scorta sotto soglia (minimo ${lot.min} ${lot.unit}). Riordinare.`);
      need = Math.round((need - take) * 1000) / 1000;
    }
    if (need > 0.0005) {
      preview.push({ stockId: "", name: ingredient.name, lot: "non collegato", kg: need, unmatched: true, ingredient: ingredient.name });
      const wrongUnit = sameProduct.length > 0 && lots.length === 0 && expiredKg === 0 && sameProduct.every((item) => unitsPerKg(item.unit) === null);
      warnings.push(wrongUnit ? `${product}: è in ${sameProduct[0].unit}, non in kg o g: lo scarico automatico non è possibile, registralo a mano dal magazzino.` : `${product}: giacenza insufficiente, mancano ${fmtKg(need)} kg${expiredKg > 0 ? ` (${fmtKg(expiredKg)} kg sono in lotti scaduti, non usati)` : ""}.`);
    } else if (expiredKg > 0) {
      warnings.push(`${product}: ${fmtKg(expiredKg)} kg in lotti scaduti non usati. Controlla il magazzino.`);
    }
  }
  return { lines, preview, warnings };
}

export type BatchClosure = { produced: number; unit: string; waste: number; note: string; operator: string };

/** Chiude un lotto con la quantità effettivamente prodotta e gli scarti (la quantità pianificata resta com'era). */
export function closeBatch(batch: Batch, input: BatchClosure, at: string = new Date().toISOString()): Batch {
  return {
    ...batch,
    producedQty: input.produced,
    producedUnit: input.unit,
    wasteKg: input.waste,
    closedAt: at,
    closedBy: input.operator,
    ...(input.note.trim() ? { closeNote: input.note.trim() } : {}),
  };
}
