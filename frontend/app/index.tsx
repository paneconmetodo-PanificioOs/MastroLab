import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { Card, IconButton, MetricCard, SectionTitle, StatusPill } from "@/src/components/mastrolab-ui";
import { AppState, Batch, Feeding, HandoverNote, Priority, Recipe, Shift, StarterType, stages, starterOf, starterTypes, starterLabel, latestFeeding, emptyState, makeDemoState, currentShift, feedingPeak, formatClock, formatDateTime, formatRange, formatTemp, TempLog, StockItem } from "@/src/mastrolab-data";
import { enqueueSave, loadInitialState, pollRemote, remainingFromIso, resetRemote, subscribeSync, type SyncStatus } from "@/src/utils/sync";
import { ActionForm, BatchCloseForm, MastroLabForms, TempCorrectionForm, type FormKind } from "@/src/components/mastrolab-forms";
import { bakeSchedule, buildDailySheet, latestTempLogs, tempOk } from "@/src/utils/daily-sheet";
import { archiveDays, dateFromKey, dayKey, matchStockForIngredient, onDay, stageTimerFrom, applyUsage, doughGrams, sameIngredient, setRecipeDurations, planConsumption } from "@/src/utils/lab-automation";
import { exportDailyPdf } from "@/src/utils/daily-pdf";
import { storage } from "@/src/utils/storage";
import { useTheme } from "@/src/theme";
import { QuickGuide } from "@/src/components/quick-guide";
import { RecallPanel } from "@/src/components/recall-panel";
import { StockSheet } from "@/src/components/stock-sheet";
import { expiryState } from "@/src/utils/stock";
import { RecipeEditor } from "@/src/components/recipe-editor";
import { RegulatoryFeed } from "@/src/components/regulatory-feed";
import { SettingsScreen, SetupChecklist, SyncIssuesCard } from "@/src/components/settings";
import { confirmAsync } from "@/src/utils/confirm";
import { useAuth } from "@/src/utils/auth";
import { areaStatuses, summarizeAreas } from "@/src/utils/haccp-status";
import { buildTodo } from "@/src/utils/todo";
import { planLabel, starterSchedule } from "@/src/utils/starter-schedule";
import { createSubmitGuard } from "@/src/utils/submit-guard";
import { printHtml } from "@/src/utils/print-html";
import { copyName, flourKgUsed, ingredientAllergens, recipeAllergens } from "@/src/utils/recipe-math";
import { extendTempHistory, getTempWindowDays, requestConsumption } from "@/src/utils/sync";
import { useLab } from "@/src/utils/lab";

type Area = "oggi" | "ricettario" | "produzione" | "altro" | "impostazioni";
type MoreArea = "haccp" | "costi" | "richiami" | "report";

const shiftOptions: Shift[] = ["Notte", "Mattina", "Pomeriggio"];
const priorityOptions: Priority[] = ["Normale", "Urgente", "Manutenzione"];
const OPERATOR_KEY = "panificio_operator";

function stockAllergenText(item: StockItem): string {
  const list = item.allergens?.length ? item.allergens : item.allergen ? [item.allergen] : [];
  return list.length > 0 ? ` (${list.join(", ")})` : "";
}

function greeting(): string {
  const hour = new Date().getHours();
  return hour < 13 ? "Buongiorno" : hour < 18 ? "Buon pomeriggio" : "Buonasera";
}

export default function Index() {
  const { colors } = useTheme();
  const lab = useLab();
  const [showGuide, setShowGuide] = useState(false);
  const scrollRef = useRef<any>(null);
  const [correcting, setCorrecting] = useState<TempLog | null>(null);
  const [stockSheet, setStockSheet] = useState<StockItem | null>(null);
  const [acting, setActing] = useState<TempLog | null>(null);
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const tablet = width >= 700;
  const [area, setArea] = useState<Area>("oggi");
  const [moreArea, setMoreArea] = useState<MoreArea>("haccp");
  const [state, setState] = useState<AppState>(emptyState);
  const [selectedRecipe, setSelectedRecipe] = useState<Recipe | null>(null);
  const [traceBatch, setTraceBatch] = useState<Batch | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [sync, setSync] = useState<SyncStatus>("syncing");
  const [, setTick] = useState(0);
  const [operator, setOperatorState] = useState(lab.operators[0]);
  const [form, setForm] = useState<FormKind | null>(null);
  const [tempArea, setTempArea] = useState<string | undefined>(undefined);
  const localEditRef = useRef(false);

  useEffect(() => { setRecipeDurations(state.recipes); }, [state.recipes]);

  // Se l'amministratore toglie l'operatore selezionato, si passa al primo disponibile.
  useEffect(() => {
    if (!lab.operators.includes(operator)) setOperatorState(lab.operators[0]);
  }, [lab.operators, operator]);

  const setOperator = (value: string) => {
    setOperatorState(value);
    void storage.setItem(OPERATOR_KEY, value);
  };

  useEffect(() => {
    (async () => {
      const savedOperator = await storage.getItem(OPERATOR_KEY, lab.operators[0]);
      if (typeof savedOperator === "string" && lab.operators.includes(savedOperator)) setOperatorState(savedOperator);
      const initial = await loadInitialState(emptyState());
      setState(initial);
      setLoaded(true);
    })();
    const unsubscribe = subscribeSync(setSync);
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!loaded) return;
    if (!localEditRef.current) return;
    enqueueSave(state);
    localEditRef.current = false;
  }, [state, loaded]);

  useEffect(() => {
    if (!loaded) return;
    const id = setInterval(async () => {
      const remote = await pollRemote(state);
      if (remote) setState(remote);
    }, 12000);
    return () => clearInterval(id);
  }, [loaded, state]);

  useEffect(() => {
    const id = setInterval(() => setTick((value) => value + 1), 15000);
    return () => clearInterval(id);
  }, []);

  const updateState = (updater: SetStateAction<AppState>) => {
    localEditRef.current = true;
    setState(updater);
  };

  const resetDemo = async () => {
    const ok = await confirmAsync("Caricare i dati di esempio?", "Ricette, scorte, lotti e note attuali saranno sostituiti da un laboratorio di esempio. I registri HACCP già salvati non vengono toccati.", "Carica");
    if (!ok) return;
    const fresh = await resetRemote(makeDemoState());
    setState(fresh);
  };

  if (!loaded) return <View style={[styles.loading, { backgroundColor: colors.surface }]}><ActivityIndicator color={colors.brand} size="large" /><Text style={[styles.loadingText, { color: colors.muted }]}>Caricamento laboratorio...</Text></View>;

  return <View style={[styles.root, { backgroundColor: colors.surface }]}>
    <View style={[styles.appShell, { paddingTop: insets.top + 10, paddingBottom: insets.bottom, maxWidth: tablet ? 1240 : 760 }]}>
      <Header labName={lab.labName} sync={sync} operator={operator} onOperator={setOperator} operators={lab.operators} onGuide={() => setShowGuide(true)} />
      <QuickGuide visible={showGuide} isAdmin={lab.isAdmin} onClose={() => setShowGuide(false)} />
      <ScrollView ref={scrollRef} showsVerticalScrollIndicator={Platform.OS === "web"} contentContainerStyle={[styles.scrollContent, { paddingHorizontal: tablet ? 32 : 20 }]}>
        {area === "oggi" ? <SyncIssuesCard /> : null}
        {area === "oggi" && lab.isAdmin ? <SetupChecklist recipesCount={state.recipes.length} onOpenSettings={() => setArea("impostazioni")} onOpenRecipes={() => setArea("ricettario")} /> : null}
        {area === "oggi" ? <Dashboard state={state} tablet={tablet} setState={updateState} operator={operator} onOpenHaccp={() => { setArea("altro"); setMoreArea("haccp"); }} onOpenProduction={() => setArea("produzione")} onOpenForm={(kind, areaName) => { setTempArea(areaName); setForm(kind); }} onScrollTo={(y) => scrollRef.current?.scrollTo({ y, animated: true })} /> : null}
        {area === "oggi" && lab.role !== "operatore" ? <RegulatoryFeed /> : null}
        {area === "ricettario" ? <Recipes recipes={state.recipes} tablet={tablet} onSelectRecipe={setSelectedRecipe} isAdmin={lab.role !== "operatore"} setState={updateState} stockNames={Array.from(new Set(state.stock.map((item) => item.name.trim()))).sort((a, b) => a.localeCompare(b, "it"))} /> : null}
        {area === "produzione" ? <Production state={state} tablet={tablet} setState={updateState} operator={operator} onTrace={setTraceBatch} onOpenForm={setForm} /> : null}
        {area === "impostazioni" && lab.isAdmin ? <SettingsScreen onLoadDemo={() => void resetDemo()} canLoadDemo={state.recipes.length === 0 && state.batches.length === 0 && state.stock.length === 0} /> : null}
        {area === "altro" ? <More state={state} tablet={tablet} operator={operator} area={moreArea} setArea={setMoreArea} onTrace={setTraceBatch} onOpenForm={setForm} onCorrect={setCorrecting} onStock={setStockSheet} onAction={setActing} onMoreHistory={async () => { const next = await extendTempHistory(state); setState(next); }} /> : null}
      </ScrollView>
      <BottomNav area={area} setArea={setArea} colors={colors} admin={lab.isAdmin} />
      <AllergenModal recipe={selectedRecipe} onClose={() => setSelectedRecipe(null)} />
      <TraceabilityModal batch={traceBatch} state={state} onClose={() => setTraceBatch(null)} />
      <StockSheet item={stockSheet ? state.stock.find((entry) => entry.id === stockSheet.id) ?? stockSheet : null} operator={operator} onClose={() => setStockSheet(null)} />
      {acting ? <ActionForm log={acting} operator={operator} onClose={() => setActing(null)} onSaved={(updated) => updateState((current) => ({ ...current, tempLogs: current.tempLogs.map((item) => (item.id === acting.id ? updated : item)) }))} /> : null}
      {correcting ? <TempCorrectionForm log={correcting} operator={operator} onClose={() => setCorrecting(null)} onSaved={(corrected) => updateState((current) => ({ ...current, tempLogs: current.tempLogs.map((item) => (item.id === correcting.id ? corrected : item)) }))} /> : null}
      <MastroLabForms kind={form} tempArea={tempArea} recipes={state.recipes} stock={state.stock} operator={operator} onClose={() => { setForm(null); setTempArea(undefined); }} onSubmit={updateState} />
    </View>
  </View>;
}

function SyncBadge({ status }: { status: SyncStatus }) {
  const { colors } = useTheme();
  const map = {
    online: { bg: colors.success, fg: colors.onSuccess, icon: "cloud-done-outline" as const, label: "Server sincronizzato" },
    syncing: { bg: colors.warning, fg: colors.onWarning, icon: "sync-outline" as const, label: "Salvataggio..." },
    offline: { bg: colors.error, fg: colors.onError, icon: "cloud-offline-outline" as const, label: "Non in linea · salvataggio locale" },
    error: { bg: colors.error, fg: colors.onError, icon: "alert-circle-outline" as const, label: "Dati non salvati · avvisa l'amministratore" },
  }[status];
  return <View testID="sync-badge" style={[styles.syncBadge, { backgroundColor: map.bg }]}>
    <Ionicons name={map.icon} size={13} color={map.fg} />
    <Text style={[styles.syncBadgeText, { color: map.fg }]}>{map.label}</Text>
  </View>;
}

/** Stato della prova gratuita o dell'abbonamento: quando è scaduto i dati si leggono ma non si scrivono. */
function PlanNotice() {
  const { colors } = useTheme();
  const { membership } = useAuth();
  if (!membership?.planStatus) return null;
  const until = membership.activeUntil ? new Date(membership.activeUntil) : null;
  const expired = membership.planStatus === "sospeso" || (until !== null && until.getTime() <= Date.now());
  if (expired) {
    return <View testID="plan-expired" style={{ backgroundColor: colors.error, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, marginTop: 6 }}>
      <Text style={{ color: colors.onError, fontSize: 12, fontWeight: "800" }}>Prova o abbonamento scaduto: i dati restano consultabili ed esportabili, ma non si possono aggiungere registrazioni. Per riattivarlo scrivi a Pane con Metodo (@paneconmetodo).</Text>
    </View>;
  }
  if (membership.planStatus === "prova" && until) {
    const days = Math.max(1, Math.ceil((until.getTime() - Date.now()) / 86400000));
    return <Text testID="plan-trial" style={{ color: colors.muted, fontSize: 11, fontWeight: "700", marginTop: 4 }}>Prova gratuita · scade il {until.toLocaleDateString("it-IT", { day: "2-digit", month: "short" })} ({days} {days === 1 ? "giorno" : "giorni"})</Text>;
  }
  return null;
}

function Header({ labName, sync, operator, onOperator, operators, onGuide }: { labName: string; sync: SyncStatus; operator: string; onOperator: (value: string) => void; operators: string[]; onGuide: () => void }) {
  const { colors } = useTheme();
  const { signOut } = useAuth();
  return <View style={styles.header}>
    <View style={styles.brandRow}>
      <View style={[styles.logo, { backgroundColor: colors.action }]}><Ionicons name="flame" size={20} color={colors.onAction} /></View>
      <View style={{ flex: 1 }}>
        <Text testID="lab-name" numberOfLines={1} style={[styles.appName, { color: colors.onSurface }]}>{labName}</Text>
        <View style={styles.captionRow}>
          <Text style={[styles.appCaption, { color: colors.muted }]} numberOfLines={1}>MastroLab · {new Date().toLocaleDateString("it-IT", { day: "2-digit", month: "short", year: "numeric" })}</Text>
          <SyncBadge status={sync} />
          <Pressable testID="open-guide" accessibilityLabel="Guida rapida" onPress={onGuide} hitSlop={10}><Text style={{ color: colors.brand, fontSize: 11, fontWeight: "900" }}>Guida</Text></Pressable>
          <Pressable testID="logout" accessibilityLabel="Esci dall'account" onPress={() => void signOut()} hitSlop={10}><Text style={{ color: colors.brand, fontSize: 11, fontWeight: "900" }}>Esci</Text></Pressable>
        </View>
      </View>
    </View>
    <PlanNotice />
    <OperatorSelector operator={operator} onOperator={onOperator} operators={operators} />
  </View>;
}

/**
 * Selettore operatore: su tablet (≥ 768px) pulsanti affiancati,
 * su smartphone menu a tendina compatto per evitare lo scorrimento orizzontale.
 */
function OperatorSelector({ operator, onOperator, operators }: { operator: string; onOperator: (value: string) => void; operators: string[] }) {
  const { colors } = useTheme();
  const compact = useWindowDimensions().width < 768;
  const [open, setOpen] = useState(false);
  if (!compact) {
    return <View style={styles.operatorRow}>
      <View style={styles.operatorLabel}><Ionicons name="person-circle-outline" size={16} color={colors.muted} /><Text style={{ color: colors.muted, fontSize: 11, fontWeight: "800" }}>Seleziona operatore:</Text></View>
      {operators.map((name, index) => { const active = operator === name; return <Pressable testID={`operator-${index}`} key={name} onPress={() => onOperator(name)} style={[styles.operatorChip, { backgroundColor: active ? colors.surfaceInverse : colors.surfaceSecondary, borderColor: active ? colors.surfaceInverse : colors.border }]}>{active ? <Ionicons name="checkmark-circle" size={13} color={colors.brand} /> : null}<Text style={{ color: active ? colors.onSurfaceInverse : colors.onSurfaceTertiary, fontSize: 11, fontWeight: "800" }}>{name}</Text></Pressable>; })}
    </View>;
  }
  return <View style={styles.operatorDropdownWrap}>
    <Pressable testID="operator-dropdown" accessibilityLabel="Seleziona operatore" onPress={() => setOpen((value) => !value)} style={[styles.operatorDropdown, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
      <Ionicons name="person-circle-outline" size={18} color={colors.brand} />
      <Text style={{ color: colors.muted, fontSize: 11, fontWeight: "800" }}>Operatore:</Text>
      <Text style={{ color: colors.onSurface, fontSize: 12, fontWeight: "900", flex: 1 }} numberOfLines={1}>{operator}</Text>
      <Ionicons name={open ? "chevron-up" : "chevron-down"} size={16} color={colors.muted} />
    </Pressable>
    {open ? <View style={[styles.operatorMenu, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>{operators.map((name, index) => { const active = operator === name; return <Pressable testID={`operator-${index}`} key={name} onPress={() => { onOperator(name); setOpen(false); }} style={[styles.operatorMenuItem, { borderBottomColor: colors.divider, backgroundColor: active ? colors.brandTertiary : "transparent" }]}><Text style={{ color: active ? colors.onBrandTertiary : colors.onSurface, fontWeight: "800", fontSize: 13, flex: 1 }}>{name}</Text>{active ? <Ionicons name="checkmark" size={16} color={colors.onBrandTertiary} /> : null}</Pressable>; })}</View> : null}
  </View>;
}

/** Avvisi automatici: un lievito (Pasta Madre o Licoli) è nella finestra ottimale di maturazione. */
function StarterAlerts({ state, onOpen }: { state: AppState; onOpen: () => void }) {
  const { colors } = useTheme();
  const alerts = starterTypes.map((starter) => {
    const last = latestFeeding(state, starter);
    return last ? { starter, last, peak: feedingPeak(last) } : null;
  }).filter((item): item is NonNullable<typeof item> => item !== null && item.peak.tone !== "info");
  if (alerts.length === 0) return null;
  return <View style={{ gap: 10, marginBottom: 18 }}>{alerts.map(({ starter, peak }) => {
    const ready = peak.tone === "success";
    const windowEnd = formatClock(new Date(peak.readyAt.getTime() + 3600000).toISOString());
    return <Pressable testID={`starter-alert-${starter === "Licoli" ? "licoli" : "madre"}`} key={starter} onPress={onOpen} style={[styles.starterAlert, { backgroundColor: ready ? colors.success : colors.warning }]}>
      <Ionicons name={ready ? "flask" : "alert-circle"} size={24} color={ready ? colors.onSuccess : colors.onWarning} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: ready ? colors.onSuccess : colors.onWarning, fontWeight: "900", fontSize: 14 }}>{ready ? `${starterLabel(starter)} pronto per l'impasto` : `${starterLabel(starter)} oltre il picco`}</Text>
        <Text style={{ color: ready ? colors.onSuccess : colors.onWarning, fontSize: 12, marginTop: 3 }}>{ready ? `Finestra ottimale fino alle ${windowEnd} · picco stimato ${formatClock(peak.readyAt.toISOString())}` : "Rinfrescare prima di usarlo negli impasti."}</Text>
      </View>
      <Ionicons name="chevron-forward" size={20} color={ready ? colors.onSuccess : colors.onWarning} />
    </Pressable>;
  })}</View>;
}

function Dashboard({ state, tablet, setState, operator, onOpenHaccp, onOpenProduction, onOpenForm, onScrollTo }: { state: AppState; tablet: boolean; setState: Dispatch<SetStateAction<AppState>>; operator: string; onOpenHaccp: () => void; onOpenProduction: () => void; onOpenForm: (kind: FormKind, area?: string) => void; onScrollTo: (y: number) => void }) {
  const rootY = useRef(0);
  const notesY = useRef(0);
  const noteGuard = useRef(createSubmitGuard()).current;
  const { labName, modules, tempAreas } = useLab();
  const areaState = areaStatuses(tempAreas, state.tempLogs);
  const { colors } = useTheme();
  const [shift, setShift] = useState<Shift | "Tutti">("Tutti");
  const [notePriority, setNotePriority] = useState<Priority>("Normale");
  const [noteShift, setNoteShift] = useState<Shift>(currentShift());
  const [noteText, setNoteText] = useState("");
  const [composer, setComposer] = useState(false);
  const notes = state.notes.filter((note) => shift === "Tutti" || note.shift === shift);
  const addNote = () => {
    if (!noteText.trim()) return;
    const note: HandoverNote = { id: `note-${Date.now()}`, shift: noteShift, priority: notePriority, text: noteText.trim(), time: formatClock(new Date().toISOString()), at: new Date().toISOString(), operator };
    setState((current) => ({ ...current, notes: [note, ...current.notes] })); setNoteText(""); setComposer(false);
  };
  const priorityTone = (value: Priority) => value === "Urgente" ? "error" : value === "Manutenzione" ? "warning" : "neutral";
  const activeInProofing = state.batches.filter((batch) => ["In Puntata", "In Cella", "Formatura"].includes(batch.stage)).length;
  const operationalAlerts = state.stock.filter((item) => item.qty < item.min).length;
  const haccpSummary = summarizeAreas(areaState);
  const haccpAlerts = [...haccpSummary.alarms, ...haccpSummary.toCheck];
  const schedule = bakeSchedule(state).slice(0, 4);
  const stageTone = (stage: string) => stage === "In Forno" ? "brand" as const : stage === "In Cella" ? "success" as const : "info" as const;
  const todayBatches = state.batches.filter((batch) => onDay(batch.createdAt, new Date()));
  const kgToday = todayBatches.reduce((sum, batch) => sum + (doughGrams(batch.quantity) ?? 0) / 1000, 0);
  const bakedToday = state.batches.filter((batch) => batch.stage === "Sfornato" && onDay(batch.completedAt ?? batch.createdAt, new Date())).length;
  const todo = buildTodo({ areas: areaState, batches: state.batches, stock: state.stock, recipes: state.recipes, feedings: state.feedings });
  const openTarget = (target: "temp" | "haccp" | "production" | "feeding-licoli" | "feeding-madre", areaName?: string) => { if (target === "temp") onOpenForm("temp", areaName); else if (target === "feeding-licoli" || target === "feeding-madre") onOpenForm(target); else if (target === "production") onOpenProduction(); else onOpenHaccp(); };
  const quickActions: { key: string; icon: keyof typeof Ionicons.glyphMap; label: string; run: () => void }[] = [
    { key: "batch", icon: "add-circle-outline", label: "Nuovo impasto", run: () => onOpenForm("batch") },
    { key: "temp", icon: "thermometer-outline", label: "Registra temperatura", run: () => onOpenForm("temp") },
    { key: "lot", icon: "cube-outline", label: "Carica merce", run: () => onOpenForm("lot") },
    { key: "note", icon: "chatbubble-ellipses-outline", label: "Lascia consegna", run: () => { setComposer(true); onScrollTo(Math.max(0, rootY.current + notesY.current - 12)); } },
  ];
  return <View onLayout={(event) => { rootY.current = event.nativeEvent.layout.y; }}>
    <View style={styles.welcomeRow}><View style={{ flex: 1 }}><Text style={[styles.eyebrowLarge, { color: colors.brand }]}>QUADRO GENERALE</Text><Text style={[styles.pageTitle, { color: colors.onSurface }]}>{greeting()}, {labName}</Text><Text style={[styles.pageSubtitle, { color: colors.muted }]}>Turno {currentShift()} · Operatore {operator}</Text></View></View>
    <View testID="quick-actions" style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, marginBottom: 16 }}>
      {quickActions.map((action) => <Pressable key={action.key} testID={`quick-${action.key}`} accessibilityRole="button" onPress={action.run} style={({ pressed }) => [{ flexBasis: tablet ? "23%" : "47%", flexGrow: 1, minHeight: 64, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: pressed ? colors.surfaceTertiary : colors.surfaceSecondary, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 10 }]}><Ionicons name={action.icon} size={24} color={colors.brand} /><Text style={{ color: colors.onSurface, fontWeight: "900", fontSize: 13, flex: 1 }}>{action.label}</Text></Pressable>)}
    </View>
    <Card>
      <SectionTitle eyebrow="Adesso" title="Da fare adesso" />
      {todo.length === 0 ? <View testID="todo-empty" style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 6 }}><Ionicons name="checkmark-circle" size={20} color={colors.success} /><Text style={{ color: colors.muted, fontSize: 13, fontWeight: "700" }}>Niente da fare adesso.</Text></View> : null}
      {todo.slice(0, 6).map((item) => <Pressable key={item.id} testID={`todo-${item.id}`} accessibilityRole="button" onPress={() => openTarget(item.target, item.area)} style={[{ minHeight: 48, flexDirection: "row", alignItems: "center", gap: 10, borderBottomWidth: 1, borderBottomColor: colors.divider }]}><Ionicons name={item.icon} size={20} color={item.urgent ? colors.error : colors.warning} /><Text style={{ flex: 1, color: colors.onSurface, fontSize: 13, fontWeight: item.urgent ? "800" : "600", lineHeight: 18 }}>{item.text}</Text><Ionicons name="chevron-forward" size={18} color={colors.muted} /></Pressable>)}
      {todo.length > 6 ? <Text style={{ color: colors.muted, fontSize: 12, marginTop: 8 }}>+ altre {todo.length - 6} voci: controllale in Gestione.</Text> : null}
    </Card>
    {modules.lieviti ? <StarterAlerts state={state} onOpen={onOpenProduction} /> : null}
    <Text style={[styles.groupLabel, { color: colors.muted }]}>SITUAZIONE DI OGGI</Text>
    <View style={[styles.kpiGrid, tablet ? styles.kpiGridTablet : null]}><MetricCard icon="scale-outline" value={`${kgToday.toLocaleString("it-IT", { maximumFractionDigits: 1 })} kg`} label="Kg avviati oggi" detail={`${todayBatches.length} lotti avviati oggi`} /><MetricCard icon="checkmark-done-outline" value={String(bakedToday)} label="Lotti sfornati oggi" detail="Dalla lavagna di produzione" tone="success" /><MetricCard icon="timer-outline" value={String(activeInProofing)} label="Impasti in lievitazione" detail={`${state.batches.filter((batch) => !batch.closedAt).length} lotti attivi`} tone="info" /><MetricCard icon="warning-outline" value={String(operationalAlerts + haccpAlerts.length)} label="Allerte operative" detail={`${operationalAlerts} scorte · ${haccpAlerts.length} HACCP`} tone="warning" /></View>
    <View onLayout={(event) => { notesY.current = event.nativeEvent.layout.y; }}><Card><SectionTitle testID="note-composer-toggle" eyebrow="Diario di bordo" title="Passaggio consegne" action={composer ? "Chiudi" : "+ Nota"} onAction={() => setComposer((visible) => !visible)} />
      <Text style={[styles.cardIntro, { color: colors.muted }]}>Lascia una traccia chiara al prossimo turno. Le priorità restano visibili su ogni tablet.</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}><FilterChip testID="shift-filter-tutti" label="Tutti" active={shift === "Tutti"} onPress={() => setShift("Tutti")} /><FilterChip testID="shift-filter-notte" label="Notte" active={shift === "Notte"} onPress={() => setShift("Notte")} /><FilterChip testID="shift-filter-mattina" label="Mattina" active={shift === "Mattina"} onPress={() => setShift("Mattina")} /><FilterChip testID="shift-filter-pomeriggio" label="Pomeriggio" active={shift === "Pomeriggio"} onPress={() => setShift("Pomeriggio")} /></ScrollView>
      {composer ? <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={[styles.composer, { backgroundColor: colors.surfaceTertiary }]}><TextInput testID="note-input" value={noteText} onChangeText={setNoteText} placeholder="Scrivi la consegna per il prossimo turno..." placeholderTextColor={colors.placeholder} multiline style={[styles.noteInput, { color: colors.onSurface, borderColor: colors.border, backgroundColor: colors.surfaceSecondary }]} /><View style={styles.composerOptions}><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.smallChips}>{shiftOptions.map((item) => <FilterChip key={item} label={item} active={noteShift === item} onPress={() => setNoteShift(item)} />)}</ScrollView><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.smallChips}>{priorityOptions.map((item) => <FilterChip key={item} label={item} active={notePriority === item} onPress={() => setNotePriority(item)} />)}</ScrollView><Pressable testID="note-publish" onPress={() => { noteGuard(addNote); }} style={[styles.primaryButton, { backgroundColor: colors.action }]}><Ionicons name="send" size={16} color={colors.onAction} /><Text style={{ color: colors.onAction, fontWeight: "800" }}>Pubblica</Text></Pressable></View></KeyboardAvoidingView> : null}
      {notes.map((note) => <View key={note.id} style={[styles.noteRow, { borderBottomColor: colors.divider }]}><View style={[styles.noteMarker, { backgroundColor: note.priority === "Urgente" ? colors.error : note.priority === "Manutenzione" ? colors.warning : colors.success }]} /><View style={styles.noteBody}><View style={styles.noteMeta}><Text style={[styles.noteShift, { color: colors.onSurface }]}>{note.shift}</Text><Text style={[styles.noteTime, { color: colors.muted }]}>{note.time}</Text><StatusPill label={note.priority} tone={priorityTone(note.priority)} /></View><Text style={[styles.noteText, { color: colors.onSurfaceTertiary }]}>{note.text}</Text>{note.operator ? <Text testID={`note-signature-${note.id}`} style={[styles.noteSign, { color: colors.muted }]}>Firmato: {note.operator}</Text> : null}</View><IconButton testID={`delete-note-${note.id}`} icon="trash-outline" label="Elimina nota" onPress={() => setState((current) => ({ ...current, notes: current.notes.filter((item) => item.id !== note.id) }))} /></View>)}
      {notes.length === 0 ? <Text style={[styles.empty, { color: colors.muted }]}>Nessuna nota per questo turno.</Text> : null}
    </Card></View>
    <Card><SectionTitle testID="dashboard-open-production" eyebrow="Produzione di oggi" title="Scaletta infornate" action="Vedi produzione" onAction={onOpenProduction} /><View style={styles.scheduleHeader}><Text style={[styles.tableLabel, { color: colors.muted }]}>ORA / OPERATORE</Text><Text style={[styles.tableLabel, { color: colors.muted }]}>PRODOTTO</Text><Text style={[styles.tableLabel, { color: colors.muted }]}>STATO</Text></View>{schedule.length === 0 ? <Text style={[styles.empty, { color: colors.muted }]}>Nessuna infornata in programma.</Text> : null}{schedule.map((item) => <View key={item.id} style={[styles.scheduleRow, { borderTopColor: colors.divider }]}><View style={styles.scheduleTime}><Text style={[styles.timeText, { color: colors.onSurface }]}>{item.time}</Text><Text style={[styles.ovenText, { color: colors.muted }]}>{item.oven}</Text></View><Text style={[styles.scheduleProduct, { color: colors.onSurface }]}>{item.product}</Text><StatusPill label={item.stage} tone={stageTone(item.stage)} /></View>)}</Card>
    <Pressable testID="dashboard-haccp-banner" onPress={onOpenHaccp} style={[styles.alertBanner, { backgroundColor: haccpAlerts.length ? colors.brandTertiary : colors.surfaceTertiary }]}><Ionicons name="shield-checkmark-outline" size={23} color={colors.onBrandTertiary} /><View style={{ flex: 1 }}><Text style={[styles.alertTitle, { color: colors.onBrandTertiary }]}>{haccpSummary.alarms.length ? `HACCP · ${haccpSummary.alarms.length} ${haccpSummary.alarms.length === 1 ? "temperatura fuori intervallo" : "temperature fuori intervallo"}` : haccpSummary.toCheck.length ? `HACCP · ${haccpSummary.toCheck.length} ${haccpSummary.toCheck.length === 1 ? "controllo da registrare" : "controlli da registrare"}` : tempAreas.length === 0 ? "HACCP · nessuna cella impostata" : "HACCP · aree controllate"}</Text><Text style={[styles.alertText, { color: colors.onBrandTertiary }]}>{haccpSummary.alarms.length ? `${haccpSummary.alarms.map((item) => `${item.area} ${item.last ? formatTemp(item.last.value) : ""}`).join(", ")}: ripetere il controllo e firmare.` : haccpSummary.text}</Text></View><Ionicons name="chevron-forward" size={20} color={colors.onBrandTertiary} /></Pressable>
  </View>;
}

function FilterChip({ label, active, onPress, testID }: { label: string; active: boolean; onPress: () => void; testID?: string }) { const { colors } = useTheme(); return <Pressable testID={testID} onPress={onPress} style={[styles.filterChip, { backgroundColor: active ? colors.action : colors.surfaceTertiary, borderColor: active ? colors.brand : colors.border }]}><Text style={{ color: active ? colors.onAction : colors.onSurfaceTertiary, fontSize: 12, fontWeight: "800" }}>{label}</Text></Pressable>; }

function Recipes({ recipes, tablet, onSelectRecipe, isAdmin, setState, stockNames }: { recipes: Recipe[]; tablet: boolean; onSelectRecipe: (recipe: Recipe) => void; isAdmin: boolean; setState: Dispatch<SetStateAction<AppState>>; stockNames: string[] }) {
  const { colors } = useTheme();
  const [activeId, setActiveId] = useState(recipes[0]?.id ?? "");
  const activeRecipe = recipes.find((item) => item.id === activeId) ?? recipes[0];
  const [target, setTarget] = useState("15000");
  const [ambient, setAmbient] = useState("24"); const [flourTemp, setFlourTemp] = useState("22"); const [desired, setDesired] = useState("25"); const [mixer, setMixer] = useState("5");
  const [editing, setEditing] = useState<Recipe | "new" | null>(null);
  const saveRecipe = (recipe: Recipe) => {
    setState((current) => ({ ...current, recipes: current.recipes.some((item) => item.id === recipe.id) ? current.recipes.map((item) => (item.id === recipe.id ? recipe : item)) : [...current.recipes, recipe] }));
    setActiveId(recipe.id);
    setEditing(null);
  };
  const deleteRecipe = async () => {
    if (!editing || editing === "new") return;
    const target = editing;
    const ok = await confirmAsync("Eliminare la ricetta?", `«${target.name}» sarà rimossa dal ricettario. I lotti già prodotti restano nello storico.`, "Elimina");
    if (!ok) return;
    setState((current) => ({ ...current, recipes: current.recipes.filter((item) => item.id !== target.id) }));
    setActiveId("");
    setEditing(null);
  };
  const editorEl = isAdmin ? <RecipeEditor stockNames={stockNames} visible={editing !== null} recipe={editing && editing !== "new" ? editing : null} onClose={() => setEditing(null)} onSave={saveRecipe} onDelete={editing && editing !== "new" ? () => void deleteRecipe() : undefined} /> : null;
  const newButton = isAdmin ? <Pressable testID="recipe-new" onPress={() => setEditing("new")} style={[styles.primaryButton, { backgroundColor: colors.action, alignSelf: "flex-start", marginBottom: 16 }]}><Ionicons name="add" size={16} color={colors.onAction} /><Text style={{ color: colors.onAction, fontWeight: "800", fontSize: 12 }}>Nuova ricetta</Text></Pressable> : null;
  if (!activeRecipe) return <View><PageIntro eyebrow="RICETTARIO" title="Nessuna ricetta" subtitle={isAdmin ? "Inserisci la prima ricetta del laboratorio: ingredienti in percentuale e allergeni." : "L'amministratore non ha ancora inserito ricette."} />{newButton}{editorEl}</View>;
  const total = activeRecipe.ingredients.reduce((sum, ingredient) => sum + ingredient.grams, 0);
  const scale = Math.max(Number(target) || 1, 1) / total;
  const waterTemp = (Number(desired) * 3 - Number(ambient) - Number(flourTemp) - Number(mixer)).toFixed(1);
  return <View><PageIntro eyebrow="RICETTARIO DINAMICO" title="Ricette e percentuali del panettiere" subtitle="Formula, resa e allergeni sempre pronti per il banco di lavoro." />
    {newButton}
    <View style={styles.recipeGrid}>{recipes.map((recipe) => <Card key={recipe.id} style={tablet ? styles.recipeCardTablet : styles.recipeCardPhone}><View style={styles.recipeTop}><StatusPill label={recipe.category} tone={recipe.accent === "brand" ? "brand" : recipe.accent} /><Text style={[styles.recipeYield, { color: colors.muted }]}>{recipe.yield}</Text></View><Text style={[styles.recipeName, { color: colors.onSurface }]}>{recipe.name}</Text><View style={[styles.recipeStats, { borderTopColor: colors.border }]}><MiniStat label="Idratazione" value={`${recipe.hydration}%`} />{recipe.starter ? <MiniStat label="Rinfresco" value={planLabel(recipe.starter.everyDays)} /> : <MiniStat label="Calo cottura" value={`${recipe.loss}%`} />}<MiniStat label={recipe.starter ? "Tipo" : "Metodo"} value={recipe.starter ? starterLabel(recipe.starter.type) : recipe.method.split(" · ")[0]} /></View><View style={styles.recipeActions}><Pressable testID={`calc-${recipe.id}`} onPress={() => setActiveId(recipe.id)} style={[styles.outlineButton, { borderColor: colors.borderStrong }]}><Ionicons name="calculator-outline" size={16} color={colors.brand} /><Text style={[styles.outlineButtonText, { color: colors.onSurface }]}>Calcola</Text></Pressable><Pressable testID={`allergen-${recipe.id}`} onPress={() => onSelectRecipe(recipe)} style={[styles.primaryButton, { backgroundColor: colors.surfaceInverse }]}><Ionicons name="pricetag-outline" size={16} color={colors.onSurfaceInverse} /><Text style={{ color: colors.onSurfaceInverse, fontWeight: "800", fontSize: 12 }}>Scheda allergeni</Text></Pressable>{isAdmin ? <Pressable testID={`duplicate-${recipe.id}`} accessibilityLabel="Duplica ricetta" onPress={() => setEditing({ ...recipe, id: `r-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, name: copyName(recipe.name, recipes.map((item) => item.name)) })} style={[styles.outlineButton, { borderColor: colors.borderStrong }]}><Ionicons name="copy-outline" size={16} color={colors.brand} /><Text style={[styles.outlineButtonText, { color: colors.onSurface }]}>Duplica</Text></Pressable> : null}{isAdmin ? <Pressable testID={`edit-${recipe.id}`} accessibilityLabel="Modifica ricetta" onPress={() => setEditing(recipe)} style={[styles.outlineButton, { borderColor: colors.borderStrong }]}><Ionicons name="create-outline" size={16} color={colors.brand} /><Text style={[styles.outlineButtonText, { color: colors.onSurface }]}>Modifica</Text></Pressable> : null}</View></Card>)}</View>
    <Card><SectionTitle eyebrow="Percentuali del panettiere" title={activeRecipe.name} /><Text style={[styles.cardIntro, { color: colors.muted }]}>Scala l&apos;impasto per peso totale. Le quantità sono espresse in grammi e ordinate per formula.</Text><View style={styles.calculatorRow}><View style={styles.field}><Text style={[styles.fieldLabel, { color: colors.muted }]}>Impasto desiderato (g)</Text><TextInput testID="scale-input" value={target} onChangeText={setTarget} keyboardType="numeric" style={[styles.fieldInput, { backgroundColor: colors.surfaceTertiary, color: colors.onSurface, borderColor: colors.border }]} /></View><View style={[styles.resultBox, { backgroundColor: colors.brandTertiary }]}><Text style={[styles.resultLabel, { color: colors.onBrandTertiary }]}>Fattore scala</Text><Text style={[styles.resultValue, { color: colors.onBrandTertiary }]}>{scale.toFixed(2)}×</Text></View></View>{activeRecipe.ingredients.map((ingredient) => <View key={ingredient.name} style={[styles.ingredientRow, { borderBottomColor: colors.divider }]}><Text style={[styles.ingredientName, { color: colors.onSurface }]}>{ingredient.name}</Text><Text style={[styles.ingredientPercent, { color: colors.muted }]}>{ingredient.baker}%</Text><Text style={[styles.ingredientGrams, { color: colors.brand }]}>{Math.round(ingredient.grams * scale).toLocaleString("it-IT")} g</Text></View>)}<Text style={[styles.methodNote, { color: colors.muted }]}><Ionicons name="bulb-outline" size={15} color={colors.brand} /> {activeRecipe.method}</Text></Card>
    <Card><SectionTitle eyebrow="Regola dei 3" title="Calcolatore temperatura acqua" /><View style={styles.inputGrid}>{[["Ambiente", ambient, setAmbient], ["Farina", flourTemp, setFlourTemp], ["Impasto desiderato", desired, setDesired], ["Fattore impastatrice", mixer, setMixer]].map(([label, value, setter]) => <View key={String(label)} style={styles.field}><Text style={[styles.fieldLabel, { color: colors.muted }]}>{String(label)} °C</Text><TextInput value={String(value)} onChangeText={setter as (value: string) => void} keyboardType="numeric" style={[styles.fieldInput, { backgroundColor: colors.surfaceTertiary, color: colors.onSurface, borderColor: colors.border }]} /></View>)}</View><View style={[styles.tempResult, { backgroundColor: colors.surfaceInverse }]}><Ionicons name="water-outline" size={24} color={colors.brand} /><View style={{ flex: 1 }}><Text style={[styles.tempLabel, { color: colors.onSurfaceInverse }]}>Temperatura acqua consigliata</Text><Text style={[styles.tempFormula, { color: colors.muted }]}>({desired} × 3) − {ambient} − {flourTemp} − {mixer}</Text></View><Text style={[styles.tempValue, { color: colors.brand }]}>{waterTemp}°C</Text></View></Card>
  {editorEl}
  </View>;
}

function MiniStat({ label, value }: { label: string; value: string }) { const { colors } = useTheme(); return <View style={{ flex: 1 }}><Text style={{ color: colors.muted, fontSize: 11 }}>{label}</Text><Text numberOfLines={1} style={{ color: colors.onSurface, fontWeight: "800", fontSize: 12, marginTop: 3 }}>{value}</Text></View>; }

function AllergenModal({ recipe, onClose }: { recipe: Recipe | null; onClose: () => void }) {
  const { colors } = useTheme();
  const { labName } = useLab();
  const [printMsg, setPrintMsg] = useState("");
  if (!recipe) return null;
  const sorted = [...recipe.ingredients].sort((a, b) => b.grams - a.grams);
  const allergens = recipeAllergens(recipe.ingredients);
  const traces = recipe.traces ?? [];
  const line = (ingredient: Recipe["ingredients"][number]) => (ingredientAllergens(ingredient).length > 0 ? `${ingredient.name.toUpperCase()} (${ingredientAllergens(ingredient).join(", ")})` : ingredient.name);
  const esc = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const printLabel = async () => {
    setPrintMsg("");
    const html = `<html><head><meta charset="utf-8"><title>${esc(recipe.name)}</title><style>body{font-family:Arial,sans-serif;color:#1E293B;padding:24px;max-width:520px}h1{font-size:22px;margin:4px 0 12px}small{color:#64748B;letter-spacing:1px}.box{border:1px solid #CBD5E1;border-radius:8px;padding:10px;margin-top:12px}.al{background:#FEF3C7;font-weight:700}.foot{margin-top:16px;color:#64748B;font-size:11px}</style></head><body><small>${esc(labName.toUpperCase())} · ${new Date().toLocaleDateString("it-IT")}</small><h1>${esc(recipe.name)}</h1><small>INGREDIENTI IN ORDINE DECRESCENTE DI PESO</small><p>${esc(sorted.map(line).join(", "))}</p><div class="box al">Allergeni: ${esc(allergens.join(", ") || "nessuno dichiarato")}</div>${traces.length ? `<div class="box">Può contenere tracce di: ${esc(traces.join(", "))}</div>` : ""}<p class="foot">Scheda interna di supporto. Non sostituisce l'etichetta di legge.</p></body></html>`;
    try { await printHtml(html); } catch (error) { setPrintMsg(error instanceof Error ? error.message : "Stampa non riuscita."); }
  };
  const content = <View style={[styles.modalBackdrop, Platform.OS === "web" ? { position: "absolute", top: 0, bottom: 0, left: 0, right: 0, zIndex: 100 } : null, { backgroundColor: colors.surfaceInverse + "CC" }]}><View style={[styles.labelSheet, { backgroundColor: colors.surface }]}><View style={styles.modalHeader}><View><Text style={[styles.eyebrowLarge, { color: colors.brand }]}>USO INTERNO</Text><Text style={[styles.modalTitle, { color: colors.onSurface }]}>Scheda ingredienti e allergeni</Text></View><IconButton testID="close-allergen" icon="close" label="Chiudi scheda" onPress={onClose} /></View><View style={[styles.labelPreview, { backgroundColor: colors.surfaceSecondary, borderColor: colors.borderStrong }]}><Text style={[styles.labelBrand, { color: colors.brand }]}>{labName.toUpperCase()}</Text><Text style={[styles.labelProduct, { color: colors.onSurface }]}>{recipe.name}</Text><Text style={[styles.labelSmall, { color: colors.muted }]}>INGREDIENTI IN ORDINE DECRESCENTE DI PESO</Text><Text style={[styles.labelIngredients, { color: colors.onSurfaceTertiary }]}>{sorted.map(line).join(", ")}</Text><View style={[styles.allergenLegend, { backgroundColor: colors.brandTertiary }]}><Ionicons name="alert-circle-outline" size={16} color={colors.onBrandTertiary} /><Text style={{ color: colors.onBrandTertiary, fontSize: 12, fontWeight: "700", flex: 1 }}>Allergeni: {allergens.join(", ") || "nessuno dichiarato"}</Text></View>{traces.length > 0 ? <Text style={[styles.labelSmall, { color: colors.onSurface, marginTop: 8 }]}>Può contenere tracce di: {traces.join(", ")}</Text> : null}<Text style={[styles.labelSmall, { color: colors.muted }]}>Scheda interna di supporto: non sostituisce l&apos;etichetta di legge. Prima di usarla come etichetta falla verificare dal tuo consulente.</Text></View>{printMsg ? <Text style={{ color: colors.error, fontWeight: "800", fontSize: 12, marginBottom: 8 }}>{printMsg}</Text> : null}<Pressable testID="print-label" onPress={() => void printLabel()} style={[styles.primaryButton, { backgroundColor: colors.action, justifyContent: "center" }]}><Ionicons name="print-outline" size={18} color={colors.onAction} /><Text style={{ color: colors.onAction, fontWeight: "900" }}>Stampa scheda</Text></Pressable></View></View>;
  return Platform.OS === "web" ? content : <Modal visible transparent animationType="slide" onRequestClose={onClose}>{content}</Modal>;
}

function TraceabilityModal({ batch, state, onClose }: { batch: Batch | null; state: AppState; onClose: () => void }) {
  const { colors } = useTheme();
  const [printMsg, setPrintMsg] = useState("");
  if (!batch) return null;
  const recipe = state.recipes.find((item) => item.id === batch.recipeId) ?? state.recipes.find((item) => item.name.startsWith(batch.product.split(" ")[0]));
  const ingredients = batch.recipeSnapshot?.ingredients ?? recipe?.ingredients ?? [];
  const allergens = recipeAllergens(ingredients);
  const traceId = `TR-${batch.id.toUpperCase()}`;
  const producedOn = batch.createdAt ? new Date(batch.createdAt).toLocaleDateString("it-IT") : "non registrata";
  const lastCheck = [...state.tempLogs].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())[0];
  const usesFor = (name: string) => (batch.flourUsage ?? []).filter((entry) => (entry.ingredient ? entry.ingredient === name : sameIngredient(name, entry.name)));
  const lotText = (ingredient: { name: string }): string => {
    const uses = usesFor(ingredient.name);
    const real = uses.filter((entry) => !entry.unmatched);
    if (real.length > 0) return real.map((entry) => `Lotto ${entry.lot} (${entry.kg.toLocaleString("it-IT", { maximumFractionDigits: 3 })} kg) · scad. ${entry.expiry ?? "n.d."}`).join(" + ");
    return uses.length > 0 || /farina|semola/i.test(ingredient.name) ? "Lotto non collegato — verificare registro cartaceo" : "Lotto non tracciato: nessun articolo di magazzino scelto nella ricetta";
  };
  const print = async () => {
    setPrintMsg("");
    const esc = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const rows = ingredients.map((ingredient) => `<tr><td>${esc(ingredient.name)}${ingredientAllergens(ingredient).length ? ` (${esc(ingredientAllergens(ingredient).join(", "))})` : ""}</td><td>${ingredient.baker}%</td><td>${esc(lotText(ingredient))}</td></tr>`).join("");
    const html = `<html><head><meta charset="utf-8"><title>${esc(traceId)}</title><style>body{font-family:Arial,sans-serif;color:#1E293B;padding:24px}h1{font-size:22px;margin:4px 0 8px}small{color:#64748B;letter-spacing:1px}table{border-collapse:collapse;width:100%;margin-top:12px}td,th{border:1px solid #CBD5E1;padding:6px;text-align:left;font-size:13px}.foot{margin-top:16px;color:#64748B;font-size:11px}.sign{margin-top:36px;border-top:1px solid #1E293B;width:300px;padding-top:4px;font-size:11px}</style></head><body><small>SCHEDA INTERNA DI TRACCIABILITÀ DELLE MATERIE PRIME</small><h1>${esc(batch.product)}</h1><p>Codice ${esc(traceId)} · Lotto creato il ${esc(producedOn)} · Quantità pianificata ${esc(batch.quantity)}${batch.closedAt ? ` · Prodotti ${esc(String(batch.producedQty ?? 0))} ${esc(batch.producedUnit ?? "")} · Scarti ${esc(String(batch.wasteKg ?? 0))} kg` : " · lotto non ancora chiuso"} · Operatore dichiarato: ${esc(batch.operator ?? "—")}</p><table><tr><th>Ingrediente</th><th>%</th><th>Lotti utilizzati</th></tr>${rows}</table><p>Allergeni presenti: ${esc(allergens.join(", ") || "nessuno dichiarato")}</p><p class="foot">Riepilogo dei dati registrati in MastroLab: integralo con i registri di ricevimento e distribuzione del laboratorio e conservalo secondo il tuo piano di autocontrollo.</p><div class="sign">Visto del responsabile</div></body></html>`;
    try { await printHtml(html); } catch (error) { setPrintMsg(error instanceof Error ? error.message : "Stampa non riuscita."); }
  };
  const content = <View style={[styles.modalBackdrop, Platform.OS === "web" ? { position: "absolute", top: 0, bottom: 0, left: 0, right: 0, zIndex: 100 } : null, { backgroundColor: colors.surfaceInverse + "CC" }]}>
    <View style={[styles.labelSheet, { backgroundColor: colors.surface, maxHeight: "94%" }]}>
      <View style={styles.modalHeader}>
        <View><Text style={[styles.eyebrowLarge, { color: colors.brand }]}>SCHEDA INTERNA DI TRACCIABILITÀ DELLE MATERIE PRIME</Text><Text style={[styles.modalTitle, { color: colors.onSurface }]}>Tracciabilità lotto</Text></View>
        <IconButton testID="close-trace" icon="close" label="Chiudi scheda" onPress={onClose} />
      </View>
      <ScrollView style={{ maxHeight: 460 }} showsVerticalScrollIndicator={Platform.OS === "web"}>
        <View style={[styles.labelPreview, { backgroundColor: colors.surfaceSecondary, borderColor: colors.borderStrong }]}>
          <View style={styles.traceHeader}>
            <View style={{ flex: 1 }}><Text style={[styles.labelBrand, { color: colors.brand }]}>MASTROLAB · LABORATORIO</Text><Text style={[styles.labelProduct, { color: colors.onSurface }]}>{batch.product}</Text></View>
            <StatusPill label={batch.stage} tone="brand" />
          </View>
          <View style={styles.traceRow}><Text style={[styles.traceLabel, { color: colors.muted }]}>ID TRACCIABILITÀ</Text><Text style={[styles.traceValue, { color: colors.onSurface }]}>{traceId}</Text></View>
          <View style={styles.traceRow}><Text style={[styles.traceLabel, { color: colors.muted }]}>QUANTITÀ</Text><Text style={[styles.traceValue, { color: colors.onSurface }]}>{batch.quantity}</Text></View>
          <View style={styles.traceRow}><Text style={[styles.traceLabel, { color: colors.muted }]}>LOTTO CREATO IL</Text><Text style={[styles.traceValue, { color: colors.onSurface }]}>{producedOn}</Text></View>
          {batch.closedAt ? <><View style={styles.traceRow}><Text style={[styles.traceLabel, { color: colors.muted }]}>QUANTITÀ PRODOTTA</Text><Text testID="trace-produced" style={[styles.traceValue, { color: colors.onSurface }]}>{(batch.producedQty ?? 0).toLocaleString("it-IT")} {batch.producedUnit ?? ""}</Text></View><View style={styles.traceRow}><Text style={[styles.traceLabel, { color: colors.muted }]}>SCARTI</Text><Text style={[styles.traceValue, { color: colors.onSurface }]}>{(batch.wasteKg ?? 0).toLocaleString("it-IT")} kg{batch.closeNote ? ` · ${batch.closeNote}` : ""}</Text></View></> : null}
          <Text style={[styles.labelSmall, { color: colors.muted, marginTop: 14 }]}>MATERIE PRIME E LOTTI UTILIZZATI{batch.recipeSnapshot ? " · ricetta al momento della produzione" : " · ricetta attuale (lotto precedente alla copia storica)"}</Text>
          {ingredients.length === 0 ? <Text style={[styles.empty, { color: colors.muted }]}>Nessun ingrediente collegato.</Text> : null}
          {ingredients.map((ingredient) => {
            const lotLabel = lotText(ingredient);
            return <View key={ingredient.name} style={[styles.traceIngredient, { borderBottomColor: colors.divider }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.traceIngName, { color: colors.onSurface }]}>{ingredient.name}{ingredientAllergens(ingredient).length > 0 ? ` (${ingredientAllergens(ingredient).join(", ")})` : ""}</Text>
                <Text style={[styles.traceIngLot, { color: colors.muted }]}>{lotLabel}</Text>
              </View>
              <Text style={[styles.traceIngPct, { color: colors.brand }]}>{ingredient.baker}%</Text>
            </View>;
          })}
          {batch.flourUsage?.length ? <><Text style={[styles.labelSmall, { color: colors.muted, marginTop: 14 }]}>SCARICO MAGAZZINO (INGRESSO IN PUNTATA)</Text>{batch.flourUsage.map((use, useIndex) => <View key={`${use.stockId}-${useIndex}`} style={[styles.traceRow, { borderBottomColor: colors.divider }]}><Text style={[styles.traceIngName, { color: colors.onSurface, flex: 1 }]}>{use.name} · lotto {use.lot}</Text><Text style={[styles.traceIngPct, { color: colors.brand }]}>{use.kg.toLocaleString("it-IT")} kg</Text></View>)}</> : null}
          <View style={[styles.allergenLegend, { backgroundColor: colors.brandTertiary, marginTop: 12 }]}>
            <Ionicons name="alert-circle-outline" size={16} color={colors.onBrandTertiary} />
            <Text style={{ color: colors.onBrandTertiary, fontSize: 12, fontWeight: "700", flex: 1 }}>Allergeni presenti: {allergens.join(", ") || "nessuno dichiarato"}</Text>
          </View>
          <Text style={[styles.labelSmall, { color: colors.muted }]}>Riepilogo dei dati registrati in MastroLab: integralo con i registri di ricevimento e distribuzione del laboratorio e conservalo secondo il tuo piano di autocontrollo</Text>
          <View style={[styles.signatureRow, { borderTopColor: colors.borderStrong }]}>
            <View style={styles.signatureCell}><Text style={[styles.labelSmall, { color: colors.muted }]}>OPERATORE DICHIARATO</Text><Text testID="trace-sign-production" style={[styles.traceValue, { color: colors.onSurface, marginTop: 6 }]}>{batch.operator ?? "—"}</Text><View style={[styles.signatureLine, { backgroundColor: colors.borderStrong, marginTop: 8 }]} /></View>
            <View style={styles.signatureCell}><Text style={[styles.labelSmall, { color: colors.muted }]}>ULTIMO CONTROLLO TEMPERATURE (GENERALE DEL LABORATORIO)</Text><Text testID="trace-sign-haccp" style={[styles.traceValue, { color: colors.onSurface, marginTop: 6 }]}>{lastCheck ? `${lastCheck.operator} · ${formatDateTime(lastCheck.at)}` : "—"}</Text><View style={[styles.signatureLine, { backgroundColor: colors.borderStrong, marginTop: 8 }]} /></View>
          </View>
        </View>
      </ScrollView>
      {printMsg ? <Text style={{ color: colors.error, fontWeight: "800", fontSize: 12, marginBottom: 8 }}>{printMsg}</Text> : null}<Pressable testID="print-trace" onPress={() => void print()} style={[styles.primaryButton, { backgroundColor: colors.action, justifyContent: "center" }]}><Ionicons name="print-outline" size={18} color={colors.onAction} /><Text style={{ color: colors.onAction, fontWeight: "900" }}>Stampa scheda tracciabilità</Text></Pressable>
    </View>
  </View>;
  return Platform.OS === "web" ? content : <Modal visible transparent animationType="slide" onRequestClose={onClose}>{content}</Modal>;
}

function Production({ state, tablet, setState, operator, onTrace, onOpenForm }: { state: AppState; tablet: boolean; setState: Dispatch<SetStateAction<AppState>>; operator: string; onTrace: (batch: Batch) => void; onOpenForm: (kind: FormKind) => void }) {
  const { modules } = useLab();
  const { colors } = useTheme();
  const [notice, setNotice] = useState<{ title: string; lines: string[]; warning: boolean } | null>(null);
  const [closing, setClosing] = useState<Batch | null>(null);
  /**
   * Avanza il lotto alla fase successiva:
   * - riavvia il conto alla rovescia con la durata standard della nuova fase;
   * - all'ingresso "In Puntata" chiede al database lo scarico del magazzino (una sola volta per lotto, FEFO su più lotti).
   */
  const advance = (batch: Batch) => {
    const index = stages.indexOf(batch.stage);
    if (index >= stages.length - 1) return;
    const nextStage = stages[index + 1];
    const needsConsumption = nextStage === "In Puntata" && !batch.flourUsage;
    const plan = needsConsumption ? planConsumption(batch, batch.recipeSnapshot ?? state.recipes.find((item) => item.id === batch.recipeId), state.stock) : null;
    if (plan) requestConsumption(batch.id, plan.lines, operator);
    setState((current) => ({
      ...current,
      stock: plan ? applyUsage(current.stock, plan.preview) : current.stock,
      batches: current.batches.map((item) => item.id === batch.id ? { ...item, stage: nextStage, operator, timerEndsAt: stageTimerFrom(item.recipeId, nextStage), ...(nextStage === "In Forno" ? { ovenAt: new Date().toISOString() } : {}), ...(nextStage === "Sfornato" ? { completedAt: new Date().toISOString() } : {}), ...(plan ? { flourUsage: plan.preview } : {}) } : item),
    }));
    if (plan) {
      setNotice({
        title: `Scarico magazzino · ${batch.product}`,
        lines: [...plan.preview.map((use) => use.unmatched ? `${use.kg.toLocaleString("it-IT", { maximumFractionDigits: 3 })} kg ${use.name}: non scaricati (lotto non collegato)` : `−${use.kg.toLocaleString("it-IT", { maximumFractionDigits: 3 })} kg ${use.name} (lotto ${use.lot})`), ...plan.warnings],
        warning: plan.warnings.length > 0,
      });
    }
  };
  const activeTimers = state.batches.filter((batch) => batch.timerEndsAt && batch.stage !== "Sfornato").sort((a, b) => new Date(a.timerEndsAt as string).getTime() - new Date(b.timerEndsAt as string).getTime()).slice(0, 3);
  return <View>
    <PageIntro eyebrow="FLUSSO DI LABORATORIO" title="Produzione e fermentazione" subtitle="Una vista chiara dal primo impasto all'uscita dal forno." />
    {notice ? <View testID="flour-notice" style={[styles.flourNotice, { backgroundColor: notice.warning ? colors.brandTertiary : colors.surfaceTertiary, borderColor: notice.warning ? colors.warning : colors.border }]}>
      <Ionicons name={notice.warning ? "warning-outline" : "cube-outline"} size={22} color={notice.warning ? colors.onBrandTertiary : colors.brand} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: notice.warning ? colors.onBrandTertiary : colors.onSurface, fontWeight: "900", fontSize: 13 }}>{notice.title}</Text>
        {notice.lines.map((line) => <Text key={line} style={{ color: notice.warning ? colors.onBrandTertiary : colors.onSurfaceTertiary, fontSize: 12, marginTop: 3 }}>{line}</Text>)}
      </View>
      <IconButton testID="flour-notice-close" icon="close" label="Chiudi avviso" onPress={() => setNotice(null)} />
    </View> : null}
    <Card><SectionTitle testID="new-batch-open" eyebrow="Lavagna di lavorazione · Stato avanzamento" title="Lotti attivi" action="+ Nuovo impasto" onAction={() => onOpenForm("batch")} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.kanbanRow}>{stages.map((stage) => { const items = state.batches.filter((batch) => batch.stage === stage); return <View key={stage} style={[styles.kanbanColumn, { backgroundColor: colors.surfaceTertiary, width: tablet ? 210 : 235 }]}><View style={styles.kanbanHeader}><Text style={[styles.kanbanTitle, { color: colors.onSurface }]}>{stage}</Text><View style={[styles.countBadge, { backgroundColor: colors.surfaceSecondary }]}><Text style={{ color: colors.muted, fontWeight: "900", fontSize: 11 }}>{items.length}</Text></View></View>{items.map((batch) => { const remaining = remainingFromIso(batch.timerEndsAt); const flour = Math.round(flourKgUsed(batch.flourUsage) * 1000) / 1000; return <View testID={`batch-card-${batch.id}`} key={batch.id} style={[styles.batchCard, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}><Text style={[styles.batchName, { color: colors.onSurface }]}>{batch.product}</Text><Text style={[styles.batchQty, { color: colors.muted }]}>{batch.quantity}</Text>{flour > 0 ? <Text style={[styles.batchQty, { color: colors.muted }]}>Farina scaricata: {flour.toLocaleString("it-IT")} kg</Text> : null}{remaining ? <View style={styles.timerRow}><Ionicons name={remaining.expired ? "checkmark-circle" : "timer-outline"} size={14} color={remaining.expired ? colors.success : colors.brand} /><Text style={{ color: remaining.expired ? colors.success : colors.brand, fontWeight: "900", fontSize: 12 }}>{remaining.label}</Text></View> : null}<View style={styles.batchActions}>{stage !== "Sfornato" ? <Pressable testID={`advance-${batch.id}`} onPress={() => advance(batch)} style={[styles.advanceButton, { backgroundColor: colors.brandTertiary }]}><Text style={{ color: colors.onBrandTertiary, fontWeight: "800", fontSize: 11 }}>Avanza</Text><Ionicons name="arrow-forward" size={14} color={colors.onBrandTertiary} /></Pressable> : batch.closedAt ? <StatusPill label={`Chiuso · ${(batch.producedQty ?? 0).toLocaleString("it-IT")} ${batch.producedUnit ?? ""}`.trim()} tone="success" /> : <Pressable testID={`close-${batch.id}`} onPress={() => setClosing(batch)} style={[styles.advanceButton, { backgroundColor: colors.brandTertiary }]}><Text style={{ color: colors.onBrandTertiary, fontWeight: "800", fontSize: 11 }}>Chiudi lotto</Text><Ionicons name="checkmark-done-outline" size={14} color={colors.onBrandTertiary} /></Pressable>}<Pressable testID={`trace-${batch.id}`} onPress={() => onTrace(batch)} style={[styles.traceButton, { borderColor: colors.borderStrong }]}><Ionicons name="document-text-outline" size={13} color={colors.brand} /><Text style={{ color: colors.onSurface, fontWeight: "800", fontSize: 11 }}>Tracciabilità</Text></Pressable></View></View>; })}</View>; })}</ScrollView>
    </Card>
    {modules.lieviti ? <View style={tablet ? styles.twoColumns : undefined}>
      <FeedingCard starter="Pasta Madre" state={state} tablet={tablet} onOpen={() => onOpenForm("feeding-madre")} />
      <FeedingCard starter="Licoli" state={state} tablet={tablet} onOpen={() => onOpenForm("feeding-licoli")} />
    </View> : null}
    <Card><SectionTitle eyebrow="Cronometri attivi" title="Controlli prossimi" />{activeTimers.length === 0 ? <Text style={[styles.empty, { color: colors.muted }]}>Nessun conto alla rovescia in corso.</Text> : null}{activeTimers.map((batch) => { const remaining = remainingFromIso(batch.timerEndsAt); if (!remaining) return null; const tone: "info" | "warning" | "success" = remaining.expired ? "success" : batch.stage === "In Forno" ? "warning" : batch.stage === "In Cella" ? "info" : "success"; return <TimerItem key={batch.id} label={`${batch.stage} · ${batch.product}`} remaining={remaining.label} progress={remaining.progress} tone={tone} />; })}</Card>
  {closing ? <BatchCloseForm batch={closing} operator={operator} onClose={() => setClosing(null)} onSubmit={setState} /> : null}
  </View>;
}

/**
 * Registro rinfreschi di un singolo lievito (Pasta Madre solida o Licoli).
 * Su tablet lo storico è una tabella a colonne; su smartphone ogni rinfresco è una scheda a due colonne.
 */
function FeedingCard({ starter, state, tablet, onOpen }: { starter: StarterType; state: AppState; tablet: boolean; onOpen: () => void }) {
  const { colors } = useTheme();
  const solid = starter === "Pasta Madre";
  const key = solid ? "madre" : "licoli";
  const history = state.feedings.filter((item) => starterOf(item) === starter).sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
  const last = history[0];
  const peak = last ? feedingPeak(last) : null;
  const peakColor = peak ? colors[peak.tone] : colors.muted;
  const plans = starterSchedule(state).filter((item) => item.plan.type === starter);
  const extraLabel = solid ? "CUORE / TRATT." : "pH";
  const extraValue = (item: Feeding) => solid ? `${item.coreTemp !== undefined ? `${item.coreTemp}°` : "—"} · ${item.binding ?? "—"}` : item.ph ? item.ph.toLocaleString("it-IT") : "—";
  return <Card style={tablet ? styles.columnCard : undefined}>
    <SectionTitle eyebrow={solid ? "Pasta Madre Solida · Lievito Madre" : "Licoli · Lievito Madre Liquido"} title={`Rinfreschi ${solid ? "pasta madre" : "licoli"}`} />
    <View style={styles.starterHero}>
      <View style={[styles.starterIcon, { backgroundColor: colors.brandTertiary }]}><Ionicons name={solid ? "ellipse" : "flask-outline"} size={24} color={colors.onBrandTertiary} /></View>
      <View style={{ flex: 1 }}>
        <Text testID={`starter-status-${key}`} style={[styles.starterTitle, { color: colors.onSurface }]}>{peak ? peak.label : "Nessun rinfresco"}</Text>
        <Text testID={`feeding-ready-at-${key}`} style={{ color: colors.muted, fontSize: 12 }}>{last && peak ? `Ultimo ${formatDateTime(last.at)} · picco ore ${formatClock(peak.readyAt.toISOString())}` : "Registra il primo rinfresco della giornata."}</Text>
      </View>
      <StatusPill label={solid ? "1:1:0,45" : "1:2:2"} tone="neutral" />
    </View>
    {plans.length > 0 ? <View testID={`starter-plan-${key}`} style={{ marginTop: 12, gap: 4 }}>{plans.map((item) => <Text key={item.recipe.id} style={{ color: item.state === "due" ? colors.error : colors.muted, fontSize: 12, fontWeight: "700" }}>{item.recipe.name}: {planLabel(item.plan.everyDays)} · {item.state === "missing" ? "primo rinfresco da registrare" : item.state === "due" ? "rinfresco da fare ora" : `prossimo ${formatDateTime(item.dueAt!.toISOString())}`}</Text>)}</View> : null}
    {peak ? <View style={{ marginTop: 14 }}><View style={styles.timerItemTop}><Text style={{ color: colors.muted, fontSize: 11, fontWeight: "800" }}>CRESCITA VERSO IL PICCO</Text><Text style={{ color: peakColor, fontWeight: "900", fontSize: 12 }}>{Math.round(peak.progress * 100)}%</Text></View><View style={[styles.progressTrack, { backgroundColor: colors.surfaceTertiary }]}><View style={[styles.progressFill, { backgroundColor: peakColor, width: `${Math.max(peak.progress * 100, 4)}%` }]} /></View></View> : null}
    {tablet ? <View style={[styles.feedTableHead, { borderBottomColor: colors.divider }]}>{["DATA/ORA", "RAPPORTO", "AMB.", extraLabel, "PICCO"].map((label, i) => <Text key={label} style={[styles.tableLabel, { color: colors.muted, flex: i === 3 && solid ? 1.6 : 1 }]}>{label}</Text>)}</View> : <View style={{ height: 12 }} />}
    {history.length === 0 ? <Text style={[styles.empty, { color: colors.muted }]}>Nessun rinfresco registrato.</Text> : null}
    {history.slice(0, 5).map((feeding) => {
      const p = feedingPeak(feeding);
      if (!tablet) {
        // Smartphone: scheda compatta con griglia etichetta/valore, nessuna colonna schiacciata.
        return <View testID={`feeding-row-${feeding.id}`} key={feeding.id} style={[styles.feedMobileCard, { backgroundColor: colors.surfaceTertiary }]}>
          <View style={styles.feedMobileTop}><Text style={{ color: colors.onSurface, fontWeight: "900", fontSize: 13 }}>{formatDateTime(feeding.at)}</Text><StatusPill label={`Picco ${formatClock(p.readyAt.toISOString())}`} tone={p.tone === "success" ? "success" : p.tone === "warning" ? "warning" : "info"} /></View>
          <View style={styles.feedMobileGrid}>
            {[["Rapporto", feeding.ratio], ["Ambiente", `${feeding.ambientTemp}°C`], [solid ? "Cuore" : "pH", solid ? (feeding.coreTemp !== undefined ? `${feeding.coreTemp}°C` : "—") : extraValue(feeding)], ...(solid ? [["Trattamento", feeding.binding ?? "—"]] : [])].map(([label, value]) => <View key={label} style={styles.feedMobileCell}><Text style={{ color: colors.muted, fontSize: 10, fontWeight: "800" }}>{label.toUpperCase()}</Text><Text style={{ color: colors.onSurface, fontSize: 13, fontWeight: "800", marginTop: 2 }}>{value}</Text></View>)}
          </View>
          <Text style={{ color: colors.muted, fontSize: 11, marginTop: 6 }} numberOfLines={2}>{feeding.notes} · {feeding.operator}</Text>
        </View>;
      }
      return <View testID={`feeding-row-${feeding.id}`} key={feeding.id} style={[styles.feedTableRow, { borderBottomColor: colors.divider }]}>
        <View style={styles.feedTableCells}>
          <Text style={[styles.feedCell, { color: colors.onSurface, fontWeight: "800" }]}>{formatDateTime(feeding.at)}</Text>
          <Text style={[styles.feedCell, { color: colors.onSurface }]}>{feeding.ratio}</Text>
          <Text style={[styles.feedCell, { color: colors.onSurface }]}>{feeding.ambientTemp}°</Text>
          <Text style={[styles.feedCell, { color: colors.onSurface, flex: solid ? 1.6 : 1 }]}>{extraValue(feeding)}</Text>
          <Text style={[styles.feedCell, { color: colors[p.tone], fontWeight: "900" }]}>{formatClock(p.readyAt.toISOString())}</Text>
        </View>
        <Text style={{ color: colors.muted, fontSize: 11, marginTop: 4 }} numberOfLines={2}>{feeding.notes} · {feeding.operator}</Text>
      </View>;
    })}
    <Pressable testID={`feeding-open-${key}`} onPress={onOpen} style={[styles.outlineButton, { borderColor: colors.borderStrong, justifyContent: "center", marginTop: 14 }]}><Ionicons name="add" size={17} color={colors.brand} /><Text style={[styles.outlineButtonText, { color: colors.onSurface }]}>Registra rinfresco</Text></Pressable>
  </Card>;
}

function TimerItem({ label, remaining, progress, tone }: { label: string; remaining: string; progress: number; tone: "info" | "warning" | "success" }) { const { colors } = useTheme(); const color = colors[tone]; return <View style={styles.timerItem}><View style={styles.timerItemTop}><Text style={{ color: colors.onSurface, fontWeight: "800", fontSize: 13, flex: 1 }} numberOfLines={1}>{label}</Text><Text style={{ color, fontWeight: "900" }}>{remaining}</Text></View><View style={[styles.progressTrack, { backgroundColor: colors.surfaceTertiary }]}><View style={[styles.progressFill, { backgroundColor: color, width: `${progress * 100}%` }]} /></View></View>; }

function More({ state, tablet, operator, area, setArea, onTrace, onOpenForm, onCorrect, onStock, onMoreHistory, onAction }: { state: AppState; tablet: boolean; operator: string; area: MoreArea; setArea: (area: MoreArea) => void; onTrace: (batch: Batch) => void; onOpenForm: (kind: FormKind) => void; onCorrect: (log: TempLog) => void; onStock: (item: StockItem) => void; onMoreHistory: () => Promise<void>; onAction: (log: TempLog) => void }) { const { modules, role } = useLab(); const { colors } = useTheme(); return <View><PageIntro eyebrow="CENTRO CONTROLLI" title="Controlli e prestazioni" subtitle="HACCP, recupero invenduto e lettura dei numeri del laboratorio." /><View style={[styles.subnav, { backgroundColor: colors.surfaceTertiary }]}>{([["haccp", "HACCP"], ["costi", "Resi"], ["richiami", "Richiami"], ["report", "Resoconti"]] as [MoreArea, string][]).filter(([key]) => (key !== "costi" || modules.resi) && (key !== "report" || role !== "operatore") && (key !== "richiami" || (role !== "operatore" && modules.richiami))).map(([key, label]) => <Pressable testID={`more-${key}`} key={key} onPress={() => setArea(key)} style={[styles.subnavItem, area === key ? { backgroundColor: colors.surfaceSecondary } : null]}><Text style={{ color: area === key ? colors.brand : colors.muted, fontWeight: "900", fontSize: 12 }}>{label}</Text></Pressable>)}</View>{area === "haccp" ? <Haccp state={state} tablet={tablet} onTrace={onTrace} onOpenForm={onOpenForm} onCorrect={onCorrect} onStock={onStock} onAction={onAction} /> : area === "costi" && modules.resi ? <Costs state={state} onOpenForm={onOpenForm} /> : area === "richiami" && role !== "operatore" && modules.richiami ? <RecallPanel state={state} operator={operator} /> : <Reports state={state} operator={operator} onMoreHistory={onMoreHistory} />}</View>; }

function Haccp({ state, tablet, onTrace, onOpenForm, onCorrect, onStock, onAction }: { state: AppState; tablet: boolean; onTrace: (batch: Batch) => void; onOpenForm: (kind: FormKind) => void; onCorrect: (log: TempLog) => void; onStock: (item: StockItem) => void; onAction: (log: TempLog) => void }) {
  const { colors } = useTheme();
  const { tempAreas } = useLab();
  const statuses = areaStatuses(tempAreas, state.tempLogs);
  const { alarms: failing, toCheck, text: statusText } = summarizeAreas(statuses);
  const history = [...state.tempLogs].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()).slice(0, 8);
  const traceable = state.batches.filter((batch) => batch.stage !== "Sfornato").slice(0, 4);
  return <View>
    <View style={styles.kpiGrid}><MetricCard icon="cube-outline" value={String(state.stock.length)} label="Materie prime" detail={`${state.stock.filter((item) => item.qty < item.min).length} sotto scorta`} tone="info" /><MetricCard icon="barcode-outline" value={String(traceable.length)} label="Lotti attivi" detail="Tracciabilità pronta" tone="success" /><MetricCard icon="thermometer-outline" value={String(failing.length + toCheck.length)} label="Controlli HACCP" detail={failing.length + toCheck.length ? [...failing, ...toCheck].map((item) => item.area).join(", ") : tempAreas.length ? "Tutto controllato" : "Nessuna cella impostata"} tone="warning" /></View>
    <View style={tablet ? styles.twoColumns : undefined}>
      <Card style={tablet ? styles.columnCard : undefined}><SectionTitle testID="lot-open" eyebrow="Scorte · Registro HACCP" title="Magazzino materie prime" action="+ Nuovo lotto" onAction={() => onOpenForm("lot")} />
        {state.stock.map((item) => <Pressable testID={`stock-row-${item.id}`} key={item.id} accessibilityLabel={`Movimenti di ${item.name}`} onPress={() => onStock(item)} style={[styles.stockRow, { borderBottomColor: colors.divider }]}><View style={[styles.stockIcon, { backgroundColor: item.qty < item.min ? colors.brandTertiary : colors.surfaceTertiary }]}><Ionicons name="cube-outline" size={18} color={item.qty < item.min ? colors.onBrandTertiary : colors.brand} /></View><View style={{ flex: 1 }}><Text style={[styles.stockName, { color: colors.onSurface }]}>{item.name}{stockAllergenText(item)}</Text><Text style={{ color: expiryState(item.expiry) === "expired" ? colors.error : expiryState(item.expiry) === "soon" ? colors.warning : colors.muted, fontSize: 11, fontWeight: expiryState(item.expiry) === "expired" || expiryState(item.expiry) === "soon" ? "800" : "500" }}>Lotto {item.lot} · scad. {item.expiry}{expiryState(item.expiry) === "expired" ? " · SCADUTO" : expiryState(item.expiry) === "soon" ? " · in scadenza" : ""}</Text>{item.receivedAt ? <Text style={{ color: colors.muted, fontSize: 10, marginTop: 2 }}>Ricevuto {formatDateTime(item.receivedAt)} · {item.operator}</Text> : null}</View><View style={styles.stockQty}><Text style={{ color: item.qty < item.min ? colors.warning : colors.onSurface, fontWeight: "900" }}>{item.qty.toLocaleString("it-IT")} {item.unit}</Text>{item.qty < item.min ? <StatusPill label="Riordino" tone="warning" /> : <Text style={{ color: colors.success, fontSize: 10, fontWeight: "800", marginTop: 3 }}>Disponibile</Text>}</View></Pressable>)}
      </Card>
      <Card style={tablet ? styles.columnCard : undefined}><SectionTitle testID="temp-open" eyebrow="Registro temperature" title="Controlli registrati" action="+ Controllo" onAction={() => onOpenForm("temp")} />
        {history.length === 0 ? <Text style={[styles.empty, { color: colors.muted }]}>Nessun controllo registrato.</Text> : null}
        {history.map((log) => { const ok = tempOk(log); return <View testID={`temp-row-${log.id}`} key={log.id} style={[styles.tempLog, { borderBottomColor: colors.divider }]}><View style={[styles.tempCheck, { backgroundColor: ok ? colors.success : colors.error }]}><Ionicons name={ok ? "checkmark" : "alert"} size={16} color={ok ? colors.onSuccess : colors.onError} /></View><View style={{ flex: 1 }}><Text style={{ color: colors.onSurface, fontWeight: "800" }}>{log.area}</Text><Text style={{ color: colors.muted, fontSize: 11 }}>Intervallo {formatRange(log.min, log.max)} · {formatDateTime(log.at)}</Text><Text style={{ color: colors.muted, fontSize: 10, marginTop: 2 }}>{log.reason ? "Rettifica registrata da" : "Operatore dichiarato"}: {log.operator}</Text>{(log.actions ?? []).map((action, actionIndex) => <Text key={actionIndex} style={{ color: colors.muted, fontSize: 10, marginTop: 2 }}>Azione correttiva: {action.text} · {action.operator}</Text>)}{!ok && !(log.actions ?? []).length ? <Text style={{ color: colors.error, fontSize: 10, fontWeight: "800", marginTop: 2 }}>Azione correttiva: da registrare</Text> : null}{log.reason ? <Text style={{ color: colors.muted, fontSize: 10, marginTop: 2 }}>Rettificato{log.previousValue !== undefined ? ` (prima ${formatTemp(log.previousValue)})` : ""} · {log.reason}</Text> : null}</View><View style={{ alignItems: "flex-end" }}><Text style={{ color: ok ? colors.success : colors.error, fontWeight: "900" }}>{formatTemp(log.value)}</Text>{!ok && log.recordId ? <Pressable testID={`temp-action-${log.id}`} accessibilityLabel={log.actions?.length ? "Aggiungi un'altra azione correttiva" : "Registra l'azione correttiva"} onPress={() => onAction(log)} hitSlop={8} style={{ minHeight: 32, justifyContent: "center" }}><Text style={{ color: colors.error, fontSize: 11, fontWeight: "900" }}>{log.actions?.length ? "Aggiungi azione" : "Registra azione"}</Text></Pressable> : null}{log.recordId ? <Pressable testID={`temp-correct-${log.id}`} accessibilityLabel="Rettifica il controllo" onPress={() => onCorrect(log)} hitSlop={8} style={{ minHeight: 32, justifyContent: "center" }}><Text style={{ color: colors.brand, fontSize: 11, fontWeight: "900" }}>Rettifica</Text></Pressable> : null}</View></View>; })}
        <View style={[styles.complianceFooter, { backgroundColor: colors.surfaceTertiary }]}><Ionicons name="shield-checkmark" size={18} color={failing.length ? colors.error : toCheck.length || tempAreas.length === 0 ? colors.warning : colors.success} /><Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, fontWeight: "700", flex: 1 }}>{statusText}</Text></View>
      </Card>
    </View>
    <Card><SectionTitle eyebrow="Tracciabilità lotti" title="Schede interne di tracciabilità" /><Text style={[styles.cardIntro, { color: colors.muted }]}>Apri la scheda sintetica con ingredienti, lotti collegati, allergeni e firme.</Text>{traceable.map((batch) => <Pressable testID={`haccp-trace-${batch.id}`} key={batch.id} onPress={() => onTrace(batch)} style={[styles.traceCard, { borderBottomColor: colors.divider }]}><View style={[styles.stockIcon, { backgroundColor: colors.brandTertiary }]}><Ionicons name="document-text-outline" size={19} color={colors.onBrandTertiary} /></View><View style={{ flex: 1 }}><Text style={{ color: colors.onSurface, fontWeight: "900" }}>{batch.product}</Text><Text style={{ color: colors.muted, fontSize: 12 }}>{batch.quantity} · {batch.stage}</Text></View><Ionicons name="chevron-forward" size={20} color={colors.muted} /></Pressable>)}</Card>
  </View>;
}

function Costs({ state, onOpenForm }: { state: AppState; onOpenForm: (kind: FormKind) => void }) {
  const { colors } = useTheme();
  const todayReturns = state.returns.filter((item) => onDay(item.at, new Date()));
  const totalKg = todayReturns.reduce((sum, item) => sum + item.kg, 0);
  const recovered = todayReturns.filter((item) => item.destination !== "Scarto").reduce((sum, item) => sum + item.kg, 0);
  const recoveryRate = totalKg > 0 ? Math.round((recovered / totalKg) * 100) : 0;
  return <View>
    <View style={styles.kpiGrid}><MetricCard icon="refresh-outline" value={`${totalKg.toLocaleString("it-IT", { maximumFractionDigits: 1 })} kg`} label="Invenduto oggi" detail={`${recoveryRate}% recuperato`} tone="warning" /></View>
    <Card><SectionTitle testID="return-open" eyebrow="Chiusura giornata" title="Resi e recupero" action="+ Registra reso" onAction={() => onOpenForm("return")} />
      {state.returns.length === 0 ? <Text style={[styles.empty, { color: colors.muted }]}>Nessun reso registrato oggi.</Text> : null}
      {state.returns.map((item, index) => <View testID={`return-row-${item.id ?? index}`} key={item.id ?? `${item.product}-${index}`} style={[styles.returnRow, { borderBottomColor: colors.divider }]}><View style={[styles.returnIcon, { backgroundColor: item.destination === "Scarto" ? colors.surfaceTertiary : colors.brandTertiary }]}><Ionicons name={item.destination === "Scarto" ? "trash-outline" : "sync-outline"} size={19} color={item.destination === "Scarto" ? colors.muted : colors.onBrandTertiary} /></View><View style={{ flex: 1 }}><Text style={{ color: colors.onSurface, fontWeight: "800" }}>{item.product}</Text><Text style={{ color: colors.muted, fontSize: 12 }}>{item.kg.toLocaleString("it-IT")} kg · {item.destination}{item.operator ? ` · ${item.operator}` : ""}</Text></View></View>)}
    </Card>
  </View>;
}

function Reports({ state, operator, onMoreHistory }: { state: AppState; operator: string; onMoreHistory: () => Promise<void> }) {
  const lab = useLab();
  const { colors } = useTheme();
  const producedKg = useMemo(() => Array.from({ length: 10 }, (_, i) => {
    const day = new Date();
    day.setDate(day.getDate() - (9 - i));
    return Math.round(state.batches.filter((batch) => batch.createdAt && onDay(batch.createdAt, day)).reduce((sum, batch) => sum + (doughGrams(batch.quantity) ?? 0) / 1000, 0) * 10) / 10;
  }), [state.batches]);
  const maxProduced = Math.max(...producedKg, 1);
  const flourTotals = useMemo(() => {
    const map = new Map<string, number>();
    state.recipes.forEach((recipe) => recipe.ingredients.filter((ing) => ing.name.toLowerCase().includes("farina") || ing.name.toLowerCase().includes("semola")).forEach((ing) => {
      const key = ing.name.replace(/^Farina\s*/i, "").trim() || "Farina";
      map.set(key, (map.get(key) ?? 0) + ing.grams);
    }));
    const total = Array.from(map.values()).reduce((sum, value) => sum + value, 0);
    return Array.from(map.entries()).map(([type, grams]) => ({ type, pct: total > 0 ? Math.round((grams / total) * 100) : 0 })).sort((a, b) => b.pct - a.pct);
  }, [state.recipes]);
  const wasteTrend = useMemo(() => Array.from({ length: 7 }, (_, i) => {
    const day = new Date();
    day.setDate(day.getDate() - (6 - i));
    return Math.round(state.returns.filter((item) => item.at && onDay(item.at, day)).reduce((sum, item) => sum + item.kg, 0) * 10) / 10;
  }), [state.returns]);
  const maxWaste = Math.max(...wasteTrend, 1);
  const [exporting, setExporting] = useState(false);
  const [exportMsg, setExportMsg] = useState("");
  // Archivio giornate per ispezioni ASL: oggi + ogni giorno con almeno un registro.
  const days = useMemo(() => archiveDays(state), [state]);
  const [selectedDay, setSelectedDay] = useState(dayKey(new Date()));
  const sheet = useMemo(() => buildDailySheet(state, operator, dateFromKey(selectedDay), lab.labName), [state, operator, selectedDay, lab.labName]);
  const downloadPdf = async () => {
    setExporting(true); setExportMsg("");
    try {
      const file = await exportDailyPdf(sheet);
      setExportMsg(Platform.OS === "web" ? `PDF scaricato: ${file}` : "PDF generato e pronto per la condivisione.");
    } catch {
      setExportMsg("Errore durante la generazione del PDF. Riprova.");
    } finally {
      setExporting(false);
    }
  };
  return <View>
    <Card>
      <SectionTitle eyebrow="Ultimi 10 giorni" title="Impasto avviato (kg)" />
      {state.batches.length === 0 ? <Text style={[styles.empty, { color: colors.muted }]}>Nessun lotto registrato: il grafico si compila da solo con la produzione.</Text> : null}
      <View style={[styles.chart, { borderColor: colors.border }]}>{producedKg.map((value, index) => <View key={index} style={styles.barGroup}><View style={[styles.bar, { height: `${Math.round((value / maxProduced) * 100)}%`, backgroundColor: colors.action }]} /></View>)}</View>
      <View style={styles.chartLabels}><Text style={{ color: colors.muted, fontSize: 10 }}>-9g</Text><Text style={{ color: colors.muted, fontSize: 10 }}>-6g</Text><Text style={{ color: colors.muted, fontSize: 10 }}>-3g</Text><Text style={{ color: colors.muted, fontSize: 10 }}>OGGI</Text></View>
    </Card>
    <Card>
      <SectionTitle eyebrow="Andamento scarti" title="Invenduto ultimi 7 giorni" />
      <View style={[styles.chart, { borderColor: colors.border, height: 140 }]}>{wasteTrend.map((value, index) => <View key={index} style={styles.barGroup}><View testID={`waste-bar-${index}`} style={[styles.bar, { height: `${(value / maxWaste) * 100}%`, backgroundColor: colors.warning }]} /></View>)}</View>
      <View style={styles.chartLabels}>{wasteTrend.map((value, index) => <Text key={index} style={{ color: colors.muted, fontSize: 10, flex: 1, textAlign: "center" }}>{value} kg</Text>)}</View>
    </Card>
    <Card>
      <SectionTitle eyebrow="Consumo farine" title="Miscela farine per ricettario" />
      {flourTotals.length === 0 ? <Text style={[styles.empty, { color: colors.muted }]}>Nessuna farina registrata.</Text> : null}
      {flourTotals.map((item) => <View key={item.type} style={styles.flourRow}><Text style={{ color: colors.onSurface, fontWeight: "800", width: 150 }} numberOfLines={1}>{item.type}</Text><View style={[styles.flourTrack, { backgroundColor: colors.surfaceTertiary }]}><View style={[styles.flourFill, { backgroundColor: colors.action, width: `${Math.max(item.pct, 4)}%` }]} /></View><Text style={{ color: colors.brand, fontWeight: "900", width: 42, textAlign: "right" }}>{item.pct}%</Text></View>)}
    </Card>
    <View style={styles.kpiGrid}><MetricCard icon="water-outline" value={`${wasteTrend.reduce((sum, value) => sum + value, 0).toLocaleString("it-IT", { maximumFractionDigits: 1 })} kg`} label="Invenduto ultimi 7 giorni" detail="Dai resi registrati" tone="warning" /><MetricCard icon="bar-chart-outline" value={`${state.batches.reduce((sum, batch) => sum + flourKgUsed(batch.flourUsage), 0).toLocaleString("it-IT", { maximumFractionDigits: 1 })} kg`} label="Farina scaricata" detail="Dai lotti entrati in puntata" tone="info" /><MetricCard icon="layers-outline" value={String(state.batches.length)} label="Lotti in lavagna" detail="Produzione registrata" tone="brand" /></View>
    <Card>
      <SectionTitle eyebrow="Esportazione operativa · Archivio ispezioni ASL" title="Foglio di lavoro e registri HACCP" />
      <Text style={[styles.cardIntro, { color: colors.muted }]}>Seleziona la giornata: il PDF A4 include solo note di turno, controlli HACCP, rinfreschi e resi registrati in quella data.</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>{days.map((key, index) => { const active = key === selectedDay; const label = index === 0 && key === dayKey(new Date()) ? "Oggi" : dateFromKey(key).toLocaleDateString("it-IT", { weekday: "short", day: "2-digit", month: "2-digit" }); return <Pressable testID={`archive-day-${key}`} key={key} onPress={() => { setSelectedDay(key); setExportMsg(""); }} style={[styles.filterChip, { backgroundColor: active ? colors.action : colors.surfaceTertiary, borderColor: active ? colors.brand : colors.border }]}><Text style={{ color: active ? colors.onAction : colors.onSurfaceTertiary, fontSize: 12, fontWeight: "800" }}>{label}</Text></Pressable>; })}</ScrollView>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginTop: 8 }}><Text style={{ color: colors.muted, fontSize: 11, flex: 1 }}>Storico caricato: ultimi {getTempWindowDays()} giorni.</Text><Pressable testID="history-more" onPress={() => void onMoreHistory()} hitSlop={8} style={{ minHeight: 36, justifyContent: "center" }}><Text style={{ color: colors.brand, fontWeight: "900", fontSize: 12 }}>Carica 120 giorni in più</Text></Pressable></View>
      <View testID="archive-preview" style={[styles.archivePreview, { backgroundColor: colors.surfaceTertiary }]}>
        <Text style={{ color: colors.onSurface, fontWeight: "900", fontSize: 14, textTransform: "capitalize" }}>{sheet.date}</Text>
        <View style={styles.archiveStats}>{[["Note turno", sheet.notes.length], ["Controlli HACCP", sheet.temps.length], ["Rinfreschi", sheet.feedings.length], ["Resi", sheet.returns.length]].map(([label, value]) => <View key={String(label)} style={styles.archiveStat}><Text testID={`archive-count-${String(label).split(" ")[0].toLowerCase()}`} style={{ color: colors.brand, fontWeight: "900", fontSize: 20 }}>{value}</Text><Text style={{ color: colors.muted, fontSize: 10, fontWeight: "800" }}>{String(label).toUpperCase()}</Text></View>)}</View>
        {sheet.temps.length === 0 ? <Text style={{ color: colors.muted, fontSize: 12 }}>Nessun controllo temperatura registrato in questa data.</Text> : null}
        {sheet.temps.slice(0, 6).map((t, i) => <View key={`${t.area}-${i}`} style={[styles.archiveRow, { borderBottomColor: colors.divider }]}><Text style={{ color: colors.onSurface, fontWeight: "800", fontSize: 12, flex: 1 }}>{t.area}</Text><Text style={{ color: t.ok ? colors.success : colors.error, fontWeight: "900", fontSize: 12, width: 70 }}>{t.value}</Text><Text style={{ color: colors.muted, fontSize: 11, width: 90, textAlign: "right" }}>{t.time}</Text></View>)}
      </View>
      <Pressable testID="download-daily-pdf" disabled={exporting} onPress={downloadPdf} style={[styles.primaryButton, { backgroundColor: colors.action, justifyContent: "center", marginTop: 12, opacity: exporting ? 0.7 : 1 }]}>{exporting ? <ActivityIndicator color={colors.onAction} /> : <Ionicons name="document-attach-outline" size={18} color={colors.onAction} />}<Text style={{ color: colors.onAction, fontWeight: "900" }}>{exporting ? "Generazione in corso..." : sheet.isToday ? "Scarica PDF Giornaliero" : "Scarica PDF della giornata"}</Text></Pressable>
      {exportMsg ? <Text testID="pdf-export-message" style={{ color: exportMsg.startsWith("Errore") ? colors.error : colors.success, fontWeight: "800", fontSize: 12, marginTop: 10 }}>{exportMsg}</Text> : null}
    </Card>
  </View>;
}

function PageIntro({ eyebrow, title, subtitle }: { eyebrow: string; title: string; subtitle: string }) { const { colors } = useTheme(); return <View style={styles.pageIntro}><Text style={[styles.eyebrowLarge, { color: colors.brand }]}>{eyebrow}</Text><Text style={[styles.pageTitle, { color: colors.onSurface }]}>{title}</Text><Text style={[styles.pageSubtitle, { color: colors.muted }]}>{subtitle}</Text></View>; }

function BottomNav({ area, setArea, colors, admin }: { area: Area; setArea: (area: Area) => void; colors: ReturnType<typeof useTheme>["colors"]; admin: boolean }) { const items: [Area, keyof typeof Ionicons.glyphMap, string][] = [["oggi", "grid-outline", "Oggi"], ["ricettario", "book-outline", "Ricette"], ["produzione", "git-branch-outline", "Produzione"], ["altro", "ellipsis-horizontal-circle-outline", "Gestione"], ...(admin ? [["impostazioni", "settings-outline", "Impostazioni"] as [Area, keyof typeof Ionicons.glyphMap, string]] : [])]; return <View style={[styles.bottomNav, { backgroundColor: colors.surfaceSecondary, borderTopColor: colors.border }]}>{items.map(([key, icon, label]) => <Pressable testID={`nav-${key}`} key={key} onPress={() => setArea(key)} style={styles.navItem}><Ionicons name={icon} size={22} color={area === key ? colors.brand : colors.muted} /><Text style={{ color: area === key ? colors.brand : colors.muted, fontSize: 11, fontWeight: "900", marginTop: 4 }}>{label}</Text></Pressable>)}</View>; }

const styles = StyleSheet.create({
  root: { flex: 1 }, operatorDropdownWrap: { paddingTop: 8 }, operatorDropdown: { minHeight: 44, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 6 }, operatorMenu: { borderWidth: 1, borderRadius: 12, marginTop: 6, overflow: "hidden" }, operatorMenuItem: { minHeight: 46, paddingHorizontal: 14, borderBottomWidth: 1, flexDirection: "row", alignItems: "center" }, starterAlert: { borderRadius: 15, padding: 15, flexDirection: "row", gap: 11, alignItems: "center" }, flourNotice: { borderRadius: 14, borderWidth: 1, padding: 12, flexDirection: "row", gap: 10, alignItems: "flex-start", marginBottom: 16 }, feedMobileCard: { borderRadius: 12, padding: 12, marginBottom: 8 }, feedMobileTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }, feedMobileGrid: { flexDirection: "row", flexWrap: "wrap", marginTop: 8, rowGap: 8 }, feedMobileCell: { width: "50%" }, archivePreview: { borderRadius: 12, padding: 12, gap: 6 }, archiveStats: { flexDirection: "row", gap: 6, marginVertical: 6 }, archiveStat: { flex: 1 }, archiveRow: { flexDirection: "row", alignItems: "center", paddingVertical: 6, borderBottomWidth: 1 }, groupLabel: { fontSize: 10, fontWeight: "900", letterSpacing: 1, marginBottom: 8 }, noteSign: { fontSize: 10, fontWeight: "700", marginTop: 4 }, operatorRow: { gap: 6, paddingTop: 8, alignItems: "center", flexDirection: "row", flexWrap: "wrap" }, operatorLabel: { flexDirection: "row", alignItems: "center", gap: 4, marginRight: 2 }, operatorChip: { minHeight: 34, paddingHorizontal: 10, borderRadius: 999, borderWidth: 1, flexDirection: "row", alignItems: "center", gap: 4 }, feedTableHead: { flexDirection: "row", marginTop: 16, paddingBottom: 6, borderBottomWidth: 1 }, feedTableRow: { paddingVertical: 9, borderBottomWidth: 1 }, feedTableCells: { flexDirection: "row", alignItems: "center" }, feedCell: { flex: 1, fontSize: 11 }, appShell: { flex: 1, width: "100%", alignSelf: "center" }, scrollContent: { paddingTop: 14, paddingBottom: 26 }, loading: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 }, loadingText: { fontSize: 14, fontWeight: "700" }, header: { paddingHorizontal: 20, paddingBottom: 12 }, brandRow: { flexDirection: "row", alignItems: "center", gap: 11 }, captionRow: { flexDirection: "row", alignItems: "center", gap: 7, marginTop: 3, flexWrap: "wrap" }, headerActions: { flexDirection: "row", alignItems: "center", gap: 6 }, logo: { width: 42, height: 42, borderRadius: 14, alignItems: "center", justifyContent: "center" }, appName: { fontSize: 18, fontWeight: "900", letterSpacing: -0.4 }, appCaption: { fontSize: 11 }, syncBadge: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 999 }, syncBadgeText: { fontSize: 10, fontWeight: "900", letterSpacing: 0.2 }, modeSwitch: { minHeight: 36, maxWidth: 140, borderRadius: 11, paddingHorizontal: 8, flexDirection: "row", gap: 5, alignItems: "center", borderWidth: 1 }, modeLabel: { fontSize: 11, fontWeight: "800", flexShrink: 1 }, modeOptions: { gap: 7, paddingTop: 12 }, modeOption: { paddingHorizontal: 11, paddingVertical: 8, borderRadius: 999 }, modeOptionText: { fontSize: 11, fontWeight: "800" }, welcomeRow: { flexDirection: "row", alignItems: "flex-start", marginBottom: 22, gap: 10 }, eyebrowLarge: { fontSize: 11, fontWeight: "900", letterSpacing: 1.2, marginBottom: 5 }, pageTitle: { fontSize: 29, fontWeight: "900", letterSpacing: -1 }, pageSubtitle: { fontSize: 13, lineHeight: 19, marginTop: 5 }, liveBadge: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 7, flexDirection: "row", alignItems: "center", gap: 5 }, liveDot: { width: 6, height: 6, borderRadius: 6, backgroundColor: "#FFFFFF" }, kpiGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginBottom: 18 }, kpiGridTablet: { flexWrap: "nowrap" }, cardIntro: { fontSize: 13, lineHeight: 19, marginBottom: 14 }, chipsRow: { gap: 8, paddingBottom: 12 }, smallChips: { gap: 6 }, filterChip: { minHeight: 36, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1, alignItems: "center", justifyContent: "center" }, composer: { borderRadius: 13, padding: 10, marginBottom: 10 }, noteInput: { minHeight: 68, borderWidth: 1, borderRadius: 10, padding: 11, textAlignVertical: "top", fontSize: 13 }, composerOptions: { gap: 8, marginTop: 8 }, primaryButton: { minHeight: 44, borderRadius: 11, paddingHorizontal: 13, flexDirection: "row", alignItems: "center", gap: 7, alignSelf: "flex-start" }, noteRow: { minHeight: 70, paddingVertical: 11, borderBottomWidth: 1, flexDirection: "row", alignItems: "center", gap: 9 }, noteMarker: { width: 5, height: 40, borderRadius: 4 }, noteBody: { flex: 1, minWidth: 0 }, noteMeta: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 5 }, noteShift: { fontSize: 12, fontWeight: "900" }, noteTime: { fontSize: 11 }, noteText: { fontSize: 13, lineHeight: 18 }, empty: { paddingVertical: 16, fontSize: 13 }, scheduleHeader: { flexDirection: "row", justifyContent: "space-between", paddingBottom: 7 }, tableLabel: { fontSize: 10, fontWeight: "900", letterSpacing: 0.7, flex: 1 }, scheduleRow: { flexDirection: "row", alignItems: "center", paddingVertical: 13, borderTopWidth: 1, gap: 8 }, scheduleTime: { flex: 1 }, timeText: { fontWeight: "900", fontSize: 13 }, ovenText: { fontSize: 10, marginTop: 3 }, scheduleProduct: { flex: 1.2, fontSize: 12, fontWeight: "800" }, alertBanner: { borderRadius: 15, padding: 15, flexDirection: "row", gap: 11, alignItems: "center", marginBottom: 16 }, alertTitle: { fontWeight: "900", fontSize: 13 }, alertText: { fontSize: 12, marginTop: 3, lineHeight: 17 }, pageIntro: { marginBottom: 22 }, recipeGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 }, recipeCardTablet: { width: "48.8%" }, recipeCardPhone: { width: "100%" }, recipeTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 7 }, recipeYield: { fontSize: 11, flexShrink: 1, textAlign: "right" }, recipeName: { fontSize: 17, fontWeight: "900", lineHeight: 22, marginTop: 13, minHeight: 44 }, recipeStats: { flexDirection: "row", gap: 10, marginTop: 18, paddingTop: 12, borderTopWidth: 1 }, recipeActions: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 16 }, outlineButton: { minHeight: 44, borderWidth: 1, borderRadius: 11, paddingHorizontal: 11, flexDirection: "row", alignItems: "center", gap: 6 }, outlineButtonText: { fontSize: 12, fontWeight: "800" }, calculatorRow: { flexDirection: "row", alignItems: "flex-end", gap: 10, marginBottom: 12 }, field: { flex: 1, minWidth: 110 }, fieldLabel: { fontSize: 11, fontWeight: "800", marginBottom: 6 }, fieldInput: { height: 44, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, fontSize: 14, fontWeight: "800" }, resultBox: { minWidth: 106, borderRadius: 10, padding: 8, height: 64, justifyContent: "center" }, resultLabel: { fontSize: 10, fontWeight: "800" }, resultValue: { fontSize: 20, fontWeight: "900", marginTop: 2 }, ingredientRow: { flexDirection: "row", alignItems: "center", minHeight: 44, borderBottomWidth: 1, gap: 8 }, ingredientName: { flex: 1, fontSize: 13 }, ingredientPercent: { width: 42, fontSize: 11, textAlign: "right" }, ingredientGrams: { width: 84, fontSize: 13, fontWeight: "900", textAlign: "right" }, methodNote: { marginTop: 13, fontSize: 12, lineHeight: 18 }, inputGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginBottom: 16 }, tempResult: { borderRadius: 14, minHeight: 76, padding: 15, flexDirection: "row", alignItems: "center", gap: 11 }, tempLabel: { fontSize: 13, fontWeight: "900" }, tempFormula: { fontSize: 11, marginTop: 4 }, tempValue: { fontSize: 28, fontWeight: "900" }, modalBackdrop: { flex: 1, justifyContent: "flex-end" }, labelSheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, maxHeight: "92%" }, modalHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 14 }, modalTitle: { fontSize: 24, fontWeight: "900" }, labelPreview: { borderWidth: 1, borderRadius: 14, padding: 18, marginBottom: 13 }, labelBrand: { fontSize: 12, fontWeight: "900", letterSpacing: 1.5 }, labelProduct: { fontSize: 19, fontWeight: "900", marginTop: 10, lineHeight: 24 }, labelSmall: { fontSize: 10, fontWeight: "800", letterSpacing: 0.5, marginTop: 18, lineHeight: 14 }, labelIngredients: { fontSize: 14, lineHeight: 21, marginTop: 6 }, allergenLegend: { borderRadius: 9, padding: 10, flexDirection: "row", gap: 8, alignItems: "center", marginTop: 15 }, kanbanRow: { gap: 10, paddingBottom: 4 }, kanbanColumn: { borderRadius: 14, padding: 10, minHeight: 190 }, kanbanHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }, kanbanTitle: { fontSize: 12, fontWeight: "900" }, countBadge: { width: 24, height: 24, borderRadius: 8, alignItems: "center", justifyContent: "center" }, batchCard: { borderWidth: 1, borderRadius: 11, padding: 11, marginBottom: 8 }, batchName: { fontSize: 13, lineHeight: 17, fontWeight: "900" }, batchQty: { fontSize: 11, marginTop: 5 }, timerRow: { flexDirection: "row", gap: 5, alignItems: "center", marginTop: 11 }, batchActions: { flexDirection: "row", gap: 6, marginTop: 10, flexWrap: "wrap" }, advanceButton: { minHeight: 32, borderRadius: 8, paddingHorizontal: 9, flexDirection: "row", gap: 4, alignItems: "center" }, traceButton: { minHeight: 32, borderRadius: 8, paddingHorizontal: 8, flexDirection: "row", gap: 4, alignItems: "center", borderWidth: 1 }, twoColumns: { flexDirection: "row", gap: 10 }, columnCard: { flex: 1 }, starterHero: { flexDirection: "row", alignItems: "center", gap: 10 }, starterIcon: { width: 44, height: 44, borderRadius: 13, alignItems: "center", justifyContent: "center" }, starterTitle: { fontWeight: "900", fontSize: 15, marginBottom: 4 }, feedRow: { borderTopWidth: 1, marginTop: 15, paddingTop: 14, flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }, timerItem: { marginBottom: 18 }, timerItemTop: { flexDirection: "row", justifyContent: "space-between", marginBottom: 8, gap: 8 }, progressTrack: { height: 8, borderRadius: 8, overflow: "hidden" }, progressFill: { height: "100%", borderRadius: 8 }, subnav: { flexDirection: "row", borderRadius: 12, padding: 4, gap: 3, marginBottom: 16 }, subnavItem: { flex: 1, minHeight: 40, borderRadius: 9, alignItems: "center", justifyContent: "center" }, stockRow: { minHeight: 67, borderBottomWidth: 1, flexDirection: "row", alignItems: "center", gap: 9 }, stockIcon: { width: 36, height: 36, borderRadius: 10, alignItems: "center", justifyContent: "center" }, stockName: { fontSize: 12, fontWeight: "800", marginBottom: 3 }, stockQty: { alignItems: "flex-end" }, tempLog: { minHeight: 63, borderBottomWidth: 1, flexDirection: "row", alignItems: "center", gap: 10 }, tempCheck: { width: 30, height: 30, borderRadius: 10, alignItems: "center", justifyContent: "center" }, complianceFooter: { borderRadius: 10, padding: 10, flexDirection: "row", gap: 8, marginTop: 13, alignItems: "center" }, returnRow: { minHeight: 65, borderBottomWidth: 1, flexDirection: "row", alignItems: "center", gap: 10 }, returnIcon: { width: 35, height: 35, borderRadius: 10, alignItems: "center", justifyContent: "center" }, suggestion: { borderRadius: 12, padding: 12, flexDirection: "row", gap: 9, marginTop: 14 }, marginRow: { minHeight: 48, borderBottomWidth: 1, flexDirection: "row", alignItems: "center", gap: 4, fontSize: 12 }, chartLegend: { flexDirection: "row", gap: 18, marginBottom: 12 }, legendItem: { flexDirection: "row", alignItems: "center", gap: 5 }, legendDot: { width: 8, height: 8, borderRadius: 8 }, chart: { height: 170, flexDirection: "row", alignItems: "flex-end", gap: 7, borderBottomWidth: 1, borderLeftWidth: 1, paddingHorizontal: 10 }, barGroup: { flex: 1, height: "100%", flexDirection: "row", alignItems: "flex-end", gap: 2 }, bar: { flex: 1, borderTopLeftRadius: 4, borderTopRightRadius: 4, minHeight: 5 }, chartLabels: { flexDirection: "row", justifyContent: "space-between", paddingTop: 8 }, flourRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10 }, flourTrack: { flex: 1, height: 10, borderRadius: 5, overflow: "hidden" }, flourFill: { height: "100%", borderRadius: 5 }, traceCard: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 12, borderBottomWidth: 1 }, traceHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }, traceRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 7 }, traceLabel: { fontSize: 10, fontWeight: "900", letterSpacing: 0.6 }, traceValue: { fontSize: 13, fontWeight: "800" }, traceIngredient: { paddingVertical: 10, borderBottomWidth: 1, flexDirection: "row", alignItems: "center", gap: 10 }, traceIngName: { fontSize: 13, fontWeight: "800" }, traceIngLot: { fontSize: 11, marginTop: 3 }, traceIngPct: { fontSize: 12, fontWeight: "900" }, signatureRow: { flexDirection: "row", borderTopWidth: 1, marginTop: 18, paddingTop: 15, gap: 20 }, signatureCell: { flex: 1 }, signatureLine: { height: 1, marginTop: 24 }, iconButton: { width: 44, height: 44, borderRadius: 14, alignItems: "center", justifyContent: "center" }, bottomNav: { borderTopWidth: 1, minHeight: 68, flexDirection: "row", paddingHorizontal: 8 }, navItem: { flex: 1, alignItems: "center", justifyContent: "center", minHeight: 64 },
});
