import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../js/dashboard.js', import.meta.url), 'utf8');
const start = source.indexOf('let storeCreationStatusSequence = 0;');
const statusFunction = source.slice(start, source.indexOf('const DASHBOARD_DIRTY_FORM_IDS', start));

function harness(permission, lang = 'en') {
  const container = { innerHTML: '' };
  const context = vm.createContext({
    currentUser: { uid: 'owner' }, canCreateStore: vi.fn(async () => permission), console,
    document: { documentElement: { lang }, getElementById: () => container }
  });
  vm.runInContext(statusFunction, context);
  return { context, container };
}

describe('dashboard business allowance summary', () => {
  it.each(['first_store', 'second_store'])('describes flexible slots for %s', async reason => {
    const count = reason === 'first_store' ? 0 : 1;
    const { context, container } = harness({ canCreate: true, reason, activeStoreCount: count });
    await context.updateStoreCreationStatus();
    expect(container.innerHTML).toContain(`${count} / 2 active businesses`);
    expect(container.innerHTML).toContain('online store or digital menu for each slot');
  });
  it('explains how to release a full active slot', async () => {
    const { context, container } = harness({ canCreate: false, reason: 'limit_reached', activeStoreCount: 2 }, 'pt-BR');
    await context.updateStoreCreationStatus();
    expect(container.innerHTML).toContain('2 / 2 negócios ativos');
    expect(container.innerHTML).toContain('Arquive um negócio');
  });
  it('does not show a quota denial for a temporary read failure', async () => {
    const { context, container } = harness({ canCreate: false, reason: 'error' });
    await context.updateStoreCreationStatus();
    expect(container.innerHTML).toContain('try again');
    expect(container.innerHTML).not.toContain('/ 2');
    expect(container.innerHTML).not.toContain('Both slots');
  });
  it.each(['paid', 'super_admin'])('preserves the %s allowance', async reason => {
    const { context, container } = harness({ canCreate: true, reason });
    await context.updateStoreCreationStatus();
    expect(container.innerHTML).toContain('additional businesses');
    expect(container.innerHTML).not.toContain('/ 2');
  });
  it('discards a result from a user who signed out during the request', async () => {
    const { context, container } = harness({ canCreate: true });
    const pending = context.updateStoreCreationStatus();
    context.currentUser = null;
    await pending;
    expect(container.innerHTML).toBe('');
  });
  it('keeps the newest capacity result when an earlier refresh finishes late', async () => {
    const { context, container } = harness({ canCreate: false, reason: 'limit_reached', activeStoreCount: 2 });
    let finishEarlier;
    context.canCreateStore.mockImplementationOnce(() => new Promise(resolve => { finishEarlier = resolve; }));
    const earlier = context.updateStoreCreationStatus();
    await context.updateStoreCreationStatus();
    finishEarlier({ canCreate: true, reason: 'second_store', activeStoreCount: 1 });
    await earlier;
    expect(container.innerHTML).toContain('2 / 2 active businesses');
  });
});
