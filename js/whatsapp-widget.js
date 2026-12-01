/**
 * Sales + support widget — floating button that expands into a panel offering
 * WhatsApp chats at +1 (424) 234-5402 and Telegram at @minitiendai_bot.
 *
 * Usage:
 *   <script src="js/whatsapp-widget.js" defer></script>
 *   <!-- optional: customize via data attributes on <body> -->
 *   <body data-whatsapp-message="Hola, quiero ayuda con mi tienda">
 *
 * Design goals:
 *  • Zero layout impact until it renders (injected into DOM on DOMContentLoaded).
 *  • Respects prefers-reduced-motion — no entrance bounce if user opts out.
 *  • Uses system font + inline SVG so it never blocks on external assets.
 *  • Accessible: real <a>, aria-expanded, focus-visible ring, keyboard reachable.
 *  • Matches brand: vibrant gradient ring + WhatsApp green + glassmorphism panel.
 *  • Dismissable (sessionStorage) so it never blocks UX after one interaction.
 *  • Exposes window.MT_WHATSAPP for other scripts (CTAs, prompts, etc.).
 */
(function () {
    'use strict';

    var SUPPORT_E164 = '14242345402';
    var SUPPORT_DISPLAY = '+1 (424) 234-5402';
    var TELEGRAM_HANDLE = '@minitiendai_bot';
    var TELEGRAM_URL = 'https://t.me/minitiendai_bot';
    var DISMISS_KEY = 'wa_widget_dismissed_v1';

    var MESSAGES = {
        es: {
            tooltip: '¿Hablamos? Ventas y soporte por WhatsApp o Telegram',
            heading: '¿En qué te ayudamos?',
            sub: 'Respondemos en minutos por WhatsApp o Telegram',
            phoneLabel: 'Escríbenos por WhatsApp',
            sales: 'Ventas por WhatsApp',
            salesDesc: 'Planes premium, dominios y demos',
            salesMsg: 'Hola, me interesa MiniTienda AI. Quisiera información sobre planes premium y dominios.',
            support: 'Soporte por WhatsApp',
            supportDesc: 'Ayuda técnica con tu tienda',
            supportMsg: 'Hola, necesito ayuda técnica con mi tienda en MiniTienda AI.',
            telegram: 'Telegram',
            telegramDesc: 'Chatea con nosotros en ' + TELEGRAM_HANDLE,
            ariaOpen: 'Abrir panel de contacto',
            ariaClose: 'Cerrar panel de contacto',
            dismiss: 'Cerrar',
            online: 'En línea ahora',
        },
        en: {
            tooltip: 'Need help? Chat sales or support on WhatsApp or Telegram',
            heading: 'How can we help?',
            sub: 'We reply in minutes on WhatsApp or Telegram',
            phoneLabel: 'Message us on WhatsApp',
            sales: 'WhatsApp Sales',
            salesDesc: 'Premium plans, domains and demos',
            salesMsg: 'Hi, I am interested in MiniTienda AI. I would like info on premium plans and domains.',
            support: 'WhatsApp Support',
            supportDesc: 'Technical help with your store',
            supportMsg: 'Hi, I need technical help with my MiniTienda AI store.',
            telegram: 'Telegram',
            telegramDesc: 'Chat with us at ' + TELEGRAM_HANDLE,
            ariaOpen: 'Open contact panel',
            ariaClose: 'Close contact panel',
            dismiss: 'Dismiss',
            online: 'Online now',
        },
        pt: {
            tooltip: 'Vamos conversar? Vendas e suporte por WhatsApp ou Telegram',
            heading: 'Como podemos ajudar?',
            sub: 'Respondemos em minutos por WhatsApp ou Telegram',
            phoneLabel: 'Fale conosco pelo WhatsApp',
            sales: 'Vendas por WhatsApp',
            salesDesc: 'Planos premium, domínios e demonstrações',
            salesMsg: 'Olá, tenho interesse no MiniTiendAI. Gostaria de informações sobre planos premium e domínios.',
            support: 'Suporte por WhatsApp',
            supportDesc: 'Ajuda técnica com sua loja',
            supportMsg: 'Olá, preciso de ajuda técnica com minha loja no MiniTiendAI.',
            telegram: 'Telegram',
            telegramDesc: 'Converse com a gente no ' + TELEGRAM_HANDLE,
            ariaOpen: 'Abrir painel de contato',
            ariaClose: 'Fechar painel de contato',
            dismiss: 'Fechar',
            online: 'Online agora',
        }
    };

    function buildUrl(message) {
        var base = 'https://wa.me/' + SUPPORT_E164;
        if (!message) return base;
        return base + '?text=' + encodeURIComponent(message);
    }

    function detectLanguage() {
        var htmlLang = '';
        try {
            htmlLang = String(document.documentElement.getAttribute('lang') || '').toLowerCase();
        } catch (_) { /* no documentElement */ }
        if (htmlLang.indexOf('en') === 0) return 'en';
        if (htmlLang.indexOf('pt') === 0) return 'pt';
        try {
            // Same key js/i18n.js setLanguage() writes. The previous
            // 'preferredLanguage' key had no writer, so it never matched.
            var stored = String(localStorage.getItem('minitiendai_language') || '').toLowerCase();
            if (stored.indexOf('en') === 0) return 'en';
            if (stored.indexOf('pt') === 0) return 'pt';
        } catch (_) { /* localStorage blocked */ }
        return 'es';
    }

    function injectStyles() {
        if (document.getElementById('mt-wa-widget-styles')) return;
        var style = document.createElement('style');
        style.id = 'mt-wa-widget-styles';
        style.textContent = [
            // Container
            '.mt-wa-widget{position:fixed;right:22px;bottom:22px;z-index:9998;font-family:"Outfit",system-ui,-apple-system,sans-serif}',
            // Tooltip (collapsed state)
            '.mt-wa-widget__tooltip{position:absolute;right:80px;bottom:14px;background:#0f172a;color:#fff;padding:10px 14px;border-radius:14px;font-size:13px;font-weight:500;box-shadow:0 10px 30px rgba(15,23,42,.25);max-width:230px;line-height:1.35;display:none;animation:mt-wa-fade .25s ease-out}',
            '.mt-wa-widget__tooltip::after{content:"";position:absolute;right:-6px;top:50%;transform:translateY(-50%);border:6px solid transparent;border-left-color:#0f172a}',
            '.mt-wa-widget__tooltip-close{position:absolute;top:4px;right:8px;background:none;border:none;color:rgba(255,255,255,.55);font-size:14px;cursor:pointer;padding:2px;line-height:1}',
            '.mt-wa-widget__tooltip-close:hover{color:#fff}',
            '.mt-wa-widget.show-tip .mt-wa-widget__tooltip{display:block}',
            // FAB button
            '.mt-wa-widget__fab{width:64px;height:64px;border-radius:50%;background:linear-gradient(135deg,#25D366 0%,#128C7E 100%);color:#fff;display:flex;align-items:center;justify-content:center;box-shadow:0 10px 30px rgba(37,211,102,.45),0 0 0 3px rgba(255,255,255,.85);transition:transform .25s cubic-bezier(.34,1.56,.64,1),box-shadow .25s ease;cursor:pointer;position:relative;border:none;padding:0}',
            '.mt-wa-widget__fab:hover{transform:scale(1.07);box-shadow:0 14px 38px rgba(37,211,102,.55),0 0 0 3px rgba(255,255,255,.95)}',
            '.mt-wa-widget__fab:focus-visible{outline:3px solid #fff;outline-offset:3px}',
            '.mt-wa-widget__fab svg{width:34px;height:34px;transition:transform .3s ease}',
            '.mt-wa-widget.open .mt-wa-widget__fab{transform:rotate(90deg) scale(.92)}',
            '.mt-wa-widget.open .mt-wa-widget__fab svg{transform:rotate(-90deg)}',
            '.mt-wa-widget__pulse{position:absolute;inset:-4px;border-radius:50%;border:3px solid #25D366;opacity:.6;animation:mt-wa-pulse 2.2s ease-out infinite;pointer-events:none}',
            '.mt-wa-widget.open .mt-wa-widget__pulse{display:none}',
            // Panel
            '.mt-wa-widget__panel{position:absolute;right:0;bottom:80px;width:340px;max-width:calc(100vw - 44px);background:#fff;border-radius:22px;box-shadow:0 24px 60px rgba(15,23,42,.22),0 4px 16px rgba(15,23,42,.08);overflow:hidden;transform:translateY(16px) scale(.96);opacity:0;visibility:hidden;pointer-events:none;transition:opacity .25s ease,transform .3s cubic-bezier(.34,1.56,.64,1);border:1px solid rgba(226,232,240,.8)}',
            '.mt-wa-widget.open .mt-wa-widget__panel{transform:translateY(0) scale(1);opacity:1;visibility:visible;pointer-events:auto}',
            '.mt-wa-widget.open .mt-wa-widget__panel *{visibility:visible}',
            // Panel header
            '.mt-wa-widget__head{padding:22px 22px 18px;background:linear-gradient(135deg,#128C7E 0%,#25D366 60%,#34de7a 100%);color:#fff;position:relative;overflow:hidden}',
            '.mt-wa-widget__head::before{content:"";position:absolute;top:-30px;right:-30px;width:140px;height:140px;background:radial-gradient(circle,rgba(255,255,255,.18) 0%,transparent 70%);border-radius:50%}',
            '.mt-wa-widget__head::after{content:"";position:absolute;bottom:-40px;left:-20px;width:120px;height:120px;background:radial-gradient(circle,rgba(255,255,255,.12) 0%,transparent 70%);border-radius:50%}',
            '.mt-wa-widget__head-row{display:flex;align-items:center;gap:12px;position:relative;z-index:1}',
            '.mt-wa-widget__avatar{width:46px;height:46px;border-radius:50%;background:rgba(255,255,255,.22);display:flex;align-items:center;justify-content:center;backdrop-filter:blur(8px);flex-shrink:0;border:2px solid rgba(255,255,255,.4)}',
            '.mt-wa-widget__avatar svg{width:26px;height:26px;color:#fff}',
            '.mt-wa-widget__title{font-size:1.05rem;font-weight:700;margin:0;line-height:1.2}',
            '.mt-wa-widget__sub{font-size:.78rem;opacity:.92;margin-top:2px;display:flex;align-items:center;gap:6px}',
            '.mt-wa-widget__dot{width:8px;height:8px;border-radius:50%;background:#a7f3d0;box-shadow:0 0 0 3px rgba(167,243,208,.4);animation:mt-wa-dot 1.6s ease-in-out infinite}',
            '.mt-wa-widget__close{position:absolute;top:8px;right:8px;background:rgba(255,255,255,.18);border:none;min-width:calc(var(--control-min-size,44px) + 2px);min-height:calc(var(--control-min-size,44px) + 2px);width:calc(var(--control-min-size,44px) + 2px);height:calc(var(--control-min-size,44px) + 2px);border-radius:50%;color:#fff;font-size:16px;cursor:pointer;display:flex;align-items:center;justify-content:center;transition:background .2s ease;z-index:2}',
            '.mt-wa-widget__close:hover{background:rgba(255,255,255,.32)}',
            '.mt-wa-widget__greeting{position:relative;z-index:1;margin-top:14px;font-size:.9rem;line-height:1.45;background:rgba(255,255,255,.15);padding:10px 14px;border-radius:14px;border-top-left-radius:4px;backdrop-filter:blur(4px)}',
            // Panel body
            '.mt-wa-widget__body{padding:14px;background:#f8fafc}',
            '.mt-wa-widget__option{display:flex;align-items:center;gap:14px;padding:14px;background:#fff;border-radius:14px;text-decoration:none;color:inherit;margin-bottom:10px;border:1.5px solid transparent;transition:all .22s cubic-bezier(.4,0,.2,1);cursor:pointer;box-shadow:0 1px 3px rgba(15,23,42,.04)}',
            '.mt-wa-widget__option:hover{transform:translateX(4px);border-color:#25D366;box-shadow:0 6px 20px rgba(37,211,102,.18);color:inherit}',
            '.mt-wa-widget__option:last-child{margin-bottom:0}',
            '.mt-wa-widget__opt-icon{width:42px;height:42px;border-radius:12px;display:flex;align-items:center;justify-content:center;flex-shrink:0;font-size:18px;color:#fff}',
            '.mt-wa-widget__opt-icon--sales{background:linear-gradient(135deg,#25D366 0%,#128C7E 100%);box-shadow:0 4px 12px rgba(37,211,102,.3)}',
            '.mt-wa-widget__opt-icon--support{background:linear-gradient(135deg,#25D366 0%,#128C7E 100%);box-shadow:0 4px 12px rgba(37,211,102,.3)}',
            '.mt-wa-widget__opt-icon--telegram{background:linear-gradient(135deg,#29b6f6 0%,#0088cc 100%);box-shadow:0 4px 12px rgba(0,136,204,.35)}',
            '.mt-wa-widget__opt-text{flex:1;min-width:0}',
            '.mt-wa-widget__opt-title{font-size:.95rem;font-weight:600;color:#0f172a;line-height:1.2}',
            '.mt-wa-widget__opt-desc{font-size:.78rem;color:#64748b;margin-top:2px;line-height:1.3}',
            '.mt-wa-widget__opt-arrow{color:#e2e8f0;font-size:14px;transition:transform .2s ease,color .2s ease}',
            '.mt-wa-widget__option:hover .mt-wa-widget__opt-arrow{color:#25D366;transform:translateX(3px)}',
            // Panel footer
            '.mt-wa-widget__foot{padding:12px 16px;background:#fff;border-top:1px solid rgba(226,232,240,.8);display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:.78rem;color:#64748b}',
            '.mt-wa-widget__foot-phone{display:flex;align-items:center;gap:6px;color:#0f172a;font-weight:600;text-decoration:none}',
            '.mt-wa-widget__foot-phone:hover{color:#25D366}',
            '.mt-wa-widget__foot-phone i{color:#25D366}',
            // Animations
            '@keyframes mt-wa-pulse{0%{transform:scale(1);opacity:.55}100%{transform:scale(1.45);opacity:0}}',
            '@keyframes mt-wa-fade{from{opacity:0;transform:translateX(8px)}to{opacity:1;transform:translateX(0)}}',
            '@keyframes mt-wa-dot{0%,100%{opacity:1}50%{opacity:.4}}',
            '@media (prefers-reduced-motion: reduce){.mt-wa-widget__pulse{animation:none;display:none}.mt-wa-widget__fab,.mt-wa-widget__panel,.mt-wa-widget__option,.mt-wa-widget__tooltip,.mt-wa-widget__dot{transition:none;animation:none}}',
            // Mobile
            '@media (max-width:640px){.mt-wa-widget{right:14px;bottom:14px}.mt-wa-widget__fab{width:58px;height:58px}.mt-wa-widget__fab svg{width:30px;height:30px}.mt-wa-widget__panel{width:calc(100vw - 28px);right:0;bottom:72px}.mt-wa-widget__tooltip{display:none !important}}',
            // Dark theme support
            '[data-theme="dark"] .mt-wa-widget__panel{background:#0f172a;border-color:rgba(51,65,85,.5)}',
            '[data-theme="dark"] .mt-wa-widget__body{background:#020617}',
            '[data-theme="dark"] .mt-wa-widget__option{background:#1e293b;box-shadow:none}',
            '[data-theme="dark"] .mt-wa-widget__opt-title{color:#f1f5f9}',
            '[data-theme="dark"] .mt-wa-widget__foot{background:#0f172a;border-top-color:rgba(51,65,85,.5)}',
            '[data-theme="dark"] .mt-wa-widget__foot-phone{color:#f1f5f9}',
        ].join('');
        document.head.appendChild(style);
    }

    function alreadyDismissed() {
        try { return sessionStorage.getItem(DISMISS_KEY) === '1'; } catch (_) { return false; }
    }

    function markDismissed() {
        try { sessionStorage.setItem(DISMISS_KEY, '1'); } catch (_) { /* no-op */ }
    }

    var WA_SVG = '<svg viewBox="0 0 32 32" fill="currentColor" aria-hidden="true" focusable="false"><path d="M19.11 17.205c-.372 0-1.088 1.39-1.518 1.39a.63.63 0 0 1-.315-.1c-.802-.402-1.504-.817-2.163-1.447-.545-.516-1.146-1.29-1.46-1.963a.426.426 0 0 1-.073-.215c0-.33.99-.945.99-1.49 0-.143-.73-2.09-.832-2.335-.143-.372-.214-.487-.6-.487-.187 0-.36-.043-.53-.043-.302 0-.53.115-.746.315-.688.645-1.032 1.318-1.06 2.264v.114c-.015.99.472 1.977 1.017 2.78 1.23 1.82 2.506 3.41 4.554 4.34.616.287 2.035.888 2.722.888.817 0 2.15-.515 2.478-1.318.204-.502.26-1.003.26-1.547 0-.158-.058-.244-.2-.316-.275-.143-.615-.288-.89-.402-.2-.086-2.093-1.047-2.217-1.047zM16.115 1.858c-8.073 0-14.625 6.552-14.625 14.626 0 2.65.702 5.256 2.035 7.504L1.49 30l6.192-1.975a14.56 14.56 0 0 0 7.433 2.02h.003c8.072 0 14.625-6.552 14.625-14.626 0-8.073-6.556-14.625-14.627-14.625zm0 26.77c-2.335 0-4.627-.615-6.634-1.805l-.473-.287-4.91 1.564 1.59-4.785-.316-.487a12.094 12.094 0 0 1-1.85-6.427c0-6.704 5.45-12.162 12.163-12.162 3.247 0 6.3 1.262 8.596 3.56 2.293 2.292 3.562 5.345 3.55 8.59.002 6.703-5.454 12.238-12.155 12.238z"/></svg>';

    function el(tag, className, attrs) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (attrs) {
            for (var k in attrs) {
                if (Object.prototype.hasOwnProperty.call(attrs, k)) {
                    node.setAttribute(k, attrs[k]);
                }
            }
        }
        return node;
    }

    function buildOption(t, kind, iconClass, title, desc, msg, href) {
        var url = href || buildUrl(msg);
        var a = el('a', 'mt-wa-widget__option', {
            href: url,
            target: '_blank',
            rel: 'noopener noreferrer',
            'data-wa-kind': kind
        });
        var icon = el('div', 'mt-wa-widget__opt-icon mt-wa-widget__opt-icon--' + kind);
        icon.innerHTML = '<i class="' + iconClass + '" aria-hidden="true"></i>';
        var text = el('div', 'mt-wa-widget__opt-text');
        var titleEl = el('div', 'mt-wa-widget__opt-title');
        titleEl.textContent = title;
        var descEl = el('div', 'mt-wa-widget__opt-desc');
        descEl.textContent = desc;
        text.appendChild(titleEl);
        text.appendChild(descEl);
        var arrow = el('div', 'mt-wa-widget__opt-arrow');
        arrow.innerHTML = '<i class="fas fa-arrow-right" aria-hidden="true"></i>';
        a.appendChild(icon);
        a.appendChild(text);
        a.appendChild(arrow);
        a.addEventListener('click', function () {
            markDismissed();
            try {
                if (window.gtag) {
                    var eventName = kind === 'telegram' ? 'telegram_widget_click' : 'whatsapp_widget_click';
                    var channel = kind === 'telegram' ? TELEGRAM_HANDLE : SUPPORT_DISPLAY;
                    window.gtag('event', eventName, { kind: kind, channel: channel });
                }
            } catch (_) { /* analytics optional */ }
        });
        return a;
    }

    function render() {
        if (document.querySelector('.mt-wa-widget')) return;
        var body = document.body;
        if (!body) return;

        var lang = detectLanguage();
        var t = MESSAGES[lang] || MESSAGES.es;

        injectStyles();

        var container = el('div', 'mt-wa-widget', { 'data-testid': 'whatsapp-widget' });

        // Tooltip (shown briefly on first load)
        var tooltip = el('div', 'mt-wa-widget__tooltip');
        tooltip.textContent = t.tooltip;
        var tipClose = el('button', 'mt-wa-widget__tooltip-close', { type: 'button', 'aria-label': t.dismiss });
        tipClose.innerHTML = '&times;';
        tipClose.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            container.classList.remove('show-tip');
            markDismissed();
        });
        tooltip.appendChild(tipClose);
        container.appendChild(tooltip);

        // Panel (hidden until opened)
        var panel = el('div', 'mt-wa-widget__panel', { role: 'dialog', 'aria-label': t.heading });
        var head = el('div', 'mt-wa-widget__head');
        var headRow = el('div', 'mt-wa-widget__head-row');
        var avatar = el('div', 'mt-wa-widget__avatar');
        avatar.innerHTML = WA_SVG;
        var titleWrap = el('div');
        var titleEl = el('div', 'mt-wa-widget__title');
        titleEl.textContent = t.heading;
        var subEl = el('div', 'mt-wa-widget__sub');
        var dot = el('span', 'mt-wa-widget__dot');
        var subText = document.createTextNode(t.online);
        subEl.appendChild(dot);
        subEl.appendChild(subText);
        titleWrap.appendChild(titleEl);
        titleWrap.appendChild(subEl);
        headRow.appendChild(avatar);
        headRow.appendChild(titleWrap);
        head.appendChild(headRow);

        var greeting = el('div', 'mt-wa-widget__greeting');
        greeting.textContent = t.sub;
        head.appendChild(greeting);

        var headerClose = el('button', 'mt-wa-widget__close', { type: 'button', 'aria-label': t.ariaClose });
        headerClose.innerHTML = '<i class="fas fa-times" aria-hidden="true"></i>';
        head.appendChild(headerClose);

        panel.appendChild(head);

        var bodyWrap = el('div', 'mt-wa-widget__body');
        bodyWrap.appendChild(buildOption(t, 'sales', 'fab fa-whatsapp', t.sales, t.salesDesc, t.salesMsg));
        bodyWrap.appendChild(buildOption(t, 'support', 'fab fa-whatsapp', t.support, t.supportDesc, t.supportMsg));
        bodyWrap.appendChild(buildOption(t, 'telegram', 'fab fa-telegram-plane', t.telegram, t.telegramDesc, null, TELEGRAM_URL));
        panel.appendChild(bodyWrap);

        var foot = el('div', 'mt-wa-widget__foot');
        var footInfo = el('span', 'mt-wa-widget__foot-phone');
        footInfo.innerHTML = '<i class="fab fa-whatsapp" aria-hidden="true"></i> ' + SUPPORT_DISPLAY;
        var footHours = el('span');
        footHours.textContent = '24/7';
        foot.appendChild(footInfo);
        foot.appendChild(footHours);
        panel.appendChild(foot);

        container.appendChild(panel);

        // FAB
        var fab = el('button', 'mt-wa-widget__fab', {
            type: 'button',
            'aria-label': t.ariaOpen,
            'aria-expanded': 'false',
            'data-support-phone': SUPPORT_DISPLAY
        });
        fab.innerHTML = '<span class="mt-wa-widget__pulse" aria-hidden="true"></span>' + WA_SVG;
        container.appendChild(fab);

        body.appendChild(container);

        function openPanel() {
            container.classList.add('open');
            container.classList.remove('show-tip');
            fab.setAttribute('aria-expanded', 'true');
            fab.setAttribute('aria-label', t.ariaClose);
        }
        function closePanel() {
            container.classList.remove('open');
            fab.setAttribute('aria-expanded', 'false');
            fab.setAttribute('aria-label', t.ariaOpen);
        }
        function toggle() {
            if (container.classList.contains('open')) closePanel();
            else openPanel();
        }

        fab.addEventListener('click', function (e) {
            e.preventDefault();
            toggle();
            markDismissed();
        });
        headerClose.addEventListener('click', function (e) {
            e.preventDefault();
            closePanel();
        });
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && container.classList.contains('open')) closePanel();
        });
        document.addEventListener('click', function (e) {
            if (!container.contains(e.target) && container.classList.contains('open')) closePanel();
        });

        // Show tooltip after 4s if not dismissed
        if (!alreadyDismissed()) {
            setTimeout(function () {
                if (!container.classList.contains('open')) {
                    container.classList.add('show-tip');
                    setTimeout(function () {
                        container.classList.remove('show-tip');
                    }, 7000);
                }
            }, 4000);
        }

        // Expose programmatic open/close
        window.MT_WHATSAPP.openPanel = openPanel;
        window.MT_WHATSAPP.closePanel = closePanel;
        window.MT_WHATSAPP.togglePanel = toggle;
    }

    // Expose constants for other scripts (CTAs, prompts, etc.)
    window.MT_WHATSAPP = {
        phone: SUPPORT_DISPLAY,
        e164: SUPPORT_E164,
        telegramHandle: TELEGRAM_HANDLE,
        telegramUrl: TELEGRAM_URL,
        url: function (msg) { return buildUrl(msg || ''); },
        sales: function (msg) {
            var t = MESSAGES[detectLanguage()] || MESSAGES.es;
            return buildUrl(msg || t.salesMsg);
        },
        support: function (msg) {
            var t = MESSAGES[detectLanguage()] || MESSAGES.es;
            return buildUrl(msg || t.supportMsg);
        },
        telegram: function () { return TELEGRAM_URL; }
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', render, { once: true });
    } else {
        render();
    }
})();
