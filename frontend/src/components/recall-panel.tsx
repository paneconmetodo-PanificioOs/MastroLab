import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { Card, SectionTitle, StatusPill } from "@/src/components/mastrolab-ui";
import type { AppState, StockItem } from "@/src/mastrolab-data";
import { useTheme } from "@/src/theme";
import { useLab } from "@/src/utils/lab";
import { printHtml } from "@/src/utils/print-html";
import {
  hazardLabels, newRecallId, recallImpact, recallPrintHtml, recallStatus, renderRecallText,
  type Recall, type RecallDraft, type RecallHazard,
} from "@/src/utils/recall";
import { shareText } from "@/src/utils/share-text";
import { recordMovement } from "@/src/utils/stock";
import { fetchRecalls, recordRecallEvent } from "@/src/utils/sync";

const fmt = (value: number) => value.toLocaleString("it-IT", { maximumFractionDigits: 3 });
const day = (iso: string) => (iso ? new Date(iso).toLocaleDateString("it-IT") : "");
const hazards = Object.keys(hazardLabels) as RecallHazard[];
const emptyDraft = (): RecallDraft => ({ hazard: "microbiologico", reason: "", source: "", distribution: "", actions: "" });

function Btn({ label, onPress, kind = "primary", busy, testID }: { label: string; onPress: () => void; kind?: "primary" | "outline" | "danger"; busy?: boolean; testID?: string }) {
  const { colors } = useTheme();
  const bg = kind === "primary" ? colors.brand : kind === "danger" ? colors.error : "transparent";
  const fg = kind === "outline" ? colors.onSurface : colors.onAction;
  return (
    <Pressable testID={testID} disabled={busy} onPress={onPress} style={[styles.btn, { backgroundColor: bg, borderColor: kind === "outline" ? colors.borderStrong : bg, opacity: busy ? 0.6 : 1 }]}>
      {busy ? <ActivityIndicator color={fg} /> : <Text style={{ color: fg, fontWeight: "900", fontSize: 13 }}>{label}</Text>}
    </Pressable>
  );
}

function Field({ label, value, onChangeText, multiline, placeholder, testID }: { label: string; value: string; onChangeText: (value: string) => void; multiline?: boolean; placeholder?: string; testID?: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ marginBottom: 10 }}>
      <Text style={{ color: colors.muted, fontSize: 11, fontWeight: "800", marginBottom: 4 }}>{label}</Text>
      <TextInput
        testID={testID}
        value={value}
        onChangeText={onChangeText}
        multiline={multiline}
        placeholder={placeholder}
        placeholderTextColor={colors.placeholder}
        textAlignVertical={multiline ? "top" : "center"}
        style={[styles.input, multiline ? { minHeight: 76, paddingTop: 10 } : null, { backgroundColor: colors.surfaceTertiary, color: colors.onSurface, borderColor: colors.border }]}
      />
    </View>
  );
}

function ImpactView({ impact }: { impact: ReturnType<typeof recallImpact> }) {
  const { colors } = useTheme();
  return (
    <View testID="recall-impact" style={[styles.box, { backgroundColor: colors.surfaceTertiary }]}>
      <Text style={{ color: colors.onSurface, fontWeight: "900", fontSize: 14 }}>{impact.name} · lotto {impact.lot || "senza numero"}</Text>
      <Text style={{ color: colors.muted, fontSize: 12, marginTop: 3 }}>
        Scadenza {impact.expiry || "-"} · {impact.supplier ? `Fornitore ${impact.supplier}` : "fornitore non indicato"}{impact.ddt ? ` · DDT ${impact.ddt}` : ""}
      </Text>
      <Text style={{ color: colors.onSurface, fontSize: 13, marginTop: 8 }}>
        Giacenza residua: <Text style={{ fontWeight: "900" }}>{fmt(impact.qtyRemaining)} {impact.unit}</Text>
        {impact.qtyReceived !== undefined ? ` su ${fmt(impact.qtyReceived)} ricevuti` : ""}
      </Text>
      <Text style={{ color: colors.onSurface, fontSize: 13, marginTop: 8, fontWeight: "900" }}>Impasti con questo lotto: {impact.batches.length}</Text>
      {impact.batches.map((hit) => <Text key={hit.batchId} style={{ color: colors.muted, fontSize: 12 }}>· {hit.product}, {day(hit.at)}, {fmt(hit.kg)} kg{hit.produced ? ` → ${hit.produced}` : ""}</Text>)}
      <Text style={{ color: colors.onSurface, fontSize: 13, marginTop: 8, fontWeight: "900" }}>Rinfreschi con questo lotto: {impact.feedings.length}</Text>
      {impact.feedings.map((hit) => <Text key={hit.feedingId} style={{ color: colors.muted, fontSize: 12 }}>· {hit.starter}, {day(hit.at)}, {fmt(hit.kg)} kg</Text>)}
      {impact.untracked.length > 0 ? (
        <Text style={{ color: colors.warning, fontSize: 12, marginTop: 8, fontWeight: "800" }}>
          Attenzione: {impact.untracked.length} impasti dopo l&apos;arrivo del lotto non hanno scarico di magazzino ({impact.untracked.slice(0, 3).map((item) => item.product).join(", ")}{impact.untracked.length > 3 ? "…" : ""}). Controlla a mano se hanno usato questo lotto.
        </Text>
      ) : null}
    </View>
  );
}

function NewRecall({ state, operator, onDone, onCancel }: { state: AppState; operator: string; onDone: (recall: Recall) => void; onCancel: () => void }) {
  const { colors } = useTheme();
  const [query, setQuery] = useState("");
  const [item, setItem] = useState<StockItem | null>(null);
  const [draft, setDraft] = useState<RecallDraft>(emptyDraft());
  const [block, setBlock] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const options = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.stock.filter((entry) => !q || `${entry.name} ${entry.lot} ${entry.supplier ?? ""}`.toLowerCase().includes(q)).slice(0, 12);
  }, [state.stock, query]);
  const impact = useMemo(() => (item ? recallImpact(item, state.batches, state.feedings, state.stock) : null), [item, state.batches, state.feedings, state.stock]);

  const open = async () => {
    if (!item || !impact) return;
    if (draft.reason.trim().length < 5) return setError("Descrivi il motivo del richiamo (almeno poche parole).");
    setBusy(true);
    setError("");
    const recallId = newRecallId();
    const result = await recordRecallEvent(recallId, "apertura", { impact, ...draft }, draft.reason, operator);
    if (!result.ok) { setBusy(false); return setError(result.message); }
    let actions = draft.actions;
    if (block && impact.qtyRemaining > 0) {
      let failed = "";
      for (const row of impact.stockRows.filter((entry) => entry.qty > 0)) {
        const moved = await recordMovement(row.id, "scarico", -row.qty, `Richiamo ${recallId}: giacenza bloccata`, operator, `rcl-${recallId}-${row.id}`);
        if (!moved.ok) failed = moved.message;
      }
      actions = `${actions.trim() ? `${actions.trim()}. ` : ""}${failed ? "Giacenza residua da isolare a mano (scarico non riuscito)." : `Giacenza residua (${fmt(impact.qtyRemaining)} ${impact.unit}) tolta dal magazzino e isolata.`}`;
      if (failed) setError(`Richiamo registrato, ma lo scarico del lotto non è riuscito: ${failed}`);
    }
    setBusy(false);
    onDone({ id: recallId, openedAt: result.at, operator, impact, ...draft, actions });
  };

  return (
    <Card>
      <SectionTitle eyebrow="Nuovo richiamo" title={item ? "Dettagli del richiamo" : "Quale lotto va richiamato?"} />
      {!item ? (
        <View>
          <Field testID="recall-search" label="Cerca per nome, lotto o fornitore" value={query} onChangeText={setQuery} />
          {options.length === 0 ? <Text style={{ color: colors.muted, fontSize: 13 }}>Nessun lotto a magazzino corrisponde.</Text> : null}
          {options.map((entry) => (
            <Pressable key={entry.id} testID={`recall-pick-${entry.id}`} onPress={() => setItem(entry)} style={[styles.pick, { borderColor: colors.border }]}>
              <Text style={{ color: colors.onSurface, fontWeight: "900", fontSize: 14 }}>{entry.name}</Text>
              <Text style={{ color: colors.muted, fontSize: 12 }}>Lotto {entry.lot || "-"} · scad. {entry.expiry || "-"} · {fmt(entry.qty)} {entry.unit}{entry.supplier ? ` · ${entry.supplier}` : ""}</Text>
            </Pressable>
          ))}
          <View style={{ marginTop: 10 }}><Btn label="Annulla" kind="outline" onPress={onCancel} /></View>
        </View>
      ) : impact ? (
        <View>
          <ImpactView impact={impact} />
          <Text style={[styles.sub, { color: colors.muted }]}>MOTIVO</Text>
          <View style={styles.chips}>
            {hazards.map((key) => (
              <Pressable key={key} testID={`recall-hazard-${key}`} onPress={() => setDraft({ ...draft, hazard: key })} style={[styles.chip, { borderColor: draft.hazard === key ? colors.brand : colors.border, backgroundColor: draft.hazard === key ? colors.brand : "transparent" }]}>
                <Text style={{ color: draft.hazard === key ? colors.onAction : colors.onSurface, fontWeight: "800", fontSize: 12 }}>{hazardLabels[key]}</Text>
              </Pressable>
            ))}
          </View>
          <View style={{ height: 10 }} />
          <Field testID="recall-reason" label="Cosa è successo" value={draft.reason} onChangeText={(reason) => setDraft({ ...draft, reason })} multiline placeholder="Es. il fornitore segnala presenza di corpi estranei nel lotto" />
          <Field testID="recall-source" label="Chi ha segnalato / riferimento (avviso fornitore, RASFF, ASL…)" value={draft.source} onChangeText={(source) => setDraft({ ...draft, source })} />
          <Field testID="recall-distribution" label="Dove è andato il prodotto finito (vendita al banco, clienti, altri negozi)" value={draft.distribution} onChangeText={(distribution) => setDraft({ ...draft, distribution })} multiline />
          <Field testID="recall-actions" label="Azioni già fatte (avviso ai clienti, cartello in negozio, ritiro…)" value={draft.actions} onChangeText={(actions) => setDraft({ ...draft, actions })} multiline />
          {impact.qtyRemaining > 0 ? (
            <Pressable testID="recall-block" onPress={() => setBlock(!block)} style={[styles.row, { marginBottom: 10 }]}>
              <View style={[styles.check, { borderColor: colors.brand, backgroundColor: block ? colors.brand : "transparent" }]}>{block ? <Text style={{ color: colors.onAction, fontWeight: "900", fontSize: 12 }}>✓</Text> : null}</View>
              <Text style={{ color: colors.onSurface, fontSize: 13, flex: 1 }}>Togli dal magazzino la giacenza residua ({fmt(impact.qtyRemaining)} {impact.unit}) così non viene più usata</Text>
            </Pressable>
          ) : null}
          {error ? <Text testID="recall-error" style={{ color: colors.error, fontWeight: "800", fontSize: 12, marginBottom: 8 }}>{error}</Text> : null}
          <View style={styles.row}>
            <Btn testID="recall-open" label="Apri il richiamo" onPress={() => void open()} busy={busy} />
            <Btn label="Cambia lotto" kind="outline" onPress={() => { setItem(null); setError(""); }} />
          </View>
        </View>
      ) : null}
    </Card>
  );
}

function RecallDetail({ recall, operator, onBack, onChanged }: { recall: Recall; operator: string; onBack: () => void; onChanged: (recall: Recall) => void }) {
  const { colors } = useTheme();
  const lab = useLab();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const text = useMemo(() => renderRecallText(recall, lab.settings.recall), [recall, lab.settings.recall]);
  const status = recallStatus(recall);
  const missing = !lab.settings.recall.businessName.trim() || !lab.settings.recall.aslName.trim();

  const send = async () => {
    try { const how = await shareText(text); setMessage({ text: how === "copied" ? "Testo copiato: incollalo nella PEC all'ASL." : "Testo pronto da inviare.", error: false }); } catch (error) { setMessage({ text: error instanceof Error ? error.message : "Condivisione non riuscita.", error: true }); }
  };
  const print = async () => {
    try { await printHtml(recallPrintHtml(recall, text)); } catch (error) { setMessage({ text: error instanceof Error ? error.message : "Stampa non riuscita.", error: true }); }
  };
  const record = async (event: "comunicazione_asl" | "chiusura") => {
    if (event === "chiusura" && note.trim().length < 3) return setMessage({ text: "Scrivi come si è concluso il richiamo.", error: true });
    setBusy(true);
    const result = await recordRecallEvent(recall.id, event, {}, note, operator);
    setBusy(false);
    if (!result.ok) return setMessage({ text: result.message, error: true });
    setNote("");
    setMessage({ text: event === "chiusura" ? "Richiamo chiuso e registrato." : "Comunicazione all'ASL registrata.", error: false });
    onChanged(event === "chiusura" ? { ...recall, closedAt: result.at, closeNote: note.trim() } : { ...recall, communicatedAt: result.at, communicatedNote: note.trim() });
  };

  return (
    <Card>
      <SectionTitle eyebrow={`Richiamo ${recall.id}`} title={recall.impact.name} />
      <View style={[styles.row, { marginBottom: 8 }]}>
        <StatusPill label={status === "chiuso" ? "Chiuso" : status === "comunicato" ? "Comunicato all'ASL" : "Aperto"} tone={status === "chiuso" ? "success" : status === "comunicato" ? "info" : "error"} />
        <Text style={{ color: colors.muted, fontSize: 12 }}>Aperto il {day(recall.openedAt)}{recall.operator ? ` da ${recall.operator}` : ""}</Text>
      </View>
      <ImpactView impact={recall.impact} />
      <Text style={{ color: colors.onSurface, fontSize: 13, marginTop: 10 }}><Text style={{ fontWeight: "900" }}>{hazardLabels[recall.hazard]}.</Text> {recall.reason}</Text>
      {recall.communicatedAt ? <Text style={{ color: colors.muted, fontSize: 12, marginTop: 6 }}>Comunicato all&apos;ASL il {day(recall.communicatedAt)}{recall.communicatedNote ? ` (${recall.communicatedNote})` : ""}</Text> : null}
      {recall.closedAt ? <Text style={{ color: colors.muted, fontSize: 12, marginTop: 4 }}>Chiuso il {day(recall.closedAt)}{recall.closeNote ? `: ${recall.closeNote}` : ""}</Text> : null}

      <Text style={[styles.sub, { color: colors.muted }]}>COMUNICAZIONE ALL&apos;ASL</Text>
      {missing ? <Text style={{ color: colors.warning, fontSize: 12, fontWeight: "800", marginBottom: 6 }}>Completa ragione sociale e ASL in Impostazioni → Dati per la comunicazione di richiamo: i campi mancanti restano «[da completare]».</Text> : null}
      <View testID="recall-text" style={[styles.box, { backgroundColor: colors.surfaceTertiary }]}><Text selectable style={{ color: colors.onSurface, fontSize: 12, lineHeight: 18 }}>{text}</Text></View>
      <Text style={{ color: colors.muted, fontSize: 11, marginTop: 6, lineHeight: 16 }}>Modello generico: non sostituisce il modulo ufficiale della tua ASL o Regione. Controllalo prima dell&apos;invio.</Text>
      <View style={[styles.row, { marginTop: 10 }]}>
        <Btn testID="recall-share" label="Copia / condividi testo" onPress={() => void send()} />
        <Btn testID="recall-print" label="Stampa o salva PDF" kind="outline" onPress={() => void print()} />
      </View>

      {status !== "chiuso" ? (
        <View>
          <Text style={[styles.sub, { color: colors.muted }]}>REGISTRA L&apos;ESITO</Text>
          <Field testID="recall-note" label="Nota (es. protocollo/PEC inviata il…, oppure esito finale)" value={note} onChangeText={setNote} />
          <View style={styles.row}>
            {status === "aperto" ? <Btn testID="recall-communicated" label="Segna come comunicato all'ASL" kind="outline" onPress={() => void record("comunicazione_asl")} busy={busy} /> : null}
            <Btn testID="recall-close" label="Chiudi il richiamo" onPress={() => void record("chiusura")} busy={busy} />
          </View>
        </View>
      ) : null}
      {message ? <Text testID="recall-message" style={{ marginTop: 10, fontSize: 12, fontWeight: "800", color: message.error ? colors.error : colors.success }}>{message.text}</Text> : null}
      <View style={{ marginTop: 12 }}><Btn label="Torna all'elenco" kind="outline" onPress={onBack} /></View>
    </Card>
  );
}

export function RecallPanel({ state, operator }: { state: AppState; operator: string }) {
  const { colors } = useTheme();
  const [recalls, setRecalls] = useState<Recall[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [mode, setMode] = useState<"list" | "new">("list");
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError("");
    try { setRecalls(await fetchRecalls()); } catch { setLoadError("Non riesco a leggere i richiami: serve la connessione."); setRecalls((current) => current ?? []); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const selected = recalls?.find((item) => item.id === openId) ?? null;
  const replace = (next: Recall) => setRecalls((current) => [next, ...(current ?? []).filter((item) => item.id !== next.id)].sort((a, b) => b.openedAt.localeCompare(a.openedAt)));

  if (mode === "new") return <NewRecall state={state} operator={operator} onCancel={() => setMode("list")} onDone={(recall) => { replace(recall); setOpenId(recall.id); setMode("list"); }} />;
  if (selected) return <RecallDetail recall={selected} operator={operator} onBack={() => setOpenId(null)} onChanged={replace} />;

  return (
    <Card>
      <SectionTitle testID="recall-new" eyebrow="Richiami e ritiri" title="Richiami di prodotto" action="+ Nuovo richiamo" onAction={() => setMode("new")} />
      <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 18, marginBottom: 12 }}>
        Scegli il lotto di una materia prima: trovi subito impasti e rinfreschi che l&apos;hanno usato, blocchi la giacenza e prepari la comunicazione all&apos;ASL. Ogni richiamo resta nel registro non modificabile.
      </Text>
      {recalls === null ? <ActivityIndicator color={colors.brand} /> : null}
      {loadError ? <Text style={{ color: colors.error, fontSize: 12, fontWeight: "800", marginBottom: 8 }}>{loadError}</Text> : null}
      {recalls && recalls.length === 0 && !loadError ? <Text testID="recall-empty" style={{ color: colors.muted, fontSize: 13 }}>Nessun richiamo registrato.</Text> : null}
      {(recalls ?? []).map((item) => {
        const status = recallStatus(item);
        return (
          <Pressable key={item.id} testID={`recall-item-${item.id}`} onPress={() => setOpenId(item.id)} style={[styles.pick, { borderColor: colors.border }]}>
            <View style={styles.row}>
              <Text style={{ color: colors.onSurface, fontWeight: "900", fontSize: 14, flexShrink: 1 }}>{item.impact.name} · lotto {item.impact.lot || "-"}</Text>
              <StatusPill label={status === "chiuso" ? "Chiuso" : status === "comunicato" ? "Comunicato" : "Aperto"} tone={status === "chiuso" ? "success" : status === "comunicato" ? "info" : "error"} />
            </View>
            <Text style={{ color: colors.muted, fontSize: 12 }}>{day(item.openedAt)} · {hazardLabels[item.hazard]} · {item.impact.batches.length} impasti, {item.impact.feedings.length} rinfreschi</Text>
          </Pressable>
        );
      })}
      <View style={{ marginTop: 10 }}><Btn label="Aggiorna" kind="outline" onPress={() => void load()} /></View>
    </Card>
  );
}

const styles = StyleSheet.create({
  btn: { minHeight: 46, borderRadius: 11, borderWidth: 1, paddingHorizontal: 14, alignItems: "center", justifyContent: "center", alignSelf: "flex-start" },
  input: { minHeight: 46, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, fontSize: 14 },
  box: { borderRadius: 12, padding: 12, marginTop: 6 },
  pick: { borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 8, gap: 4 },
  sub: { fontSize: 11, fontWeight: "900", letterSpacing: 1, marginTop: 16, marginBottom: 6 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { minHeight: 36, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  check: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, alignItems: "center", justifyContent: "center" },
});
