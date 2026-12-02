import { Ionicons } from "@expo/vector-icons";
import { useMemo, useRef, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { IconButton } from "@/src/components/mastrolab-ui";
import { Ingredient, ProductionStage, Recipe, StarterType, starterLabel, starterTypes } from "@/src/mastrolab-data";
import { useTheme } from "@/src/theme";
import { analyzeRecipe, ingredientAllergens, isSaltName } from "@/src/utils/recipe-math";
import { MAX_STARTER_DAYS, parseEveryDays, planLabel, starterPresets } from "@/src/utils/starter-schedule";
import { createSubmitGuard } from "@/src/utils/submit-guard";

// I 14 allergeni dell'Allegato II del Reg. UE 1169/2011.
export const allergenOptions = ["GLUTINE", "CROSTACEI", "UOVA", "PESCE", "ARACHIDI", "SOIA", "LATTE", "FRUTTA A GUSCIO", "SEDANO", "SENAPE", "SESAMO", "SOLFITI", "LUPINI", "MOLLUSCHI"];
const categoryOptions = ["Pane quotidiano", "Speciale", "Lievito madre", "Focacce", "Pasticceria", "Altro"];
const accents: Recipe["accent"][] = ["brand", "info", "success", "warning"];

type Row = { name: string; pct: string; allergens: string[]; stockName: string; pre: string };
const timedStages: { stage: ProductionStage; label: string }[] = [
  { stage: "In Puntata", label: "Puntata" },
  { stage: "In Cella", label: "Cella" },
  { stage: "Formatura", label: "Formatura" },
  { stage: "In Forno", label: "Cottura" },
];

const parseNum = (value: string) => (value.trim() === "" ? NaN : Number(value.replace(",", ".")));
const newId = () => `r-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const toRow = (item: Ingredient): Row => ({ name: item.name, pct: String(item.baker).replace(".", ","), allergens: ingredientAllergens(item), stockName: item.stockName ?? "", pre: item.preHydration !== undefined ? String(item.preHydration).replace(".", ",") : "" });
const emptyRow = (): Row => ({ name: "", pct: "", allergens: [], stockName: "", pre: "" });
const fmt = (value: number) => value.toLocaleString("it-IT", { maximumFractionDigits: 1 });

export function RecipeEditor({ visible, recipe, stockNames, onClose, onSave, onDelete }: { visible: boolean; recipe: Recipe | null; stockNames: string[]; onClose: () => void; onSave: (recipe: Recipe) => void; onDelete?: () => void }) {
  if (!visible) return null;
  return <EditorSheet key={recipe?.id ?? "new"} recipe={recipe} stockNames={stockNames} onClose={onClose} onSave={onSave} onDelete={onDelete} />;
}

function EditorSheet({ recipe, stockNames, onClose, onSave, onDelete }: { recipe: Recipe | null; stockNames: string[]; onClose: () => void; onSave: (recipe: Recipe) => void; onDelete?: () => void }) {
  const { colors } = useTheme();
  const [name, setName] = useState(recipe?.name ?? "");
  const [category, setCategory] = useState(recipe?.category ?? categoryOptions[0]);
  const [yieldText, setYieldText] = useState(recipe?.yield ?? "");
  const [loss, setLoss] = useState(recipe ? String(recipe.loss) : "");
  const [method, setMethod] = useState(recipe?.method ?? "");
  const [rows, setRows] = useState<Row[]>(recipe ? recipe.ingredients.map(toRow) : [{ ...emptyRow(), name: "Farina", pct: "100", allergens: ["GLUTINE"] }, { ...emptyRow(), name: "Acqua" }, { ...emptyRow(), name: "Sale" }]);
  const [traces, setTraces] = useState<string[]>(recipe?.traces ?? []);
  const [isStarter, setIsStarter] = useState(!!recipe?.starter);
  const [starterType, setStarterType] = useState<StarterType>(recipe?.starter?.type ?? "Licoli");
  const [everyDays, setEveryDays] = useState<number>(recipe?.starter?.everyDays ?? 1);
  const [customDays, setCustomDays] = useState(recipe?.starter && !starterPresets.some((item) => item.days === recipe.starter?.everyDays) ? String(recipe.starter.everyDays) : "");
  const [customOn, setCustomOn] = useState(!!recipe?.starter && !starterPresets.some((item) => item.days === recipe.starter?.everyDays));
  const [openRow, setOpenRow] = useState<number | null>(null);
  const [minutes, setMinutes] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    timedStages.forEach(({ stage }) => { const value = recipe?.stageMinutes?.[stage]; if (value !== undefined) initial[stage] = String(value); });
    return initial;
  });
  const [error, setError] = useState("");
  const idRef = useRef(newId()); // un solo identificativo per questa scheda: un doppio tocco non crea due ricette
  const guard = useRef(createSubmitGuard()).current;

  const setRow = (index: number, patch: Partial<Row>) => setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const toggle = (list: string[], value: string) => (list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);

  // Calcolo in diretta: farina totale (con quella dei prefermenti) e idratazione effettiva.
  const analysis = useMemo(() => {
    const parsed: Ingredient[] = rows
      .filter((row) => row.name.trim() !== "" && !Number.isNaN(parseNum(row.pct)))
      .map((row) => ({ name: row.name.trim(), grams: 0, baker: parseNum(row.pct), ...(row.pre.trim() !== "" && !Number.isNaN(parseNum(row.pre)) ? { preHydration: parseNum(row.pre) } : {}) }));
    return analyzeRecipe(parsed);
  }, [rows]);

  const save = () => {
    if (name.trim().length < 2) return setError("Inserisci il nome della ricetta.");
    const filled = rows.filter((row) => row.name.trim() !== "" || row.pct.trim() !== "");
    if (filled.length === 0) return setError("Aggiungi almeno un ingrediente.");
    if (filled.length > 30) return setError("Massimo 30 ingredienti.");
    if (isStarter && filled.some((row) => isSaltName(row.name))) return setError("Nei lieviti madre e nei licoli non si usa il sale: togli «Sale» dagli ingredienti.");
    const ingredients: Ingredient[] = [];
    for (const row of filled) {
      const pct = parseNum(row.pct);
      if (row.name.trim() === "") return setError("Ogni ingrediente ha bisogno di un nome.");
      if (Number.isNaN(pct) || pct <= 0 || pct > 1000) return setError(`Percentuale non valida per «${row.name.trim()}».`);
      let preHydration: number | undefined;
      if (row.pre.trim() !== "") {
        preHydration = parseNum(row.pre);
        if (Number.isNaN(preHydration) || preHydration < 0 || preHydration > 300) return setError(`Idratazione del prefermento non valida per «${row.name.trim()}» (da 0 a 300%).`);
      }
      const baker = Math.round(pct * 100) / 100;
      ingredients.push({ name: row.name.trim(), grams: Math.round(baker * 100), baker, ...(row.allergens.length > 0 ? { allergens: row.allergens } : {}), ...(row.stockName ? { stockName: row.stockName } : {}), ...(preHydration !== undefined ? { preHydration } : {}) });
    }
    const result = analyzeRecipe(ingredients);
    if (!result.flourOk) return setError(`La farina totale (compresa quella dei prefermenti) è ${fmt(result.flourTotal)}%: deve fare 100%. Ripartisci il 100 tra le farine.`);
    const stageMinutes: Partial<Record<ProductionStage, number>> = {};
    for (const { stage, label } of isStarter ? [] : timedStages) {
      const text = (minutes[stage] ?? "").trim();
      if (text === "") continue;
      const value = parseNum(text);
      if (Number.isNaN(value) || value < 0 || value > 2880) return setError(`Tempo non valido per «${label}»: inserisci i minuti (da 0 a 2880).`);
      stageMinutes[stage] = Math.round(value);
    }
    const lossValue = loss.trim() === "" ? 0 : parseNum(loss);
    if (Number.isNaN(lossValue) || lossValue < 0 || lossValue > 60) return setError("Il calo di cottura deve essere tra 0 e 60 %.");
    let starterPlan: { type: StarterType; everyDays: number } | undefined;
    if (isStarter) {
      const days = customOn ? parseEveryDays(customDays) : everyDays;
      if (days === null) return setError(`Ogni quanti giorni rinfrescare: inserisci un numero intero da 1 a ${MAX_STARTER_DAYS}.`);
      starterPlan = { type: starterType, everyDays: days };
    }
    onSave({
      id: recipe?.id ?? idRef.current,
      name: name.trim(),
      category: category.trim() || "Altro",
      yield: yieldText.trim() || "—",
      hydration: result.hydration,
      loss: lossValue,
      ingredients,
      method: method.trim() || "—",
      accent: recipe?.accent ?? accents[Math.max(categoryOptions.indexOf(category), 0) % accents.length],
      ...(Object.keys(stageMinutes).length > 0 ? { stageMinutes } : {}),
      ...(traces.length > 0 ? { traces } : {}),
      ...(starterPlan ? { starter: starterPlan } : {}),
    });
  };

  const field = (label: string, value: string, onChange: (v: string) => void, opts?: { placeholder?: string; numeric?: boolean; testID?: string }) => (
    <View style={{ marginBottom: 12 }}>
      <Text style={[styles.label, { color: colors.muted }]}>{label}</Text>
      <TextInput testID={opts?.testID} value={value} onChangeText={onChange} placeholder={opts?.placeholder} placeholderTextColor={colors.placeholder} keyboardType={opts?.numeric ? "numbers-and-punctuation" : "default"} style={[styles.input, { backgroundColor: colors.surfaceTertiary, color: colors.onSurface, borderColor: colors.border }]} />
    </View>
  );

  const chip = (key: string, label: string, active: boolean, onPress: () => void, danger = false) => (
    <Pressable key={key} onPress={onPress} style={[styles.chip, { backgroundColor: active ? (danger ? colors.error : colors.action) : colors.surfaceTertiary, borderColor: active ? (danger ? colors.error : colors.brand) : colors.border }]}>
      <Text style={{ color: active ? (danger ? colors.onError : colors.onAction) : colors.onSurfaceTertiary, fontSize: 11, fontWeight: "800" }}>{label}</Text>
    </Pressable>
  );

  const content = (
    <View style={[styles.backdrop, Platform.OS === "web" ? styles.webOverlay : null, { backgroundColor: colors.surfaceInverse + "CC" }]}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.avoid}>
        <View testID="recipe-editor" style={[styles.sheet, { backgroundColor: colors.surface }]}>
          <View style={styles.head}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.brand, fontSize: 11, fontWeight: "900", letterSpacing: 1.1 }}>RICETTARIO</Text>
              <Text style={{ color: colors.onSurface, fontSize: 22, fontWeight: "900" }}>{recipe ? "Modifica ricetta" : "Nuova ricetta"}</Text>
            </View>
            <IconButton testID="recipe-editor-close" icon="close" label="Chiudi" onPress={onClose} />
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={Platform.OS === "web"} style={{ flexGrow: 0 }}>
            {field("NOME DELLA RICETTA *", name, setName, { placeholder: "Es. Pane di grano duro", testID: "recipe-name" })}
            <Text style={[styles.label, { color: colors.muted }]}>CATEGORIA</Text>
            <View style={[styles.chips, { marginBottom: 12 }]}>{categoryOptions.map((option) => chip(option, option, category === option, () => setCategory(option)))}</View>
            {field("RESA", yieldText, setYieldText, { placeholder: "Es. 30 filoni da 500 g" })}
            {!isStarter ? field("CALO DI COTTURA (%)", loss, setLoss, { placeholder: "Es. 12", numeric: true }) : null}
            {field("METODO", method, setMethod, { placeholder: "Es. Impasto diretto · 24°C · Puntata 90 min" })}

            <Text style={[styles.label, { color: colors.muted, marginTop: 4 }]}>LIEVITO MADRE O LICOLI</Text>
            <View style={[styles.chips, { marginBottom: 8 }]}>
              {chip("starter-off", "Ricetta normale (va in produzione)", !isStarter, () => setIsStarter(false))}
              {chip("starter-on", "Solo rinfreschi (non va in forno)", isStarter, () => { setIsStarter(true); setRows((current) => current.filter((row) => !(isSaltName(row.name) && row.pct.trim() === ""))); if (category !== "Lievito madre") setCategory("Lievito madre"); })}
            </View>
            {isStarter ? (
              <View testID="recipe-starter" style={{ marginBottom: 12 }}>
                <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 17, marginBottom: 8 }}>Questa ricetta non compare tra gli impasti da produrre. In «Da fare adesso» compare il promemoria del rinfresco quando è il momento.</Text>
                <Text style={[styles.label, { color: colors.muted }]}>TIPO DI LIEVITO</Text>
                <View style={[styles.chips, { marginBottom: 10 }]}>{starterTypes.map((type) => chip(`st-${type}`, starterLabel(type), starterType === type, () => setStarterType(type)))}</View>
                <Text style={[styles.label, { color: colors.muted }]}>RINFRESCARE</Text>
                <View style={[styles.chips, { marginBottom: 8 }]}>
                  {starterPresets.map((item) => chip(`sd-${item.days}`, item.label, !customOn && everyDays === item.days, () => { setCustomOn(false); setEveryDays(item.days); }))}
                  {chip("sd-custom", "Personalizzato", customOn, () => setCustomOn(true))}
                </View>
                {customOn ? (
                  <View style={{ marginBottom: 4 }}>
                    <Text style={[styles.label, { color: colors.muted }]}>OGNI QUANTI GIORNI</Text>
                    <TextInput testID="starter-custom-days" value={customDays} onChangeText={setCustomDays} placeholder={`Es. 3 (da 1 a ${MAX_STARTER_DAYS})`} placeholderTextColor={colors.placeholder} keyboardType="number-pad" style={[styles.input, { backgroundColor: colors.surfaceTertiary, color: colors.onSurface, borderColor: colors.border }]} />
                  </View>
                ) : null}
                <Text style={{ color: colors.muted, fontSize: 12, marginTop: 4 }}>{(customOn ? parseEveryDays(customDays) : everyDays) ? `Frequenza scelta: ${planLabel((customOn ? parseEveryDays(customDays) : everyDays) as number)}` : "Inserisci ogni quanti giorni."}</Text>
              </View>
            ) : null}

            {!isStarter ? (<>
            <Text style={[styles.label, { color: colors.muted, marginTop: 4 }]}>TEMPI STANDARD (minuti, facoltativi)</Text>
            <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 17, marginBottom: 8 }}>Usati dai promemoria della lavagna di produzione. Se lasci vuoto vale un tempo generico.</Text>
            <View style={[styles.chips, { marginBottom: 14 }]}>
              {timedStages.map(({ stage, label }) => (
                <View key={stage} style={{ width: "47%" }}>
                  <Text style={[styles.label, { color: colors.muted }]}>{label.toUpperCase()}</Text>
                  <TextInput testID={`stage-minutes-${stage}`} value={minutes[stage] ?? ""} onChangeText={(v) => setMinutes((current) => ({ ...current, [stage]: v }))} placeholder="min" placeholderTextColor={colors.placeholder} keyboardType="numbers-and-punctuation" style={[styles.input, { backgroundColor: colors.surfaceTertiary, color: colors.onSurface, borderColor: colors.border }]} />
                </View>
              ))}
            </View>
            </>) : null}

            <Text style={[styles.label, { color: colors.muted, marginTop: 4 }]}>INGREDIENTI · percentuale rispetto alla farina</Text>
            <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 17, marginBottom: 8 }}>La farina totale vale 100, compresa quella contenuta nei prefermenti. Per un prefermento (biga, poolish, licoli, pasta madre) apri «Dettagli» e indica la sua idratazione.</Text>
            {rows.map((row, index) => {
              const open = openRow === index;
              const flags = [row.allergens.length > 0 ? `allergeni: ${row.allergens.join(", ")}` : "", row.pre.trim() !== "" ? `prefermento ${row.pre}%` : "", row.stockName ? `magazzino: ${row.stockName}` : ""].filter(Boolean);
              return (
                <View key={index} style={[styles.rowBox, { borderColor: colors.border, backgroundColor: colors.surfaceSecondary }]}>
                  <View style={styles.rowTop}>
                    <TextInput testID={`ingredient-name-${index}`} value={row.name} onChangeText={(v) => setRow(index, { name: v })} placeholder="Ingrediente" placeholderTextColor={colors.placeholder} style={[styles.input, { flex: 2, backgroundColor: colors.surfaceTertiary, color: colors.onSurface, borderColor: colors.border }]} />
                    <TextInput testID={`ingredient-pct-${index}`} value={row.pct} onChangeText={(v) => setRow(index, { pct: v })} placeholder="%" placeholderTextColor={colors.placeholder} keyboardType="numbers-and-punctuation" style={[styles.input, { flex: 1, backgroundColor: colors.surfaceTertiary, color: colors.onSurface, borderColor: colors.border }]} />
                    <Pressable accessibilityLabel="Rimuovi ingrediente" onPress={() => { setRows((current) => current.filter((_, i) => i !== index)); setOpenRow(null); }} hitSlop={8} style={styles.iconBtn}><Ionicons name="trash-outline" size={19} color={colors.error} /></Pressable>
                  </View>
                  <Pressable testID={`ingredient-details-${index}`} onPress={() => setOpenRow(open ? null : index)} style={styles.allergenToggle}>
                    <Ionicons name="options-outline" size={15} color={flags.length ? colors.brand : colors.muted} />
                    <Text style={{ color: flags.length ? colors.onSurface : colors.muted, fontSize: 12, fontWeight: "800", flex: 1 }} numberOfLines={2}>{flags.length ? flags.join(" · ") : "Dettagli: allergeni, prefermento, magazzino"}</Text>
                    <Ionicons name={open ? "chevron-up" : "chevron-down"} size={14} color={colors.muted} />
                  </Pressable>
                  {open ? (
                    <View>
                      <Text style={[styles.label, { color: colors.muted, marginTop: 6 }]}>ALLERGENI (uno o più)</Text>
                      <View style={styles.chips}>{allergenOptions.map((option) => chip(option, option, row.allergens.includes(option), () => setRow(index, { allergens: toggle(row.allergens, option) }), true))}</View>
                      <Text style={[styles.label, { color: colors.muted, marginTop: 12 }]}>PREFERMENTO · idratazione % (lascia vuoto se non lo è)</Text>
                      <TextInput testID={`ingredient-pre-${index}`} value={row.pre} onChangeText={(v) => setRow(index, { pre: v })} placeholder="Es. 100 per il licoli, 44 per la biga" placeholderTextColor={colors.placeholder} keyboardType="numbers-and-punctuation" style={[styles.input, { backgroundColor: colors.surfaceTertiary, color: colors.onSurface, borderColor: colors.border }]} />
                      <Text style={[styles.label, { color: colors.muted, marginTop: 12 }]}>SCARICA DAL MAGAZZINO</Text>
                      <View style={styles.chips}>
                        {chip("auto", "Automatico / nessuno", row.stockName === "", () => setRow(index, { stockName: "" }))}
                        {stockNames.map((option) => chip(option, option, row.stockName === option, () => setRow(index, { stockName: option })))}
                      </View>
                      {stockNames.length === 0 ? <Text style={{ color: colors.muted, fontSize: 11, marginTop: 6 }}>Nessun articolo in magazzino: aggiungi prima un lotto da Controlli → Magazzino.</Text> : null}
                    </View>
                  ) : null}
                </View>
              );
            })}
            <Pressable testID="ingredient-add" onPress={() => setRows((current) => [...current, emptyRow()])} style={[styles.addRow, { borderColor: colors.borderStrong }]}><Ionicons name="add" size={16} color={colors.brand} /><Text style={{ color: colors.onSurface, fontWeight: "800", fontSize: 12 }}>Aggiungi ingrediente</Text></Pressable>
            <View testID="recipe-analysis" style={[styles.analysis, { backgroundColor: analysis.flourOk ? colors.surfaceTertiary : colors.brandTertiary, borderColor: analysis.flourOk ? colors.border : colors.error }]}>
              <Text style={{ color: analysis.flourOk ? colors.onSurface : colors.error, fontWeight: "800", fontSize: 12 }}>{analysis.applicable ? `Farina totale ${fmt(analysis.flourTotal)}%${analysis.flourOk ? " ✓" : ": deve fare 100%"}` : "Nessuna farina nella ricetta"}</Text>
              <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2 }}>Idratazione calcolata: {fmt(analysis.hydration)}% (sull'acqua dichiarata, prefermenti compresi; latte e uova non contano)</Text>
            </View>

            <Text style={[styles.label, { color: colors.muted, marginTop: 16 }]}>POSSIBILI TRACCE DI ALLERGENI (contaminazione crociata)</Text>
            <View style={styles.chips}>{allergenOptions.map((option) => chip(`t-${option}`, option, traces.includes(option), () => setTraces(toggle(traces, option)), true))}</View>
          </ScrollView>
          {error ? <View testID="recipe-editor-error" style={[styles.error, { backgroundColor: colors.error }]}><Ionicons name="alert-circle" size={16} color={colors.onError} /><Text style={{ color: colors.onError, fontWeight: "800", fontSize: 12, flex: 1 }}>{error}</Text></View> : null}
          <View style={styles.actions}>
            {onDelete ? <Pressable testID="recipe-delete" onPress={onDelete} style={[styles.secondary, { borderColor: colors.error }]}><Ionicons name="trash-outline" size={16} color={colors.error} /></Pressable> : null}
            <Pressable onPress={onClose} style={[styles.secondary, { borderColor: colors.borderStrong }]}><Text style={{ color: colors.onSurface, fontWeight: "800" }}>Annulla</Text></Pressable>
            <Pressable testID="recipe-save" onPress={() => { guard(save); }} style={[styles.primary, { backgroundColor: colors.action }]}><Ionicons name="checkmark" size={18} color={colors.onAction} /><Text style={{ color: colors.onAction, fontWeight: "900" }}>Salva ricetta</Text></Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </View>
  );

  return Platform.OS === "web" ? content : <Modal visible transparent animationType="slide" onRequestClose={onClose}>{content}</Modal>;
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: "flex-end" },
  webOverlay: { position: "fixed" as "absolute", top: 0, bottom: 0, left: 0, right: 0, zIndex: 100 },
  avoid: { width: "100%", maxWidth: 720, alignSelf: "center", flex: 1, justifyContent: "flex-end" },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, maxHeight: "94%" },
  head: { flexDirection: "row", alignItems: "flex-start", marginBottom: 14, gap: 10 },
  label: { fontSize: 11, fontWeight: "800", marginBottom: 6 },
  input: { minHeight: 46, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, fontSize: 14 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 8 },
  chip: { minHeight: 34, paddingHorizontal: 11, borderRadius: 999, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  rowBox: { borderWidth: 1, borderRadius: 12, padding: 10, marginBottom: 8 },
  rowTop: { flexDirection: "row", gap: 8, alignItems: "center" },
  iconBtn: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  allergenToggle: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 36, marginTop: 4 },
  addRow: { minHeight: 44, borderWidth: 1, borderStyle: "dashed", borderRadius: 11, flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center" },
  analysis: { borderWidth: 1, borderRadius: 10, padding: 10, marginTop: 10 },
  error: { borderRadius: 10, padding: 10, flexDirection: "row", gap: 8, alignItems: "center", marginTop: 10 },
  actions: { flexDirection: "row", gap: 10, marginTop: 14, justifyContent: "flex-end", alignItems: "center" },
  secondary: { minHeight: 46, borderWidth: 1, borderRadius: 12, paddingHorizontal: 16, alignItems: "center", justifyContent: "center", flexDirection: "row" },
  primary: { minHeight: 46, borderRadius: 12, paddingHorizontal: 16, flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center" },
});
