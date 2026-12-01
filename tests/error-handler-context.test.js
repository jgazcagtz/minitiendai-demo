import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../js/error-handler.js', import.meta.url), 'utf8');

function loadErrorHandler({ modalId = 'product-modal', operationState = 'idle' } = {}) {
  const toasts = [];
  const events = [];
  const diagnostics = [];
  const form = { dataset: { operationState } };
  const modal = modalId ? {
    id: modalId,
    dataset: {},
    querySelector: selector => selector === 'form' ? form : null
  } : null;
  const window = {
    dispatchEvent: event => events.push(event),
    getActiveModal: () => modal,
    toast: (message, options) => toasts.push({ message, options })
  };
  class FakeCustomEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.detail = init.detail;
    }
  }
  const context = vm.createContext({
    CustomEvent: FakeCustomEvent,
    Date,
    document: { querySelectorAll: () => modal ? [modal] : [] },
    console: { error: (...args) => diagnostics.push(args) },
    window
  });
  vm.runInContext(source, context, { filename: 'js/error-handler.js' });
  return { diagnostics, events, toasts, window };
}

describe('contextual global error feedback', () => {
  it('keeps product edits on screen and emits actionable diagnostics without reload advice', () => {
    const fixture = loadErrorHandler();
    const error = new RangeError('Maximum call stack size exceeded');
    error.stack = 'RangeError: Maximum call stack size exceeded\n at closeAllModals';

    expect(fixture.window.onerror(
      error.message,
      '/assets/build/dashboard-scripts-test.js',
      42,
      7,
      error
    )).toBe(false);

    expect(fixture.toasts).toEqual([{
      message: 'No pudimos completar la acción con el producto. Tus cambios siguen en pantalla; inténtalo de nuevo.',
      options: { type: 'error', duration: 5000 }
    }]);
    expect(fixture.toasts[0].message).not.toMatch(/recarga|reload/i);
    expect(fixture.events).toHaveLength(1);
    expect(fixture.events[0]).toMatchObject({
      type: 'app-runtime-error',
      detail: {
        kind: 'Global',
        message: 'Maximum call stack size exceeded',
        source: '/assets/build/dashboard-scripts-test.js',
        line: 42,
        column: 7,
        stack: error.stack,
        activeModal: 'product-modal',
        action: 'el producto',
        operationState: 'idle'
      }
    });
    expect(fixture.diagnostics).toHaveLength(1);
  });

  it('distinguishes a post-save rendering failure from a failed write', () => {
    const fixture = loadErrorHandler({ operationState: 'saved' });
    fixture.window.onunhandledrejection({
      reason: Object.assign(new Error('render failed'), { stack: 'Error: render failed\n at renderList' })
    });

    expect(fixture.toasts).toEqual([{
      message: 'La operación se guardó, pero no pudimos actualizar una parte de la vista.',
      options: { type: 'warning', duration: 5000 }
    }]);
    expect(fixture.events[0].detail).toMatchObject({
      kind: 'UnhandledPromise',
      message: 'render failed',
      activeModal: 'product-modal',
      operationState: 'saved'
    });
  });
});
