import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function runtime(href = 'https://minitiendai.com/en/blog/guide/') {
  const storage = new Map();
  const url = new URL(href);
  const context = vm.createContext({
    URL, console, location: url,
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    sessionStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    document: {
      // 'complete' runs growth.js init synchronously so trackEntry's real
      // pageview behavior is exercised, including the pre-consent entry.
      readyState: 'complete', documentElement: { lang: 'en' }, title: 'Guide', referrer: 'https://chatgpt.com/c/private-chat-id',
      addEventListener() {}, head: { appendChild() {} }, createElement: () => ({})
    }, addEventListener() {}
  });
  context.window = context;
  for (const file of ['gtag-init.js', 'growth.js']) vm.runInContext(readFileSync(`js/${file}`, 'utf8'), context);
  return { context, storage, events: () => context.dataLayer.map(entry => Array.from(entry)).filter(entry => entry[0] === 'event') };
}

describe('consent-aware growth events', () => {
  it('sends a cookieless acquisition entry before consent and records milestones only after', () => {
    const { context, events } = runtime();
    // The anonymous first-touch entry is emitted pre-consent, cookieless and
    // without any path or identifier-level referrer data.
    expect(events()).toHaveLength(1);
    const [entryCommand, entryName, entryParams] = events()[0];
    expect([entryCommand, entryName]).toEqual(['event', 'acquisition_entry']);
    expect(entryParams).toMatchObject({ locale: 'en', surface: 'platform', environment: 'production', source: 'chatgpt.com', acquisition_channel: 'ai_assistant' });
    expect(JSON.stringify(entryParams)).not.toMatch(/private-chat-id|\/c\//);

    const data = { store_id: 'store-1', method: 'template', email: 'private@example.com', prompt: 'private text' };
    expect(context.MiniTiendGrowth.record('store_created', data)).toBe(false);
    context.setAnalyticsConsent(true);
    expect(context.MiniTiendGrowth.record('store_created', data)).toBe(true);
    expect(context.MiniTiendGrowth.record('store_created', data)).toBe(false);
    const created = events().filter(entry => entry[1] === 'store_created');
    expect(created).toHaveLength(1);
    // store_id is an explicit part of the shared CTA event contract now.
    expect(created[0][2]).toEqual({ locale: 'en', surface: 'platform', method: 'template', environment: 'production', store_id: 'store-1' });
    context.setAnalyticsConsent(false);
    expect(context.MiniTiendGrowth.record('store_shared', { method: 'clipboard' })).toBe(false);
  });
  it('keeps preview publication and checkout outside production acquisition reports', () => {
    const workspace = runtime('https://ministoreai-preview.vercel.app/dashboard.html');
    workspace.context.currentStoreId = 'selected-store';
    workspace.context.setAnalyticsConsent(true);
    // Preview hostnames are outside the production allowlist, so the hostname
    // gate drops measurement entirely — stronger than the old
    // environment='preview' dimension label, which still sent the hits.
    expect(workspace.context.MiniTiendGrowth.record('store_published', {}, 'publication-test')).toBe(false);
    expect(workspace.events().find(entry => entry[1] === 'store_published')).toBeUndefined();

    const merchant = runtime('https://minitiendai.com/store.html?id=shop');
    merchant.context.setAnalyticsConsent(true);
    merchant.context.MiniTiendGrowth.record('order_created', {}, 'order-test');
    const ordered = merchant.events().find(entry => entry[1] === 'order_created');
    expect(ordered[2]).toMatchObject({ surface: 'merchant', environment: 'production' });
  });
  it('preserves source and medium while classifying AI separately and stops faking the referrer', () => {
    const { context } = runtime('https://minitiendai.com/?utm_source=chatgpt.com&utm_medium=referral');
    expect(context.MiniTiendGrowth.referrerContext()).toMatchObject({ source: 'chatgpt.com', medium: 'referral', referrer_host: 'chatgpt.com', acquisition_channel: 'ai_assistant' });
    context.setAnalyticsConsent(true);
    const config = context.dataLayer.map(entry => Array.from(entry)).find(entry => entry[0] === 'config')[2];
    expect(config.page_location).toBe('https://minitiendai.com/');
    // GA4 reads document.referrer itself; the config no longer overrides it to
    // a bare origin, which previously created same-domain self-referrals.
    expect(config).not.toHaveProperty('page_referrer');
    expect(config.campaign_source).toBe('chatgpt.com');
  });
  it('allowlists continuation and rejects stale or future intents', () => {
    const { context, storage } = runtime();
    expect(context.MiniTiendGrowth.cleanIntent({ topic: 'grocery', templateId: 'grocery', method: 'template', locale: 'pt', redirect: 'https://attacker.test' })).toMatchObject({ topic: 'grocery', templateId: 'grocery', method: 'template', locale: 'pt' });
    expect(context.MiniTiendGrowth.cleanIntent({ topic: 'private prompt', templateId: '../../admin', method: 'delete' })).not.toHaveProperty('topic');
    storage.set('postAuthIntent', JSON.stringify({ type: 'open-ai-assistant', createdAt: Date.now() - 610000 }));
    expect(context.MiniTiendGrowth.readIntent()).toBeNull();
    storage.set('postAuthIntent', JSON.stringify({ type: 'open-ai-assistant', createdAt: Date.now() + 610000 }));
    expect(context.MiniTiendGrowth.readIntent()).toBeNull();
  });
});
