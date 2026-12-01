/**
 * Unified toast / notification system.
 *
 * Replaces the ad-hoc showNotification() implementations scattered across
 * dashboard.js, auth.js, store.js, import.js, etc. Each file had its own
 * slightly different animation, colors, and lifecycle — this normalizes them.
 *
 * Usage:
 *   toast('Saved!');                                // info
 *   toast('Saved!', { type: 'success' });
 *   toast('Failed', { type: 'error', duration: 6000 });
 *   toast('Offer', { type: 'info', action: { label: 'Open', onClick: fn } });
 *
 * Backwards-compat shim:
 *   showNotification(msg, type)  — same signature callers already use.
 *
 * Features:
 *  • Stacks multiple toasts (max 4 on screen, older ones fade).
 *  • prefers-reduced-motion honored.
 *  • Auto-dismiss with timer pause on hover/focus.
 *  • Keyboard-accessible close button.
 *  • Safe against XSS (uses textContent, not innerHTML).
 */
(function () {
    'use strict';

    var CONTAINER_ID = 'mt-toast-container';
    var STYLESHEET_ID = 'mt-toast-styles';
    var STYLESHEET_HREF = '/css/components/toast.css';
    var MAX_VISIBLE = 4;

    var ICONS = {
        success: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m9.3 16.6-4.2-4.2-1.4 1.4 5.6 5.6L21 7.7l-1.4-1.4L9.3 16.6z"/></svg>',
        error: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M11 6h2v8h-2V6zm0 10h2v2h-2v-2z"/></svg>',
        warning: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3 2 21h20L12 3zm1 13h-2v2h2v-2zm0-7h-2v5h2V9z"/></svg>',
        info: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M11 10h2v8h-2v-8zm0-4h2v2h-2V6z"/></svg>'
    };

    var TYPES = {
        success: { icon: ICONS.success },
        error: { icon: ICONS.error },
        warning: { icon: ICONS.warning },
        info: { icon: ICONS.info }
    };

    function ensureStylesheet() {
        if (document.getElementById(STYLESHEET_ID) || !document.head) return;
        var link = document.createElement('link');
        link.id = STYLESHEET_ID;
        link.rel = 'stylesheet';
        link.href = STYLESHEET_HREF;
        document.head.appendChild(link);
    }

    function ensureContainer() {
        var existing = document.getElementById(CONTAINER_ID);
        if (existing) return existing;
        var div = document.createElement('div');
        div.id = CONTAINER_ID;
        div.setAttribute('aria-live', 'polite');
        div.setAttribute('aria-atomic', 'false');
        (document.body || document.documentElement).appendChild(div);
        return div;
    }

    function dismiss(node, immediate) {
        if (!node) return;
        if (node._mtTimer) {
            clearTimeout(node._mtTimer);
            node._mtTimer = null;
        }
        if (immediate) {
            if (node._mtDismissTimer) clearTimeout(node._mtDismissTimer);
            node._mtDismissTimer = null;
            if (node.parentNode) node.parentNode.removeChild(node);
            return;
        }
        if (node.dataset.closing === '1') return;
        node.dataset.closing = '1';
        node.classList.add('closing');
        node._mtDismissTimer = setTimeout(function () {
            node._mtDismissTimer = null;
            if (node.parentNode) node.parentNode.removeChild(node);
        }, 220);
    }

    function toast(message, opts) {
        if (!message) return;
        ensureStylesheet();
        var container = ensureContainer();

        // Capacity eviction must shrink the collection synchronously. Normal
        // dismissal keeps its animation, but waiting for that timer here freezes
        // the page when a burst reaches the cap (for example auth retries).
        while (container.children.length >= MAX_VISIBLE) {
            dismiss(container.firstElementChild, true);
        }

        var o = opts || {};
        var requestedType = String(o.type || 'info').toLowerCase();
        var typeKey = Object.prototype.hasOwnProperty.call(TYPES, requestedType) ? requestedType : 'info';
        var cfg = TYPES[typeKey];
        var duration = typeof o.duration === 'number'
            ? o.duration
            : (typeKey === 'error' ? 6000 : 4000);

        var node = document.createElement('div');
        node.className = 'mt-toast mt-toast--' + typeKey;
        node.setAttribute('role', typeKey === 'error' ? 'alert' : 'status');

        var icon = document.createElement('span');
        icon.className = 'mt-toast__icon';
        icon.innerHTML = cfg.icon;
        icon.setAttribute('aria-hidden', 'true');

        var body = document.createElement('div');
        body.className = 'mt-toast__body';

        var msgEl = document.createElement('div');
        msgEl.className = 'mt-toast__msg';
        msgEl.textContent = String(message);
        body.appendChild(msgEl);

        if (o.action && typeof o.action.onClick === 'function' && o.action.label) {
            var actionBtn = document.createElement('button');
            actionBtn.type = 'button';
            actionBtn.className = 'mt-toast__action';
            actionBtn.textContent = o.action.label;
            actionBtn.addEventListener('click', function () {
                try { o.action.onClick(); } finally { dismiss(node); }
            });
            body.appendChild(actionBtn);
        }

        var close = document.createElement('button');
        close.type = 'button';
        close.className = 'mt-toast__close';
        const language = String(document.documentElement.lang || '').toLowerCase();
        const localizedClose = language.startsWith('pt')
          ? 'Fechar notificação'
          : (language.startsWith('es') ? 'Cerrar notificación' : 'Close notification');
        close.setAttribute('aria-label', o.closeLabel || localizedClose);
        close.innerHTML = '&times;';
        close.addEventListener('click', function () { dismiss(node); });

        node.appendChild(icon);
        node.appendChild(body);
        node.appendChild(close);
        container.appendChild(node);

        // Auto-dismiss with pause on hover/focus.
        var start = function () {
            node._mtTimer = setTimeout(function () { dismiss(node); }, duration);
        };
        var stop = function () {
            if (node._mtTimer) { clearTimeout(node._mtTimer); node._mtTimer = null; }
        };
        node.addEventListener('mouseenter', stop);
        node.addEventListener('mouseleave', start);
        node.addEventListener('focusin', stop);
        node.addEventListener('focusout', start);
        start();

        return {
            dismiss: function () { dismiss(node); },
            update: function (newMsg) { msgEl.textContent = String(newMsg); }
        };
    }

    // Start loading the shared component styles before the first toast is requested.
    ensureStylesheet();

    window.toast = toast;

    // Back-compat shim — pages currently call showNotification(msg, type).
    // Only install if no app-specific one already exists.
    if (typeof window.showNotification !== 'function' || window.showNotification._isStub) {
        window.showNotification = function (message, type) {
            return toast(message, { type: type || 'info' });
        };
    }
})();
