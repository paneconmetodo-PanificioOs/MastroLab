import type { Batch, Feeding, Recipe, StockItem, TempLog } from "@/src/mastrolab-data";
import { starterTodo } from "@/src/utils/starter-schedule";
import type { AreaStatus } from "@/src/utils/haccp-status";
import { expiryState } from "@/src/utils/stock";

export type TodoTarget = "temp" | "haccp" | "production" | "feeding-licoli" | "feeding-madre";
export type TodoItem = { id: string; icon: "thermometer-outline" | "alert-circle-outline" | "timer-outline" | "checkmark-done-outline" | "cube-outline" | "flask-outline"; text: string; urgent: boolean; target: TodoTarget; area?: string };

const min = (ms: number) => Math.round(ms / 60000);

/**
 * Cosa richiede attenzione adesso, dal più urgente: azioni correttive mancanti, controlli in ritardo,
 * fasi di lavorazione scadute o in scadenza, lotti sfornati da chiudere, scorte e scadenze.
 * Solo dati realmente registrati: nessuna stima.
 */
export function buildTodo(input: { areas: AreaStatus[]; batches: Batch[]; stock: StockItem[]; recipes?: Recipe[]; feedings?: Feeding[]; now?: number }): TodoItem[] {
  const now = input.now ?? Date.now();
  const items: TodoItem[] = [];

  for (const area of input.areas) {
    const last: TempLog | undefined = area.last;
    if (area.state === "alarm" && last) {
      items.push(last.actions?.length
        ? { id: `repeat-${area.area}`, icon: "thermometer-outline", text: `Ripetere il controllo: ${area.area} (ultimo ${String(last.value).replace(".", ",")} °C)`, urgent: false, target: "temp", area: area.area }
        : { id: `action-${area.area}`, icon: "alert-circle-outline", text: `Azione correttiva da registrare: ${area.area} a ${String(last.value).replace(".", ",")} °C`, urgent: true, target: "haccp" });
    } else if (area.state === "missing") {
      items.push({ id: `missing-${area.area}`, icon: "thermometer-outline", text: `Nessun controllo registrato: ${area.area}`, urgent: false, target: "temp", area: area.area });
    } else if (area.state === "late") {
      const hours = Math.floor(area.hoursSince ?? 0);
      items.push({ id: `late-${area.area}`, icon: "thermometer-outline", text: `Controllo in ritardo: ${area.area} (ultimo ${hours} h fa, previsto ogni ${area.everyHours} h)`, urgent: true, target: "temp", area: area.area });
    }
  }

  for (const batch of input.batches) {
    if (batch.stage !== "Sfornato" && batch.timerEndsAt) {
      const left = new Date(batch.timerEndsAt).getTime() - now;
      if (left <= 0) items.push({ id: `timer-${batch.id}`, icon: "timer-outline", text: `${batch.product}: fase «${batch.stage}» terminata da ${min(-left)} min`, urgent: true, target: "production" });
      else if (left <= 10 * 60000) items.push({ id: `timer-${batch.id}`, icon: "timer-outline", text: `${batch.product}: fase «${batch.stage}» termina tra ${min(left)} min`, urgent: false, target: "production" });
    }
    if (batch.stage === "Sfornato" && !batch.closedAt) {
      items.push({ id: `close-${batch.id}`, icon: "checkmark-done-outline", text: `Chiudi il lotto: ${batch.product} (quantità prodotta e scarti)`, urgent: false, target: "production" });
    }
  }

  for (const item of input.stock) {
    if (item.qty <= 0) continue;
    const state = expiryState(item.expiry, now);
    if (state === "expired") items.push({ id: `exp-${item.id}`, icon: "alert-circle-outline", text: `Scaduto in magazzino: ${item.name} (lotto ${item.lot})`, urgent: true, target: "haccp" });
    else if (state === "soon") items.push({ id: `soon-${item.id}`, icon: "cube-outline", text: `In scadenza: ${item.name} (lotto ${item.lot}, ${item.expiry})`, urgent: false, target: "haccp" });
    if (item.qty < item.min) items.push({ id: `low-${item.id}`, icon: "cube-outline", text: `Da riordinare: ${item.name} (${item.qty} ${item.unit}, minimo ${item.min})`, urgent: false, target: "haccp" });
  }

  items.push(...starterTodo({ recipes: input.recipes ?? [], feedings: input.feedings ?? [] }, now));

  return items.sort((a, b) => Number(b.urgent) - Number(a.urgent));
}
