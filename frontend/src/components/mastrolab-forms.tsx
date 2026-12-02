import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, useState } from "react";
import type { SetStateAction } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { IconButton } from "@/src/components/mastrolab-ui";
import { AppState, Batch, bindingOptions, feedRatios, FlourUsage, Recipe, returnDestinations, solidRatios, StarterType, starterLabel, StockItem, TempLog } from "@/src/mastrolab-data";
import { applyUsage, closeBatch, feedingAmounts, flourProducts, matchStockForIngredient, planFeedingFlour, unitsPerKg } from "@/src/utils/lab-automation";
import { recordMovement } from "@/src/utils/stock";
import { isFlourName } from "@/src/utils/recipe-math";
import { createSubmitGuard } from "@/src/utils/submit-guard";
import { allergenOptions as fullAllergenOptions } from "@/src/components/recipe-editor";
import { correctTempLog, recordAction } from "@/src/utils/sync";
import { useTheme } from "@/src/theme";
import { useLab } from "@/src/utils/lab";

export type FormKind = "feeding-licoli" | "feeding-madre" | "lot" | "batch" | "return" | "temp";
type Submit = (updater: SetStateAction<AppState>) => void;

const uid = (prefix: string) => `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const parseNum = (value: string) => (value.trim() === "" ? NaN : Number(value.replace(",", ".")));
const nowClock = () => new Date().toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
const euro = (value: number) => `€ ${value.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function parseItalianDate(value: string): Date | null {
  const match = value.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return null;
  const [, d, m, y] = match.map(Number);
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d ? date : null;
}

function FormSheet({ testID, eyebrow, title, error, submitLabel, onClose, onSubmit, children }: { testID: string; eyebrow: string; title: string; error: string; submitLabel: string; onClose: () => void; onSubmit: () => void; children: React.ReactNode }) {
  const { colors } = useTheme();
  const guard = useRef(createSubmitGuard()).current;
  const content = <View style={[styles.backdrop, Platform.OS === "web" ? styles.webOverlay : null, { backgroundColor: colors.surfaceInverse + "CC" }]}>
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.avoid}>
      <View testID={testID} style={[styles.sheet, { backgroundColor: colors.surface }]}>
        <View style={styles.head}>
          <View style={{ flex: 1 }}><Text style={[styles.eyebrow, { color: colors.brand }]}>{eyebrow}</Text><Text style={[styles.title, { color: colors.onSurface }]}>{title}</Text></View>
          <IconButton testID={`${testID}-close`} icon="close" label="Chiudi scheda" onPress={onClose} />
        </View>
        <ScrollView style={styles.body} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={Platform.OS === "web"}>{children}</ScrollView>
        {error ? <View testID={`${testID}-error`} style={[styles.error, { backgroundColor: colors.error }]}><Ionicons name="alert-circle" size={16} color={colors.onError} /><Text style={{ color: colors.onError, fontWeight: "800", fontSize: 12, flex: 1 }}>{error}</Text></View> : null}
        <View style={styles.actions}>
          <Pressable onPress={onClose} style={[styles.secondary, { borderColor: colors.borderStrong }]}><Text style={{ color: colors.onSurface, fontWeight: "800" }}>Annulla</Text></Pressable>
          <Pressable testID={`${testID}-submit`} onPress={() => { guard(onSubmit); }} style={[styles.primary, { backgroundColor: colors.action }]}><Ionicons name="checkmark" size={18} color={colors.onAction} /><Text style={{ color: colors.onAction, fontWeight: "900" }}>{submitLabel}</Text></Pressable>
        </View>
      </View>
    </KeyboardAvoidingView>
  </View>;
  return Platform.OS === "web" ? content : <Modal visible transparent animationType="slide" onRequestClose={onClose}>{content}</Modal>;
}

function Field({ label, value, onChangeText, placeholder, numeric, multiline, testID, hint }: { label: string; value: string; onChangeText: (value: string) => void; placeholder?: string; numeric?: boolean; multiline?: boolean; testID: string; hint?: string }) {
  const { colors } = useTheme();
  return <View style={styles.field}>
    <Text style={[styles.label, { color: colors.muted }]}>{label}</Text>
    <TextInput testID={testID} value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor={colors.placeholder} keyboardType={numeric ? "decimal-pad" : "default"} multiline={multiline} style={[styles.input, multiline ? styles.multiline : null, { backgroundColor: colors.surfaceTertiary, color: colors.onSurface, borderColor: colors.border }]} />
    {hint ? <Text style={[styles.hint, { color: colors.muted }]}>{hint}</Text> : null}
  </View>;
}

function Chips({ label, options, value, onChange, testIDPrefix, hint }: { label: string; options: string[]; value: string; onChange: (value: string) => void; testIDPrefix: string; hint?: string }) {
  const { colors } = useTheme();
  return <View style={styles.field}>
    <Text style={[styles.label, { color: colors.muted }]}>{label}</Text>
    <View style={styles.chips}>{options.map((option, index) => { const active = value === option; return <Pressable testID={`${testIDPrefix}-${index}`} key={option} onPress={() => onChange(option)} style={[styles.chip, { backgroundColor: active ? colors.action : colors.surfaceTertiary, borderColor: active ? colors.brand : colors.border }]}><Text style={{ color: active ? colors.onAction : colors.onSurfaceTertiary, fontWeight: "800", fontSize: 12 }}>{option}</Text></Pressable>; })}</View>
    {hint ? <Text style={{ color: colors.muted, fontSize: 11, lineHeight: 16, marginTop: 6 }}>{hint}</Text> : null}
  </View>;
}

function MultiChips({ label, options, values, onToggle, testIDPrefix }: { label: string; options: string[]; values: string[]; onToggle: (value: string) => void; testIDPrefix: string }) {
  const { colors } = useTheme();
  return <View style={styles.field}>
    <Text style={[styles.label, { color: colors.muted }]}>{label}</Text>
    <View style={styles.chips}>{options.map((option, index) => { const active = values.includes(option); return <Pressable testID={`${testIDPrefix}-${index}`} key={option} onPress={() => onToggle(option)} style={[styles.chip, { backgroundColor: active ? colors.error : colors.surfaceTertiary, borderColor: active ? colors.error : colors.border }]}><Text style={{ color: active ? colors.onError : colors.onSurfaceTertiary, fontSize: 12, fontWeight: "800" }}>{option}</Text></Pressable>; })}</View>
  </View>;
}

/**
 * Rinfresco lievito: gestisce sia il Licoli (liquido, rapporto 1:2:2, pH)
 * sia la Pasta Madre solida (rapporto 1:1:0.45, temperatura al cuore, bagnetto/legatura).
 */
function FeedingForm({ starter, operator, recipes, stock, onClose, onSubmit }: { starter: StarterType; operator: string; recipes: Recipe[]; stock: StockItem[]; onClose: () => void; onSubmit: Submit }) {
  const { colors } = useTheme();
  const solid = starter === "Pasta Madre";
  const feedingId = useRef(uid("f")).current; // fisso: se l'invio va ripetuto, i movimenti di magazzino non si duplicano
  const flourChoices = flourProducts(stock);
  // Farina suggerita: quella della ricetta del lievito (se c'è), altrimenti la prima disponibile.
  const suggested = (() => {
    const recipe = recipes.find((item) => item.starter?.type === starter);
    const flour = recipe?.ingredients.find((item) => isFlourName(item.name));
    const wanted = flour?.stockName?.trim() || (flour ? matchStockForIngredient(flour.name, stock)?.name : undefined);
    return wanted && flourChoices.includes(wanted) ? wanted : flourChoices[0] ?? "";
  })();
  const [starterG, setStarterG] = useState("");
  const [flourProduct, setFlourProduct] = useState(suggested);
  const [busy, setBusy] = useState(false);
  const [moveFailed, setMoveFailed] = useState(false);
  const [time, setTime] = useState(nowClock());
  const [ratio, setRatio] = useState(solid ? "1:1:0.45" : "1:2:2");
  const [temp, setTemp] = useState("");
  const [core, setCore] = useState("");
  const [binding, setBinding] = useState(bindingOptions[0]);
  const [ph, setPh] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  useEffect(() => { setError(""); setMoveFailed(false); }, [time, ratio, temp, core, binding, ph, notes, starterG, flourProduct]);
  const grams = parseNum(starterG);
  const amounts = starterG.trim() !== "" && !Number.isNaN(grams) ? feedingAmounts(grams, ratio) : null;
  const save = async (withoutStockMove = false) => {
    if (busy) return;
    const clock = time.trim().match(/^([01]?\d|2[0-3])[:.]([0-5]\d)$/);
    if (!clock) return setError("Inserisci l'orario nel formato HH:MM (es. 04:30).");
    if (!/^\d+(?:[.,]\d+)?(?::\d+(?:[.,]\d+)?){2}$/.test(ratio.trim())) return setError(`Rapporto di rinfresco non valido: usa il formato ${solid ? "1:1:0.45" : "1:2:2"}.`);
    const ambientTemp = parseNum(temp);
    if (Number.isNaN(ambientTemp) || ambientTemp < 5 || ambientTemp > 40) return setError("Temperatura ambiente obbligatoria, tra 5 e 40 °C.");
    const coreTemp = parseNum(core);
    if (solid && (Number.isNaN(coreTemp) || coreTemp < 5 || coreTemp > 40)) return setError("Temperatura al cuore della pasta madre obbligatoria, tra 5 e 40 °C.");
    const phValue = parseNum(ph);
    if (!solid && ph.trim() && (Number.isNaN(phValue) || phValue < 2.5 || phValue > 7.5)) return setError("pH non valido: deve essere compreso tra 2,5 e 7,5.");
    if (notes.trim().length < 3) return setError("Descrivi alveolatura e forza del lievito nelle note.");
    if (starterG.trim() !== "" && (Number.isNaN(grams) || grams <= 0 || grams > 20000)) return setError("Peso del lievito non valido: indica i grammi (da 1 a 20000) oppure lascia vuoto.");
    if (starterG.trim() !== "" && !amounts) return setError("Per calcolare la farina il rapporto deve essere nel formato lievito:farina:acqua (es. 1:1:0.5).");
    const at = new Date();
    at.setHours(Number(clock[1]), Number(clock[2]), 0, 0);
    // Un orario "futuro" indica un rinfresco fatto ieri sera (es. registrato dopo mezzanotte).
    if (at.getTime() - Date.now() > 5 * 60000) at.setDate(at.getDate() - 1);

    // Farina del rinfresco: scarico dal magazzino (dal lotto con la scadenza più vicina) e traccia nel registro.
    let flourUsage: FlourUsage[] | undefined;
    if (amounts) {
      const kg = amounts.flourG / 1000;
      const plan = flourProduct ? planFeedingFlour(flourProduct, kg, stock) : { allocations: [] as FlourUsage[], shortKg: kg };
      const notLinked = (value: number, lot: string): FlourUsage => ({ stockId: "", name: flourProduct || "Farina", lot, kg: value, unmatched: true, ingredient: "Farina" });
      if (withoutStockMove) {
        flourUsage = [notLinked(kg, "non scaricato")];
      } else {
        setBusy(true);
        const reason = `Rinfresco ${starterLabel(starter)} (rif. ${feedingId})`;
        for (const use of plan.allocations) {
          const stockItem = stock.find((item) => item.id === use.stockId);
          const factor = unitsPerKg(stockItem?.unit ?? "kg") ?? 1;
          const result = await recordMovement(use.stockId, "scarico", -Math.round(use.kg * factor * 1000) / 1000, reason, operator, `feed-${feedingId}-${use.stockId}`);
          if (!result.ok) { setBusy(false); setMoveFailed(true); return setError(`Farina non scaricata dal magazzino: ${result.message}`); }
        }
        setBusy(false);
        flourUsage = [...plan.allocations, ...(plan.shortKg > 0 ? [notLinked(plan.shortKg, "non collegato")] : [])];
      }
    }
    const flourInfo = amounts ? { starterG: grams, flourG: amounts.flourG, waterG: amounts.waterG, ...(flourUsage ? { flourUsage } : {}) } : {};
    const record = solid
      ? { id: feedingId, at: at.toISOString(), starter, ratio: ratio.trim(), ambientTemp, coreTemp, binding, notes: notes.trim(), operator, ...flourInfo }
      : { id: feedingId, at: at.toISOString(), starter, ratio: ratio.trim(), ambientTemp, ph: ph.trim() ? phValue : undefined, notes: notes.trim(), operator, ...flourInfo };
    const used = (flourUsage ?? []).filter((use) => !use.unmatched);
    onSubmit((current) => ({ ...current, stock: used.length > 0 ? applyUsage(current.stock, used) : current.stock, feedings: [record, ...current.feedings] }));
    onClose();
  };
  return <FormSheet testID="feeding-form" eyebrow={solid ? "PASTA MADRE SOLIDA · LIEVITO MADRE" : "LICOLI · LIEVITO MADRE LIQUIDO"} title="Registra rinfresco" error={error} submitLabel={busy ? "Scarico farina…" : "Salva rinfresco"} onClose={onClose} onSubmit={() => { void save(); }}>
    <Field testID="feeding-time" label="Orario rinfresco *" value={time} onChangeText={setTime} placeholder="04:30" />
    <Chips testIDPrefix="feeding-ratio" label="Rapporto rapido" options={solid ? solidRatios : feedRatios} value={ratio} onChange={setRatio} />
    <Field testID="feeding-ratio-input" label="Rapporto di rinfresco (lievito : farina : acqua) *" value={ratio} onChangeText={setRatio} placeholder={solid ? "1:1:0.45" : "1:2:2"} />
    <Field testID="feeding-starter-g" label="Lievito da rinfrescare (g), per calcolare e scaricare la farina" value={starterG} onChangeText={setStarterG} placeholder="200" numeric hint={amounts ? `Servono ${amounts.flourG.toLocaleString("it-IT")} g di farina e ${amounts.waterG.toLocaleString("it-IT")} g di acqua. Il sale non si usa nei lieviti.` : "Facoltativo. Senza il peso la farina del rinfresco non viene collegata a un lotto."} />
    {amounts ? (flourChoices.length > 0
      ? <Chips testIDPrefix="feeding-flour" label="Farina usata (si scarica dal lotto con la scadenza più vicina)" options={flourChoices} value={flourProduct} onChange={setFlourProduct} />
      : <Text style={{ color: colors.error, fontSize: 12, fontWeight: "800", marginBottom: 10 }}>Nessuna farina disponibile in magazzino: il rinfresco sarà registrato senza lotto di farina.</Text>) : null}
    {moveFailed ? <Pressable testID="feeding-save-without-stock" onPress={() => { void save(true); }} style={[styles.secondary, { borderColor: colors.borderStrong, marginBottom: 10, flex: 0, minHeight: 40, paddingHorizontal: 12, paddingVertical: 8 }]}><Text style={{ color: colors.onSurface, fontWeight: "800", fontSize: 12 }}>Salva il rinfresco senza scaricare la farina (da registrare a mano nel magazzino)</Text></Pressable> : null}
    <View style={styles.row}>
      <View style={{ flex: 1 }}><Field testID="feeding-temp" label="Temp. ambiente (°C) *" value={temp} onChangeText={setTemp} placeholder="24" numeric /></View>
      {solid
        ? <View style={{ flex: 1 }}><Field testID="feeding-core" label="Temp. al cuore (°C) *" value={core} onChangeText={setCore} placeholder="26" numeric /></View>
        : <View style={{ flex: 1 }}><Field testID="feeding-ph" label="pH (facoltativo)" value={ph} onChangeText={setPh} placeholder="4,1" numeric /></View>}
    </View>
    {solid ? <Chips testIDPrefix="feeding-binding" label="Bagnetto / legatura" options={bindingOptions} value={binding} onChange={setBinding} /> : null}
    <Field testID="feeding-notes" label="Note su alveolatura e forza *" value={notes} onChangeText={setNotes} placeholder="Bolle regolari, cupola ben formata..." multiline />
    <SignedBy operator={operator} />
  </FormSheet>;
}

const allergenOptions = ["Nessuno", "GLUTINE", "SESAMO", "LATTE", "UOVA", "SOIA", "FRUTTA A GUSCIO"];

function LotForm({ operator, onClose, onSubmit }: { operator: string; onClose: () => void; onSubmit: Submit }) {
  const [name, setName] = useState("");
  const [lot, setLot] = useState("");
  const [expiry, setExpiry] = useState("");
  const [qty, setQty] = useState("");
  const [unit, setUnit] = useState("kg");
  const [min, setMin] = useState("");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [supplier, setSupplier] = useState("");
  const [ddt, setDdt] = useState("");
  const [error, setError] = useState("");
  useEffect(() => setError(""), [name, lot, expiry, qty, unit, min, allergens, supplier, ddt]);
  const save = () => {
    if (name.trim().length < 3) return setError("Inserisci il nome della materia prima (es. Farina Tipo 0 W330).");
    if (lot.trim().length < 2) return setError("Il numero di lotto del fornitore è obbligatorio.");
    const date = parseItalianDate(expiry);
    if (!date) return setError("Data di scadenza non valida: usa il formato gg/mm/aaaa.");
    const today = new Date(); today.setHours(0, 0, 0, 0);
    if (date < today) return setError("Il lotto risulta già scaduto: non può essere accettato in magazzino.");
    const quantity = parseNum(qty);
    if (Number.isNaN(quantity) || quantity <= 0) return setError("La quantità iniziale deve essere maggiore di zero.");
    const minimum = min.trim() ? parseNum(min) : 0;
    if (Number.isNaN(minimum) || minimum < 0) return setError("La scorta minima deve essere un numero positivo.");
    const expiryLabel = date.toLocaleDateString("it-IT", { day: "2-digit", month: "2-digit", year: "numeric" });
    onSubmit((current) => ({ ...current, stock: [{ id: uid("s"), name: name.trim(), lot: lot.trim().toUpperCase(), expiry: expiryLabel, qty: quantity, qtyReceived: quantity, unit, min: minimum, ...(allergens.length > 0 ? { allergens } : {}), ...(supplier.trim() ? { supplier: supplier.trim() } : {}), ...(ddt.trim() ? { ddt: ddt.trim() } : {}), receivedAt: new Date().toISOString(), operator }, ...current.stock] }));
    onClose();
  };
  return <FormSheet testID="lot-form" eyebrow="MAGAZZINO · REGISTRO HACCP" title="Nuovo lotto materia prima" error={error} submitLabel="Registra lotto" onClose={onClose} onSubmit={save}>
    <Field testID="lot-name" label="Nome materia prima *" value={name} onChangeText={setName} placeholder="Farina Tipo 0 W330" />
    <Field testID="lot-number" label="Numero lotto fornitore *" value={lot} onChangeText={setLot} placeholder="LOT-0W330-2606" />
    <Field testID="lot-expiry" label="Data di scadenza (gg/mm/aaaa) *" value={expiry} onChangeText={setExpiry} placeholder="30/09/2026" />
    <View style={styles.row}>
      <View style={{ flex: 1 }}><Field testID="lot-qty" label="Quantità iniziale *" value={qty} onChangeText={setQty} placeholder="250" numeric /></View>
      <View style={{ flex: 1 }}><Field testID="lot-min" label="Scorta minima" value={min} onChangeText={setMin} placeholder="50" numeric /></View>
    </View>
    <Chips testIDPrefix="lot-unit" label="Unità di misura" options={["kg", "g", "L", "pz"]} value={unit} onChange={setUnit} hint={unit === "L" || unit === "pz" ? "Litri e pezzi non vengono scaricati in automatico quando si avvia una produzione: vanno scalati a mano dal magazzino. Per lo scarico automatico usa kg o g." : "Con kg o g il magazzino si scarica da solo quando si avvia una produzione."} />
    <Field testID="lot-supplier" label="Fornitore" value={supplier} onChangeText={setSupplier} placeholder="Es. Molino Rossi" />
    <Field testID="lot-ddt" label="Documento di trasporto (facoltativo)" value={ddt} onChangeText={setDdt} placeholder="Es. DDT 1234 del 01/12/2026" />
    <MultiChips testIDPrefix="lot-allergen" label="Allergeni dell'articolo (uno o più; nessuno = non dichiarati)" options={fullAllergenOptions} values={allergens} onToggle={(option) => setAllergens((current) => (current.includes(option) ? current.filter((item) => item !== option) : [...current, option]))} />
    <SignedBy operator={operator} />
  </FormSheet>;
}

function BatchForm({ recipes: allRecipes, operator, onClose, onSubmit }: { recipes: Recipe[]; operator: string; onClose: () => void; onSubmit: Submit }) {
  // Le ricette di lievito (Pasta Madre, Licoli) non vanno in forno: seguono solo i rinfreschi.
  const recipes = allRecipes.filter((item) => !item.starter);
  const [recipeId, setRecipeId] = useState(recipes[0]?.id ?? "");
  const [quantity, setQuantity] = useState("");
  const [minutes, setMinutes] = useState("");
  const [error, setError] = useState("");
  useEffect(() => setError(""), [recipeId, quantity, minutes]);
  const recipe = recipes.find((item) => item.id === recipeId);
  const save = () => {
    if (!recipe) return setError("Seleziona una ricetta dal ricettario.");
    if (quantity.trim().length < 1) return setError("Indica la quantità da produrre (es. 30 × 500 g).");
    const mins = minutes.trim() ? parseNum(minutes) : NaN;
    if (minutes.trim() && (Number.isNaN(mins) || mins <= 0 || mins > 2880)) return setError("Tempo di fase non valido (1–2880 minuti).");
    const product = recipe.name.replace(/\s*\(.*\)$/, "");
    onSubmit((current) => ({ ...current, batches: [...current.batches, { id: uid("b"), product, recipeId: recipe.id, quantity: quantity.trim(), stage: "Da Impastare", createdAt: new Date().toISOString(), recipeSnapshot: { name: recipe.name, ingredients: recipe.ingredients.map((item) => ({ ...item })), capturedAt: new Date().toISOString() }, timerEndsAt: Number.isNaN(mins) ? undefined : new Date(Date.now() + mins * 60000).toISOString(), operator }] }));
    onClose();
  };
  return <FormSheet testID="batch-form" eyebrow="LAVAGNA DI LAVORAZIONE" title="Nuovo impasto" error={error} submitLabel="Aggiungi impasto" onClose={onClose} onSubmit={save}>
    <Chips testIDPrefix="batch-recipe" label="Ricetta *" options={recipes.map((item) => item.name)} value={recipe?.name ?? ""} onChange={(name) => setRecipeId(recipes.find((item) => item.name === name)?.id ?? "")} />
    <Field testID="batch-qty" label="Quantità *" value={quantity} onChangeText={setQuantity} placeholder={recipe?.yield ?? "30 × 500 g"} />
    <Field testID="batch-minutes" label="Durata della fase in corso (minuti)" value={minutes} onChangeText={setMinutes} placeholder="90" numeric hint="Facoltativo: avvia il conto alla rovescia condiviso tra i dispositivi." />
    <SignedBy operator={operator} />
  </FormSheet>;
}

function ReturnForm({ recipes, operator, onClose, onSubmit }: { recipes: Recipe[]; operator: string; onClose: () => void; onSubmit: Submit }) {
  const { colors } = useTheme();
  const products = recipes.map((item) => item.name.replace(/\s*\(.*\)$/, ""));
  const [product, setProduct] = useState(products[0] ?? "");
  const [kg, setKg] = useState("");
  const [destination, setDestination] = useState(returnDestinations[0].label);
  const [error, setError] = useState("");
  useEffect(() => setError(""), [product, kg, destination]);
  const kgValue = parseNum(kg);
  const save = () => {
    if (!product) return setError("Seleziona il prodotto invenduto.");
    if (Number.isNaN(kgValue) || kgValue <= 0 || kgValue > 500) return setError("Inserisci i chilogrammi totali (tra 0,1 e 500 kg).");
    onSubmit((current) => ({ ...current, returns: [{ id: uid("r"), product, kg: Math.round(kgValue * 10) / 10, destination, at: new Date().toISOString(), operator }, ...current.returns] }));
    onClose();
  };
  return <FormSheet testID="return-form" eyebrow="CHIUSURA GIORNATA · INVENDUTO" title="Registra reso" error={error} submitLabel="Registra reso" onClose={onClose} onSubmit={save}>
    <Chips testIDPrefix="return-product" label="Prodotto invenduto *" options={products} value={product} onChange={setProduct} />
    <Field testID="return-kg" label="Chilogrammi totali *" value={kg} onChangeText={setKg} placeholder="3,5" numeric />
    <Chips testIDPrefix="return-destination" label="Destinazione di recupero *" options={returnDestinations.map((item) => item.label)} value={destination} onChange={setDestination} />
    <SignedBy operator={operator} />
  </FormSheet>;
}

function TempForm({ operator, initialArea, onClose, onSubmit }: { operator: string; initialArea?: string; onClose: () => void; onSubmit: Submit }) {
  const { colors } = useTheme();
  const { tempAreas } = useLab();
  const [area, setArea] = useState(tempAreas.some((item) => item.area === initialArea) ? (initialArea as string) : (tempAreas[0]?.area ?? ""));
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  useEffect(() => setError(""), [area, value]);
  const target = tempAreas.find((item) => item.area === area) ?? tempAreas[0];
  const save = () => {
    if (!target) return setError("Nessuna cella impostata: l'amministratore può aggiungerle in Impostazioni.");
    const reading = parseNum(value);
    if (Number.isNaN(reading) || reading < -40 || reading > 40) return setError("Inserisci la temperatura rilevata (tra −40 e 40 °C).");
    onSubmit((current) => ({ ...current, tempLogs: [{ id: uid("t"), area: target.area, value: reading, min: target.min, max: target.max, at: new Date().toISOString(), operator }, ...current.tempLogs] }));
    onClose();
  };
  return <FormSheet testID="temp-form" eyebrow="REGISTRO TEMPERATURE HACCP" title="Nuovo controllo" error={error} submitLabel="Registra controllo" onClose={onClose} onSubmit={save}>
    {target ? <>
      <Chips testIDPrefix="temp-area" label="Area di conservazione *" options={tempAreas.map((item) => item.area)} value={target.area} onChange={setArea} />
      <Field testID="temp-value" label="Temperatura rilevata (°C) *" value={value} onChangeText={setValue} placeholder={target.max < 0 ? "-18,5" : "4,0"} numeric hint={`Intervallo ammesso: ${target.min}–${target.max} °C`} />
    </> : <Text style={{ color: colors.muted, fontSize: 14, lineHeight: 20, marginBottom: 12 }}>Non ci sono celle o frigoriferi impostati. L&apos;amministratore del laboratorio può aggiungerli, con le relative soglie, dalla scheda Impostazioni.</Text>}
    <SignedBy operator={operator} />
  </FormSheet>;
}

/** Rettifica di un controllo di temperatura già registrato: il valore originale resta nei registri. */
export function TempCorrectionForm({ log, operator, onClose, onSaved }: { log: TempLog; operator: string; onClose: () => void; onSaved: (corrected: TempLog) => void }) {
  const { colors } = useTheme();
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => setError(""), [value, reason]);
  const save = async () => {
    const reading = parseNum(value);
    if (Number.isNaN(reading) || reading < -40 || reading > 40) return setError("Inserisci la temperatura corretta (tra −40 e 40 °C).");
    if (reason.trim().length < 3) return setError("Scrivi il motivo della rettifica.");
    setBusy(true);
    const result = await correctTempLog(log, reading, reason, operator);
    setBusy(false);
    if (!result.ok) return setError(result.message);
    onSaved(result.log);
    onClose();
  };
  return <FormSheet testID="temp-correction-form" eyebrow="RETTIFICA REGISTRO TEMPERATURE" title={`Rettifica · ${log.area}`} error={error} submitLabel={busy ? "Salvataggio…" : "Registra rettifica"} onClose={onClose} onSubmit={() => void save()}>
    <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 19, marginBottom: 12 }}>Valore registrato: {String(log.value).replace(".", ",")} °C. Il valore originale resta nei registri; la rettifica lo sostituisce nell&apos;elenco e porta il tuo nome e il motivo.</Text>
    <Field testID="correction-value" label="Temperatura corretta (°C) *" value={value} onChangeText={setValue} placeholder="4,0" numeric />
    <Field testID="correction-reason" label="Motivo della rettifica *" value={reason} onChangeText={setReason} placeholder="Es. errore di digitazione" />
    <SignedBy operator={operator} />
  </FormSheet>;
}

/** Chiusura del lotto: quantità effettivamente prodotta e scarti (facoltativi gli scarti e la nota). */
export function BatchCloseForm({ batch, operator, onClose, onSubmit }: { batch: Batch; operator: string; onClose: () => void; onSubmit: Submit }) {
  const { colors } = useTheme();
  const [produced, setProduced] = useState("");
  const [unit, setUnit] = useState(/pz|×|x\s*\d/i.test(batch.quantity) ? "pz" : "kg");
  const [waste, setWaste] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  useEffect(() => setError(""), [produced, unit, waste, note]);
  const save = () => {
    const quantity = parseNum(produced);
    if (Number.isNaN(quantity) || quantity <= 0 || quantity > 100000) return setError("Inserisci la quantità prodotta (maggiore di zero).");
    const wasted = waste.trim() ? parseNum(waste) : 0;
    if (Number.isNaN(wasted) || wasted < 0 || wasted > 100000) return setError("Gli scarti sono un numero positivo in kg, oppure si lasciano vuoti.");
    onSubmit((current) => ({ ...current, batches: current.batches.map((item) => (item.id === batch.id ? closeBatch(item, { produced: quantity, unit, waste: wasted, note, operator }) : item)) }));
    onClose();
  };
  return <FormSheet testID="batch-close-form" eyebrow="CHIUSURA LOTTO" title={`Chiudi · ${batch.product}`} error={error} submitLabel="Chiudi il lotto" onClose={onClose} onSubmit={save}>
    <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 19, marginBottom: 12 }}>Quantità pianificata: {batch.quantity}. Qui registri ciò che è stato davvero prodotto.</Text>
    <Field testID="close-produced" label="Quantità prodotta *" value={produced} onChangeText={setProduced} placeholder="Es. 28" numeric />
    <Chips testIDPrefix="close-unit" label="Unità" options={["kg", "pz"]} value={unit} onChange={setUnit} />
    <Field testID="close-waste" label="Scarti (kg), facoltativi" value={waste} onChangeText={setWaste} placeholder="0" numeric />
    <Field testID="close-note" label="Nota, facoltativa" value={note} onChangeText={setNote} placeholder="Es. lievitazione più lenta del solito" />
    <SignedBy operator={operator} />
  </FormSheet>;
}

const actionOptions = ["Ripetuto il controllo", "Prodotti spostati in altra cella", "Prodotti eliminati", "Chiamato il tecnico", "Altro"];

/** Azione correttiva per un controllo fuori soglia: una scelta, una nota facoltativa (obbligatoria con «Altro»). */
export function ActionForm({ log, operator, onClose, onSaved }: { log: TempLog; operator: string; onClose: () => void; onSaved: (log: TempLog) => void }) {
  const { colors } = useTheme();
  const [choice, setChoice] = useState(actionOptions[0]);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => setError(""), [choice, note]);
  const save = async () => {
    if (choice === "Altro" && note.trim().length < 3) return setError("Descrivi l'azione svolta.");
    setBusy(true);
    const result = await recordAction(log, choice, note, operator);
    setBusy(false);
    if (!result.ok) return setError(result.message);
    onSaved(result.log);
    onClose();
  };
  return <FormSheet testID="action-form" eyebrow="AZIONE CORRETTIVA" title={`${log.area} · ${String(log.value).replace(".", ",")} °C`} error={error} submitLabel={busy ? "Salvataggio…" : "Registra azione"} onClose={onClose} onSubmit={() => void save()}>
    <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 19, marginBottom: 12 }}>Intervallo ammesso {log.min}–{log.max} °C. Scegli cosa è stato fatto: la registrazione resta legata a questo controllo.</Text>
    <Chips testIDPrefix="action-choice" label="Azione svolta *" options={actionOptions} value={choice} onChange={setChoice} />
    <Field testID="action-note" label={choice === "Altro" ? "Descrizione *" : "Nota, facoltativa"} value={note} onChangeText={setNote} placeholder="Es. cella riportata a 4 °C alle 14:30" />
    <SignedBy operator={operator} />
  </FormSheet>;
}

function SignedBy({ operator }: { operator: string }) {
  const { colors } = useTheme();
  return <View style={[styles.signed, { backgroundColor: colors.brandTertiary }]}><Ionicons name="create-outline" size={16} color={colors.onBrandTertiary} /><Text style={{ color: colors.onBrandTertiary, fontSize: 12, fontWeight: "800", flex: 1 }}>Operatore dichiarato: {operator}</Text></View>;
}

export function MastroLabForms({ kind, recipes, stock = [], operator, tempArea, onClose, onSubmit }: { kind: FormKind | null; recipes: Recipe[]; stock?: StockItem[]; operator: string; tempArea?: string; onClose: () => void; onSubmit: Submit }) {
  if (kind === "feeding-licoli") return <FeedingForm starter="Licoli" operator={operator} recipes={recipes} stock={stock} onClose={onClose} onSubmit={onSubmit} />;
  if (kind === "feeding-madre") return <FeedingForm starter="Pasta Madre" operator={operator} recipes={recipes} stock={stock} onClose={onClose} onSubmit={onSubmit} />;
  if (kind === "lot") return <LotForm operator={operator} onClose={onClose} onSubmit={onSubmit} />;
  if (kind === "batch") return <BatchForm recipes={recipes} operator={operator} onClose={onClose} onSubmit={onSubmit} />;
  if (kind === "return") return <ReturnForm recipes={recipes} operator={operator} onClose={onClose} onSubmit={onSubmit} />;
  if (kind === "temp") return <TempForm operator={operator} initialArea={tempArea} onClose={onClose} onSubmit={onSubmit} />;
  return null;
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: "flex-end" },
  webOverlay: { position: "fixed" as "absolute", top: 0, bottom: 0, left: 0, right: 0, zIndex: 120 },
  avoid: { width: "100%", maxHeight: "94%", alignSelf: "center", maxWidth: 720 },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 28 },
  head: { flexDirection: "row", alignItems: "flex-start", gap: 10, marginBottom: 12 },
  eyebrow: { fontSize: 11, fontWeight: "900", letterSpacing: 1.2, marginBottom: 4 },
  title: { fontSize: 22, fontWeight: "900" },
  body: { maxHeight: 440 },
  field: { marginBottom: 12 },
  label: { fontSize: 11, fontWeight: "800", marginBottom: 6 },
  input: { minHeight: 46, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, fontSize: 14, fontWeight: "700" },
  multiline: { minHeight: 80, paddingTop: 10, textAlignVertical: "top" },
  hint: { fontSize: 11, marginTop: 5 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  chip: { minHeight: 38, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1, justifyContent: "center" },
  row: { flexDirection: "row", gap: 10 },
  signed: { borderRadius: 10, padding: 10, flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 6 },
  error: { borderRadius: 10, padding: 10, flexDirection: "row", alignItems: "center", gap: 8, marginTop: 10 },
  actions: { flexDirection: "row", gap: 10, marginTop: 14 },
  secondary: { flex: 1, minHeight: 48, borderWidth: 1, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  primary: { flex: 2, minHeight: 48, borderRadius: 12, flexDirection: "row", gap: 7, alignItems: "center", justifyContent: "center" },
});
