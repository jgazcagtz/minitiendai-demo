// Small in-memory Firestore model for server-module tests that need the
// shapes production code actually sees:
//   - timestamp fields come back as Timestamp objects (tests/helpers/firestore-timestamp.js)
//   - transaction writes commit together, only after the callback succeeds
//   - documents carry `id` and `ref` like real snapshots
//   - `update` on a missing document fails, like the real SDK
//   - results are ordered like Firestore: by the orderBy field, otherwise by
//     document id — so a query without an ordering returns the same
//     "arbitrary" subset a store's randomly generated ids produce in production
// Supports the query surface the premium modules use: `doc`, `where` with
// == >= <= > < in, `orderBy`, `startAfter`, `limit`, `select`, `get`, `add`,
// `getAll`, `runTransaction`.
import { toFirestoreShape } from './firestore-timestamp.js';

// Dates and Timestamps compare by instant, like Firestore; the Timestamp
// class's own valueOf is a padded STRING and must never be used for ordering.
function instantOf(value) {
    if (value instanceof Date) return value.getTime();
    if (value && typeof value.toMillis === 'function') return value.toMillis();
    return null;
}

/** -1 | 0 | 1 when comparable, null when the two values cannot be ordered. */
function compare(actual, expected) {
    const left = instantOf(actual);
    const right = instantOf(expected);
    if (left !== null && right !== null) return left === right ? 0 : left < right ? -1 : 1;
    if (typeof actual === 'number' && typeof expected === 'number') return actual - expected;
    if (typeof actual === 'string' && typeof expected === 'string') return actual < expected ? -1 : actual > expected ? 1 : 0;
    return null;
}

function sameValue(actual, expected) {
    if (actual === expected) return true;
    return compare(actual, expected) === 0 && instantOf(actual) !== null;
}

export function mockFirestore(initial = {}) {
    const docs = new Map(Object.entries(initial).map(([path, data]) => [path, toFirestoreShape(data)]));
    const writes = { added: [], transactions: 0 };
    let serial = Promise.resolve();
    let counter = 0;

    const snapshot = (path) => ({
        id: path.split('/').at(-1), exists: docs.has(path), data: () => docs.get(path), ref: ref(path)
    });

    function fieldOf(data, field) {
        return field.split('.').reduce((node, part) => (node == null ? undefined : node[part]), data);
    }

    // FieldValue sentinels the suites pass through the auth-middleware mock.
    function resolveValue(previous, value) {
        if (value && typeof value === 'object' && Number.isFinite(value.increment)) {
            return (Number(previous) || 0) + value.increment;
        }
        if (value && typeof value === 'object' && Number.isFinite(value.testIncrement)) {
            return (Number(previous) || 0) + value.testIncrement;
        }
        return value;
    }

    // `FieldValue.delete()` is passed by the suites as `{ __delete: true }`.
    function commit(path, data, merge) {
        const next = merge ? { ...docs.get(path) } : {};
        for (const [key, value] of Object.entries(toFirestoreShape(data))) {
            if (value && typeof value === 'object' && value.__delete === true) delete next[key];
            else next[key] = resolveValue(next[key], value);
        }
        docs.set(path, next);
    }

    function query(path, filters = [], cap = Infinity, options = {}) {
        return {
            doc: (id = `generated-${++counter}`) => ref(`${path}/${id}`),
            where: (field, op, value) => query(path, [...filters, [field, op, value]], cap, options),
            limit: (value) => query(path, filters, value, options),
            select: () => query(path, filters, cap, options),
            orderBy: (field, direction = 'asc') => query(path, filters, cap, { ...options, orderField: field, orderDir: direction }),
            startAfter: (cursor) => query(path, filters, cap, { ...options, startAfterId: cursor?.id }),
            async get() {
                const rows = [...docs.entries()]
                    .filter(([key, data]) => key.startsWith(`${path}/`) &&
                        key.split('/').length === path.split('/').length + 1 &&
                        filters.every(([field, op, value]) => {
                            const actual = fieldOf(data, field);
                            if (op === '==') return sameValue(actual, value);
                            if (op === 'in') return Array.isArray(value) && value.includes(actual);
                            const order = compare(actual, value);
                            if (order === null) return false;
                            if (op === '>=') return order >= 0;
                            if (op === '<=') return order <= 0;
                            if (op === '>') return order > 0;
                            if (op === '<') return order < 0;
                            return false;
                        }));
                const direction = options.orderDir === 'desc' ? -1 : 1;
                if (options.orderField && options.orderField !== '__name__') {
                    // Documents missing the ordering field are not returned,
                    // exactly like an indexed orderBy in production.
                    const eligible = rows.filter(([, data]) => fieldOf(data, options.orderField) !== undefined);
                    eligible.sort((a, b) => direction * compare(fieldOf(a[1], options.orderField), fieldOf(b[1], options.orderField)));
                    rows.length = 0;
                    rows.push(...eligible);
                } else {
                    // Default ordering: document id ascending.
                    rows.sort((a, b) => direction * (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
                }
                let visible = rows;
                if (options.startAfterId) {
                    const cursorKey = `${path}/${options.startAfterId}`;
                    const index = rows.findIndex(([key]) => key === cursorKey);
                    visible = index === -1 ? rows : rows.slice(index + 1);
                }
                const found = visible.slice(0, cap).map(([key]) => snapshot(key));
                return { docs: found, empty: found.length === 0 };
            },
            async add(data) {
                const documentPath = `${path}/added-${++counter}`;
                docs.set(documentPath, toFirestoreShape(data));
                writes.added.push(documentPath);
                return snapshot(documentPath);
            }
        };
    }

    function ref(path) {
        return {
            path,
            id: path.split('/').at(-1),
            get: async () => snapshot(path),
            set: async (data, options) => { commit(path, data, Boolean(options?.merge)); },
            update: async (data) => {
                if (!docs.has(path)) throw new Error(`mockFirestore: update on missing document ${path}`);
                commit(path, data, true);
            },
            delete: async () => { docs.delete(path); },
            collection: (name) => query(`${path}/${name}`)
        };
    }

    return {
        docs,
        writes,
        collection: (name) => query(name),
        getAll: async (...refs) => refs.map((item) => snapshot(item.path)),
        runTransaction(callback) {
            const run = serial.then(async () => {
                writes.transactions++;
                const pending = [];
                const result = await callback({
                    get: async (document) => snapshot(document.path),
                    getAll: (...documents) => Promise.all(documents.map((document) => snapshot(document.path))),
                    set: (document, data, options) => pending.push(() => commit(document.path, data, Boolean(options?.merge))),
                    update: (document, data) => pending.push(() => {
                        if (!docs.has(document.path)) throw new Error(`mockFirestore: update on missing document ${document.path}`);
                        commit(document.path, data, true);
                    }),
                    delete: (document) => pending.push(() => docs.delete(document.path))
                });
                pending.forEach((apply) => apply());
                return result;
            });
            serial = run.catch(() => {});
            return run;
        }
    };
}
