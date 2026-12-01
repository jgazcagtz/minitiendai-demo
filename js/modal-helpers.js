// MiniTiendAI — Modal Helpers
// Shared dialog lifecycle, focus trapping, focus restoration, and scroll locking.
// Depends on: nothing (standalone)

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const _modalStack = [];
const _modalState = new WeakMap();
const _scrollLockOwners = new Set();
const _backgroundInerted = new Map();
let _activeTrap = null;
let _standaloneTrap = null;
let _standalonePreviousFocus = null;
let _standaloneOptions = null;
let _bodyOverflowBeforeLock = null;
let _generatedLabelId = 0;
let _focusRequestId = 0;

function _resolveModal(modalId) {
  return typeof modalId === 'string' ? document.getElementById(modalId) : modalId;
}

function _schedule(callback) {
  let completed = false;
  const runOnce = () => {
    if (completed) return;
    completed = true;
    callback();
  };
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(runOnce);
    // Background Chrome tabs may suspend animation frames; focus and restore
    // must still complete when the page is controlled without foregrounding it.
    setTimeout(runOnce, 100);
  } else {
    setTimeout(runOnce, 0);
  }
}

function _setInert(element, inert) {
  if (!element) return;
  element.inert = Boolean(inert);
  if (inert) element.setAttribute('inert', '');
  else element.removeAttribute('inert');
}

function _rememberAndInert(element) {
  if (!element || _backgroundInerted.has(element)) return;
  _backgroundInerted.set(element, {
    hadAttribute: element.hasAttribute('inert'),
    inert: Boolean(element.inert)
  });
  _setInert(element, true);
}

function _restoreBackgroundInert() {
  _backgroundInerted.forEach((state, element) => {
    element.inert = state.inert;
    if (state.hadAttribute) element.setAttribute('inert', '');
    else element.removeAttribute('inert');
  });
  _backgroundInerted.clear();
}

function _syncBackgroundInert() {
  _restoreBackgroundInert();
  const activeDialog = _modalStack[_modalStack.length - 1] || _standaloneTrap;
  if (!activeDialog || !document.body?.contains(activeDialog)) return;

  // Restoring the previous background snapshot can also restore an old inert
  // value on a stacked dialog. Reassert the current dialog state before
  // walking the active branch.
  _modalStack.forEach(modal => {
    const active = modal === activeDialog;
    modal.setAttribute('aria-hidden', active ? 'false' : 'true');
    _setInert(modal, !active);
  });
  if (_standaloneTrap === activeDialog) {
    activeDialog.setAttribute('aria-hidden', 'false');
    _setInert(activeDialog, false);
  }

  let activeBranch = activeDialog;
  while (activeBranch && activeBranch !== document.body) {
    const parent = activeBranch.parentElement;
    if (!parent) break;
    Array.from(parent.children || []).forEach(sibling => {
      if (sibling !== activeBranch) _rememberAndInert(sibling);
    });
    activeBranch = parent;
  }
}

function _visibleFocusable(container) {
  return Array.from(container?.querySelectorAll(FOCUSABLE) || []).filter(element => (
    !element.closest?.('[inert]') &&
    element.getAttribute?.('aria-hidden') !== 'true' &&
    (element.offsetParent !== null || element.getClientRects?.().length > 0)
  ));
}

function _focusDialog(modal, initialFocus) {
  if (!modal) return;
  const requestId = ++_focusRequestId;
  const previousFocus = document.activeElement;
  const requested = typeof initialFocus === 'string'
    ? modal.querySelector(initialFocus)
    : initialFocus;
  const target = requested && !requested.disabled
    ? requested
    : _visibleFocusable(modal)[0] || modal;
  if (target === modal && !modal.hasAttribute('tabindex')) modal.setAttribute('tabindex', '-1');
  _schedule(() => {
    // A delayed frame must not redirect typing after the buyer has chosen a
    // field, or revive focus in a dialog that has already closed/replaced.
    if (requestId !== _focusRequestId || _activeTrap !== modal) return;
    if (document.activeElement !== previousFocus && modal.contains(document.activeElement)) return;
    target.focus?.({ preventScroll: true });
  });
}

function _isFocusableTarget(element) {
  if (!element || element.disabled) return false;
  // Minimal DOM nodes (tests, SSR snapshots) have no layout: treat presence
  // as focusable so restore behavior stays identical to the direct call.
  if (typeof element.getBoundingClientRect !== 'function') return true;
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function _restoreFocus(target) {
  if (!target?.focus || !document.documentElement?.contains(target)) return;
  _schedule(() => {
    if (_isFocusableTarget(target)) {
      target.focus({ preventScroll: true });
      return;
    }
    // The trigger can sit inside a panel that collapsed while the dialog was
    // open (the mobile navigation closes after one of its buttons is used).
    // Focus that panel's visible toggle so keyboard users are not dropped.
    const container = target.parentElement?.closest('[id]');
    const toggle = container
      ? document.querySelector(`[aria-controls="${container.id}"]`)
      : null;
    if (_isFocusableTarget(toggle)) toggle.focus({ preventScroll: true });
  });
}

function _syncScrollLock() {
  const locked = _scrollLockOwners.size > 0;
  document.body.classList.toggle('modal-open', locked);
  if (locked) {
    if (_bodyOverflowBeforeLock === null) {
      // Several legacy callers set hidden immediately before engaging the shared
      // trap. Treat that value as modal-owned so close can restore the page.
      _bodyOverflowBeforeLock = document.body.style.overflow === 'hidden'
        ? ''
        : document.body.style.overflow;
    }
    document.body.style.overflow = 'hidden';
  } else {
    document.body.style.overflow = _bodyOverflowBeforeLock || '';
    _bodyOverflowBeforeLock = null;
  }
}

function lockModalScroll(owner) {
  if (!owner) return;
  _scrollLockOwners.add(owner);
  _syncScrollLock();
}

function unlockModalScroll(owner) {
  if (!owner) return;
  _scrollLockOwners.delete(owner);
  _syncScrollLock();
}

function _upgradeCloseControls(container) {
  if (!container?.querySelectorAll || typeof document.createElement !== 'function') return;
  container.querySelectorAll('.close-modal:not(button)').forEach(control => {
    const button = document.createElement('button');
    Array.from(control.attributes || []).forEach(attribute => {
      if (!['role', 'tabindex', 'type'].includes(attribute.name)) {
        button.setAttribute(attribute.name, attribute.value);
      }
    });
    button.type = 'button';
    button.innerHTML = control.innerHTML;
    if (typeof control.onclick === 'function') button.onclick = control.onclick;
    if (!button.getAttribute('aria-label')) {
      // Localized when the dashboard i18n runtime is present; standalone
      // pages (landing) keep the Spanish default.
      button.setAttribute('aria-label', window.I18N?.t?.('btn-close') || 'Cerrar diálogo');
    }
    control.replaceWith(button);
  });
}

function _ensureDialogContract(modal) {
  if (!modal) return;
  modal.setAttribute('role', modal.getAttribute('role') || 'dialog');
  modal.setAttribute('aria-modal', 'true');
  _upgradeCloseControls(modal);

  if (!modal.getAttribute('aria-labelledby') && !modal.getAttribute('aria-label')) {
    const heading = modal.querySelector('[data-modal-title], h1, h2, h3');
    if (heading) {
      if (!heading.id) {
        _generatedLabelId += 1;
        heading.id = `modal-title-${_generatedLabelId}`;
      }
      modal.setAttribute('aria-labelledby', heading.id);
    } else {
      modal.setAttribute('aria-label', document.documentElement.lang === 'en' ? 'Dialog' : 'Diálogo');
    }
  }
}

function _activateTopModal(options = {}) {
  const top = _modalStack[_modalStack.length - 1] || null;
  _modalStack.forEach(modal => {
    const active = modal === top;
    modal.setAttribute('aria-hidden', active ? 'false' : 'true');
    _setInert(modal, !active);
  });
  if (!top && _standaloneTrap) {
    _standaloneTrap.setAttribute('aria-hidden', 'false');
    _setInert(_standaloneTrap, false);
  }
  _activeTrap = top || _standaloneTrap;
  _syncBackgroundInert();
  if (top && options.focus !== false) {
    _focusDialog(top, _modalState.get(top)?.initialFocus);
  }
}

function _closeStandaloneFromKeyboard() {
  if (!_standaloneTrap) return;
  const onEscape = _standaloneOptions?.onEscape;
  if (onEscape === false) return;
  if (typeof onEscape === 'function') {
    onEscape();
    return;
  }
  const closeControl = _standaloneTrap.querySelector(
    '[data-modal-close], .close-modal, .sheet-close-btn, [aria-label^="Cerrar"], [aria-label^="Close"]'
  );
  if (closeControl?.click) closeControl.click();
  else _releaseTrap();
}

function _trapKeydown(event) {
  if (event.key === 'Escape') {
    const activeModal = _modalStack[_modalStack.length - 1];
    if (activeModal) {
      event.preventDefault();
      const onEscape = _modalState.get(activeModal)?.onEscape;
      if (onEscape === false) return;
      if (typeof onEscape === 'function') onEscape();
      else {
        const closeControl = activeModal.querySelector(
          '[data-modal-close], .close-modal, .ai-close-modal, .sheet-close-btn, [aria-label^="Cerrar"], [aria-label^="Close"]'
        );
        if (closeControl?.click) closeControl.click();
        else closeModal(activeModal);
      }
      return;
    }
    if (_standaloneTrap) {
      event.preventDefault();
      _closeStandaloneFromKeyboard();
    }
    return;
  }

  if (event.key !== 'Tab' || !_activeTrap) return;
  const focusable = _visibleFocusable(_activeTrap);
  if (focusable.length === 0) {
    event.preventDefault();
    _activeTrap.focus?.({ preventScroll: true });
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey) {
    if (document.activeElement === first || !_activeTrap.contains(document.activeElement)) {
      event.preventDefault();
      last.focus();
    }
  } else if (document.activeElement === last || !_activeTrap.contains(document.activeElement)) {
    event.preventDefault();
    first.focus();
  }
}

function _engageTrap(modalId, options = {}) {
  const modal = _resolveModal(modalId);
  if (!modal) return null;

  // Legacy modal callers can keep their existing show code while using the
  // authoritative stack and restoration behavior.
  if (modal.classList?.contains('modal')) return openModal(modal, options);

  if (_standaloneTrap && _standaloneTrap !== modal) {
    _releaseTrap({ restoreFocus: false });
  }
  if (_standaloneTrap !== modal) {
    _standalonePreviousFocus = options.restoreFocus || document.activeElement;
  }
  _standaloneTrap = modal;
  _standaloneOptions = options;
  _ensureDialogContract(modal);
  modal.setAttribute('aria-hidden', 'false');
  _setInert(modal, false);
  lockModalScroll(modal);
  _activeTrap = _modalStack[_modalStack.length - 1] || modal;
  _syncBackgroundInert();
  if (options.focus !== false) _focusDialog(modal, options.initialFocus);
  return modal;
}

function _releaseTrap(options = {}) {
  const trapped = _standaloneTrap;
  const restoreTarget = _standalonePreviousFocus;
  _standaloneTrap = null;
  _standalonePreviousFocus = null;
  _standaloneOptions = null;
  if (trapped) unlockModalScroll(trapped);
  _activeTrap = _modalStack[_modalStack.length - 1] || null;
  _syncBackgroundInert();
  if (options.restoreFocus !== false) _restoreFocus(restoreTarget);
}

function openModal(modalId, options = {}) {
  const modal = _resolveModal(modalId);
  if (!modal) return null;
  _ensureDialogContract(modal);

  if (_standaloneTrap === modal) _releaseTrap({ restoreFocus: false });
  const previousState = _modalState.get(modal);
  const existingIndex = _modalStack.indexOf(modal);
  if (existingIndex !== -1) _modalStack.splice(existingIndex, 1);

  const fallbackFocus = document.activeElement && document.activeElement !== document.body
    ? document.activeElement
    : null;
  _modalState.set(modal, {
    initialFocus: options.initialFocus ?? previousState?.initialFocus ?? null,
    onEscape: options.onEscape ?? previousState?.onEscape ?? null,
    restoreFocus: options.restoreFocus || previousState?.restoreFocus || fallbackFocus
  });

  modal.removeAttribute('hidden');
  modal.classList.remove('hidden');
  modal.classList.add('show');
  modal.style.display = '';
  if (modal.style?.removeProperty) {
    modal.style.removeProperty('opacity');
    modal.style.removeProperty('visibility');
  } else if (modal.style) {
    modal.style.opacity = '';
    modal.style.visibility = '';
  }
  modal.setAttribute('aria-hidden', 'false');
  _setInert(modal, false);
  _modalStack.push(modal);
  lockModalScroll(modal);
  _activateTopModal({ focus: options.focus });
  return modal;
}

function closeModal(modalId, options = {}) {
  const modal = _resolveModal(modalId);
  if (!modal) return;
  const state = _modalState.get(modal);
  const index = _modalStack.indexOf(modal);
  const wasTop = index !== -1 && index === _modalStack.length - 1;
  const isAlreadyClosed = index === -1 &&
    _standaloneTrap !== modal &&
    modal.classList.contains('hidden') &&
    modal.getAttribute('aria-hidden') === 'true';
  if (isAlreadyClosed) return;
  if (index !== -1) _modalStack.splice(index, 1);

  modal.classList.add('hidden');
  modal.classList.remove('show');
  modal.style.display = 'none';
  modal.setAttribute('aria-hidden', 'true');
  _setInert(modal, true);
  unlockModalScroll(modal);
  _modalState.delete(modal);

  if (_standaloneTrap === modal) _releaseTrap({ restoreFocus: false });
  const nextModal = _modalStack[_modalStack.length - 1] || null;
  const restoreWithinStack = Boolean(
    options.restoreFocus !== false &&
    wasTop &&
    state?.restoreFocus &&
    nextModal?.contains(state.restoreFocus)
  );
  _activateTopModal({
    focus: options.focusNext !== false && wasTop && _modalStack.length > 0 && !restoreWithinStack
  });

  if (restoreWithinStack) {
    _restoreFocus(state.restoreFocus);
  } else if (options.restoreFocus !== false && _modalStack.length === 0 && !_standaloneTrap) {
    _restoreFocus(state?.restoreFocus);
  }
}

function replaceModal(currentModalId, nextModalId, options = {}) {
  const current = _resolveModal(currentModalId);
  const next = _resolveModal(nextModalId);
  if (!next) return null;
  const restoreFocus = current
    ? _modalState.get(current)?.restoreFocus
    : options.restoreFocus;
  openModal(next, { ...options, restoreFocus });
  if (current && current !== next) closeModal(current, { restoreFocus: false, focusNext: false });
  _activateTopModal();
  return next;
}

function switchModal(nextModalId, options = {}) {
  const next = _resolveModal(nextModalId);
  if (!next) return null;
  const current = _modalStack[_modalStack.length - 1] || null;
  return current && current !== next
    ? replaceModal(current, next, options)
    : openModal(next, options);
}

function getActiveModal() {
  return _modalStack[_modalStack.length - 1] || _standaloneTrap || null;
}

function _isExcludedModal(modal, skipIds) {
  return skipIds.includes(modal.id) ||
    modal.id === 'ai-assistant-modal' ||
    modal.classList.contains('ai-modal') ||
    modal.hasAttribute('data-ai-modal');
}

function closeModalStack(options = {}) {
  const skipIds = options.except || [];
  const firstState = _modalState.get(_modalStack[0]);
  const restoreTarget = firstState?.restoreFocus || _standalonePreviousFocus || null;
  const modals = Array.from(document.querySelectorAll('.modal'))
    .filter(modal => !_isExcludedModal(modal, skipIds));

  modals.forEach(modal => closeModal(modal, {
    restoreFocus: false,
    focusNext: false
  }));
  if (_standaloneTrap && !_isExcludedModal(_standaloneTrap, skipIds)) {
    _releaseTrap({ restoreFocus: false });
  }
  _activateTopModal({ focus: _modalStack.length > 0 });
  if (_modalStack.length === 0 && !_standaloneTrap && options.restoreFocus !== false) {
    _restoreFocus(restoreTarget);
  }
}

function closeTopModal(options = {}) {
  if (options.all === true || Array.isArray(options.except)) {
    closeModalStack(options);
    return true;
  }

  const modal = getActiveModal() || Array.from(document.querySelectorAll('.modal.show:not(.hidden)')).pop();
  if (!modal || _isExcludedModal(modal, [])) return false;

  if (typeof window.requestCloseDashboardModal === 'function') {
    return window.requestCloseDashboardModal(modal, {
      force: options.force === true,
      reason: options.reason || 'compatibility-close'
    });
  }

  closeModal(modal, options);
  return true;
}

function _adoptLegacyDialog(dialog) {
  const isStacked = _modalStack.includes(dialog);
  const isVisuallyOpen = dialog.classList.contains('show') && !dialog.classList.contains('hidden');

  // A covered parent stays in the stack with aria-hidden/inert while its child
  // is active. Treat only a visual hide as a legacy close; otherwise the
  // observer would silently remove the parent as soon as a child opens.
  if (isVisuallyOpen && !isStacked && _standaloneTrap !== dialog) {
    openModal(dialog, { initialFocus: dialog.getAttribute('data-initial-focus') || null });
  } else if (!isVisuallyOpen && isStacked) {
    closeModal(dialog);
  }
}

function initializeHiddenDialogs() {
  document.querySelectorAll('.modal, [role="dialog"]').forEach(dialog => {
    _ensureDialogContract(dialog);
    if (dialog.classList.contains('hidden') || dialog.getAttribute('aria-hidden') === 'true' || dialog.hasAttribute('inert')) {
      dialog.setAttribute('aria-hidden', 'true');
      _setInert(dialog, true);
    } else if (dialog.classList.contains('show')) {
      _adoptLegacyDialog(dialog);
    }
  });

  if (typeof MutationObserver !== 'function') return;
  const observer = new MutationObserver(records => {
    const dialogs = new Set();
    const removedDialogs = new Set();
    let backgroundTreeChanged = false;
    records.forEach(record => {
      if (record.type === 'childList') {
        backgroundTreeChanged = true;
        record.addedNodes.forEach(node => {
          if (node.nodeType !== 1) return;
          if (node.matches?.('.modal, [role="dialog"]')) dialogs.add(node);
          node.querySelectorAll?.('.modal, [role="dialog"]').forEach(dialog => dialogs.add(dialog));
        });
        record.removedNodes.forEach(node => {
          if (node.nodeType !== 1) return;
          if (node.matches?.('.modal, [role="dialog"]')) removedDialogs.add(node);
          node.querySelectorAll?.('.modal, [role="dialog"]').forEach(dialog => removedDialogs.add(dialog));
        });
      } else if (record.target.matches?.('.modal')) {
        dialogs.add(record.target);
      }
    });
    removedDialogs.forEach(dialog => {
      if (_modalStack.includes(dialog)) closeModal(dialog);
      if (_standaloneTrap === dialog) _releaseTrap();
    });
    dialogs.forEach(dialog => {
      if (removedDialogs.has(dialog)) return;
      _ensureDialogContract(dialog);
      _adoptLegacyDialog(dialog);
    });
    if (backgroundTreeChanged && getActiveModal()) _syncBackgroundInert();
  });
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['class', 'aria-hidden']
  });
}

document.addEventListener('keydown', _trapKeydown);
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initializeHiddenDialogs);
else initializeHiddenDialogs();

window.ModalHelpers = {
  openModal,
  closeModal,
  replaceModal,
  switchModal,
  getActiveModal,
  closeAllModals: closeModalStack,
  closeModalStack,
  closeTopModal,
  engageFocusTrap: _engageTrap,
  releaseFocusTrap: _releaseTrap,
  lockModalScroll,
  unlockModalScroll
};
window.openModal = openModal;
window.closeModal = closeModal;
window.replaceModal = replaceModal;
window.switchModal = switchModal;
window.getActiveModal = getActiveModal;
// Legacy inline handlers call closeAllModals(). Keep that API, but make it
// close only the owning/top dialog. Explicit teardown remains available on
// ModalHelpers.closeAllModals/closeModalStack.
window.closeAllModals = closeTopModal;
window.closeTopModal = closeTopModal;
window.closeModalStack = closeModalStack;
window.engageFocusTrap = _engageTrap;
window.releaseFocusTrap = _releaseTrap;
window.lockModalScroll = lockModalScroll;
window.unlockModalScroll = unlockModalScroll;
