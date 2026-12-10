import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Platform } from "react-native";
import type { Session } from "@supabase/supabase-js";

import { emptySettings, parseSettings, type LabSettings } from "@/src/utils/lab-settings";
import { startedInRecovery, supabase, supabaseConfigured } from "@/src/utils/supabase";
import { setSyncTenant } from "@/src/utils/sync";

export type Role = "admin" | "capoturno" | "operatore";
export type Membership = { tenantId: string; tenantName: string; role: Role; displayName: string; settings: LabSettings; planStatus?: string; activeUntil?: string | null };
export type AuthStatus = "loading" | "signedOut" | "needsTenant" | "ready" | "recovery" | "error";

type AuthResult = { error: string | null; info?: string };

type AuthContextValue = {
  status: AuthStatus;
  session: Session | null;
  membership: Membership | null;
  configured: boolean;
  signIn: (email: string, password: string) => Promise<AuthResult>;
  signUp: (email: string, password: string) => Promise<AuthResult>;
  signOut: () => Promise<void>;
  retryMembership: () => Promise<void>;
  resetPassword: (email: string) => Promise<AuthResult>;
  setNewPassword: (password: string) => Promise<AuthResult>;
  createTenant: (name: string, displayName: string) => Promise<AuthResult>;
  acceptInvite: (code: string, displayName: string) => Promise<AuthResult>;
  updateLab: (patch: { name?: string; settings?: Partial<LabSettings> }) => Promise<AuthResult>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function friendlyError(message: string): string {
  const text = message.toLowerCase();
  if (text.includes("invalid login credentials")) return "Email o password non corrette.";
  if (text.includes("email not confirmed")) return "Conferma prima l'indirizzo email dal messaggio che ti abbiamo inviato.";
  if (text.includes("already registered")) return "Esiste già un account con questa email: prova ad accedere.";
  if (text.includes("password should be at least")) return "La password deve avere almeno 12 caratteri.";
  if (text.includes("should be different from the old password")) return "La nuova password deve essere diversa dalla precedente.";
  if (text.includes("auth session missing")) return "Il link è scaduto: richiedi un nuovo messaggio dalla schermata di accesso.";
  if (text.includes("rate limit")) return "Troppi tentativi ravvicinati: riprova tra qualche minuto.";
  if (text.includes("failed to fetch") || text.includes("network")) return "Connessione assente o server non raggiungibile.";
  return message;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [session, setSession] = useState<Session | null>(null);
  const [membership, setMembership] = useState<Membership | null>(null);
  const recoveryRef = useRef(startedInRecovery);

  const loadMembership = useCallback(async (current: Session | null) => {
    if (!current) {
      setSyncTenant(null);
      setMembership(null);
      setStatus("signedOut");
      return;
    }
    const { data, error } = await supabase
      .from("members")
      .select("tenant_id, role, display_name, tenants(name, settings, plan_status, active_until)")
      .eq("user_id", current.user.id)
      .limit(1);
    if (error) {
      // Rete assente o server non raggiungibile: la sessione resta valida, si può riprovare. Non è un logout.
      setSyncTenant(null);
      setMembership(null);
      setStatus("error");
      return;
    }
    const row = (data?.[0] ?? null) as any;
    if (!row) {
      setSyncTenant(null);
      setMembership(null);
      setStatus("needsTenant");
      return;
    }
    const tenantRel = Array.isArray(row.tenants) ? row.tenants[0] : row.tenants;
    const next: Membership = {
      tenantId: row.tenant_id,
      tenantName: tenantRel?.name ?? "Laboratorio",
      role: row.role,
      displayName: row.display_name,
      settings: tenantRel ? parseSettings(tenantRel.settings) : emptySettings(),
      planStatus: typeof tenantRel?.plan_status === "string" ? tenantRel.plan_status : undefined,
      activeUntil: typeof tenantRel?.active_until === "string" ? tenantRel.active_until : null,
    };
    setSyncTenant(next.tenantId); // prima di "ready": l'app parte già con il laboratorio giusto
    setMembership(next);
    setStatus("ready");
  }, []);

  useEffect(() => {
    if (!supabaseConfigured) {
      setStatus("signedOut");
      return;
    }
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setSession(data.session);
      if (recoveryRef.current && data.session) {
        setStatus("recovery");
        return;
      }
      recoveryRef.current = false;
      void loadMembership(data.session);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((event, next) => {
      if (event === "TOKEN_REFRESHED") return;
      setSession(next);
      if (event === "PASSWORD_RECOVERY") {
        recoveryRef.current = true;
        setStatus("recovery");
        return;
      }
      if (event === "SIGNED_OUT") recoveryRef.current = false;
      if (recoveryRef.current && next) return; // durante il recupero si resta sulla schermata della nuova password
      // Rinviato: dentro il callback non si devono attendere altre chiamate a supabase.
      setTimeout(() => { if (active) void loadMembership(next); }, 0);
    });
    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [loadMembership]);

  const signIn = useCallback(async (email: string, password: string): Promise<AuthResult> => {
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    return { error: error ? friendlyError(error.message) : null };
  }, []);

  const signUp = useCallback(async (email: string, password: string): Promise<AuthResult> => {
    const { data, error } = await supabase.auth.signUp({ email: email.trim(), password });
    if (error) return { error: friendlyError(error.message) };
    if (!data.session) return { error: null, info: "Account creato. Controlla la posta per confermare l'indirizzo, poi accedi." };
    return { error: null };
  }, []);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
  }, []);

  const resetPassword = useCallback(async (email: string): Promise<AuthResult> => {
    const redirectTo = Platform.OS === "web" && typeof window !== "undefined" ? `${window.location.origin}${window.location.pathname}` : undefined;
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), redirectTo ? { redirectTo } : undefined);
    if (error) return { error: friendlyError(error.message) };
    return { error: null, info: "Se l'indirizzo è registrato, riceverai un messaggio con il link per scegliere una nuova password." };
  }, []);

  const reloadCurrent = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    await loadMembership(data.session);
  }, [loadMembership]);

  const setNewPassword = useCallback(async (password: string): Promise<AuthResult> => {
    const { error } = await supabase.auth.updateUser({ password });
    if (error) return { error: friendlyError(error.message) };
    recoveryRef.current = false;
    await reloadCurrent();
    return { error: null };
  }, [reloadCurrent]);

  const retryMembership = useCallback(async () => {
    setStatus("loading");
    await reloadCurrent();
  }, [reloadCurrent]);

  const createTenant = useCallback(async (name: string, displayName: string): Promise<AuthResult> => {
    const { error } = await supabase.rpc("create_tenant", { p_name: name, p_display_name: displayName });
    if (error) return { error: friendlyError(error.message) };
    await reloadCurrent();
    return { error: null };
  }, [reloadCurrent]);

  const acceptInvite = useCallback(async (code: string, displayName: string): Promise<AuthResult> => {
    const { error } = await supabase.rpc("accept_invite", { p_code: code, p_display_name: displayName });
    if (error) return { error: friendlyError(error.message) };
    await reloadCurrent();
    return { error: null };
  }, [reloadCurrent]);

  const updateLab = useCallback(async (patch: { name?: string; settings?: Partial<LabSettings> }): Promise<AuthResult> => {
    if (!membership) return { error: "Nessun laboratorio selezionato." };
    const nextSettings: LabSettings = { ...membership.settings, ...(patch.settings ?? {}) };
    const nextName = patch.name !== undefined ? patch.name.trim() : membership.tenantName;
    const { error } = await supabase
      .from("tenants")
      .update({ name: nextName, settings: nextSettings })
      .eq("id", membership.tenantId);
    if (error) return { error: friendlyError(error.message) };
    setMembership({ ...membership, tenantName: nextName, settings: nextSettings });
    return { error: null };
  }, [membership]);

  const value = useMemo<AuthContextValue>(
    () => ({ status, session, membership, configured: supabaseConfigured, signIn, signUp, signOut, retryMembership, resetPassword, setNewPassword, createTenant, acceptInvite, updateLab }),
    [status, session, membership, signIn, signUp, signOut, retryMembership, resetPassword, setNewPassword, createTenant, acceptInvite, updateLab],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth va usato dentro AuthProvider");
  return ctx;
}
