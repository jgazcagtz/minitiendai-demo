// MiniTiendAI — Firestore Helpers
// Thin wrappers around common Firestore operations.
// Depends on: window.db (from firebase.js)
//
// Truthful by design (2026-11 state audit): these wrappers used to swallow
// every error and return null/[]/false, which callers then rendered as
// business facts ("no products", "no permission"). They now rethrow so a
// failure is never mistaken for an empty result. No current call sites exist;
// any future caller must handle the rejection and show an error state.

const FirestoreHelpers = {
  async getDoc(collectionName, docId) {
    const snap = await window.db.collection(collectionName).doc(docId).get();
    if (!snap.exists) return null;
    return { id: snap.id, ...snap.data() };
  },

  async queryDocs(collectionName, field, op, value, orderByField, orderDir) {
    let query = window.db.collection(collectionName).where(field, op, value);
    if (orderByField) {
      query = query.orderBy(orderByField, orderDir || 'asc');
    }
    const snap = await query.get();
    return snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
  },

  async updateDoc(collectionName, docId, data) {
    await window.db.collection(collectionName).doc(docId).update(data);
    return true;
  },

  async addDoc(collectionName, data) {
    const ref = await window.db.collection(collectionName).add(data);
    return ref.id;
  },

  async deleteDoc(collectionName, docId) {
    await window.db.collection(collectionName).doc(docId).delete();
    return true;
  }
};

window.FirestoreHelpers = FirestoreHelpers;
