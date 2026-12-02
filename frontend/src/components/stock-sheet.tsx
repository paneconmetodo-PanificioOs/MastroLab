import { Ionicons } from "@expo/vector-icons";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { IconButton } from "@/src/components/mastrolab-ui";
import type { StockItem } from "@/src/mastrolab-data";
import { useTheme } from "@/src/theme";
import { useLab } from "@/src/utils/lab";
import { intentKey, refFor, releaseRef } from "@/src/utils/pending-ref";
import { createSubmitGuard } from "@/src/utils/submit-guard";
import { expiryState, fetchMovements, recordInventory, recordMovement, type Movement } from "@/src/utils/stock";

type Mode = "carico" | "scarico" | "inventario";
const kindLabels: Record<string, string> = { carico: "Carico", scarico: "Scarico", produzione: "Produzione", inventario: "Inventario", rettifica: "Rettifica" };
const parseNum = (value: string) => (value.trim() === "" ? NaN : Number(value.replace(",", ".")));
const fmt = (value: number) => value.toLocaleString("it-IT", { maximumFractionDigits: 3 });

/** Carica, scarica, inventario e storico dei movimenti di un articolo di magazzino. */
export function StockSheet({ item, operator, onClose }: { item: StockItem | null; operator: string; onClose: () => void }) {
  if (!item) return null;
  return <Sheet key={item.id} item={item} operator={operator} onClose={onClose} />;
}

function Sheet({ item, operator, onClose }: { item: StockItem; operator: string; onClose: () => void }) {
  const { colors } = useTheme();
  const { role } = useLab();
  const canCount = role === "admin" || role === "capoturno";
  const [mode, setMode] = useState<Mode>("carico");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [movements, setMovements] = useState<Movement[] | null>(null);
  const [movError, setMovError] = useState(false);
  // Stesso riferimento (salvato anche sul dispositivo) finché la stessa operazione non è confermata o rifiutata:
  // se la risposta si perde, anche chiudendo e riaprendo, riprovare non registra due volte. Se cambia l'importo, è un'altra operazione.
  const guard = useRef(createSubmitGuard(700)).current;
  const [qty, setQty] = useState(item.qty);

  const load = useCallback(async () => {
    setMovError(false);
    try { setMovements(await fetchMovements(item.id)); } catch { setMovError(true); setMovements(null); }
  }, [item.id]);
  useEffect(() => { void load(); }, [load]);

  const submit = async () => {
    setMessage(null);
    const value = parseNum(amount);
    if (Number.isNaN(value) || value < 0 || (mode !== "inventario" && value === 0)) return setMessage({ text: mode === "inventario" ? "Inserisci la quantità contata." : "Inserisci una quantità maggiore di zero.", error: true });
    if (mode === "scarico" && reason.trim().length < 3) return setMessage({ text: "Scrivi la causale dello scarico.", error: true });
    setBusy(true);
    const intent = intentKey("m", item.id, mode, value, reason);
    const ref = await refFor(intent, "m");
    const result = mode === "carico" ? await recordMovement(item.id, "carico", value, reason, operator, ref)
      : mode === "scarico" ? await recordMovement(item.id, "scarico", -value, reason, operator, ref)
      : await recordInventory(item.id, value, reason, operator, ref);
    setBusy(false);
    if (!result.ok) {
      if (!result.retryable) await releaseRef(intent);
      return setMessage({ text: result.message, error: true });
    }
    await releaseRef(intent);
    setQty(result.qty);
    setAmount("");
    setReason("");
    setMessage({ text: result.unchanged ? "Nessuna differenza: la giacenza coincide." : `Registrato. Giacenza ora ${fmt(result.qty)} ${item.unit}.`, error: false });
    void load();
  };

  const expiry = expiryState(item.expiry);
  const content = (
    <View style={[styles.backdrop, Platform.OS === "web" ? styles.webOverlay : null, { backgroundColor: colors.surfaceInverse + "CC" }]}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.avoid}>
        <View testID="stock-sheet" style={[styles.sheet, { backgroundColor: colors.surface }]}>
          <View style={styles.head}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.brand, fontSize: 11, fontWeight: "900", letterSpacing: 1.1 }}>MAGAZZINO · LOTTO {item.lot}</Text>
              <Text style={{ color: colors.onSurface, fontSize: 21, fontWeight: "900" }}>{item.name}</Text>
              {item.supplier || item.ddt ? <Text style={{ color: colors.muted, fontSize: 12, marginTop: 3 }}>{item.supplier ? `Fornitore: ${item.supplier}` : ""}{item.supplier && item.ddt ? " · " : ""}{item.ddt ? `DDT: ${item.ddt}` : ""}</Text> : null}
              <Text style={{ color: expiry === "expired" ? colors.error : expiry === "soon" ? colors.warning : colors.muted, fontSize: 12, marginTop: 3, fontWeight: expiry === "ok" || expiry === "unknown" ? "500" : "800" }}>
                Giacenza {fmt(qty)} {item.unit} · scad. {item.expiry}{expiry === "expired" ? " · SCADUTO" : expiry === "soon" ? " · in scadenza" : ""}
              </Text>
            </View>
            <IconButton testID="stock-sheet-close" icon="close" label="Chiudi" onPress={onClose} />
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={Platform.OS === "web"} style={{ flexGrow: 0 }}>
            <View style={styles.chips}>
              {(["carico", "scarico", "inventario"] as Mode[]).filter((m) => m !== "inventario" || canCount).map((m) => {
                const active = mode === m;
                return <Pressable key={m} testID={`stock-mode-${m}`} onPress={() => { setMode(m); setMessage(null); }} style={[styles.chip, { backgroundColor: active ? colors.action : colors.surfaceTertiary, borderColor: active ? colors.brand : colors.border }]}><Text style={{ color: active ? colors.onAction : colors.onSurfaceTertiary, fontSize: 13, fontWeight: "800" }}>{kindLabels[m]}</Text></Pressable>;
              })}
            </View>
            <Text style={[styles.label, { color: colors.muted }]}>{mode === "inventario" ? `QUANTITÀ CONTATA (${item.unit.toUpperCase()}) *` : `QUANTITÀ (${item.unit.toUpperCase()}) *`}</Text>
            <TextInput testID="stock-amount" value={amount} onChangeText={(v) => { setAmount(v); }} keyboardType="numbers-and-punctuation" placeholder="0" placeholderTextColor={colors.placeholder} style={[styles.input, { backgroundColor: colors.surfaceTertiary, color: colors.onSurface, borderColor: colors.border }]} />
            <Text style={[styles.label, { color: colors.muted }]}>{mode === "scarico" ? "CAUSALE *" : mode === "carico" ? "NOTA (FORNITORE, DOCUMENTO) — FACOLTATIVA" : "NOTA — FACOLTATIVA"}</Text>
            <TextInput testID="stock-reason" value={reason} onChangeText={(v) => { setReason(v); }} placeholder={mode === "scarico" ? "Es. prodotto scaduto, prova di lavorazione" : ""} placeholderTextColor={colors.placeholder} style={[styles.input, { backgroundColor: colors.surfaceTertiary, color: colors.onSurface, borderColor: colors.border }]} />
            <Text style={{ color: colors.muted, fontSize: 12, marginTop: 8 }}>Operatore dichiarato: {operator}</Text>
            {message ? <Text testID="stock-message" style={{ marginTop: 10, fontWeight: "800", fontSize: 13, color: message.error ? colors.error : colors.success }}>{message.text}</Text> : null}
            <Pressable testID="stock-submit" disabled={busy} onPress={() => { guard(() => void submit()); }} style={[styles.primary, { backgroundColor: colors.action, opacity: busy ? 0.7 : 1 }]}>
              {busy ? <ActivityIndicator color={colors.onAction} /> : <><Ionicons name="checkmark" size={18} color={colors.onAction} /><Text style={{ color: colors.onAction, fontWeight: "900" }}>Registra {kindLabels[mode].toLowerCase()}</Text></>}
            </Pressable>

            <Text style={[styles.label, { color: colors.muted, marginTop: 22 }]}>ULTIMI MOVIMENTI</Text>
            {movements === null && !movError ? <ActivityIndicator color={colors.brand} /> : null}
            {movError ? <View><Text testID="movements-error" style={{ color: colors.error, fontSize: 13, fontWeight: "800" }}>Non riesco a caricare lo storico dei movimenti.</Text><Pressable testID="movements-retry" onPress={() => void load()} hitSlop={8} style={{ minHeight: 40, justifyContent: "center" }}><Text style={{ color: colors.brand, fontWeight: "900" }}>Riprova</Text></Pressable></View> : null}
            {movements?.length === 0 ? <Text style={{ color: colors.muted, fontSize: 13 }}>Nessun movimento registrato.</Text> : null}
            {movements?.map((move) => (
              <View key={move.id} style={[styles.moveRow, { borderBottomColor: colors.divider }]}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.onSurface, fontWeight: "800", fontSize: 13 }}>{kindLabels[move.kind] ?? move.kind}{move.ingredient ? ` · ${move.ingredient}` : ""}</Text>
                  <Text style={{ color: colors.muted, fontSize: 11, marginTop: 2 }}>{new Date(move.created_at).toLocaleString("it-IT")} · {move.operator}{move.reason ? ` · ${move.reason}` : ""}</Text>
                </View>
                <View style={{ alignItems: "flex-end" }}>
                  <Text style={{ color: move.delta < 0 ? colors.error : colors.success, fontWeight: "900" }}>{move.delta > 0 ? "+" : ""}{fmt(move.delta)}</Text>
                  <Text style={{ color: colors.muted, fontSize: 10 }}>→ {fmt(move.qty_after)}</Text>
                </View>
              </View>
            ))}
          </ScrollView>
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
  chips: { flexDirection: "row", gap: 8, marginBottom: 14 },
  chip: { minHeight: 44, paddingHorizontal: 16, borderRadius: 999, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  label: { fontSize: 11, fontWeight: "800", marginBottom: 6, marginTop: 10 },
  input: { minHeight: 48, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, fontSize: 15 },
  primary: { minHeight: 50, borderRadius: 12, marginTop: 16, flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center" },
  moveRow: { flexDirection: "row", gap: 10, paddingVertical: 10, borderBottomWidth: 1, alignItems: "center" },
});
