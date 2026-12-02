// Impostazioni del laboratorio, salvate nella colonna tenants.settings (JSON).
import { emptyRecallProfile, parseRecallProfile, type RecallProfile } from "@/src/utils/recall";

/** everyHours: ogni quante ore va registrato un controllo (dal piano di autocontrollo del laboratorio); se assente non si controlla l'età dell'ultima lettura. */
export type TempArea = { area: string; min: number; max: number; everyHours?: number };
export type LabProfile = "panificio" | "pasticceria" | "gastronomia" | "altro";
export type LabModules = { lieviti: boolean; resi: boolean };
export type LabSettings = { operators: string[]; tempAreas: TempArea[]; profile: LabProfile; modules: LabModules; /** Dati dell'operatore e modello per la comunicazione di richiamo all'ASL. */ recall: RecallProfile };

export const profileLabels: Record<LabProfile, string> = { panificio: "Panificio", pasticceria: "Pasticceria", gastronomia: "Gastronomia", altro: "Altro" };

/** Moduli attivi di partenza per ciascun profilo: l'amministratore può cambiarli. */
export const profileModules: Record<LabProfile, LabModules> = {
  panificio: { lieviti: true, resi: true },
  pasticceria: { lieviti: false, resi: true },
  gastronomia: { lieviti: false, resi: true },
  altro: { lieviti: false, resi: true },
};

export const emptySettings = (): LabSettings => ({ operators: [], tempAreas: [], profile: "panificio", modules: { ...profileModules.panificio }, recall: emptyRecallProfile() });

export function parseSettings(raw: unknown): LabSettings {
  const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const operators = Array.isArray(data.operators)
    ? data.operators.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : [];
  const tempAreas = Array.isArray(data.tempAreas)
    ? data.tempAreas
        .map((item) => item as Record<string, unknown>)
        .filter((item) => item && typeof item.area === "string" && typeof item.min === "number" && typeof item.max === "number")
        .map((item) => ({ area: String(item.area), min: Number(item.min), max: Number(item.max), ...(typeof item.everyHours === "number" && item.everyHours > 0 ? { everyHours: Number(item.everyHours) } : {}) }))
    : [];
  const profile: LabProfile = data.profile === "pasticceria" || data.profile === "gastronomia" || data.profile === "altro" ? data.profile : "panificio";
  const rawModules = (data.modules && typeof data.modules === "object" ? data.modules : {}) as Record<string, unknown>;
  // Laboratori già esistenti (senza impostazione): tutto attivo come prima.
  const modules: LabModules = { lieviti: typeof rawModules.lieviti === "boolean" ? rawModules.lieviti : true, resi: typeof rawModules.resi === "boolean" ? rawModules.resi : true };
  return { operators, tempAreas, profile, modules, recall: parseRecallProfile(data.recall) };
}
