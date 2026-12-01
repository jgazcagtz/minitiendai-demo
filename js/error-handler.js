(function () {
    if (typeof window === 'undefined') return;

    var lastShown = 0;
    var COOLDOWN_MS = 8000;

    // Trilingual user-facing copy. Locale follows the shared resolver when
    // utils.js is loaded, else <html lang>, else Spanish.
    var COPY = {
        es: {
            saved: 'La operación se guardó, pero no pudimos actualizar una parte de la vista.',
            withLabel: 'No pudimos completar la acción con {label}. Tus cambios siguen en pantalla; inténtalo de nuevo.',
            unexpected: 'Ocurrió un error inesperado. Intenta la acción nuevamente.',
            labels: {
                'product-modal': 'el producto',
                'category-modal': 'la categoría',
                'business-creation-modal': 'el negocio',
                'create-order-modal': 'el pedido',
                'add-order-item-modal': 'el artículo del pedido',
                'order-detail-modal': 'el pedido',
                'coupon-modal': 'el cupón'
            }
        },
        en: {
            saved: 'The operation was saved, but we could not update part of the view.',
            withLabel: 'We could not complete the action with {label}. Your changes are still on screen; please try again.',
            unexpected: 'An unexpected error occurred. Please try the action again.',
            labels: {
                'product-modal': 'the product',
                'category-modal': 'the category',
                'business-creation-modal': 'the business',
                'create-order-modal': 'the order',
                'add-order-item-modal': 'the order item',
                'order-detail-modal': 'the order',
                'coupon-modal': 'the coupon'
            }
        },
        pt: {
            saved: 'A operação foi salva, mas não conseguimos atualizar parte da visualização.',
            withLabel: 'Não conseguimos concluir a ação com {label}. Suas alterações continuam na tela; tente novamente.',
            unexpected: 'Ocorreu um erro inesperado. Tente a ação novamente.',
            labels: {
                'product-modal': 'o produto',
                'category-modal': 'a categoria',
                'business-creation-modal': 'o negócio',
                'create-order-modal': 'o pedido',
                'add-order-item-modal': 'o item do pedido',
                'order-detail-modal': 'o pedido',
                'coupon-modal': 'o cupom'
            }
        }
    };

    function resolveCopy() {
        var locale;
        try {
            locale = typeof window.resolveLocale === 'function'
                ? window.resolveLocale()
                : String((document.documentElement && document.documentElement.lang) || 'es').split('-')[0].toLowerCase();
        } catch (_) {
            locale = 'es';
        }
        return COPY[locale] || COPY.es;
    }

    function notifyUser(msg, type) {
        var now = Date.now();
        if (now - lastShown < COOLDOWN_MS) return;
        lastShown = now;
        if (typeof window.toast !== 'function') {
            // Pages that load error-handler without toast.js must not swallow
            // global errors silently — keep a console fallback.
            console.warn('[error-handler]', msg);
            return;
        }
        try {
            window.toast(msg, { type: type || 'error', duration: 5000 });
        } catch (_) {
            console.warn('[error-handler]', msg);
        }
    }

    function getActionContext() {
        var modal = typeof window.getActiveModal === 'function'
            ? window.getActiveModal()
            : Array.prototype.slice.call(document.querySelectorAll('.modal.show:not(.hidden)')).pop();
        var labels = resolveCopy().labels;
        var form = modal && modal.querySelector ? modal.querySelector('form') : null;
        return {
            modalId: modal && modal.id ? modal.id : '',
            label: modal && labels[modal.id] ? labels[modal.id] : '',
            state: (form && form.dataset.operationState) || (modal && modal.dataset.operationState) || 'idle'
        };
    }

    function getActionMessage(context) {
        var copy = resolveCopy();
        if (context.state === 'saved') {
            return copy.saved;
        }
        if (context.label) {
            return copy.withLabel.replace('{label}', context.label);
        }
        return copy.unexpected;
    }

    function reportRuntimeError(kind, detail) {
        var context = getActionContext();
        var sourceDetail = detail && typeof detail === 'object' ? detail : { message: String(detail || '') };
        var diagnostic = {
            kind: kind,
            message: sourceDetail.message || String(detail || 'Unknown error'),
            source: sourceDetail.source || '',
            line: sourceDetail.line || 0,
            column: sourceDetail.column || 0,
            stack: sourceDetail.stack || '',
            activeModal: context.modalId || null,
            action: context.label || null,
            operationState: context.state
        };
        console.error('[' + kind + ']', diagnostic);
        notifyUser(getActionMessage(context), context.state === 'saved' ? 'warning' : 'error');
        try {
            window.dispatchEvent(new CustomEvent('app-runtime-error', {
                detail: diagnostic
            }));
        } catch (_) { /* diagnostics must never raise another UI error */ }
    }

    window.onerror = function (msg, src, line, col, error) {
        reportRuntimeError('Global', {
            message: String(msg || 'Unknown error'),
            source: src || '',
            line: line || 0,
            column: col || 0,
            stack: error && error.stack ? String(error.stack) : ''
        });
        return false;
    };

    window.onunhandledrejection = function (event) {
        var reason = event.reason;
        reportRuntimeError('UnhandledPromise', {
            message: reason && reason.message ? String(reason.message) : String(reason || 'Unhandled rejection'),
            source: '',
            line: 0,
            column: 0,
            stack: reason && reason.stack ? String(reason.stack) : ''
        });
    };
})();
