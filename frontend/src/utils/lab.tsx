import { useMemo } from "react";

import { useAuth, type Role } from "@/src/utils/auth";
import { emptySettings, type LabModules, type LabProfile, type LabSettings, type TempArea } from "@/src/utils/lab-settings";

export type LabInfo = {
  labName: string;
  role: Role;
  isAdmin: boolean;
  accountName: string;
  settings: LabSettings;
  /** Nomi per la firma: se l'amministratore non ne ha ancora inseriti, si usa il nome dell'account. */
  operators: string[];
  tempAreas: TempArea[];
  profile: LabProfile;
  modules: LabModules;
};

// Va usato solo dentro l'app: AuthGate la mostra soltanto con un laboratorio selezionato.
export function useLab(): LabInfo {
  const { membership } = useAuth();
  return useMemo<LabInfo>(() => {
    if (!membership) {
      return { labName: "Laboratorio", role: "operatore", isAdmin: false, accountName: "", settings: emptySettings(), operators: [""], tempAreas: [], profile: "panificio", modules: { lieviti: true, resi: true, richiami: true } };
    }
    const operators = membership.settings.operators.length > 0 ? membership.settings.operators : [membership.displayName];
    return {
      labName: membership.tenantName,
      role: membership.role,
      isAdmin: membership.role === "admin",
      accountName: membership.displayName,
      settings: membership.settings,
      operators,
      tempAreas: membership.settings.tempAreas,
      profile: membership.settings.profile,
      modules: membership.settings.modules,
    };
  }, [membership]);
}
