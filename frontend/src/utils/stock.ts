import { supabase } from "@/src/utils/supabase";

export type MovementKind = "carico" | "scarico" | "inventario" | "rettifica" | "produzione";
export type Movement = { id: string; kind: MovementKind; delta: number; qty_after: number; reason: string | null; operator: string; created_at: string; batch_id: string | null; ingredient: string | null };
export type StockResult = { ok: true; qty: number; duplicate: boolean; unchanged: boolean } | { ok: false; message: string; retryable: boolean };

const newRef = () => `m-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

async function call(name: string, args: Record<string, unknown>): Promise<StockResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const { data, error } = await supabase.rpc(name, args).abortSignal(controller.signal);
    if (error) return { ok: false, retryable: false, message: String(error.message ?? "Operazione non riuscita").replace(/capoturno/gi, "responsabile") };
    const row = (data ?? {}) as Record<string, any>;
    return { ok: true, qty: Number(row.qty), duplicate: Boolean(row.duplicate), unchanged: Boolean(row.unchanged) };
  } catch {
    return { ok: false, retryable: true, message: "Connessione assente o risposta non arrivata. Se il movimento era già arrivato non verrà registrato due volte: premi di nuovo Registra." };
  } finally {
    clearTimeout(timer);
  }
}

/** Carico (quantità positiva), scarico (negativa, con causale) o rettifica (solo amministratore e capoturno, con causale). */
export function recordMovement(stockId: string, kind: "carico" | "scarico" | "rettifica", delta: number, reason: string, operator: string, clientRef: string = newRef()): Promise<StockResult> {
  return call("record_stock_movement", { p_stock_id: stockId, p_kind: kind, p_delta: delta, p_reason: reason, p_operator: operator, p_client_ref: clientRef });
}

/** Inventario: si indica la quantità contata, il registro segna la differenza (solo amministratore e capoturno). */
export function recordInventory(stockId: string, counted: number, reason: string, operator: string, clientRef: string = newRef()): Promise<StockResult> {
  return call("record_inventory", { p_stock_id: stockId, p_counted: counted, p_reason: reason, p_operator: operator, p_client_ref: clientRef });
}

export async function fetchMovements(stockId: string, limit = 20): Promise<Movement[]> {
  const { data, error } = await supabase
    .from("stock_movements")
    .select("id, kind, delta, qty_after, reason, operator, created_at, batch_id, ingredient")
    .eq("stock_id", stockId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(String(error.message ?? "Errore di lettura"));
  return (data ?? []) as Movement[];
}

export type ExpiryState = "expired" | "soon" | "ok" | "unknown";

/** Scadenza gg/mm/aaaa: scaduta, in scadenza entro `soonDays` giorni, regolare o non leggibile. */
export function expiryState(expiry: string, now: number = Date.now(), soonDays = 7): ExpiryState {
  const match = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/.exec(expiry ?? "");
  if (!match) return "unknown";
  const date = new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1]), 23, 59, 59).getTime();
  if (!Number.isFinite(date)) return "unknown";
  if (date < now) return "expired";
  return date - now <= soonDays * 86400000 ? "soon" : "ok";
}
