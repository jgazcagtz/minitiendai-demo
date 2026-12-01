#!/usr/bin/env node
import { loadEnvFileFromArgs } from './lib/load-env.mjs';
loadEnvFileFromArgs();
const argument = name => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const start = argument('start');
const end = argument('end');
const validDay = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
if (!validDay(start) || !validDay(end) || start > end) throw new Error('Use --start=YYYY-MM-DD --end=YYYY-MM-DD (inclusive UTC dates).');
const from = new Date(start);
const to = new Date(Date.parse(end) + 86400000);
const { getFirestoreDb, getFirebaseAuth } = await import('../api/lib/firebase-admin.js');
const db = getFirestoreDb();
const date = value => value?.toDate?.() || (value ? new Date(value) : null);
const inRange = value => value && value >= from && value < to;
const locale = value => ['es', 'en', 'pt'].includes(value) ? value : 'unknown';
const accounts = new Map();
let nextPageToken;
do {
  const page = await getFirebaseAuth().listUsers(1000, nextPageToken);
  page.users.forEach(user => accounts.set(user.uid, date(user.metadata.creationTime)));
  nextPageToken = page.pageToken;
} while (nextPageToken);
const [storeSnapshot, orderSnapshot] = await Promise.all([
  db.collection('stores').get(),
  db.collection('orders').where('createdAt', '>=', from).where('createdAt', '<', to).get()
]);
const stores = storeSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
const orders = orderSnapshot.docs.map(doc => doc.data());
const firstPublications = new Map();
for (const store of stores) {
  const published = date(store.firstPublishedAt);
  if (!published) continue;
  const previous = firstPublications.get(store.userId);
  if (!previous || published < previous.published) firstPublications.set(store.userId, { store, published });
}
const report = { range: { start, end, timeZone: 'UTC', toExclusive: to.toISOString() },
  generatedAt: new Date().toISOString(),
  retainedRegistrations: [...accounts.values()].filter(inRange).length,
  languages: {},
  coverage: { attribution: 'Consented known content topics only; no historical acquisition backfill.',
    milestoneAwareStores: stores.filter(store => store.milestoneSchemaVersion === 1).length,
    legacyStoresWithoutKnownFirstPublication: stores.filter(store => store.milestoneSchemaVersion !== 1 && !store.firstPublishedAt).length,
    cohort: 'Currently retained accounts created in this UTC date range; publication observed before range end.',
    milestones: 'First-publication timestamps exist only for stores created under milestone schema version 1.',
    orders: 'Persisted orders created in this range; current cancellation state, not payment evidence.',
    sources: 'Combine with GA4 production-host segments and Search Console; this report does not infer organic or AI acquisition.' }
};
for (const code of ['es', 'en', 'pt', 'unknown']) {
  const createdStores = stores.filter(store => locale(store.defaultLocale) === code && inRange(date(store.createdAt)));
  const publications = [...firstPublications.entries()].filter(([uid, value]) =>
    locale(value.store.defaultLocale) === code && inRange(accounts.get(uid)) && value.published < to);
  const hours = publications.map(([uid, value]) => (value.published - accounts.get(uid)) / 3600000).filter(value => value >= 0).sort((a, b) => a - b);
  const publishedIds = new Set(publications.map(([, value]) => value.store.id));
  const withOrder = new Set(orders.filter(order => publishedIds.has(order.storeId) && order.status !== 'cancelled').map(order => order.storeId));
  const byTopic = {};
  for (const [, value] of publications) {
    const topic = value.store.acquisition?.consented ? value.store.acquisition.topic : 'unknown';
    byTopic[topic] = (byTopic[topic] || 0) + 1;
  }
  report.languages[code] = { storesCreated: createdStores.length,
    newMerchantsWithObservedFirstPublication: publications.length,
    publishedCohortStoresWithNonCancelledOrderInRange: withOrder.size,
    medianHoursToFirstPublication: hours.length ? (hours[Math.floor((hours.length - 1) / 2)] + hours[Math.floor(hours.length / 2)]) / 2 : null,
    contentAssistedPublications: byTopic };
}
// Aggregate output only: account IDs, names, emails and order details stay private.
console.log(JSON.stringify(report, null, 2));
