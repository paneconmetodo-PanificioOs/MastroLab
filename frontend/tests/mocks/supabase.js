const cfg = { rpc: async () => ({ data: null, error: null }), tables: {} };
function builder(kind, name, args) {
  const calls = [];
  const proxy = new Proxy({}, {
    get(_, prop) {
      if (prop === "then") return (res, rej) => Promise.resolve(kind === "rpc" ? cfg.rpc(name, args) : (cfg.tables[name] ? cfg.tables[name](calls) : { data: [], error: null })).then(res, rej);
      return (...a) => { calls.push([prop, a]); return proxy; };
    },
  });
  return proxy;
}
exports.supabase = { from: (t) => builder("from", t), rpc: (n, a) => builder("rpc", n, a) };
exports.__cfg = cfg;
