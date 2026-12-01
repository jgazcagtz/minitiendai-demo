import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (path) => readFileSync(join(root, path), 'utf8');

async function createPwaRuntime(language) {
  let loadHandler = null;
  const toastCalls = [];
  const workerMessages = [];
  const worker = {
    postMessage: message => workerMessages.push(message)
  };
  const registration = {
    waiting: worker,
    scope: '/',
    addEventListener() {}
  };
  const sandbox = {
    console,
    document: { documentElement: { lang: language } },
    location: {
      hostname: 'minitiendai.com',
      protocol: 'https:',
      reload() {}
    },
    navigator: {
      serviceWorker: {
        controller: {},
        register: async () => registration,
        addEventListener() {}
      }
    },
    CustomEvent: class CustomEvent {
      constructor(type, init) {
        this.type = type;
        this.detail = init?.detail;
      }
    },
    addEventListener(type, listener) {
      if (type === 'load') loadHandler = listener;
    },
    dispatchEvent() {},
    toast(message, options) {
      toastCalls.push({ message, options });
    }
  };
  sandbox.window = sandbox;
  const context = vm.createContext(sandbox);
  vm.runInContext(read('js/sw-register.js'), context, { filename: 'js/sw-register.js' });
  loadHandler();
  await Promise.resolve();
  await Promise.resolve();
  return { context, toastCalls, workerMessages };
}

describe('PWA delivery contract', () => {
  it('does not activate or reload a worker before the user accepts it', () => {
    const registration = read('js/sw-register.js');
    expect(registration).toContain('window.applyPendingServiceWorkerUpdate');
    expect(registration).toContain('window.__swUpdateAccepted = true');
    expect(registration).toContain('if (!window.__swUpdateAccepted || window.__swReloaded) return;');
    expect(registration).toContain('label: copy.action');
    expect(registration).toContain('onClick: window.applyPendingServiceWorkerUpdate');
    expect(registration).not.toContain('if (reg.waiting) reg.waiting.postMessage');

    const worker = read('sw.js');
    const installLifecycle = worker.slice(
      worker.indexOf("self.addEventListener('install'"),
      worker.indexOf("self.addEventListener('activate'")
    );
    const messageLifecycle = worker.slice(worker.indexOf("self.addEventListener('message'"));
    expect(installLifecycle).not.toContain('skipWaiting');
    expect(messageLifecycle).toContain("event.data.type === 'SKIP_WAITING'");
    expect(messageLifecycle).toContain('self.skipWaiting()');
  });

  it.each([
    ['es-MX', 'Hay una nueva versión disponible.', 'Actualizar ahora'],
    ['en', 'A new version is available.', 'Update now'],
    ['pt-BR', 'Uma nova versão está disponível.', 'Atualizar agora']
  ])('localizes the waiting-worker prompt for %s', async (language, message, action) => {
    const { toastCalls, workerMessages } = await createPwaRuntime(language);
    expect(toastCalls).toHaveLength(1);
    expect(toastCalls[0].message).toBe(message);
    expect(toastCalls[0].options.action.label).toBe(action);
    expect(workerMessages).toHaveLength(0);

    expect(toastCalls[0].options.action.onClick()).toBe(true);
    expect(workerMessages).toEqual([{ type: 'SKIP_WAITING' }]);
  });

  it('serves content-hashed CSS immutably', () => {
    const vercel = JSON.parse(read('vercel.json'));
    const rule = vercel.headers.find(item => item.source === '/assets/build/(.*)');
    expect(rule?.headers).toContainEqual({
      key: 'Cache-Control',
      value: 'public, max-age=31536000, immutable'
    });
  });

  it('localizes the toast close control and keeps landing toasts clear of the help launcher', () => {
    const toast = read('js/toast.js');
    const landingCss = read('css/landing/creation-first.css');
    expect(toast).toContain("'Cerrar notificación'");
    expect(toast).toContain("'Close notification'");
    expect(toast).toContain("'Fechar notificação'");
    expect(landingCss).toContain('body.landing-page #mt-toast-container');
  });
});
