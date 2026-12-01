/** Small transactional Firestore model for payment behaviour tests. */
export function paymentDb(initial = {}) {
  const docs = new Map(Object.entries(initial));
  let serial = Promise.resolve();
  let counter = 0;
  const snapshot = path => ({ id: path.split('/').at(-1), exists: docs.has(path), data: () => docs.get(path), ref: ref(path) });
  function write(path, data, merge) {
    const next = merge ? { ...docs.get(path) } : {};
    for (const [key, value] of Object.entries(data)) {
      next[key] = value?.testIncrement !== undefined ? (next[key] || 0) + value.testIncrement : value;
    }
    docs.set(path, next);
  }
  function query(path, filters = [], cap = Infinity) {
    return {
      doc: (id = `generated-${++counter}`) => ref(`${path}/${id}`),
      where: (field, op, value) => query(path, [...filters, [field, op, value]], cap),
      limit: value => query(path, filters, value), orderBy() { return this; },
      async get() {
        const found = [...docs.entries()].filter(([key, data]) => key.startsWith(`${path}/`) &&
          key.split('/').length === path.split('/').length + 1 && filters.every(([field, op, value]) =>
          op === '==' ? data[field] === value : op === 'in' ? value.includes(data[field]) : false))
          .slice(0, cap).map(([key]) => snapshot(key));
        return { docs: found, empty: found.length === 0 };
      }
    };
  }
  function ref(path) {
    return { path, id: path.split('/').at(-1), get: async () => snapshot(path),
      set: async (data, options) => write(path, data, options?.merge), update: async data => write(path, data, true),
      collection: name => query(`${path}/${name}`) };
  }
  const db = {
    docs, collection: name => query(name), getAll: async (...refs) => refs.map(item => snapshot(item.path)),
    runTransaction(callback) {
      const run = serial.then(async () => {
        const writes = [];
        const result = await callback({ get: async document => snapshot(document.path),
          getAll: (...documents) => Promise.all(documents.map(document => snapshot(document.path))),
          set: (document, data, options) => writes.push(() => write(document.path, data, options?.merge)),
          update: (document, data) => writes.push(() => write(document.path, data, true)),
          delete: document => writes.push(() => docs.delete(document.path)) });
        writes.forEach(fn => fn());
        return result;
      });
      serial = run.catch(() => {});
      return run;
    }
  };
  return db;
}
