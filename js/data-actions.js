/*
 * Delegated data-action dispatcher (ui-audit 2026-10-17, Phase 1).
 *
 * Pages served under strict CSP cannot use inline on* attributes, so
 * controls declare data-action="fnName" and this dispatcher calls
 * window[fnName] late-bound at event time. Late binding matters: the
 * dashboard feature loader installs window stubs that load-and-forward,
 * and storefront features (cart, product sheet, search, QR share) are
 * lazy classic scripts whose globals appear only after first use — by
 * which point their UI exists.
 *
 * Conventions:
 *   data-arg1..data-argN   literal arguments (pure integers become numbers)
 *   data-argK="event"      the DOM event object
 *   data-argK="self"       the element itself
 *   data-argK="self.checked" / "self.value"  element properties
 *   data-prevent="1"       event.preventDefault() before the call
 *                          (replaces `event.preventDefault(); fn()` and
 *                          inline `return false`)
 *   data-action="__stopPropagation"  a bare stopPropagation attr
 *
 * Handlers returning false prevent the default, like inline handlers do.
 */
(function () {
  'use strict';

  function coerce(raw) {
    return /^-?\d+$/.test(raw) ? Number(raw) : raw;
  }

  function selfToken(el, path) {
    if (path === 'checked') return el.checked;
    if (path === 'value') return el.value;
    return undefined;
  }

  function buildArgs(el, event) {
    const args = [];
    for (let i = 1; i <= 6; i++) {
      const raw = el.getAttribute('data-arg' + i);
      if (raw === null) break;
      if (raw === 'event') args.push(event);
      else if (raw === 'self') args.push(el);
      else if (/^self\.(checked|value)$/.test(raw)) args.push(selfToken(el, raw.slice(5)));
      else args.push(coerce(raw));
    }
    return args;
  }

  function run(el, event) {
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') return;
    if (el.getAttribute('data-prevent') === '1') event.preventDefault();
    const action = el.getAttribute('data-action');
    if (action === '__stopPropagation') {
      event.stopPropagation();
      return;
    }
    const fn = window[action];
    if (typeof fn !== 'function') {
      if (window.console) console.warn('[data-actions] sin handler para:', action);
      return;
    }
    if (fn.apply(el, buildArgs(el, event)) === false) event.preventDefault();
  }

  function onDelegateEvent(event) {
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    const el = target.closest('[data-action]');
    // Forms act through the submit path only — a click on their submit
    // button must not fire the action twice.
    if (el && el.tagName !== 'FORM') run(el, event);
  }

  function onSubmit(event) {
    const form = event.target;
    if (!form || typeof form.matches !== 'function' || !form.matches('[data-action]')) return;
    if (form.getAttribute('data-prevent') === '1') event.preventDefault();
    const fn = window[form.getAttribute('data-action')];
    if (typeof fn !== 'function') {
      if (window.console) console.warn('[data-actions] sin handler para:', form.getAttribute('data-action'));
      return;
    }
    if (fn.call(form, event) === false) event.preventDefault();
  }

  document.addEventListener('click', onDelegateEvent, false);
  document.addEventListener('change', onDelegateEvent, false);
  document.addEventListener('submit', onSubmit, false);

  // Image fallback for injected markup: <img data-img-fallback> hides itself
  // and reveals its next sibling on load error (error does not bubble, so
  // this must be a capture listener).
  document.addEventListener('error', function (event) {
    const img = event.target;
    if (!img || img.tagName !== 'IMG' || !img.hasAttribute('data-img-fallback')) return;
    img.hidden = true;
    if (img.nextElementSibling) img.nextElementSibling.hidden = false;
  }, true);
})();
