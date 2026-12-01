const store = new Map();
const control = { failWrites: false };
exports.storage = {
  getItem: async (k, d) => (store.has(k) ? JSON.parse(store.get(k)) : d),
  setItem: async (k, v) => { if (control.failWrites) return false; store.set(k, JSON.stringify(v)); return true; },
};
exports.__store = store;
exports.__control = control;
