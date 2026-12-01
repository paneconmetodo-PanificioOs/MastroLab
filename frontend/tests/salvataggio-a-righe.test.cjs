const assert = require("assert");
const { __cfg } = require(__dirname + "/mocks/supabase.js");
const { __store, __control } = require(__dirname + "/mocks/storage.js");
const data = require(__dirname + "/.build/src/mastrolab-data.js");
let sync = require(__dirname + "/.build/src/utils/sync.js");
let pass = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); pass++; console.log("  ok  ", name); } catch (e) { fail++; console.log("  FAIL", name, "\n       ", e.message.split("\n")[0]); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- finto server Supabase in memoria
let clock = 0, posCounter = 0, rows = [], rpcLog = [], upserts = [], failWith = null, offline = false, consumeCalls = [], slowRpc = false;
const tick = () => new Date(Date.UTC(2026, 10, 29, 10, 0, 0) + ++clock * 1000).toISOString();
const reset = () => { __store.clear(); clock = 0; posCounter = 0; rows = []; rpcLog = []; upserts = []; failWith = null; offline = false; consumeCalls = []; slowRpc = false; };
__cfg.tables.app_state = () => ({ data: null, error: null });
__cfg.tables.haccp_records = () => ({ data: [], error: null });
__cfg.tables.lab_items = (calls) => {
  if (offline) return { data: null, error: { message: "Failed to fetch" } };
  const up = calls.find((c) => c[0] === "upsert");
  if (up) {
    if (failWith && failWith(up[1][0])) return { data: null, error: { code: "42501", message: "new row violates row-level security policy" } };
    const r = up[1][0]; const ex = rows.find((x) => x.kind === r.kind && x.id === r.id);
    upserts.push(r);
    const copy = JSON.parse(JSON.stringify(r.data));
    if (ex) { ex.data = copy; ex.deleted = r.deleted; ex.updated_at = tick(); } else rows.push({ ...r, data: copy, pos: ++posCounter, updated_at: tick() });
    return { data: null, error: null };
  }
  let out = rows.slice();
  for (const [m, a] of calls) { if (m === "eq" && a[0] === "deleted") out = out.filter((x) => x.deleted === a[1]); if (m === "gt") out = out.filter((x) => x.updated_at > a[1]); }
  out.sort((a, b) => (a.updated_at < b.updated_at ? -1 : 1));
  const range = calls.find((c) => c[0] === "range"); if (range) out = out.slice(range[1][0], range[1][1] + 1);
  return { data: JSON.parse(JSON.stringify(out.map(({ tenant_id, ...x }) => x))), error: null };
};
__cfg.rpc = async (name, args) => {
  if (offline) return { data: null, error: { message: "Failed to fetch" } };
  if (name === "adjust_stock") { rpcLog.push(args); const r = rows.find((x) => x.kind === "stock" && x.id === args.p_id); r.data = { ...r.data, qty: Math.max(0, Math.round((r.data.qty + args.p_delta) * 10) / 10) }; r.updated_at = tick(); return { data: r.data.qty, error: null }; }
  if (name === "consume_for_batch") { if (slowRpc) await new Promise((res) => setTimeout(res, 200)); consumeCalls.push(args); return { data: { already: false }, error: null }; }
  return { data: "uuid", error: null };
};
const recipe = (id, name) => ({ id, name, category: "x", yield: "", hydration: 0, loss: 0, method: "", accent: "brand", ingredients: [] });
const boot = async () => { sync.setSyncTenant("T"); return sync.loadInitialState(data.emptyState()); };
const boot2 = async (id) => { sync.setSyncTenant(id); return sync.loadInitialState(data.emptyState()); };
const stockItem = (id, qty) => ({ id, name: "Farina", qty, unit: "kg", min: 1, lot: "L" + id, expiry: "01/01/2027" });

(async () => {
  console.log("Salvataggio a righe");
  await t("laboratorio vuoto: stato vuoto e «tutto salvato»", async () => {
    reset(); const s = await boot(); assert.strictEqual(s.recipes.length, 0); assert.strictEqual(sync.getSyncStatus(), "online");
  });
  await t("una nuova ricetta salva una sola riga e sopravvive al riavvio", async () => {
    reset(); let s = await boot(); s = { ...s, recipes: [recipe("r1", "Pane")] }; sync.enqueueSave(s); await wait(200);
    assert.strictEqual(upserts.length, 1); assert.strictEqual(rows[0].kind, "recipe");
    const again = await boot(); assert.strictEqual(again.recipes[0].name, "Pane");
  });
  await t("modificare un lotto manda solo quella riga, non il resto", async () => {
    reset(); let s = await boot();
    s = { ...s, batches: [{ id: "b1", product: "A", stage: "Da Impastare" }, { id: "b2", product: "B", stage: "Da Impastare" }] }; sync.enqueueSave(s); await wait(200);
    upserts.length = 0;
    s = { ...s, batches: s.batches.map((b) => (b.id === "b2" ? { ...b, stage: "In Puntata" } : b)) }; sync.enqueueSave(s); await wait(200);
    assert.strictEqual(upserts.length, 1); assert.strictEqual(upserts[0].id, "b2");
  });
  await t("giacenza: una differenza di sola quantità è un valore locale e NON si invia (la cambia solo il database)", async () => {
    reset(); let s = await boot(); s = { ...s, stock: [stockItem("s1", 10)] }; sync.enqueueSave(s); await wait(200); upserts.length = 0; rpcLog.length = 0;
    s = { ...s, stock: [stockItem("s1", 7)] }; sync.enqueueSave(s); await wait(200);
    assert.strictEqual(upserts.length, 0); assert.strictEqual(rpcLog.length, 0);
  });
  const withBatch = async (id) => {
    let s = await boot(); s = { ...s, batches: [{ id, product: "Pane", stage: "Da Impastare" }] }; sync.enqueueSave(s); await wait(250); return s;
  };
  await t("scarico per lotto: parte una sola richiesta al database, con articolo e quantità, e si può ripetere", async () => {
    reset(); await withBatch("b1"); consumeCalls.length = 0;
    const lines = [{ ingredient: "Farina", product: "Farina tipo 0", kg: 10 }];
    sync.requestConsumption("b1", lines, "Mario"); sync.requestConsumption("b1", lines, "Mario"); await wait(300);
    assert.strictEqual(consumeCalls.length, 1); assert.strictEqual(consumeCalls[0].p_batch_id, "b1"); assert.strictEqual(consumeCalls[0].p_lines[0].kg, 10); assert.strictEqual(consumeCalls[0].p_operator, "Mario");
  });
  await t("scarico senza rete: resta in coda e parte al riavvio (una volta sola)", async () => {
    reset(); await withBatch("b9"); consumeCalls.length = 0; offline = true;
    sync.requestConsumption("b9", [{ ingredient: "Farina", product: "Farina tipo 0", kg: 5 }], "Mario"); await wait(200);
    assert.strictEqual(consumeCalls.length, 0); offline = false;
    await boot(); await wait(400); assert.strictEqual(consumeCalls.length, 1);
  });
  await t("cambio di laboratorio durante un invio: la coda del nuovo laboratorio non perde operazioni", async () => {
    reset(); await withBatch("bA"); consumeCalls.length = 0; slowRpc = true;
    sync.requestConsumption("bA", [{ ingredient: "Farina", product: "Farina tipo 0", kg: 1 }], "Mario"); await wait(50);
    let s2 = await boot2("T2");
    s2 = { ...s2, batches: [...s2.batches, { id: "bB", product: "Pane", stage: "Da Impastare" }] }; sync.enqueueSave(s2);
    sync.requestConsumption("bB", [{ ingredient: "Farina", product: "Farina tipo 0", kg: 2 }], "Luca");
    slowRpc = false; await wait(900);
    assert.ok(consumeCalls.some((c) => c.p_batch_id === "bB"), "l'operazione del nuovo laboratorio deve partire");
  });
  await t("eliminazione: riga marcata eliminata, e un altro dispositivo la vede sparire", async () => {
    reset(); let s = await boot(); s = { ...s, notes: [{ id: "n1", text: "a" }] }; sync.enqueueSave(s); await wait(200);
    s = { ...s, notes: [] }; sync.enqueueSave(s); await wait(200);
    assert.strictEqual(rows[0].deleted, true);
    const other = await boot(); assert.strictEqual(other.notes.length, 0);
  });
  await t("aggiornamento da un altro dispositivo: ordine corretto (lotti in coda, note in testa)", async () => {
    reset(); let s = await boot();
    s = { ...s, batches: [{ id: "b1", product: "A" }], notes: [{ id: "n1", text: "prima" }] }; sync.enqueueSave(s); await wait(200);
    rows.push({ kind: "batch", id: "b2", data: { id: "b2", product: "B" }, deleted: false, pos: ++posCounter, updated_at: tick() });
    rows.push({ kind: "note", id: "n2", data: { id: "n2", text: "dopo" }, deleted: false, pos: ++posCounter, updated_at: tick() });
    const next = await sync.pollRemote(s);
    assert.deepStrictEqual(next.batches.map((b) => b.id), ["b1", "b2"]); assert.deepStrictEqual(next.notes.map((n) => n.id), ["n2", "n1"]);
  });
  console.log("Scarico di produzione e coda");
  await t("lo scarico di un lotto non ancora sul server aspetta il lotto, poi parte", async () => {
    reset(); let s = await boot(); consumeCalls.length = 0;
    sync.requestConsumption("b-nuovo", [{ ingredient: "Farina", product: "Farina tipo 0", kg: 1 }], "Mario"); await wait(300);
    assert.strictEqual(consumeCalls.length, 0, "non deve partire prima che il lotto esista sul server");
    s = { ...s, batches: [{ id: "b-nuovo", product: "Pane", stage: "In Puntata" }] }; sync.enqueueSave(s); await wait(400);
    assert.strictEqual(rows.some((r) => r.kind === "batch" && r.id === "b-nuovo"), true); assert.strictEqual(consumeCalls.length, 1);
  });
  await t("una variazione di giacenza già in coda (versioni precedenti) non si perde se si modifica il nome dell'articolo", async () => {
    reset(); let s = await boot(); s = { ...s, stock: [stockItem("s1", 10)] }; sync.enqueueSave(s); await wait(200); rpcLog.length = 0; upserts.length = 0;
    offline = true; __store.set("panificio_pending_ops_T", JSON.stringify([{ op: "adjust", id: "s1", delta: -2 }]));
    sync.setSyncTenant("T"); s = await sync.loadInitialState(data.emptyState());
    s = { ...s, stock: s.stock.map((x) => ({ ...x, name: "Farina rinominata" })) }; sync.enqueueSave(s); await wait(100);
    offline = false; sync.setSyncTenant("T"); await sync.loadInitialState(data.emptyState()); await wait(300);
    assert.deepStrictEqual(rpcLog.map((r) => r.p_delta), [-2], "la variazione deve partire");
  });
  await t("scrittura sul dispositivo fallita: l'app lo segnala e smette di segnalarlo quando torna a funzionare", async () => {
    reset(); let s = await boot(); __control.failWrites = true;
    s = { ...s, notes: [{ id: "n1", text: "a" }] }; sync.enqueueSave(s); await wait(150);
    assert.strictEqual(sync.getLocalSaveError(), true);
    __control.failWrites = false; s = { ...s, notes: [{ id: "n1", text: "b" }] }; sync.enqueueSave(s); await wait(150);
    assert.strictEqual(sync.getLocalSaveError(), false);
  });
  console.log("Permessi e errori");
  await t("il server rifiuta la modifica di una ricetta: non si perde, compare tra i dati non salvati", async () => {
    reset(); let s = await boot(); failWith = (r) => r.kind === "recipe";
    s = { ...s, recipes: [recipe("r1", "Pane")] }; sync.enqueueSave(s); await wait(300);
    assert.strictEqual(sync.getSyncIssues().length, 1); assert.strictEqual(sync.getSyncStatus(), "error");
    assert.ok(sync.getSyncIssues()[0].summary.includes("Pane"));
    failWith = null; sync.retryIssues(); await wait(300);
    assert.strictEqual(sync.getSyncIssues().length, 0); assert.strictEqual(rows.length, 1); assert.strictEqual(sync.getSyncStatus(), "online");
  });
  await t("senza rete la modifica resta in coda sul dispositivo e parte al riavvio", async () => {
    reset(); let s = await boot(); offline = true;
    s = { ...s, notes: [{ id: "n1", text: "offline" }] }; sync.enqueueSave(s); await wait(200);
    assert.strictEqual(sync.getSyncStatus(), "offline"); assert.strictEqual(rows.length, 0);
    offline = false; const restarted = await boot(); await wait(300);
    assert.strictEqual(rows.length, 1); assert.strictEqual(restarted.notes[0].text, "offline");
  });
  console.log(`\n${pass} superati, ${fail} falliti`);
  process.exit(fail ? 1 : 0);
})();
