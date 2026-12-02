import { analyzeRecipe, isFlourName } from "@/src/utils/recipe-math";
import { AppState, currentShift, FlourUsage, StockItem, feedingPeak, formatClock, formatDateTime, formatRange, formatTemp, ProductionStage, starterLabel, starterOf, StarterType, TempLog } from "@/src/mastrolab-data";
import { dayKey, estimateBakeTime, onDay } from "@/src/utils/lab-automation";

export type ScheduleRow = { id: string; time: string; oven: string; product: string; quantity: string; stage: ProductionStage; inOven: boolean };


/**
 * Scaletta infornate: lotti non ancora sfornati, ordinati per ORARIO REALE stimato di infornata
 * (fine fase attuale + tempi standard delle fasi residue fino al forno).
 */
export function bakeSchedule(state: AppState): ScheduleRow[] {
  return state.batches
    .filter((batch) => batch.stage !== "Sfornato")
    .map((batch) => ({ batch, bake: estimateBakeTime(batch) }))
    .sort((a, b) => (a.bake?.at.getTime() ?? Infinity) - (b.bake?.at.getTime() ?? Infinity))
    .map(({ batch, bake }) => ({
      id: batch.id,
      time: bake ? `${bake.inOven ? "In forno dalle" : "Infornata ~"} ${formatClock(bake.at.toISOString())}` : "Da pianificare",
      oven: batch.operator ? `Operatore ${batch.operator}` : "",
      product: batch.product,
      quantity: batch.quantity,
      stage: batch.stage,
      inOven: Boolean(bake?.inOven),
    }));
}

/** Ultima rilevazione per ciascuna area di conservazione. */
export function latestTempLogs(logs: TempLog[]): TempLog[] {
  const map = new Map<string, TempLog>();
  [...logs].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()).forEach((log) => { if (!map.has(log.area)) map.set(log.area, log); });
  return Array.from(map.values());
}

export const tempOk = (log: TempLog) => log.value >= log.min && log.value <= log.max;

const byNewest = <T extends { at?: string }>(a: T, b: T) => new Date(b.at ?? 0).getTime() - new Date(a.at ?? 0).getTime();

/**
 * Foglio di lavoro di una giornata (oggi o archivio ASL).
 * Note, controlli HACCP, rinfreschi e resi sono filtrati ESCLUSIVAMENTE sul giorno richiesto.
 * Scaletta e impasti in corso sono mostrati solo per la giornata odierna; per i giorni passati
 * si riportano i lotti creati in quella data.
 */
const kgText = (value: number) => `${value.toLocaleString("it-IT", { maximumFractionDigits: 3 })} kg`;

/** Righe «lotto usato» da un elenco di scarichi (impasto o rinfresco), con fornitore e DDT presi dal magazzino. */
function lotRows(label: string, usage: FlourUsage[], stockItems: StockItem[]) {
  return usage.map((use) => {
    const stock = use.stockId ? stockItems.find((item) => item.id === use.stockId) : undefined;
    const source = [stock?.supplier, stock?.ddt ? `DDT ${stock.ddt}` : ""].filter(Boolean).join(" - ");
    return { batch: label, ingredient: use.ingredient ?? use.name, lot: use.unmatched ? (use.lot === "non scaricato" ? "Non scaricato dal magazzino" : "Non collegato al magazzino") : (use.lot || "—"), expiry: use.expiry ?? stock?.expiry ?? "—", kg: kgText(use.kg), supplier: use.unmatched ? "—" : (source || "—") };
  });
}

export function buildDailySheet(state: AppState, operator: string, day: Date = new Date(), labName = "") {
  const now = new Date();
  const isToday = dayKey(day) === dayKey(now);
  const temps = state.tempLogs.filter((log) => onDay(log.at, day)).sort(byNewest);
  const feedings = state.feedings.filter((item) => onDay(item.at, day)).sort(byNewest);
  const batches = state.batches.filter((batch) => onDay(batch.createdAt, day));
  return {
    date: day.toLocaleDateString("it-IT", { weekday: "long", day: "2-digit", month: "long", year: "numeric" }),
    fileDate: dayKey(day),
    isToday,
    printedAt: now.toLocaleString("it-IT"),
    shift: isToday ? currentShift(now) : "Archivio giornata",
    operator,
    lab: labName,
    schedule: isToday ? bakeSchedule(state) : [],
    doughs: batches.map((batch) => {
      const recipe = state.recipes.find((item) => item.id === batch.recipeId);
      // «Farina scaricata»: solo farine e semole (lo scarico comprende anche sale, lievito e altri ingredienti).
      const flour = (batch.flourUsage ?? []).filter((item) => !item.unmatched && isFlourName(item.ingredient ?? item.name)).reduce((sum, item) => sum + item.kg, 0);
      const hydration = batch.recipeSnapshot ? analyzeRecipe(batch.recipeSnapshot.ingredients).hydration : recipe?.hydration;
      return { product: batch.product, quantity: batch.quantity, stage: batch.stage, hydration: hydration !== undefined ? `${hydration}%` : "—", flour: flour > 0 ? `${flour.toLocaleString("it-IT")} kg` : "—", operator: batch.operator ?? "—", produced: batch.closedAt ? `${(batch.producedQty ?? 0).toLocaleString("it-IT")} ${batch.producedUnit ?? ""}${batch.wasteKg ? ` · scarti ${batch.wasteKg.toLocaleString("it-IT")} kg` : ""}`.trim() : "non chiuso" };
    }),
    temps: temps.map((log) => ({ area: log.area, value: formatTemp(log.value), range: formatRange(log.min, log.max), ok: tempOk(log), time: formatDateTime(log.at), operator: log.operator, action: (log.actions ?? []).map((item) => item.text).join("; "), correction: log.reason ? `Rettificato (era ${formatTemp(log.previousValue ?? NaN)}): ${log.reason}` : "" })),
    feedings: feedings.map((item) => ({ starter: starterOf(item) as StarterType, time: formatDateTime(item.at), ratio: item.ratio, temp: `${item.ambientTemp}°C${item.coreTemp !== undefined ? ` (cuore ${item.coreTemp}°C)` : ""}`, extra: starterOf(item) === "Licoli" ? (item.ph ? `pH ${item.ph.toLocaleString("it-IT")}` : "—") : item.binding ?? "—", peak: formatClock(feedingPeak(item).readyAt.toISOString()), operator: item.operator, flour: item.flourG !== undefined ? `${item.flourG.toLocaleString("it-IT")} g${item.flourUsage?.length ? " - lotto " + item.flourUsage.map((use) => use.unmatched ? "non collegato" : use.lot).join(", ") : ""}` : "non registrata" })),
    // Tracciabilità interna: per ogni impasto e rinfresco del giorno, i lotti di materia prima scaricati dal magazzino.
    ingredientLots: [
      ...batches.flatMap((batch) => {
        const label = `${batch.product} (${batch.quantity})`;
        if (!batch.flourUsage?.length) return [{ batch: label, ingredient: "—", lot: "Scarico magazzino non ancora effettuato", expiry: "—", kg: "—", supplier: "—" }];
        return lotRows(label, batch.flourUsage, state.stock);
      }),
      ...feedings.flatMap((item) => lotRows(`Rinfresco ${starterLabel(starterOf(item) as StarterType)} (${formatClock(item.at)})`, item.flourUsage ?? [], state.stock)),
    ],
    // Merci ricevute nel giorno (un passo indietro nella filiera: chi ha fornito cosa, con quale lotto e documento).
    receipts: state.stock.filter((item) => item.receivedAt && onDay(item.receivedAt, day)).sort((a, b) => byNewest({ at: a.receivedAt }, { at: b.receivedAt })).map((item) => ({
      name: item.name, lot: item.lot || "—", expiry: item.expiry || "—",
      qty: item.qtyReceived !== undefined ? `${item.qtyReceived.toLocaleString("it-IT", { maximumFractionDigits: 3 })} ${item.unit}` : "—",
      supplier: item.supplier || "—", ddt: item.ddt || "—",
      allergens: (item.allergens?.length ? item.allergens : item.allergen ? [item.allergen] : []).join(", ") || "—",
      time: formatDateTime(item.receivedAt as string), operator: item.operator ?? "—",
    })),
    notes: state.notes.filter((note) => onDay(note.at, day)).sort(byNewest),
    returns: state.returns.filter((item) => onDay(item.at, day)),
  };
}

export type DailySheet = ReturnType<typeof buildDailySheet>;
