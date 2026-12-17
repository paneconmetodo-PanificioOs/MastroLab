import { useState, type ReactNode } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { useAuth } from "@/src/utils/auth";
import { useTheme } from "@/src/theme";

export function AuthGate({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const { colors } = useTheme();

  if (status === "loading") {
    return <View style={[styles.center, { backgroundColor: colors.surface }]}><ActivityIndicator color={colors.brand} size="large" /></View>;
  }
  if (status === "recovery") return <NewPasswordScreen />;
  if (status === "error") return <LoadErrorScreen />;
  if (status === "signedOut") return <LoginScreen />;
  if (status === "needsTenant") return <CreateTenantScreen />;
  return <View style={{ flex: 1 }}>{children}</View>;
}

function Shell({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1, backgroundColor: colors.surface }}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={[styles.card, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
          <Text style={[styles.brand, { color: colors.brand }]}>MASTROLAB</Text>
          <Text style={[styles.tagline, { color: colors.muted, fontWeight: "700" }]}>un prodotto di @paneconmetodo</Text>
          <Text style={[styles.tagline, { color: colors.muted }]}>Gestionale per laboratori alimentari · Il tuo laboratorio. Tutto sotto controllo.</Text>
          <Text style={[styles.title, { color: colors.onSurface }]}>{title}</Text>
          <Text style={[styles.subtitle, { color: colors.muted }]}>{subtitle}</Text>
          {children}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Field({ label, value, onChangeText, secure, keyboard, testID, autoComplete }: { label: string; value: string; onChangeText: (v: string) => void; secure?: boolean; keyboard?: "email-address" | "default"; testID: string; autoComplete?: "email" | "password" | "new-password" | "name" | "off" }) {
  const { colors } = useTheme();
  return (
    <View style={{ marginTop: 14 }}>
      <Text style={[styles.label, { color: colors.muted }]}>{label}</Text>
      <TextInput
        testID={testID}
        value={value}
        onChangeText={onChangeText}
        secureTextEntry={secure}
        keyboardType={keyboard ?? "default"}
        autoCapitalize={keyboard === "email-address" || secure ? "none" : "sentences"}
        autoCorrect={false}
        autoComplete={autoComplete}
        style={[styles.input, { borderColor: colors.borderStrong, color: colors.onSurface, backgroundColor: colors.surface }]}
      />
    </View>
  );
}

function PrimaryButton({ label, onPress, busy, testID }: { label: string; onPress: () => void; busy: boolean; testID: string }) {
  const { colors } = useTheme();
  return (
    <Pressable testID={testID} disabled={busy} onPress={onPress} style={({ pressed }) => [styles.button, { backgroundColor: colors.action, opacity: busy || pressed ? 0.7 : 1 }]}>
      {busy ? <ActivityIndicator color={colors.onAction} /> : <Text style={[styles.buttonText, { color: colors.onAction }]}>{label}</Text>}
    </Pressable>
  );
}

function Message({ error, info }: { error: string | null; info: string | null }) {
  const { colors } = useTheme();
  if (!error && !info) return null;
  return <Text testID="auth-message" style={{ marginTop: 14, fontSize: 13, lineHeight: 19, fontWeight: "700", color: error ? colors.error : colors.success }}>{error ?? info}</Text>;
}

function LoginScreen() {
  const { signIn, signUp, resetPassword, configured } = useAuth();
  const { colors } = useTheme();
  const [mode, setMode] = useState<"login" | "signup" | "reset">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const switchTo = (next: "login" | "signup" | "reset") => { setMode(next); setError(null); setInfo(null); };

  const submit = async () => {
    setError(null);
    setInfo(null);
    if (!email.includes("@")) return setError("Inserisci un'email valida.");
    if (mode === "login" && password.length === 0) return setError("Inserisci la password.");
    if (mode === "signup" && password.length < 12) return setError("La password deve avere almeno 12 caratteri.");
    setBusy(true);
    const result = mode === "reset" ? await resetPassword(email) : mode === "login" ? await signIn(email, password) : await signUp(email, password);
    setBusy(false);
    if (result.error) setError(result.error);
    else if (result.info) { setInfo(result.info); setMode("login"); }
  };

  const titles = { login: "Accedi al laboratorio", signup: "Crea il tuo account", reset: "Recupera la password" };
  const subtitles = { login: "Entra con le credenziali del tuo laboratorio.", signup: "Al passo dopo scegli: registrare il tuo laboratorio, con 7 giorni di prova gratuita, oppure entrare in uno esistente con il codice di invito.", reset: "Ti inviamo un'email con il link per sceglierne una nuova." };

  return (
    <Shell title={titles[mode]} subtitle={subtitles[mode]}>
      {!configured ? <Text style={{ marginTop: 14, color: colors.error, fontWeight: "700" }}>Configurazione mancante: imposta EXPO_PUBLIC_SUPABASE_URL ed EXPO_PUBLIC_SUPABASE_KEY.</Text> : null}
      <Field testID="auth-email" label="EMAIL" value={email} onChangeText={setEmail} keyboard="email-address" autoComplete="email" />
      {mode !== "reset" ? <Field testID="auth-password" label="PASSWORD" value={password} onChangeText={setPassword} secure autoComplete={mode === "login" ? "password" : "new-password"} /> : null}
      <Message error={error} info={info} />
      <PrimaryButton testID="auth-submit" label={mode === "login" ? "Accedi" : mode === "signup" ? "Registrati" : "Invia il link"} onPress={() => void submit()} busy={busy} />
      {mode === "login" ? <Pressable testID="auth-forgot" onPress={() => switchTo("reset")} style={styles.link}><Text style={{ color: colors.muted, fontWeight: "800", fontSize: 13 }}>Password dimenticata?</Text></Pressable> : null}
      <Pressable testID="auth-toggle" onPress={() => switchTo(mode === "login" ? "signup" : "login")} style={styles.link}>
        <Text style={{ color: colors.brand, fontWeight: "800", fontSize: 13 }}>{mode === "login" ? "Non hai un account? Registrati" : mode === "signup" ? "Hai già un account? Accedi" : "Torna all'accesso"}</Text>
      </Pressable>
    </Shell>
  );
}

function LoadErrorScreen() {
  const { retryMembership, signOut } = useAuth();
  const { colors } = useTheme();
  return (
    <Shell title="Connessione non disponibile" subtitle="Non riesco a caricare il tuo laboratorio. Hai ancora l'accesso: controlla la rete e riprova.">
      <PrimaryButton testID="load-retry" label="Riprova" onPress={() => void retryMembership()} busy={false} />
      <Pressable onPress={() => void signOut()} style={styles.link}><Text style={{ color: colors.muted, fontWeight: "800", fontSize: 13 }}>Esci</Text></Pressable>
    </Shell>
  );
}

function NewPasswordScreen() {
  const { setNewPassword, signOut } = useAuth();
  const { colors } = useTheme();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    if (password.length < 12) return setError("La password deve avere almeno 12 caratteri.");
    if (password !== confirm) return setError("Le due password non coincidono.");
    setBusy(true);
    const result = await setNewPassword(password);
    setBusy(false);
    if (result.error) setError(result.error);
  };

  return (
    <Shell title="Scegli una nuova password" subtitle="Dopo il salvataggio entri direttamente nel laboratorio.">
      <Field testID="new-password" label="NUOVA PASSWORD" value={password} onChangeText={setPassword} secure autoComplete="new-password" />
      <Field testID="new-password-confirm" label="RIPETI LA PASSWORD" value={confirm} onChangeText={setConfirm} secure autoComplete="new-password" />
      <Message error={error} info={null} />
      <PrimaryButton testID="new-password-submit" label="Salva la password" onPress={() => void submit()} busy={busy} />
      <Pressable onPress={() => void signOut()} style={styles.link}><Text style={{ color: colors.muted, fontWeight: "800", fontSize: 13 }}>Annulla</Text></Pressable>
    </Shell>
  );
}

function CreateTenantScreen() {
  const { createTenant, acceptInvite, signOut } = useAuth();
  const { colors } = useTheme();
  const [mode, setMode] = useState<"create" | "join">("create");
  const [name, setName] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    if (displayName.trim().length < 2) {
      setError("Inserisci il tuo nome: comparirà nelle firme.");
      return;
    }
    if (mode === "create" && name.trim().length < 2) {
      setError("Inserisci il nome del tuo laboratorio.");
      return;
    }
    if (mode === "join" && code.replace(/[^A-Za-z0-9]/g, "").length < 8) {
      setError("Inserisci il codice di invito che ti ha dato l'amministratore.");
      return;
    }
    setBusy(true);
    const result = mode === "create" ? await createTenant(name, displayName) : await acceptInvite(code, displayName);
    setBusy(false);
    if (result.error) setError(result.error);
  };

  return (
    <Shell
      title={mode === "create" ? "Registra il tuo laboratorio" : "Entra nel laboratorio"}
      subtitle={mode === "create" ? "Sarai l'amministratore: potrai poi invitare colleghi e impostare operatori, celle e ricette. La prova gratuita di 7 giorni parte subito, senza carta di pagamento." : "Usa il codice che ti ha dato l'amministratore del laboratorio."}
    >
      <View style={{ flexDirection: "row", gap: 8, marginTop: 16 }}>
        {(["create", "join"] as const).map((value) => {
          const active = mode === value;
          return (
            <Pressable key={value} testID={`tenant-mode-${value}`} accessibilityRole="button" onPress={() => { setMode(value); setError(null); }} style={{ flex: 1, minHeight: 56, borderRadius: 12, borderWidth: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 8, backgroundColor: active ? colors.action : colors.surfaceTertiary, borderColor: active ? colors.action : colors.border }}>
              <Text style={{ color: active ? colors.onAction : colors.onSurfaceTertiary, fontWeight: "800", fontSize: 13, textAlign: "center" }}>{value === "create" ? "Nuovo laboratorio" : "Ho un codice di invito"}</Text>
            </Pressable>
          );
        })}
      </View>
      {mode === "create" ? (
        <Field testID="tenant-name" label="NOME DEL LABORATORIO" value={name} onChangeText={setName} autoComplete="off" />
      ) : (
        <Field testID="invite-code" label="CODICE DI INVITO" value={code} onChangeText={setCode} autoComplete="off" />
      )}
      <Field testID="tenant-display-name" label="IL TUO NOME" value={displayName} onChangeText={setDisplayName} autoComplete="name" />
      <Message error={error} info={null} />
      <PrimaryButton testID="tenant-submit" label={mode === "create" ? "Crea laboratorio" : "Entra"} onPress={() => void submit()} busy={busy} />
      <Pressable onPress={() => void signOut()} style={styles.link}><Text style={{ color: colors.muted, fontWeight: "800", fontSize: 13 }}>Esci</Text></Pressable>
    </Shell>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  scroll: { flexGrow: 1, alignItems: "center", justifyContent: "center", padding: 20 },
  card: { width: "100%", maxWidth: 440, borderRadius: 18, borderWidth: 1, padding: 22 },
  brand: { fontSize: 11, fontWeight: "900", letterSpacing: 1.4 },
  tagline: { fontSize: 11, lineHeight: 16, marginTop: 2 },
  title: { fontSize: 24, fontWeight: "900", letterSpacing: -0.6, marginTop: 6 },
  subtitle: { fontSize: 13, lineHeight: 19, marginTop: 6 },
  label: { fontSize: 11, fontWeight: "800", marginBottom: 6 },
  input: { minHeight: 46, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, fontSize: 15 },
  button: { minHeight: 48, borderRadius: 12, alignItems: "center", justifyContent: "center", marginTop: 20 },
  buttonText: { fontSize: 15, fontWeight: "900" },
  link: { minHeight: 44, alignItems: "center", justifyContent: "center", marginTop: 8 },
});
