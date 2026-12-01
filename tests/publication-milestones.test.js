import { describe, it, expect } from 'vitest';
import { publishStore } from '../api/stores/publish.js';

function database(store) {
  let data = { name: 'Shop', description: 'Local grocery', userId: 'owner', phone: '5215551234567', publicationStatus: 'draft', ...store };
  const ref = { id: 'store', get: async () => ({ exists: true, data: () => data }) };
  const products = { docs: [{ data: () => ({ name: 'Rice', price: 20, stock: 2 }) }] };
  const db = {
    collection: name => name === 'stores' ? { doc: () => ref } : { where: () => products },
    runTransaction: work => work({
      get: async target => target === ref ? { exists: true, data: () => data } : target,
      update: (_ref, update) => { data = { ...data, ...update }; }
    })
  };
  return { db, data: () => data };
}

describe('server publication milestones', () => {
  it('observes first publication once and retains it through unpublication and retries', async () => {
    const fixture = database({ milestoneSchemaVersion: 1 });
    const first = await publishStore(fixture.db, { uid: 'owner' }, 'store', true);
    expect(first.firstPublication).toBe(true);
    const timestamp = fixture.data().firstPublishedAt;
    expect((await publishStore(fixture.db, { uid: 'owner' }, 'store', true)).changed).toBe(false);
    await publishStore(fixture.db, { uid: 'owner' }, 'store', false);
    expect(fixture.data().firstPublishedAt).toBe(timestamp);
    expect((await publishStore(fixture.db, { uid: 'owner' }, 'store', true)).firstPublication).toBe(false);
  });
  it('does not manufacture historical first publication for legacy stores', async () => {
    const fixture = database({});
    expect((await publishStore(fixture.db, { uid: 'owner' }, 'store', true)).firstPublication).toBe(false);
    expect(fixture.data().firstPublicationStatus).toBe('legacy_unknown');
    expect(fixture.data()).not.toHaveProperty('firstPublishedAt');
  });
  it('rejects cross-owner writes, archived publication and incomplete channels', async () => {
    await expect(publishStore(database({}).db, { uid: 'stranger' }, 'store', true)).rejects.toMatchObject({ status: 403 });
    await expect(publishStore(database({ lifecycleStatus: 'archived' }).db, { uid: 'owner' }, 'store', true)).rejects.toMatchObject({ status: 409 });
    await expect(publishStore(database({ phone: '' }).db, { uid: 'owner' }, 'store', true)).rejects.toMatchObject({ code: 'publish_readiness_incomplete' });
  });
});
