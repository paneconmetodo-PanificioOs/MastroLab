import type { TempLog } from "@/src/panificio-data";
import type { TempArea } from "@/src/utils/lab-settings";

export type AreaState = "ok" | "alarm" | "missing" | "late";
export type AreaStatus = { area: string; state: AreaState; last?: TempLog; hoursSince?: number; everyHours?: number };

/**
 * Stato di ogni cella impostata, non solo di quelle con letture:
 *  - alarm: l'ultima lettura è fuori soglia;
 *  - missing: nessun controllo registrato;
 *  - late: l'ultimo controllo è più vecchio della frequenza impostata (se impostata);
 *  - ok: controllo presente, nelle soglie e (se impostata) recente.
 * Si valutano le soglie dell'impostazione attuale della cella, quelle salvate nella lettura servono solo allo storico.
 */
export function areaStatuses(areas: TempArea[], logs: TempLog[], now: number = Date.now()): AreaStatus[] {
  return areas.map((area) => {
    const last = logs
      .filter((log) => log.area === area.area)
      .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())[0];
    if (!last) return { area: area.area, state: "missing" as const, everyHours: area.everyHours };
    const hoursSince = (now - new Date(last.at).getTime()) / 3600000;
    if (last.value < area.min || last.value > area.max) return { area: area.area, state: "alarm" as const, last, hoursSince, everyHours: area.everyHours };
    if (area.everyHours && hoursSince > area.everyHours) return { area: area.area, state: "late" as const, last, hoursSince, everyHours: area.everyHours };
    return { area: area.area, state: "ok" as const, last, hoursSince, everyHours: area.everyHours };
  });
}

export function summarizeAreas(statuses: AreaStatus[]): { alarms: AreaStatus[]; toCheck: AreaStatus[]; text: string } {
  const alarms = statuses.filter((item) => item.state === "alarm");
  const toCheck = statuses.filter((item) => item.state === "missing" || item.state === "late");
  let text = "Tutte le aree controllate e nelle soglie impostate.";
  if (statuses.length === 0) text = "Nessuna cella impostata: l'amministratore può aggiungerle in Impostazioni.";
  else if (alarms.length > 0) text = `Azione correttiva richiesta: ${alarms.map((item) => item.area).join(", ")}.`;
  else if (toCheck.length > 0) text = `Controllo da registrare: ${toCheck.map((item) => item.area).join(", ")}.`;
  return { alarms, toCheck, text };
}
