import { Platform, Share } from "react-native";

import { supabase } from "@/src/utils/supabase";

const PAGE = 1000;
type Row = Record<string, any>;

async function fetchAll(table: string, tenantId: string, columns: string, order: string, onlyActive: boolean): Promise<Row[]> {
  const out: Row[] = [];
  for (let page = 0; page < 200; page += 1) {
    let query = supabase.from(table).select(columns).eq("tenant_id", tenantId);
    if (onlyActive) query = query.eq("deleted", false);
    // L'ordinamento comprende sempre una colonna unica: senza, tra una pagina e l'altra una riga potrebbe mancare o ripetersi.
    for (const column of order.split(",")) query = query.order(column.trim(), { ascending: true });
    const { data, error } = await query.range(page * PAGE, page * PAGE + PAGE - 1);
    if (error) throw new Error(String(error.message ?? "Errore di lettura"));
    const rows = (data ?? []) as Row[];
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

export type ExportData = {
  esportato_il: string;
  laboratorio: string;
  ricette: Row[];
  lotti: Row[];
  magazzino: Row[];
  resi: Row[];
  note: Row[];
  rinfreschi: Row[];
  registri_haccp: Row[];
  movimenti_magazzino: Row[];
  elementi_eliminati: Row[];
  membri: Row[];
  impostazioni: Row;
};

/** Raccoglie tutti i dati del laboratorio, compresi i registri HACCP completi (originali e rettifiche). */
export async function exportAllData(tenantId: string, labName: string): Promise<ExportData> {
  const items = await fetchAll("lab_items", tenantId, "kind, id, data, deleted, pos", "pos, kind, id", false);
  const live = items.filter((row) => !row.deleted);
  const pick = (kind: string) => live.filter((row) => row.kind === kind).map((row) => ({ ...row.data, id: row.id }));
  const records = await fetchAll("haccp_records", tenantId, "id, seq, kind, client_ref, payload, recorded_at, received_at, declared_operator, account_name, account_user_id, supersedes_id, reason, prev_hash, hash, hash_version", "seq", false);
  const movements = await fetchAll("stock_movements", tenantId, "id, stock_id, kind, delta, qty_after, reason, product, lot, expiry, batch_id, ingredient, operator, account_user_id, client_ref, created_at", "created_at, id", false);
  const members = await fetchAll("members", tenantId, "user_id, display_name, role, created_at", "created_at, user_id", false);
  const tenant = await supabase.from("tenants").select("name, settings").eq("id", tenantId).maybeSingle();
  if (tenant.error) throw new Error(String(tenant.error.message ?? "Errore di lettura"));
  return {
    esportato_il: new Date().toISOString(),
    laboratorio: labName,
    ricette: pick("recipe"),
    lotti: pick("batch"),
    magazzino: pick("stock"),
    resi: pick("return"),
    note: pick("note"),
    rinfreschi: pick("feeding"),
    registri_haccp: records,
    movimenti_magazzino: movements,
    elementi_eliminati: items.filter((row) => row.deleted).map((row) => ({ tipo: row.kind, id: row.id, ...row.data })),
    membri: members,
    impostazioni: (tenant.data as Row | null)?.settings ?? {},
  };
}

const csvCell = (value: unknown): string => {
  const text = value === null || value === undefined ? "" : String(value);
  return /[;"\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** CSV dei registri di temperatura (separatore «;» e decimali con la virgola, per Excel in italiano). */
export function haccpCsv(records: Row[]): string {
  const seqById = new Map<string, number>(records.map((row) => [String(row.id), Number(row.seq)]));
  const header = ["n_registro", "controllo_il", "controllo_il_iso_utc", "area", "temperatura_c", "min_c", "max_c", "operatore_dichiarato", "account", "registrato_il_iso_utc", "rettifica_del_n", "motivo_rettifica", "impronta"];
  const lines = records
    .filter((row) => row.kind === "temperatura")
    .map((row) => {
      const recorded = new Date(row.recorded_at);
      const num = (value: unknown) => String(value ?? "").replace(".", ",");
      return [
        row.seq,
        recorded.toLocaleString("it-IT"),
        recorded.toISOString(),
        row.payload?.area,
        num(row.payload?.value),
        num(row.payload?.min),
        num(row.payload?.max),
        row.declared_operator,
        row.account_name,
        new Date(row.received_at).toISOString(),
        row.supersedes_id ? seqById.get(String(row.supersedes_id)) ?? "" : "",
        row.reason ?? "",
        row.hash,
      ].map(csvCell).join(";");
    });
  return `\uFEFF${[header.join(";"), ...lines].join("\r\n")}\r\n`;
}

/** Scarica il file sul web; su telefono e tablet apre la condivisione con il testo. */
export async function saveTextFile(filename: string, content: string, mime: string): Promise<void> {
  if (Platform.OS === "web" && typeof document !== "undefined") {
    const url = URL.createObjectURL(new Blob([content], { type: `${mime};charset=utf-8` }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }
  await Share.share({ title: filename, message: content });
}
