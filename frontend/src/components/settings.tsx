import { Ionicons } from "@expo/vector-icons";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { Card, SectionTitle } from "@/src/components/mastrolab-ui";
import { useTheme } from "@/src/theme";
import { useAuth, type Role } from "@/src/utils/auth";
import { exportAllData, haccpCsv, saveTextFile } from "@/src/utils/export-data";
import { profileLabels, profileModules, type LabModules, type LabProfile } from "@/src/utils/lab-settings";
import { confirmAsync } from "@/src/utils/confirm";
import { useLab } from "@/src/utils/lab";
import { DEFAULT_RECALL_TEMPLATE, recallFieldNames, type RecallProfile } from "@/src/utils/recall";
import { discardIssues, getLocalSaveError, getSyncIssues, retryIssues, subscribeIssues, type SyncIssue } from "@/src/utils/sync";
import { supabase } from "@/src/utils/supabase";

const roleLabels: Record<Role, string> = { admin: "Amministratore", capoturno: "Responsabile", operatore: "Operatore" };
const roles: Role[] = ["admin", "capoturno", "operatore"];
const parseNum = (value: string) => (value.trim() === "" ? NaN : Number(value.replace(",", ".")));
const formatCode = (code: string) => (code.length === 16 ? code.match(/.{4}/g)!.join("-") : code.length === 10 ? `${code.slice(0, 5)}-${code.slice(5)}` : code);

type Feedback = { text: string; error: boolean } | null;

function Note({ feedback }: { feedback: Feedback }) {
  const { colors } = useTheme();
  if (!feedback) return null;
  return <Text style={{ marginTop: 10, fontSize: 12, fontWeight: "800", color: feedback.error ? colors.error : colors.success }}>{feedback.text}</Text>;
}

function Hint({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  return <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 18, marginBottom: 12 }}>{children}</Text>;
}

function Input({ value, onChangeText, placeholder, numeric, flex, testID }: { value: string; onChangeText: (v: string) => void; placeholder?: string; numeric?: boolean; flex?: number; testID?: string }) {
  const { colors } = useTheme();
  return (
    <TextInput
      testID={testID}
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      placeholderTextColor={colors.placeholder}
      keyboardType={numeric ? "numbers-and-punctuation" : "default"}
      autoCorrect={false}
      style={[styles.input, { flex: flex ?? 1, backgroundColor: colors.surfaceTertiary, color: colors.onSurface, borderColor: colors.border }]}
    />
  );
}

function Button({ label, onPress, icon, busy, kind = "primary", testID }: { label: string; onPress: () => void; icon?: keyof typeof Ionicons.glyphMap; busy?: boolean; kind?: "primary" | "outline" | "danger"; testID?: string }) {
  const { colors } = useTheme();
  const bg = kind === "primary" ? colors.brand : kind === "danger" ? colors.error : "transparent";
  const fg = kind === "outline" ? colors.onSurface : colors.onAction;
  return (
    <Pressable testID={testID} disabled={busy} onPress={onPress} style={({ pressed }) => [styles.button, { backgroundColor: bg, borderColor: kind === "outline" ? colors.borderStrong : bg, opacity: busy || pressed ? 0.7 : 1 }]}>
      {busy ? <ActivityIndicator color={fg} /> : (<>{icon ? <Ionicons name={icon} size={16} color={fg} /> : null}<Text style={{ color: fg, fontWeight: "900", fontSize: 13 }}>{label}</Text></>)}
    </Pressable>
  );
}

function ListRow({ title, subtitle, onRemove, testID }: { title: string; subtitle?: string; onRemove?: () => void; testID?: string }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.row, { borderBottomColor: colors.divider }]}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: colors.onSurface, fontWeight: "800", fontSize: 14 }}>{title}</Text>
        {subtitle ? <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2 }}>{subtitle}</Text> : null}
      </View>
      {onRemove ? (
        <Pressable testID={testID} accessibilityLabel={`Rimuovi ${title}`} onPress={onRemove} hitSlop={8} style={styles.iconBtn}>
          <Ionicons name="trash-outline" size={19} color={colors.error} />
        </Pressable>
      ) : null}
    </View>
  );
}

function LabNameSection() {
  const { updateLab } = useAuth();
  const lab = useLab();
  const [name, setName] = useState(lab.labName);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);

  const save = async () => {
    if (name.trim().length < 2) return setFeedback({ text: "Il nome deve avere almeno 2 caratteri.", error: true });
    setBusy(true);
    const result = await updateLab({ name });
    setBusy(false);
    setFeedback(result.error ? { text: result.error, error: true } : { text: "Nome salvato.", error: false });
  };

  return (
    <Card>
      <SectionTitle eyebrow="Laboratorio" title="Nome del laboratorio" />
      <Hint>Compare in alto nell&apos;app, nel saluto e nei fogli stampati per l&apos;ASL.</Hint>
      <View style={styles.inline}><Input testID="settings-lab-name" value={name} onChangeText={setName} placeholder="Es. Laboratorio Rossi" /><Button label="Salva" onPress={() => void save()} busy={busy} /></View>
      <Note feedback={feedback} />
    </Card>
  );
}

function ProfileSection() {
  const { updateLab } = useAuth();
  const { colors } = useTheme();
  const lab = useLab();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const profiles = Object.keys(profileLabels) as LabProfile[];

  const save = async (patch: { profile?: LabProfile; modules?: LabModules }) => {
    setBusy(true);
    const result = await updateLab({ settings: { ...patch, profileChosen: true } });
    setBusy(false);
    setFeedback(result.error ? { text: result.error, error: true } : { text: "Salvato.", error: false });
  };

  const toggles: { key: keyof LabModules; label: string; hint: string }[] = [
    { key: "lieviti", label: "Lievito madre e licoli", hint: "Rinfreschi, avvisi e schede nella produzione." },
    { key: "resi", label: "Resi e invenduto", hint: "Registro dell'invenduto e del recupero, in Controlli." },
    { key: "richiami", label: "Richiami e ritiri", hint: "Dal lotto di una materia prima agli impasti coinvolti e alla comunicazione all'ASL." },
  ];

  return (
    <Card>
      <SectionTitle eyebrow="Laboratorio" title="Tipo di laboratorio e funzioni" />
      <Hint>Scegliere il tipo imposta le funzioni di partenza. Puoi sempre attivarle o disattivarle una per una.</Hint>
      <View style={styles.chips}>
        {profiles.map((profile) => {
          const active = lab.profile === profile;
          return (
            <Pressable key={profile} testID={`profile-${profile}`} disabled={busy} onPress={() => void save({ profile, modules: { ...profileModules[profile] } })} style={[styles.chip, { backgroundColor: active ? colors.action : colors.surfaceTertiary, borderColor: active ? colors.brand : colors.border }]}>
              <Text style={{ color: active ? colors.onAction : colors.onSurfaceTertiary, fontSize: 12, fontWeight: "800" }}>{profileLabels[profile]}</Text>
            </Pressable>
          );
        })}
      </View>
      {toggles.map((item) => {
        const on = lab.modules[item.key];
        return (
          <Pressable key={item.key} testID={`module-${item.key}`} disabled={busy} accessibilityRole="switch" accessibilityState={{ checked: on }} onPress={() => void save({ modules: { ...lab.modules, [item.key]: !on } })} style={[styles.row, { borderBottomColor: colors.divider }]}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.onSurface, fontWeight: "800", fontSize: 14 }}>{item.label}</Text>
              <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2 }}>{item.hint}</Text>
            </View>
            <Ionicons name={on ? "toggle" : "toggle-outline"} size={34} color={on ? colors.brand : colors.muted} />
          </Pressable>
        );
      })}
      <Note feedback={feedback} />
    </Card>
  );
}

const recallFieldLabels: [keyof Omit<RecallProfile, "template">, string][] = [
  ["businessName", "Ragione sociale"], ["address", "Indirizzo (via, numero, CAP, città)"], ["vatNumber", "Partita IVA"], ["registration", "N. registrazione/riconoscimento sanitario"],
  ["phone", "Telefono"], ["email", "E-mail"], ["responsible", "Responsabile che firma"], ["aslName", "ASL competente (nome del servizio)"], ["aslPec", "PEC dell'ASL"],
];

function RecallProfileSection() {
  const { updateLab } = useAuth();
  const { colors } = useTheme();
  const lab = useLab();
  const [profile, setProfile] = useState<RecallProfile>(lab.settings.recall);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const customised = profile.template.trim().length > 0;

  const save = async () => {
    setBusy(true);
    const result = await updateLab({ settings: { recall: profile } });
    setBusy(false);
    setFeedback(result.error ? { text: result.error, error: true } : { text: "Dati per i richiami salvati.", error: false });
  };

  return (
    <Card>
      <SectionTitle eyebrow="Richiami e ASL" title="Dati per la comunicazione di richiamo" />
      <Hint>Si inseriscono nel testo da inviare all&apos;ASL quando apri un richiamo. Il modello è generico e non sostituisce il modulo della tua ASL o Regione: se te lo chiedono, personalizzalo qui sotto.</Hint>
      {recallFieldLabels.map(([key, label]) => (
        <View key={key} style={{ marginBottom: 8 }}>
          <Text style={{ color: colors.muted, fontSize: 11, fontWeight: "800", marginBottom: 4 }}>{label}</Text>
          <View style={styles.inline}><Input testID={`recall-profile-${key}`} value={profile[key]} onChangeText={(value) => setProfile({ ...profile, [key]: value })} placeholder="" /></View>
        </View>
      ))}
      <Text style={[styles.subTitle, { color: colors.muted }]}>TESTO DELLA COMUNICAZIONE</Text>
      <Hint>{customised ? "Stai usando un testo personalizzato." : "Stai usando il modello generico."} Nel testo i campi tra doppie graffe, come {"{{lotto}}"}, vengono sostituiti con i dati del richiamo. Campi disponibili: {recallFieldNames.map((name) => `{{${name}}}`).join(", ")}.</Hint>
      {customised ? (
        <TextInput
          testID="recall-profile-template"
          value={profile.template}
          onChangeText={(value) => setProfile({ ...profile, template: value })}
          multiline
          autoCorrect={false}
          textAlignVertical="top"
          style={[styles.input, { minHeight: 220, paddingTop: 10, backgroundColor: colors.surfaceTertiary, color: colors.onSurface, borderColor: colors.border }]}
        />
      ) : null}
      <View style={[styles.inline, { marginTop: 10 }]}>
        {customised ? <Button label="Torna al modello generico" kind="outline" testID="recall-template-reset" onPress={() => setProfile({ ...profile, template: "" })} /> : <Button label="Personalizza il testo" kind="outline" testID="recall-template-edit" onPress={() => setProfile({ ...profile, template: DEFAULT_RECALL_TEMPLATE })} />}
        <Button label="Salva" testID="recall-profile-save" onPress={() => void save()} busy={busy} />
      </View>
      <Note feedback={feedback} />
    </Card>
  );
}

function ExportSection() {
  const { membership } = useAuth();
  const { colors } = useTheme();
  const [busy, setBusy] = useState<"json" | "csv" | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);

  const verify = async () => {
    setVerifying(true);
    setFeedback(null);
    const { data, error } = await supabase.rpc("verify_haccp_chain");
    setVerifying(false);
    if (error) return setFeedback({ text: String(error.message ?? "Verifica non riuscita."), error: true });
    const row = (Array.isArray(data) ? data[0] : data) as { ok?: boolean; checked?: number; first_broken_seq?: number } | null;
    if (!row) return setFeedback({ text: "Verifica non riuscita.", error: true });
    setFeedback(row.ok ? { text: `Nessuna modifica rilevata: ${row.checked ?? 0} registrazioni controllate.`, error: false } : { text: `Anomalia rilevata a partire dalla registrazione n. ${row.first_broken_seq}: contatta l'assistenza e non modificare i dati.`, error: true });
  };

  const run = async (kind: "json" | "csv") => {
    if (!membership) return;
    setBusy(kind);
    setFeedback(null);
    try {
      const data = await exportAllData(membership.tenantId, membership.tenantName);
      const stamp = new Date().toISOString().slice(0, 10);
      const slug = membership.tenantName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "laboratorio";
      if (kind === "json") await saveTextFile(`mastrolab-${slug}-${stamp}.json`, JSON.stringify(data, null, 2), "application/json");
      else await saveTextFile(`registro-temperature-${slug}-${stamp}.csv`, haccpCsv(data.registri_haccp), "text/csv");
      setFeedback({ text: "File pronto.", error: false });
    } catch (error) {
      setFeedback({ text: error instanceof Error ? error.message : "Esportazione non riuscita.", error: true });
    }
    setBusy(null);
  };

  return (
    <Card>
      <SectionTitle eyebrow="I tuoi dati" title="Esporta e verifica" />
      <Hint>I dati sono tuoi. Il file comprende ricette, lotti, magazzino con tutti i movimenti, resi, note, elementi eliminati, membri, impostazioni e tutto il registro HACCP, con rettifiche e impronte di controllo. Il CSV dei controlli di temperatura si apre in Excel.</Hint>
      <View style={styles.inline}>
        <Button testID="export-json" label="Dati del laboratorio (JSON)" icon="download-outline" kind="outline" busy={busy === "json"} onPress={() => void run("json")} />
        <Button testID="export-csv" label="Temperature (CSV)" icon="download-outline" kind="outline" busy={busy === "csv"} onPress={() => void run("csv")} />
      </View>
      <Text style={{ color: colors.muted, fontSize: 11, marginTop: 8 }}>Su telefono e tablet si apre la condivisione del testo; su computer il file viene scaricato.</Text>
      <View style={{ marginTop: 14 }}><Button testID="verify-chain" label="Verifica integrità dei registri HACCP" icon="shield-checkmark-outline" kind="outline" busy={verifying} onPress={() => void verify()} /></View>
      <Text style={{ color: colors.muted, fontSize: 11, marginTop: 6 }}>La verifica rileva eventuali modifiche ai registri già salvati. È un controllo tecnico, non una certificazione.</Text>
      <Note feedback={feedback} />
    </Card>
  );
}

function OperatorsSection() {
  const { updateLab } = useAuth();
  const lab = useLab();
  const operators = lab.settings.operators;
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);

  const persist = async (next: string[], okText: string) => {
    setBusy(true);
    const result = await updateLab({ settings: { operators: next } });
    setBusy(false);
    setFeedback(result.error ? { text: result.error, error: true } : { text: okText, error: false });
    return !result.error;
  };

  const add = async () => {
    const clean = name.trim().replace(/\s+/g, " ");
    if (clean.length < 2 || clean.length > 60) return setFeedback({ text: "Il nome deve avere tra 2 e 60 caratteri.", error: true });
    if (operators.some((item) => item.toLowerCase() === clean.toLowerCase())) return setFeedback({ text: "Questo operatore esiste già.", error: true });
    if (await persist([...operators, clean], "Operatore aggiunto.")) setName("");
  };

  const remove = async (item: string) => {
    const ok = await confirmAsync("Rimuovere l'operatore?", `${item} non comparirà più tra gli operatori selezionabili. Le registrazioni già fatte restano invariate.`, "Rimuovi");
    if (ok) await persist(operators.filter((value) => value !== item), "Operatore rimosso.");
  };

  return (
    <Card>
      <SectionTitle eyebrow="Registrazioni" title="Operatori" />
      <Hint>I nomi che compaiono nel selettore operatore sul tablet e sulle registrazioni. Non servono account: chi lavora al banco sceglie il proprio nome.</Hint>
      {operators.length === 0 ? <Text style={{ color: lab.isAdmin ? "#B45309" : "#4B5563", fontSize: 13, marginBottom: 10 }}>Nessun operatore inserito: per ora si firma con il nome dell&apos;account ({lab.accountName}).</Text> : null}
      {operators.map((item) => <ListRow key={item} testID={`operator-remove-${item}`} title={item} onRemove={() => void remove(item)} />)}
      <View style={[styles.inline, { marginTop: 12 }]}><Input testID="settings-operator-name" value={name} onChangeText={setName} placeholder="Nome e ruolo, es. Mario – Responsabile" /><Button label="Aggiungi" icon="add" onPress={() => void add()} busy={busy} /></View>
      <Note feedback={feedback} />
    </Card>
  );
}

function AreasSection() {
  const { updateLab } = useAuth();
  const lab = useLab();
  const areas = lab.settings.tempAreas;
  const [name, setName] = useState("");
  const [min, setMin] = useState("");
  const [max, setMax] = useState("");
  const [every, setEvery] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);

  const persist = async (next: typeof areas, okText: string) => {
    setBusy(true);
    const result = await updateLab({ settings: { tempAreas: next } });
    setBusy(false);
    setFeedback(result.error ? { text: result.error, error: true } : { text: okText, error: false });
    return !result.error;
  };

  const add = async () => {
    const clean = name.trim().replace(/\s+/g, " ");
    const low = parseNum(min);
    const high = parseNum(max);
    if (clean.length < 2 || clean.length > 40) return setFeedback({ text: "Il nome della cella deve avere tra 2 e 40 caratteri.", error: true });
    if (Number.isNaN(low) || Number.isNaN(high)) return setFeedback({ text: "Inserisci la temperatura minima e massima.", error: true });
    if (low >= high) return setFeedback({ text: "La minima deve essere inferiore alla massima.", error: true });
    if (low < -60 || high > 60) return setFeedback({ text: "Le temperature devono essere comprese tra −60 e 60 °C.", error: true });
    const hours = every.trim() === "" ? undefined : parseNum(every);
    if (hours !== undefined && (Number.isNaN(hours) || hours <= 0 || hours > 720)) return setFeedback({ text: "La frequenza va indicata in ore (da 1 a 720), oppure lasciata vuota.", error: true });
    if (areas.some((item) => item.area.toLowerCase() === clean.toLowerCase())) return setFeedback({ text: "Esiste già una cella con questo nome.", error: true });
    if (await persist([...areas, { area: clean, min: low, max: high, ...(hours !== undefined ? { everyHours: hours } : {}) }], "Cella aggiunta.")) { setName(""); setMin(""); setMax(""); setEvery(""); }
  };

  const remove = async (item: string) => {
    const ok = await confirmAsync("Rimuovere la cella?", `${item} non sarà più selezionabile nei nuovi controlli. Lo storico dei controlli resta nei registri.`, "Rimuovi");
    if (ok) await persist(areas.filter((value) => value.area !== item), "Cella rimossa.");
  };

  return (
    <Card>
      <SectionTitle eyebrow="HACCP" title="Celle, frigoriferi e soglie" />
      <Hint>Soglie e frequenza dei controlli sono quelle del piano di autocontrollo del tuo laboratorio: MastroLab non ne propone di predefinite. Con la frequenza impostata, un controllo troppo vecchio compare come «da registrare». Per cambiare una soglia, rimuovi la cella e aggiungila di nuovo.</Hint>
      {areas.length === 0 ? <Text style={{ color: "#B45309", fontSize: 13, marginBottom: 10 }}>Nessuna cella impostata: finché non ne aggiungi una, gli operatori non possono registrare temperature.</Text> : null}
      {areas.map((item) => <ListRow key={item.area} testID={`area-remove-${item.area}`} title={item.area} subtitle={`Intervallo ammesso ${item.min} / ${item.max} °C${item.everyHours ? ` · controllo ogni ${item.everyHours} h` : " · frequenza non impostata"}`} onRemove={() => void remove(item.area)} />)}
      <View style={[styles.inline, { marginTop: 12 }]}>
        <Input testID="settings-area-name" flex={2} value={name} onChangeText={setName} placeholder="Nome, es. Cella 1" />
        <Input testID="settings-area-min" value={min} onChangeText={setMin} placeholder="Min °C" numeric />
        <Input testID="settings-area-max" value={max} onChangeText={setMax} placeholder="Max °C" numeric />
      </View>
      <View style={{ marginTop: 10 }}><Input testID="settings-area-every" value={every} onChangeText={setEvery} placeholder="Controllo ogni quante ore (facoltativo, dal piano di autocontrollo)" numeric /></View>
      <View style={{ marginTop: 10 }}><Button label="Aggiungi cella" icon="add" onPress={() => void add()} busy={busy} /></View>
      <Note feedback={feedback} />
    </Card>
  );
}

type Member = { user_id: string; role: Role; display_name: string };
type Invite = { code: string; role: Role; expires_at: string };

function TeamSection() {
  const { session, membership } = useAuth();
  const { colors } = useTheme();
  const tenantId = membership?.tenantId;
  const myId = session?.user.id;
  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [loading, setLoading] = useState(true);
  const [newRole, setNewRole] = useState<Role>("operatore");
  const [lastCode, setLastCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);

  const load = useCallback(async () => {
    if (!tenantId) return;
    const [m, i] = await Promise.all([
      supabase.from("members").select("user_id, role, display_name").eq("tenant_id", tenantId).order("created_at", { ascending: true }),
      supabase.from("invites").select("code, role, expires_at").eq("tenant_id", tenantId).is("used_by", null).gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }),
    ]);
    const failure = m.error ?? i.error;
    if (failure) setFeedback({ text: failure.message, error: true });
    setMembers((m.data ?? []) as Member[]);
    setInvites((i.data ?? []) as Invite[]);
    setLoading(false);
  }, [tenantId]);

  useEffect(() => { void load(); }, [load]);

  const changeRole = async (member: Member, role: Role) => {
    if (!tenantId || member.role === role) return;
    setBusy(true);
    const { error } = await supabase.from("members").update({ role }).eq("tenant_id", tenantId).eq("user_id", member.user_id);
    setBusy(false);
    setFeedback(error ? { text: error.message, error: true } : { text: "Ruolo aggiornato.", error: false });
    await load();
  };

  const removeMember = async (member: Member) => {
    if (!tenantId) return;
    const ok = await confirmAsync("Rimuovere dal laboratorio?", `${member.display_name} non potrà più accedere. Le sue registrazioni restano nei registri.`, "Rimuovi");
    if (!ok) return;
    setBusy(true);
    const { error } = await supabase.from("members").delete().eq("tenant_id", tenantId).eq("user_id", member.user_id);
    setBusy(false);
    setFeedback(error ? { text: error.message, error: true } : { text: "Persona rimossa.", error: false });
    await load();
  };

  const createInvite = async () => {
    setBusy(true);
    const { data, error } = await supabase.rpc("create_invite", { p_role: newRole });
    setBusy(false);
    if (error) return setFeedback({ text: error.message, error: true });
    setLastCode(String(data));
    setFeedback(null);
    await load();
  };

  const revokeInvite = async (code: string) => {
    if (!tenantId) return;
    const { error } = await supabase.from("invites").delete().eq("tenant_id", tenantId).eq("code", code);
    if (error) setFeedback({ text: error.message, error: true });
    if (lastCode === code) setLastCode(null);
    await load();
  };

  return (
    <Card>
      <SectionTitle eyebrow="Accessi" title="Team e inviti" />
      <Hint>Chi ha un account può entrare con la propria email. L\'amministratore configura il laboratorio e gli accessi. Il responsabile può anche modificare le ricette e fare l&apos;inventario. L&apos;operatore registra le attività quotidiane.</Hint>
      {loading ? <ActivityIndicator color={colors.brand} /> : null}
      {members.map((member) => {
        const mine = member.user_id === myId;
        return (
          <View key={member.user_id} style={[styles.memberBlock, { borderBottomColor: colors.divider }]}>
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <Text style={{ flex: 1, color: colors.onSurface, fontWeight: "800", fontSize: 14 }}>{member.display_name}{mine ? " (tu)" : ""}</Text>
              {!mine ? <Pressable testID={`member-remove-${member.display_name}`} accessibilityLabel={`Rimuovi ${member.display_name}`} onPress={() => void removeMember(member)} hitSlop={8} style={styles.iconBtn}><Ionicons name="person-remove-outline" size={19} color={colors.error} /></Pressable> : null}
            </View>
            <View style={styles.chips}>
              {roles.map((role) => {
                const active = member.role === role;
                return (
                  <Pressable key={role} disabled={mine || busy} onPress={() => void changeRole(member, role)} style={[styles.chip, { backgroundColor: active ? colors.action : colors.surfaceTertiary, borderColor: active ? colors.brand : colors.border, opacity: mine && !active ? 0.4 : 1 }]}>
                    <Text style={{ color: active ? colors.onAction : colors.onSurfaceTertiary, fontSize: 12, fontWeight: "800" }}>{roleLabels[role]}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        );
      })}

      <Text style={[styles.subTitle, { color: colors.muted }]}>INVITA UN COLLEGA</Text>
      <View style={styles.chips}>
        {roles.map((role) => {
          const active = newRole === role;
          return (
            <Pressable key={role} testID={`invite-role-${role}`} onPress={() => setNewRole(role)} style={[styles.chip, { backgroundColor: active ? colors.action : colors.surfaceTertiary, borderColor: active ? colors.brand : colors.border }]}>
              <Text style={{ color: active ? colors.onAction : colors.onSurfaceTertiary, fontSize: 12, fontWeight: "800" }}>{roleLabels[role]}</Text>
            </Pressable>
          );
        })}
      </View>
      <View style={{ marginTop: 10 }}><Button testID="invite-create" label="Crea codice di invito" icon="key-outline" onPress={() => void createInvite()} busy={busy} /></View>
      {lastCode ? (
        <View style={[styles.codeBox, { backgroundColor: colors.brandTertiary }]}>
          <Text selectable testID="invite-code-value" style={{ color: colors.onBrandTertiary, fontSize: 24, fontWeight: "900", letterSpacing: 2 }}>{formatCode(lastCode)}</Text>
          <Text style={{ color: colors.onBrandTertiary, fontSize: 12, marginTop: 6, lineHeight: 17 }}>Valido 7 giorni, utilizzabile una volta sola. Il collega apre l&apos;app, si registra e sceglie «Ho un codice di invito».</Text>
        </View>
      ) : null}
      {invites.filter((invite) => invite.code !== lastCode).map((invite) => (
        <ListRow key={invite.code} testID={`invite-revoke-${invite.code}`} title={formatCode(invite.code)} subtitle={`${roleLabels[invite.role]} · scade il ${new Date(invite.expires_at).toLocaleDateString("it-IT")}`} onRemove={() => void revokeInvite(invite.code)} />
      ))}
      <Note feedback={feedback} />
    </Card>
  );
}

function DemoSection({ onLoadDemo, canLoadDemo }: { onLoadDemo: () => void; canLoadDemo: boolean }) {
  return (
    <Card>
      <SectionTitle eyebrow="Prove" title="Dati di esempio" />
      <Hint>{canLoadDemo ? "Riempie il laboratorio vuoto con ricette, scorte e lotti di esempio, utile per fare pratica. I registri HACCP non vengono toccati." : "Disponibile solo finché il laboratorio è vuoto, per non sovrascrivere i tuoi dati."}</Hint>
      {canLoadDemo ? <Button testID="load-demo" label="Carica dati di esempio" icon="refresh-outline" kind="outline" onPress={onLoadDemo} /> : null}
    </Card>
  );
}

/** Registrazioni che il server ha rifiutato: restano qui finché qualcuno le ritenta o le scarta. */
export function SyncIssuesCard() {
  const { colors } = useTheme();
  const [list, setList] = useState<SyncIssue[]>(getSyncIssues());
  const [saveFailed, setSaveFailed] = useState(getLocalSaveError());
  useEffect(() => subscribeIssues(() => { setList([...getSyncIssues()]); setSaveFailed(getLocalSaveError()); }), []);
  if (saveFailed) {
    return (
      <Card>
        <SectionTitle eyebrow="Attenzione" title="Salvataggio sul dispositivo non riuscito" />
        <Hint>Le modifiche in attesa potrebbero andare perse se chiudi l'app o spegni il dispositivo. Resta connesso e non chiudere l'app finché l'indicatore in alto non torna verde; se il messaggio resta, libera spazio sul dispositivo.</Hint>
      </Card>
    );
  }
  if (list.length === 0) return null;
  const discard = async () => {
    const ok = await confirmAsync("Scartare le registrazioni?", "Le registrazioni rifiutate non verranno salvate nei registri. Annota a mano ciò che serve.", "Scarta");
    if (ok) discardIssues();
  };
  return (
    <Card>
      <SectionTitle eyebrow="Attenzione" title="Dati non salvati" />
      <Hint>Il server ha rifiutato queste registrazioni. Non sono state perse: puoi riprovare o scartarle.</Hint>
      {list.map((issue) => <ListRow key={issue.id} title={issue.summary} subtitle={`${new Date(issue.at).toLocaleString("it-IT")} · ${issue.message}`} />)}
      <View style={[styles.inline, { marginTop: 12 }]}>
        <Button testID="issues-retry" label="Riprova" icon="refresh-outline" onPress={() => retryIssues()} />
        <Button testID="issues-discard" label="Scarta" kind="danger" onPress={() => void discard()} />
      </View>
      <Text style={{ color: colors.muted, fontSize: 11, marginTop: 8 }}>Se il problema continua, avvisa l&apos;amministratore.</Text>
    </Card>
  );
}

export function SettingsScreen({ onLoadDemo, canLoadDemo }: { onLoadDemo: () => void; canLoadDemo: boolean }) {
  const { colors } = useTheme();
  const lab = useLab();
  return (
    <View>
      <View style={{ marginBottom: 22 }}>
        <Text style={{ color: colors.brand, fontSize: 11, fontWeight: "900", letterSpacing: 1.2, marginBottom: 5 }}>IMPOSTAZIONI</Text>
        <Text style={{ color: colors.onSurface, fontSize: 29, fontWeight: "900", letterSpacing: -1 }}>Configura il laboratorio</Text>
        <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 19, marginTop: 5 }}>Visibile solo agli amministratori. Le ricette si gestiscono dalla scheda Ricette.</Text>
      </View>
      <LabNameSection />
      <ProfileSection />
      <OperatorsSection />
      <AreasSection />
      {lab.modules.richiami ? <RecallProfileSection /> : null}
      <TeamSection />
      <ExportSection />
      <SyncIssuesCard />
      <DemoSection onLoadDemo={onLoadDemo} canLoadDemo={canLoadDemo} />
    </View>
  );
}

const styles = StyleSheet.create({
  input: { minHeight: 46, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, fontSize: 14, minWidth: 80 },
  inline: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  button: { minHeight: 46, borderRadius: 11, borderWidth: 1, paddingHorizontal: 14, flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center", alignSelf: "flex-start" },
  row: { minHeight: 52, borderBottomWidth: 1, flexDirection: "row", alignItems: "center", gap: 8 },
  iconBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  memberBlock: { paddingVertical: 10, borderBottomWidth: 1 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 8 },
  chip: { minHeight: 36, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  subTitle: { fontSize: 11, fontWeight: "900", letterSpacing: 1, marginTop: 20 },
  codeBox: { borderRadius: 12, padding: 14, marginTop: 12 },
});

export function SetupChecklist({ recipesCount, onOpenSettings, onOpenRecipes }: { recipesCount: number; onOpenSettings: () => void; onOpenRecipes: () => void }) {
  const { colors } = useTheme();
  const lab = useLab();
  const items = [
    { key: "profile", label: "Scegli il tipo di laboratorio e le funzioni che ti servono", done: lab.settings.profileChosen, action: onOpenSettings },
    { key: "operators", label: "Aggiungi gli operatori che compaiono nelle registrazioni", done: lab.settings.operators.length > 0, action: onOpenSettings },
    { key: "areas", label: "Imposta celle e soglie di temperatura", done: lab.settings.tempAreas.length > 0, action: onOpenSettings },
    { key: "recipes", label: "Inserisci la prima ricetta", done: recipesCount > 0, action: onOpenRecipes },
    ...(lab.modules.richiami ? [{ key: "recall", label: "Compila i dati per la comunicazione di richiamo (ragione sociale e ASL)", done: lab.settings.recall.businessName.trim().length > 0 && lab.settings.recall.aslName.trim().length > 0, action: onOpenSettings }] : []),
  ];
  if (!lab.isAdmin || items.every((item) => item.done)) return null;
  const doneCount = items.filter((item) => item.done).length;
  return (
    <Card>
      <SectionTitle eyebrow="Primo avvio" title="Configura il tuo laboratorio" />
      <Hint>{doneCount} passaggi su {items.length} completati. Quando sono tutti fatti, questo riquadro scompare.</Hint>
      {items.map((item) => (
        <Pressable key={item.key} testID={`setup-${item.key}`} disabled={item.done} onPress={item.action} style={[styles.row, { borderBottomColor: colors.divider }]}>
          <Ionicons name={item.done ? "checkmark-circle" : "ellipse-outline"} size={22} color={item.done ? colors.success : colors.muted} />
          <Text style={{ flex: 1, color: item.done ? colors.muted : colors.onSurface, fontWeight: "800", fontSize: 14, textDecorationLine: item.done ? "line-through" : "none" }}>{item.label}</Text>
          {!item.done ? <Ionicons name="chevron-forward" size={18} color={colors.muted} /> : null}
        </Pressable>
      ))}
    </Card>
  );
}
