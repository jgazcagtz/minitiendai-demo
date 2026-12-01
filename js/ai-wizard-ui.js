// StoreCraft AI Wizard - Frontend Chat Logic
// Handles the multi-step agentic wizard conversation

// Wizard State
const wizardState = {
    step: 0, // 0 = type selection, 1-4 = conversation steps
    storeType: 'store',
    currency: '', // ISO 4217 code chosen at type selection; '' falls back to MXN
    conversationHistory: [],
    isLoading: false,
    storeData: null,
    designDirection: null, // { id, theme, designPreset, layoutId } picked in the design step
    whatsappNumber: '', // collected once before saving (publish channel gate)
    whatsappDeclined: false, // asked and skipped — never nag again this session
    industryExamplesShown: false // industry chips render once per conversation (step 1 greeting)
};

// Most-picked currencies surface as chips; the full supported list lives in
// the <select> beside them (mirrors server GENERATION_CURRENCIES).
const WIZARD_CURRENCY_CHIPS = Object.freeze(['MXN', 'USD', 'EUR', 'BRL', 'COP', 'ARS', 'CLP', 'PEN']);

// One-tap starting answers for the "describe your business" step. The four
// industries mirror production's top verticals (2026-11 growth data:
// comercio, moda, gastronomía, belleza) and pair a short chip label with a
// full ready-to-send description so a blank input never blocks step 1.
const WIZARD_INDUSTRY_EXAMPLES = Object.freeze([
    {
        label: ['Abarrotes', 'Groceries', 'Mercearia'],
        prompt: [
            'Vendo abarrotes y productos de despensa: arroz, frijol, aceites, enlatados y artículos de limpieza. Quiero recibir pedidos por WhatsApp con entrega a domicilio y recogida en tienda.',
            'I sell groceries and pantry staples: rice, beans, oils, canned goods and cleaning supplies. I want to take orders on WhatsApp with home delivery and in-store pickup.',
            'Vendo mantimentos e itens de despensa: arroz, feijão, óleos, enlatados e produtos de limpeza. Quero receber pedidos pelo WhatsApp com entrega e retirada na loja.'
        ]
    },
    {
        label: ['Ropa y moda', 'Clothing & fashion', 'Roupas e moda'],
        prompt: [
            'Tengo una tienda de ropa y accesorios: vestidos, camisas, bolsos y joyería para mujer y hombre. Vendo por catálogo y quiero recibir pedidos por WhatsApp.',
            'I run a clothing and accessories store: dresses, shirts, bags and jewelry for women and men. I sell from a catalog and want to take orders on WhatsApp.',
            'Tenho uma loja de roupas e acessórios: vestidos, camisas, bolsas e joias para mulheres e homens. Vendo por catálogo e quero receber pedidos pelo WhatsApp.'
        ]
    },
    {
        label: ['Comida y bebidas', 'Food & drinks', 'Alimentos e bebidas'],
        prompt: [
            'Preparo comida para llevar: tacos, guisados y bebidas. Quiero un menú con fotos y precios para que mis clientes me pidan por WhatsApp.',
            'I prepare food to go: tacos, stews and drinks. I want a menu with photos and prices so my customers can order from me on WhatsApp.',
            'Preparo comida para levar: tacos, guisados e bebidas. Quero um cardápio com fotos e preços para meus clientes pedirem pelo WhatsApp.'
        ]
    },
    {
        label: ['Belleza', 'Beauty', 'Beleza'],
        prompt: [
            'Tengo un salón de belleza y vendo productos de cuidado: shampoo, cremas, maquillaje y perfume. Quiero mostrar mi catálogo con precios y recibir pedidos por WhatsApp.',
            'I run a beauty salon and sell care products: shampoo, creams, makeup and fragrance. I want to show my catalog with prices and take orders on WhatsApp.',
            'Tenho um salão de beleza e vendo produtos de cuidado: shampoo, cremes, maquiagem e perfume. Quero mostrar meu catálogo com preços e receber pedidos pelo WhatsApp.'
        ]
    }
]);

function wizardIndustryExample(example) {
    const index = wizardState.language === 'en' ? 1 : wizardState.language === 'pt' ? 2 : 0;
    return { label: example.label[index] || example.label[0], prompt: example.prompt[index] || example.prompt[0] };
}

function wizardCurrencyList() {
    const list = Array.isArray(window.StoreFormat?.STORE_CURRENCIES) ? [...window.StoreFormat.STORE_CURRENCIES] : ['MXN'];
    if (wizardState.currency && !list.includes(wizardState.currency)) list.unshift(wizardState.currency);
    return list;
}

function normalizeWizardCurrency(value) {
    const token = String(value || '').trim().toUpperCase();
    return wizardCurrencyList().includes(token) ? token : '';
}

function currencyDisplayName(code) {
    try {
        // narrow symbol + code, e.g. "$ MXN" / "R$ BRL" — locale-independent.
        const formatted = new Intl.NumberFormat('es-MX', { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0 }).format(0);
        return `${formatted.replace(/[\d.,\s]/g, '').trim()} ${code}`.trim();
    } catch (_) {
        return code;
    }
}

function selectWizardCurrency(code) {
    const normalized = normalizeWizardCurrency(code);
    if (!normalized) return;
    wizardState.currency = normalized;
    window.aiWizardCurrency = normalized;
    document.querySelectorAll('.wizard-currency-chip').forEach(chip => {
        const active = chip.dataset.currency === normalized;
        chip.classList.toggle('active', active);
        chip.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    const select = document.getElementById('wizard-currency-select');
    if (select) select.value = normalized;
    persistWizardDraft();
}
window.selectWizardCurrency = selectWizardCurrency;

function isStoreStudioWizardEnabled() {
    return window.MiniTiendaFeatureFlags?.isEnabled?.('storeStudioV3') === true && Boolean(window.StoreStudio);
}

function getWizardCreationContext() {
    const uid = window.currentUser?.uid || firebase?.auth?.()?.currentUser?.uid;
    const draft = isStoreStudioWizardEnabled() ? window.StoreStudio.read(uid) : {};
    const runtime = window.StoreCraftAI?.getContext?.() || window.aiGenerationData || {};
    const context = {
        storeType: wizardState.storeType || runtime.storeType || draft.storeType || 'store',
        storeName: runtime.storeName || draft.businessName || '',
        storeDescription: runtime.storeDescription || draft.businessDescription || '',
        whatsappNumber: runtime.whatsappNumber || draft.whatsappNumber || wizardState.whatsappNumber || '',
        sourceLocale: window.StoreStudio?.normalizeLocale?.(runtime.sourceLocale || draft.sourceLocale || wizardState.language) || 'es',
        currency: normalizeWizardCurrency(wizardState.currency || runtime.currency || draft.currency) || 'MXN',
        industry: runtime.industry || draft.industry || '',
        theme: runtime.theme || draft.theme || '',
        designPreset: runtime.designPreset || draft.designPreset || '',
        layoutId: runtime.layoutId || draft.layoutId || '',
        operationKey: runtime.operationKey || draft.operationKey || ''
    };
    // A direction picked in the wizard's design step wins over stale
    // runtime/draft values. No pick → today's payload, byte for byte.
    const direction = wizardState.designDirection;
    if (direction) {
        context.theme = direction.theme || '';
        context.designPreset = direction.designPreset || '';
        context.layoutId = direction.layoutId || '';
    }
    return context;
}

function persistWizardDraft() {
    if (!isStoreStudioWizardEnabled()) return;
    const uid = window.currentUser?.uid || firebase?.auth?.().currentUser?.uid;
    const context = getWizardCreationContext();
    window.StoreStudio.write({
        creationMethod: 'ai',
        storeType: context.storeType,
        sourceLocale: context.sourceLocale,
        currency: context.currency,
        businessName: context.storeName,
        businessDescription: context.storeDescription,
        whatsappNumber: context.whatsappNumber,
        industry: context.industry,
        theme: context.theme,
        designPreset: context.designPreset,
        layoutId: context.layoutId,
        ...(context.operationKey ? { operationKey: context.operationKey } : {}),
        wizard: {
            step: wizardState.step,
            storeType: wizardState.storeType,
            language: wizardState.language || context.sourceLocale,
            conversationHistory: wizardState.conversationHistory.slice(-20),
            storeData: wizardState.storeData,
            designDirection: wizardState.designDirection || null
        }
    }, uid);
}

function restoreWizardDraft() {
    if (!isStoreStudioWizardEnabled()) return;
    const uid = window.currentUser?.uid || firebase?.auth?.()?.currentUser?.uid;
    const draft = window.StoreStudio.read(uid);
    const saved = draft?.wizard;
    if (!saved || typeof saved !== 'object') return;
    wizardState.step = Math.min(4, Math.max(0, Number(saved.step) || 0));
    wizardState.storeType = saved.storeType === 'menu' ? 'menu' : 'store';
    wizardState.currency = normalizeWizardCurrency(draft?.currency) || '';
    if (wizardState.currency) window.aiWizardCurrency = wizardState.currency;
    wizardState.language = window.StoreStudio.normalizeLocale(saved.language);
    wizardState.conversationHistory = Array.isArray(saved.conversationHistory) ? saved.conversationHistory.slice(-20) : [];
    wizardState.storeData = saved.storeData && typeof saved.storeData === 'object' ? saved.storeData : null;
    const direction = saved.designDirection;
    wizardState.designDirection = direction && typeof direction === 'object'
      && typeof direction.theme === 'string' && typeof direction.designPreset === 'string' && typeof direction.layoutId === 'string'
        ? { id: String(direction.id || ''), theme: direction.theme, designPreset: direction.designPreset, layoutId: direction.layoutId }
        : null;
}

const wizardSvgIcon = (path) => `<svg class="wizard-inline-svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${path}"></path></svg>`;
const wizardIcons = {
    store: wizardSvgIcon('M4 10h16v10H4V10zm2 2v6h12v-6H6zm1-8h10l3 4H4l3-4z'),
    menu: wizardSvgIcon('M7 2h2v20H7v-8H5V8c0-2.8.9-5 2-6zm8 0h2v8h2V2h2v20h-2V12h-4V2z'),
    box: wizardSvgIcon('m12 2 8 4.5v9L12 20l-8-4.5v-9L12 2zm0 2.3L7.1 7 12 9.7 16.9 7 12 4.3zM6 8.7v5.6l5 2.8v-5.6L6 8.7zm12 0-5 2.8v5.6l5-2.8V8.7z'),
    price: wizardSvgIcon('M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 16h-2v-2.1c-1.4-.2-2.6-.9-3.4-1.8l1.4-1.4c.8.8 1.8 1.3 3 1.3 1 0 1.7-.4 1.7-1.1 0-.8-.8-1-2.2-1.4-1.8-.5-3.4-1.1-3.4-3.1 0-1.5 1.1-2.7 2.9-3V4h2v1.4c1.1.2 2 .7 2.7 1.4l-1.4 1.4c-.6-.6-1.5-.9-2.4-.9-1 0-1.6.4-1.6 1 0 .7.7.9 2.1 1.3 1.9.5 3.5 1.2 3.5 3.2 0 1.6-1.1 2.8-2.9 3.1V18z')
};

// Get wizard API URL — always use same-origin relative path on production
// to avoid cross-origin CORS issues (e.g. minitiendai.com → ministoreai.vercel.app)
function getWizardApiUrl() {
    const hostname = window.location.hostname;

    // Localhost: allow localStorage override for development flexibility
    if (hostname === 'localhost' || hostname === '127.0.0.1') {
        const stored = localStorage.getItem('aiApiUrl');
        if (stored && !stored.includes('your-vercel-app')) {
            // Validate URL: only allow relative paths or same-origin / known Vercel URLs
            try {
                const parsed = new URL(stored, window.location.origin);
                const allowedHosts = [window.location.hostname, 'localhost', '127.0.0.1'];
                const isVercelApp = parsed.hostname.endsWith('.vercel.app');
                if (allowedHosts.includes(parsed.hostname) || isVercelApp) {
                    return parsed.href.replace('/generate-store', '/ai-wizard');
                }
                console.warn('Ignoring untrusted aiApiUrl override:', stored);
            } catch (e) {
                console.warn('Invalid aiApiUrl in localStorage:', stored);
            }
        }
        return '/api/ai-wizard';
    }

    // Production: always use relative path (same-origin, no CORS issues)
    return '/api/ai-wizard';
}

// Switch between Quick Generate and Wizard modes
function switchAIMode(mode) {
    cancelWizardRequest();
    const toggleBtns = document.querySelectorAll('.ai-mode-toggle button');
    toggleBtns.forEach(btn => {
        const isActive = btn.dataset.mode === mode;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    });

    const quickContainer = document.getElementById('quick-mode-container');
    const wizardContainer = document.getElementById('wizard-mode-container');

    if (mode === 'wizard') {
        restoreWizardDraft();
        if (quickContainer) quickContainer.classList.add('hidden');
        if (wizardContainer) {
            wizardContainer.classList.remove('hidden');
            // A restored draft replays its conversation; otherwise start at the type selector.
            if (wizardState.step > 0 && wizardState.conversationHistory.length > 0) {
                renderWizardConversation();
            } else {
                showTypeSelector();
            }
        }
    } else {
        if (quickContainer) quickContainer.classList.remove('hidden');
        if (wizardContainer) wizardContainer.classList.add('hidden');
    }
}

// Replay a restored draft into the chat so returning users see where they left off.
async function renderWizardConversation() {
    const chatContainer = document.getElementById('wizard-chat');
    if (chatContainer) {
        chatContainer.innerHTML = '';
        wizardState.conversationHistory.forEach(entry => {
            if (!entry || typeof entry.content !== 'string') return;
            addWizardMessage(entry.role === 'user' ? 'user' : 'ai', entry.content);
        });
        if (wizardState.step >= 4) {
            await ensureWizardDesignThumbnails();
            renderWizardDirectionPicker();
        }
        if (wizardState.storeData) {
            showWizardStorePreview(wizardState.storeData);
        }
    }
    updateWizardStepUI(wizardState.step);
}

function wizardLang() {
    const langSelect = document.getElementById('ai-language-toggle-embedded') || document.getElementById('ai-language-toggle');
    return (langSelect && langSelect.value) || wizardState.language || 'es';
}

function wizardText(es, en, pt) {
    const lang = wizardLang();
    if (lang === 'en') return en;
    if (lang === 'pt') return pt;
    return es;
}

// Show animated store type selector cards
function showTypeSelector() {
    const chatContainer = document.getElementById('wizard-chat');
    if (!chatContainer) return;

    const selectedCurrency = wizardState.currency || 'MXN';
    const chips = WIZARD_CURRENCY_CHIPS
        .map(code => `<button type="button" class="wizard-currency-chip${code === selectedCurrency ? ' active' : ''}" data-currency="${code}" aria-pressed="${code === selectedCurrency ? 'true' : 'false'}">${escapeHtml(currencyDisplayName(code))}</button>`)
        .join('');
    const placeholder = WIZARD_CURRENCY_CHIPS.includes(selectedCurrency)
        ? wizardText('Otra moneda…', 'Other currency…', 'Outra moeda…')
        : currencyDisplayName(selectedCurrency);
    const options = wizardCurrencyList()
        .map(code => `<option value="${code}">${escapeHtml(currencyDisplayName(code))}</option>`)
        .join('');

    chatContainer.innerHTML = `
    <div class="wizard-type-selector">
      <div class="wizard-type-heading">
        <h2 class="wizard-type-title">${wizardText('¿Qué quieres crear?', 'What do you want to create?', 'O que você quer criar?')}</h2>
        <p class="wizard-type-subtitle">${wizardText('Elige el tipo y te guiaré paso a paso', 'Pick a type and I will guide you step by step', 'Escolha o tipo e eu guio você passo a passo')}</p>
      </div>
      <div class="wizard-type-grid">
        <button type="button" class="wizard-type-card" data-type="store">
          <span class="wizard-type-icon wizard-type-icon--store">${wizardIcons.store}</span>
          <span class="wizard-type-name">${wizardText('Tienda Online', 'Online Store', 'Loja Online')}</span>
          <span class="wizard-type-desc">${wizardText('Productos físicos y digitales', 'Physical and digital products', 'Produtos físicos e digitais')}</span>
        </button>
        <button type="button" class="wizard-type-card" data-type="menu">
          <span class="wizard-type-icon wizard-type-icon--menu">${wizardIcons.menu}</span>
          <span class="wizard-type-name">${wizardText('Menú Digital', 'Digital Menu', 'Cardápio Digital')}</span>
          <span class="wizard-type-desc">${wizardText('Restaurantes y cafeterías', 'Restaurants and coffee shops', 'Restaurantes e cafeterias')}</span>
        </button>
      </div>
      <div class="wizard-currency-row" role="group" aria-label="${wizardText('Moneda de tu negocio', 'Your business currency', 'Moeda do seu negócio')}">
        <span class="wizard-currency-label">${wizardText('Moneda de precios:', 'Price currency:', 'Moeda dos preços:')}</span>
        <div class="wizard-currency-chips">${chips}</div>
        <select id="wizard-currency-select" class="wizard-currency-select" aria-label="${wizardText('Otra moneda', 'Other currency', 'Outra moeda')}">
          <option value="">${escapeHtml(placeholder)}</option>
          ${options}
        </select>
      </div>
      <p class="wizard-currency-hint">${wizardText(
        'Los pagos integrados con tarjeta siguen en pesos mexicanos; con otras monedas puedes vender por WhatsApp y enlaces de pago.',
        'Card payments through the platform still run in Mexican pesos; with other currencies you sell via WhatsApp and payment links.',
        'Os pagamentos com cartão pela plataforma continuam em pesos mexicanos; com outras moedas você vende por WhatsApp e links de pagamento.'
      )}</p>
    </div>
  `;

    chatContainer.querySelectorAll('.wizard-type-card').forEach(card => {
        card.addEventListener('click', () => selectWizardType(card.dataset.type));
    });
    chatContainer.querySelectorAll('.wizard-currency-chip').forEach(chip => {
        chip.addEventListener('click', () => selectWizardCurrency(chip.dataset.currency));
    });
    const currencySelect = chatContainer.querySelector('#wizard-currency-select');
    if (currencySelect) {
        currencySelect.addEventListener('change', () => {
            if (currencySelect.value) selectWizardCurrency(currencySelect.value);
        });
    }

    // The chat input only makes sense once a type is chosen and the steps begin.
    const inputArea = document.getElementById('wizard-input-area');
    if (inputArea) inputArea.classList.add('hidden');
}

// Select store type and start wizard
function selectWizardType(type) {
    if (wizardState.isLoading) return;
    wizardState.storeType = type;
    startWizard();
}
window.selectWizardType = selectWizardType;

// Start the wizard conversation
async function startWizard() {
    cancelWizardRequest();
    // Reset state
    wizardState.step = 1;
    wizardState.conversationHistory = [];
    wizardState.storeData = null;
    wizardState.industryExamplesShown = false;
    updateWizardStepUI(1);

    // Clear chat
    const chatContainer = document.getElementById('wizard-chat');
    if (chatContainer) chatContainer.innerHTML = '';

    const inputArea = document.getElementById('wizard-input-area');
    if (inputArea) inputArea.classList.remove('hidden');

    // Read language from existing dropdown if present
    const langSelect = document.getElementById('ai-language-toggle-embedded') || document.getElementById('ai-language-toggle');
    wizardState.language = langSelect ? langSelect.value : 'es';
    persistWizardDraft();

    // Send initial request to get the AI greeting
    await callWizardAPI('');
}

// Send a message in the wizard
async function sendWizardMessage(overrideText) {
    if (wizardState.isLoading) return;
    // Step 0 shows the type selector; the conversation only starts after a type is chosen.
    if (wizardState.step < 1) return;

    const input = document.getElementById('wizard-input');
    const text = overrideText || (input ? input.value.trim() : '');

    if (!text) return;

    // Clear input
    if (input && !overrideText) input.value = '';

    // Add user message to chat
    addWizardMessage('user', text);

    // Call the wizard API
    await callWizardAPI(text);
}

function cancelWizardRequest() {
    wizardState.pendingRequest?.controller.abort();
    wizardState.pendingRequest = null;
    wizardState.isLoading = false;
    setWizardLoading(false);
}

function wizardRequestIdentity() {
    return JSON.stringify({
        uid: firebase.auth().currentUser?.uid || '',
        step: wizardState.step,
        language: wizardState.language || 'es',
        context: getWizardCreationContext()
    });
}

// Call the wizard API. Retries are explicit and retain the failed merchant input.
// Conversational steps (1-3) request SSE and render tokens progressively; the
// final structured frame carries the same payload as the classic JSON path,
// which remains the fallback for every non-streaming response.
async function callWizardAPI(userInput) {
    if (wizardState.isLoading) return;
    wizardState.isLoading = true;
    setWizardLoading(true);
    const controller = new AbortController();
    const request = { controller, identity: wizardRequestIdentity() };
    wizardState.pendingRequest = request;
    wizardState.retryInput = userInput;
    const isCurrentRequest = () => wizardState.pendingRequest === request &&
        request.identity === wizardRequestIdentity();
    // Cover authentication, headers and response-body consumption with one deadline.
    const timeoutId = setTimeout(() => controller.abort(), 65000);
    const wantsStream = wizardState.step < 4;
    // Wizard funnel telemetry (2026-11 audit): between store_creation_started
    // and store_created this flow used to be invisible. Consent-gated like
    // every growth event.
    window.MiniTiendGrowth?.record('wizard_step_submitted', { step: wizardState.step, stream: wantsStream });
    if (wizardState.step >= 4) {
        window.MiniTiendGrowth?.record('wizard_generation_started', { store_type: wizardState.storeType });
    }
    const stopGenerationFeedback = wizardState.step >= 4 ? startWizardGenerationFeedback() : null;

    try {
        // Get Firebase auth token for authenticated API calls
        let authToken = '';
        try {
            const currentUser = firebase.auth().currentUser;
            if (currentUser) {
                authToken = await currentUser.getIdToken();
            }
        } catch (e) {
            console.warn('Could not get auth token:', e.message);
        }
        if (!isCurrentRequest()) return;

        const response = await fetch(getWizardApiUrl(), {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Requested-With': 'XMLHttpRequest',
                ...(wantsStream ? { 'Accept': 'text/event-stream' } : {}),
                ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
            },
            body: JSON.stringify({
                step: wizardState.step,
                userInput: userInput,
                conversationHistory: wizardState.conversationHistory,
                storeType: wizardState.storeType,
                language: wizardState.language || 'es',
                context: getWizardCreationContext(),
                ...(wantsStream ? { stream: true } : {})
            }),
            signal: controller.signal
        });

        if (!response.ok) {
            let errorMsg = `HTTP ${response.status}`;
            try {
                const errBody = await response.json();
                errorMsg = errBody.error?.message || errBody.message || (typeof errBody.error === 'string' ? errBody.error : errorMsg);
            } catch (_) { /* body not JSON */ }

            if (response.status === 401) {
                throw new Error(wizardState.language === 'es'
                    ? 'Sesión expirada. Recarga la página e inicia sesión de nuevo.'
                    : 'Session expired. Reload the page and log in again.');
            }
            throw new Error(errorMsg);
        }

        const contentType = typeof response.headers?.get === 'function'
            ? String(response.headers.get('content-type') || '')
            : '';
        if (wantsStream && contentType.includes('text/event-stream') &&
            response.body && typeof response.body.getReader === 'function') {
            const streamed = await consumeWizardStream(response, isCurrentRequest);
            if (!isCurrentRequest()) {
                streamed.bubble?.remove();
                return;
            }
            if (!streamed.data) {
                // The SSE channel died mid-stream (final-frame failure or a
                // dropped connection). One automatic retry through the classic
                // JSON path — same payload, no stream request, same deadline —
                // instead of making the merchant press Retry themselves. If
                // that also fails, the interrupt error below surfaces.
                try {
                    const jsonRetry = await fetch(getWizardApiUrl(), {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            'X-Requested-With': 'XMLHttpRequest',
                            ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
                        },
                        body: JSON.stringify({
                            step: wizardState.step,
                            userInput: userInput,
                            conversationHistory: wizardState.conversationHistory,
                            storeType: wizardState.storeType,
                            language: wizardState.language || 'es',
                            context: getWizardCreationContext()
                        }),
                        signal: controller.signal
                    });
                    if (!jsonRetry.ok) throw new Error(`HTTP ${jsonRetry.status}`);
                    const jsonData = await jsonRetry.json();
                    if (!isCurrentRequest()) return;
                    await handleWizardData(jsonData);
                    return;
                } catch (_) { /* fall through to the interrupt error */ }
                throw new Error(wizardState.language === 'pt' ? 'A conexão foi interrompida. Tente novamente.' :
                    (wizardState.language === 'en' ? 'The connection was interrupted. Please retry.' : 'La conexión se interrumpió. Intenta de nuevo.'));
            }
            await handleWizardData(streamed.data, streamed.bubble);
            return;
        }

        const data = await response.json();
        if (!isCurrentRequest()) return;
        await handleWizardData(data);

    } catch (error) {
        if (!isCurrentRequest()) return;
        console.error('Wizard error:', error);
        window.MiniTiendGrowth?.record(wizardState.step >= 4 ? 'wizard_generation_failed' : 'wizard_step_failed', {
            step: wizardState.step,
            code: String(error?.code || error?.serverCode || error?.name || 'error').slice(0, 60)
        });
        const isTimeout = error.name === 'AbortError';
        const msg = isTimeout
            ? (wizardState.language === 'pt' ? 'A solicitação demorou demais. Tente novamente.' :
                (wizardState.language === 'en' ? 'The request took too long. Please retry.' : 'La solicitud tardó demasiado. Intenta de nuevo.'))
            : `${error.message || 'Hubo un error de conexión. Por favor intenta de nuevo.'}`;
        addWizardMessage('ai', msg);
        const labels = wizardState.language === 'pt' ? ['Tentar novamente', 'Modo rápido'] :
            (wizardState.language === 'en' ? ['Retry', 'Quick mode'] : ['Reintentar', 'Modo rápido']);
        addWizardSuggestions([{ id: 'retry', label: labels[0] }, { id: 'quick', label: labels[1] }]);
    } finally {
        clearTimeout(timeoutId);
        stopGenerationFeedback?.();
        if (wizardState.pendingRequest === request) {
            wizardState.pendingRequest = null;
            wizardState.isLoading = false;
            setWizardLoading(false);
        }
    }
}

// ── Design direction picker (design choice before the final generation) ──

// The wizard has no dedicated industry field; the directions group off the
// brief the merchant already told us (draft identity + their chat messages).
function wizardBriefHaystack() {
    const context = getWizardCreationContext();
    const parts = [context.industry, context.storeName, context.storeDescription];
    wizardState.conversationHistory.forEach(entry => {
        if (entry?.role === 'user' && typeof entry.content === 'string') parts.push(entry.content);
    });
    return parts.filter(Boolean).join(' ').slice(0, 400);
}

async function ensureWizardDesignThumbnails() {
    try {
        await window.DashboardFeatures?.load?.('design');
    } catch (_) { /* the picker renders without previews */ }
}

function renderWizardDirectionPicker() {
    const chatContainer = document.getElementById('wizard-chat');
    if (!chatContainer || !window.StoreStudio || !isStoreStudioWizardEnabled()) return;
    chatContainer.querySelectorAll(':scope > .wizard-directions').forEach(node => node.remove());

    const directions = window.StoreStudio.getSurpriseDirections(wizardBriefHaystack(), wizardState.storeType);
    // The design feature is awaited before this render, but a non-string
    // return (feature-loader facade) must never interpolate into markup.
    const thumbnailMarkup = direction => {
        const markup = window.StoreDesignThumbnails?.createMarkup
            ? window.StoreDesignThumbnails.createMarkup({ preset: direction.designPreset, layoutId: direction.layoutId, theme: direction.theme, label: direction.label })
            : '';
        return typeof markup === 'string' ? markup : '';
    };
    const pickedId = wizardState.designDirection?.id || 'auto';
    const autoCard = `
      <button type="button" class="wizard-direction wizard-direction-auto${pickedId === 'auto' ? ' selected' : ''}"
        data-direction-id="auto" aria-pressed="${pickedId === 'auto' ? 'true' : 'false'}">
        <span class="wizard-direction-preview" aria-hidden="true"><i class="fas fa-wand-magic-sparkles"></i></span>
        <strong>${wizardText('Deja que la IA elija', 'Let the AI choose', 'Deixe a IA escolher')}</strong>
        <span>${wizardText('Selección automática según tu giro', 'Automatic pick for your business', 'Escolha automática para o seu ramo')}</span>
      </button>`;
    const directionCards = directions.map(direction => `
      <button type="button" class="wizard-direction${pickedId === direction.id ? ' selected' : ''}"
        data-direction-id="${escapeHtml(direction.id)}" aria-pressed="${pickedId === direction.id ? 'true' : 'false'}">
        <span class="wizard-direction-preview" aria-hidden="true">${thumbnailMarkup(direction)}</span>
        <strong>${escapeHtml(direction.label)}</strong>
        <span>${escapeHtml(direction.description)}</span>
      </button>`).join('');

    const picker = document.createElement('div');
    picker.className = 'wizard-directions';
    picker.setAttribute('role', 'group');
    picker.setAttribute('aria-label', wizardText('Elige una dirección de diseño', 'Pick a design direction', 'Escolha uma direção de design'));
    picker.innerHTML = `
      <div class="wizard-directions-heading">
        <strong>${wizardText('¿Cómo quieres que se vea?', 'How should it look?', 'Como você quer que fique?')}</strong>
        <span>${wizardText('Elige el estilo antes de generar; puedes dejarlo a la IA.', 'Pick a style before generating; you can leave it to the AI.', 'Escolha o estilo antes de gerar; você pode deixar para a IA.')}</span>
      </div>
      <div class="wizard-direction-grid">${autoCard}${directionCards}</div>
    `;
    chatContainer.appendChild(picker);
    window.StoreDesignThumbnails?.mount?.(picker);
    picker.querySelectorAll('.wizard-direction').forEach(button => {
        button.addEventListener('click', () => applyWizardDesignDirection(button.dataset.directionId, directions));
    });
    scrollWizardToBottom();
}

function applyWizardDesignDirection(directionId, directions) {
    const id = String(directionId || 'auto');
    const picked = id === 'auto'
        ? null
        : (Array.isArray(directions) ? directions : []).find(direction => direction.id === id) || null;
    wizardState.designDirection = picked
        ? { id: picked.id, theme: picked.theme, designPreset: picked.designPreset, layoutId: picked.layoutId }
        : null;
    document.querySelectorAll('.wizard-direction').forEach(button => {
        const selected = button.dataset.directionId === (wizardState.designDirection ? wizardState.designDirection.id : 'auto');
        button.classList.toggle('selected', selected);
        button.setAttribute('aria-pressed', selected ? 'true' : 'false');
    });
    persistWizardDraft();
}

// Shared post-processing for both response shapes (classic JSON and the SSE
// final frame). streamBubble, when present, is the progressively-rendered AI
// message created by consumeWizardStream; it is finalized in place instead of
// appending a second bubble.
async function handleWizardData(data, streamBubble) {
    if (!data.success || !['conversation', 'generation_complete'].includes(data.type)) {
        const errMsg = typeof data.error === 'string' ? data.error : (data.error?.message || data.message || 'Wizard API error');
        throw new Error(errMsg);
    }
    if (data.type === 'generation_complete' && (!data.storeData?.store?.name ||
        !Array.isArray(data.storeData.categories) || !data.storeData.categories.length ||
        !Array.isArray(data.storeData.products) || !data.storeData.products.length)) {
        throw new Error(wizardState.language === 'pt' ? 'A loja gerada está incompleta. Tente novamente.' :
            (wizardState.language === 'en' ? 'The generated store is incomplete. Please retry.' : 'La tienda generada está incompleta. Intenta de nuevo.'));
    }

    // Update conversation history from server
    if (data.conversationHistory) {
        wizardState.conversationHistory = data.conversationHistory;
    }

    // Render the AI message
    if (streamBubble) {
        const bubble = streamBubble.querySelector('.message-bubble');
        if (bubble) bubble.innerHTML = formatWizardMessage(data.message);
        scrollWizardToBottom();
    } else {
        addWizardMessage('ai', data.message);
    }

    // Show suggestions
    if (data.suggestions && data.suggestions.length > 0) {
        addWizardSuggestions(data.suggestions);
    }

    // The step-1 greeting is the blank-input moment: industry example chips
    // give four one-tap answers drawn from production's top verticals.
    if (data.type === 'conversation' && wizardState.step === 1) {
        addWizardIndustryExamples();
    }

    // Handle step progression
    if (data.type === 'conversation' && data.nextStep) {
        wizardState.step = data.nextStep;
        updateWizardStepUI(data.nextStep);
        if (data.nextStep === 4) {
            await ensureWizardDesignThumbnails();
            renderWizardDirectionPicker();
        }
    }

    // Handle completed generation
    if (data.type === 'generation_complete' && data.storeData) {
        wizardState.storeData = data.storeData;
        window.MiniTiendGrowth?.record('wizard_generation_succeeded', {
            store_type: wizardState.storeType,
            product_count: Array.isArray(data.storeData.products) ? data.storeData.products.length : 0
        });
        showWizardStorePreview(data.storeData);
    }
    persistWizardDraft();
}

// After a successful save the wizard must not keep the generated package:
// reopening it would replay a stale preview whose "Guardar" creates a second
// store. Called from saveGeneratedStore (js/ai-assistant.js).
function resetWizardStateAfterSave() {
    wizardState.step = 0;
    wizardState.storeType = 'store';
    wizardState.currency = '';
    wizardState.conversationHistory = [];
    wizardState.isLoading = false;
    wizardState.storeData = null;
    wizardState.designDirection = null;
    wizardState.whatsappNumber = '';
    wizardState.whatsappDeclined = false;
    wizardState.industryExamplesShown = false;
}

function applyWizardSseLine(line, handleFrame) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    try {
        handleFrame(JSON.parse(trimmed.slice(5)));
    } catch (_) { /* partial or non-JSON frame */ }
}

// Consumes the wizard SSE response: {"t":delta} frames stream into a live
// bubble; the trailing {"result":{...}} frame carries the processed payload.
// Returns { data, bubble } — data is null when the stream errored or ended
// without a result (the caller then falls into its retry flow).
async function consumeWizardStream(response, isCurrentRequest) {
    const chatContainer = document.getElementById('wizard-chat');
    let streamBubble = null;
    let full = '';
    let result = null;
    let sawError = false;

    const ensureBubble = () => {
        if (streamBubble || !chatContainer) return;
        const typing = chatContainer.querySelector('.wizard-typing');
        if (typing) typing.remove();
        streamBubble = document.createElement('div');
        streamBubble.className = 'wizard-message ai';
        streamBubble.innerHTML = '<div class="message-avatar"><i class="fas fa-hat-wizard"></i></div><div class="message-bubble"></div>';
        chatContainer.appendChild(streamBubble);
    };

    const handleFrame = (frame) => {
        if (typeof frame.t === 'string' && frame.t) {
            full += frame.t;
            if (!isCurrentRequest()) return;
            ensureBubble();
            const bubble = streamBubble?.querySelector('.message-bubble');
            if (bubble) {
                bubble.textContent = full;
                scrollWizardToBottom();
            }
        } else if (frame.result && typeof frame.result === 'object') {
            result = frame.result;
        } else if (frame.error) {
            sawError = true;
        }
    };

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';
            lines.forEach((line) => applyWizardSseLine(line, handleFrame));
        }
        applyWizardSseLine(buffer + decoder.decode(), handleFrame);
    } catch (streamError) {
        streamBubble?.remove();
        throw streamError;
    } finally {
        try { reader.releaseLock(); } catch (_) { /* noop */ }
    }

    if (sawError || !result) {
        streamBubble?.remove();
        return { data: null, bubble: null };
    }
    return { data: result, bubble: streamBubble };
}

// Add a message to the wizard chat
function addWizardMessage(role, text) {
    const chatContainer = document.getElementById('wizard-chat');
    if (!chatContainer) return;

    // Remove typing indicator if present
    const typing = chatContainer.querySelector('.wizard-typing');
    if (typing) typing.remove();

    // Remove existing suggestions
    const existingSuggestions = chatContainer.querySelector('.wizard-suggestions');
    if (existingSuggestions) existingSuggestions.remove();

    const messageEl = document.createElement('div');
    messageEl.className = `wizard-message ${role}`;

    const avatarIcon = role === 'ai' ? 'fas fa-hat-wizard' : 'fas fa-user';

    messageEl.innerHTML = `
    <div class="message-avatar"><i class="${avatarIcon}"></i></div>
    <div class="message-bubble">${formatWizardMessage(text)}</div>
  `;

    chatContainer.appendChild(messageEl);
    scrollWizardToBottom();
}

// Add suggestion chips
function addWizardSuggestions(suggestions) {
    const chatContainer = document.getElementById('wizard-chat');
    if (!chatContainer) return;

    const suggestionsEl = document.createElement('div');
    suggestionsEl.className = 'wizard-suggestions';

    suggestions.forEach((suggestion, index) => {
        const normalized = normalizeWizardSuggestion(suggestion);
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `wizard-chip${normalized.id === 'save' || (index === 0 && normalized.id === 'regenerate') ? ' primary' : ''}`;
        chip.dataset.actionId = normalized.id || 'message';
        chip.textContent = normalized.label;
        chip.onclick = () => handleWizardChipClick(normalized.id, normalized.label);
        suggestionsEl.appendChild(chip);
    });

    chatContainer.appendChild(suggestionsEl);
    scrollWizardToBottom();
}

// Industry example chips for the step-1 greeting: a short label that sends a
// full, ready-to-send business description. Rendered once per conversation so
// answering step 1 (or a server-suggested industry) does not duplicate them.
function addWizardIndustryExamples() {
    const chatContainer = document.getElementById('wizard-chat');
    if (!chatContainer || wizardState.industryExamplesShown) return;
    wizardState.industryExamplesShown = true;

    const wrapper = document.createElement('div');
    wrapper.className = 'wizard-suggestions wizard-industry-examples';
    WIZARD_INDUSTRY_EXAMPLES.forEach(example => {
        const { label, prompt } = wizardIndustryExample(example);
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'wizard-chip';
        chip.dataset.industryExample = label;
        chip.textContent = label;
        chip.onclick = () => sendWizardMessage(prompt);
        wrapper.appendChild(chip);
    });
    chatContainer.appendChild(wrapper);
    scrollWizardToBottom();
}

function normalizeWizardSuggestion(suggestion) {
    const label = typeof suggestion === 'string'
        ? suggestion
        : String(suggestion?.label || suggestion?.text || '');
    const requestedId = typeof suggestion === 'object' ? String(suggestion?.id || suggestion?.actionId || '') : '';
    if (['save', 'edit', 'preview', 'regenerate'].includes(requestedId)) return { id: requestedId, label };
    const comparable = label.toLocaleLowerCase('en');
    if (/guardar|salvar|save/.test(comparable)) return { id: 'save', label };
    if (/preview|vista previa|pre-visualiza/.test(comparable)) return { id: 'preview', label };
    if (/editar|edit|mudar algo|cambiar algo/.test(comparable)) return { id: 'edit', label };
    if (/regenerar|regenerate|gerar novamente|generar de nuevo/.test(comparable)) return { id: 'regenerate', label };
    if (/reintentar|retry/.test(comparable)) return { id: 'retry', label };
    if (/modo rápido|quick mode|modo rapido/.test(comparable)) return { id: 'quick', label };
    return { id: requestedId, label };
}

// Handle suggestion chip clicks
function handleWizardChipClick(actionId, label) {
    if (wizardState.isLoading && actionId !== 'quick') return;
    // Handle special actions
    if (actionId === 'quick') {
        switchAIMode('quick');
        return;
    }

    if (actionId === 'retry') {
        callWizardAPI(wizardState.retryInput || '');
        return;
    }

    if (actionId === 'save') {
        saveWizardStore();
        return;
    }

    if (actionId === 'preview') {
        previewWizardStore();
        return;
    }

    if (actionId === 'regenerate') {
        wizardState.step = 4;
        persistWizardDraft();
        sendWizardMessage(wizardState.language === 'pt' ? 'Gerar novamente' : (wizardState.language === 'en' ? 'Generate again' : 'Generar de nuevo'));
        return;
    }

    if (actionId === 'edit') {
        if (isStoreStudioWizardEnabled()) {
            const context = getWizardCreationContext();
            const uid = window.currentUser?.uid || firebase?.auth?.().currentUser?.uid;
            window.StoreStudio.write({
                step: 3,
                businessName: context.storeName,
                businessDescription: context.storeDescription,
                whatsappNumber: context.whatsappNumber,
                sourceLocale: context.sourceLocale,
                currency: context.currency,
                wizard: {
                    step: wizardState.step,
                    storeType: wizardState.storeType,
                    language: wizardState.language,
                    conversationHistory: wizardState.conversationHistory.slice(-20),
                    storeData: wizardState.storeData
                }
            }, uid);
            window.showBusinessCreationModal?.();
        } else {
            wizardState.step = 3;
            updateWizardStepUI(3);
        }
        return;
    }

    // Default: send as user message
    sendWizardMessage(label);
}

// Show typing indicator
function setWizardLoading(isLoading) {
    const chatContainer = document.getElementById('wizard-chat');
    const sendBtn = document.getElementById('wizard-send-btn');
    const input = document.getElementById('wizard-input');

    if (sendBtn) sendBtn.disabled = isLoading;
    if (input) input.disabled = isLoading;
    if (chatContainer) chatContainer.setAttribute('aria-busy', isLoading ? 'true' : 'false');

    if (isLoading && chatContainer) {
        // Remove existing suggestions
        const existing = chatContainer.querySelector('.wizard-suggestions');
        if (existing) existing.remove();

        const typingEl = document.createElement('div');
        typingEl.className = 'wizard-typing';
        typingEl.innerHTML = `
      <div class="message-avatar"><i class="fas fa-hat-wizard"></i></div>
      <div class="typing-dots">
        <span></span><span></span><span></span>
      </div>
    `;
        chatContainer.appendChild(typingEl);
        scrollWizardToBottom();
    } else if (!isLoading && chatContainer) {
        const typing = chatContainer.querySelector('.wizard-typing');
        if (typing) typing.remove();
    }
}

// Step 4 is one blocking call that can legally take up to 65 s; the
// dots-only typing indicator looked frozen the whole time (2026-11 audit).
// Port the quick-mode honest-elapsed pattern: real seconds, no fake stages.
function startWizardGenerationFeedback() {
    const chatContainer = document.getElementById('wizard-chat');
    const typingDots = chatContainer?.querySelector('.wizard-typing .typing-dots');
    if (!typingDots) return () => {};
    const statusEl = document.createElement('div');
    statusEl.className = 'wizard-typing-status';
    statusEl.style.cssText = 'font-size:0.8rem;color:var(--text-secondary);margin-top:4px;';
    typingDots.parentElement.appendChild(statusEl);
    const startedAt = Date.now();
    const update = () => {
        const elapsed = Math.max(0, Math.round((Date.now() - startedAt) / 1000));
        statusEl.textContent = elapsed >= 30
            ? wizardText('Sigue trabajando — las generaciones largas son normales…', 'Still working — long generations are normal…', 'Ainda trabalhando — gerações longas são normais…')
            : wizardText(`Generando tu tienda… (${elapsed} s)`, `Generating your store… (${elapsed}s)`, `Gerando sua loja… (${elapsed}s)`);
    };
    update();
    const interval = setInterval(update, 1000);
    return () => clearInterval(interval);
}

// One question, once, right before saving: without a WhatsApp number the
// store cannot pass the publish channel gate (js/store-capabilities.js
// resolver) — the wizard never asked, so every wizard store arrived
// un-publishable (2026-11 audit). Stored into the same whatsappNumber field
// quick mode already uses.
function wizardStoreHasOrderChannel(context, storeData) {
    return Boolean(context?.whatsappNumber || storeData?.phone || storeData?.whatsapp || storeData?.whatsappNumber
        || storeData?.paypalMeLink || storeData?.mercadoPagoLink);
}

function promptWizardWhatsApp() {
    return new Promise(resolve => {
        const chatContainer = document.getElementById('wizard-chat');
        if (!chatContainer) { resolve(null); return; }
        chatContainer.querySelectorAll(':scope > .wizard-whatsapp-ask').forEach(node => node.remove());
        const ask = document.createElement('div');
        ask.className = 'wizard-whatsapp-ask';
        ask.innerHTML = `
          <div class="wizard-message ai">
            <div class="message-avatar"><i class="fas fa-hat-wizard"></i></div>
            <div class="message-bubble">
              <p>${escapeHtml(wizardText('¿A qué número de WhatsApp llegarán tus pedidos? Tu tienda lo necesita para publicarse.', 'Which WhatsApp number should receive your orders? Your store needs it to be publishable.', 'Para qual número de WhatsApp chegam seus pedidos? Sua loja precisa dele para poder ser publicada.'))}</p>
              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;align-items:center;">
                <input type="tel" inputmode="tel" autocomplete="tel" class="wizard-whatsapp-input"
                  placeholder="${escapeHtml(wizardText('Ej. 55 1234 5678', 'e.g. 555 123 4567', 'ex. 11 91234 5678'))}"
                  style="flex:1;min-width:150px;" aria-label="WhatsApp" />
                <button type="button" class="btn btn-primary wizard-whatsapp-save">${escapeHtml(wizardText('Guardar número', 'Save number', 'Salvar número'))}</button>
                <button type="button" class="btn btn-outline wizard-whatsapp-skip">${escapeHtml(wizardText('Por ahora no', 'Not now', 'Agora não'))}</button>
              </div>
              <p class="wizard-whatsapp-error" style="display:none;color:var(--danger,#dc3545);font-size:0.8rem;margin:6px 0 0;"></p>
            </div>
          </div>`;
        chatContainer.appendChild(ask);
        const input = ask.querySelector('.wizard-whatsapp-input');
        const errorEl = ask.querySelector('.wizard-whatsapp-error');
        const done = value => { ask.remove(); resolve(value); };
        const submit = () => {
            const normalized = window.MiniTiendAIStoreCapabilities?.normalizeWhatsAppPhone?.(
                input.value, getWizardCreationContext().sourceLocale);
            if (!normalized) {
                errorEl.textContent = wizardText('Ese número no parece completo. Incluye lada/código de área.',
                    'That number looks incomplete. Include the area code.',
                    'Esse número parece incompleto. Inclua o DDD.');
                errorEl.style.display = 'block';
                return;
            }
            done(normalized);
        };
        input.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); submit(); } });
        ask.querySelector('.wizard-whatsapp-save').onclick = submit;
        ask.querySelector('.wizard-whatsapp-skip').onclick = () => done(null);
        scrollWizardToBottom();
        try { input.focus(); } catch (_) { /* container detached */ }
    });
}

async function ensureWizardWhatsApp(context) {
    if (wizardStoreHasOrderChannel(context, wizardState.storeData)) return;
    if (wizardState.whatsappDeclined) return;
    const answer = await promptWizardWhatsApp();
    if (answer) {
        wizardState.whatsappNumber = answer;
        window.aiGenerationData = window.aiGenerationData || {};
        window.aiGenerationData.whatsappNumber = answer;
        addWizardMessage('ai', wizardText('Listo: tus pedidos llegarán a ese WhatsApp.',
            'Done — your orders will arrive on that WhatsApp.',
            'Pronto — seus pedidos chegarão nesse WhatsApp.'));
    } else {
        wizardState.whatsappDeclined = true;
        addWizardMessage('ai', wizardText('Sin problema. Podrás agregarlo después en Configuración antes de publicar.',
            'No problem. You can add it later in Settings before publishing.',
            'Sem problema. Você pode adicionar depois em Configurações antes de publicar.'));
    }
}

// Update step progress UI
function updateWizardStepUI(step) {
    const dots = document.querySelectorAll('.wizard-step-dot');
    const lines = document.querySelectorAll('.wizard-step-line');
    const label = document.getElementById('wizard-step-label');

    dots.forEach((dot, i) => {
        const dotStep = i + 1;
        dot.classList.remove('active', 'completed');
        if (dotStep < step) dot.classList.add('completed');
        if (dotStep === step) dot.classList.add('active');
    });

    lines.forEach((line, i) => {
        line.classList.toggle('completed', i < step - 1);
    });

    if (label) {
        const translations = { es: 'Paso', en: 'Step', pt: 'Etapa' };
        label.textContent = `${translations[wizardState.language] || translations.es} ${Math.min(step, 4)}/4`;
    }
}

// Show store preview from wizard
function showWizardStorePreview(storeData) {
    const chatContainer = document.getElementById('wizard-chat');
    if (!chatContainer) return;

    if (typeof window.normalizeGeneratedStoreData === 'function') {
        window.normalizeGeneratedStoreData(storeData, getWizardCreationContext());
    }

    const { store, categories, products } = storeData;
    const design = window.StoreDesign || window.MiniTiendAIStoreDesign;
    const uiLocale = wizardState.language || 'es';
    const presetLabel = design?.getDesignPresetLabel
        ? design.getDesignPresetLabel(store.designPreset, uiLocale)
        : (typeof window.getDesignPresetLabel === 'function'
            ? window.getDesignPresetLabel(store.designPreset)
            : (store.designPreset || 'essentials'));
    const themeLabel = design?.getThemeLabel
        ? design.getThemeLabel(store.theme, uiLocale)
        : (store.theme || '');

    // Price range uses the shared storefront money formatter and the store's
    // currency/locale; unconfirmed prices (merchant has not set one) are
    // excluded rather than displayed as a real amount.
    const money = value => (typeof window.StoreFormat?.formatMoney === 'function' && value != null && Number.isFinite(Number(value)))
        ? window.StoreFormat.formatMoney(Number(value), {
            currency: storeData.currency || 'MXN',
            locale: storeData.sourceLocale || wizardState.language || 'es'
          })
        : '';
    const confirmedPrices = products
        .filter(p => p.priceStatus !== 'unconfirmed' && p.price != null && Number.isFinite(Number(p.price)))
        .map(p => Number(p.price));
    const minPrice = confirmedPrices.length > 0 ? Math.min(...confirmedPrices) : null;
    const maxPrice = confirmedPrices.length > 0 ? Math.max(...confirmedPrices) : null;
    const priceRange = minPrice != null ? `${money(minPrice)} — ${money(maxPrice)}` : '';
    const unconfirmedCount = products.filter(p => p.priceStatus === 'unconfirmed' || p.price == null).length;

    // Get first 4 products for mini grid
    const previewProducts = products.slice(0, 4);

    const previewEl = document.createElement('div');
    previewEl.className = 'wizard-message ai';
    previewEl.innerHTML = `
    <div class="message-avatar"><i class="fas fa-hat-wizard"></i></div>
    <div class="message-bubble" style="width: min(340px, 100%);">
      <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 10px;">
        <i class="fas fa-store" style="color: #6366f1;"></i>
        <strong style="font-size: 1.05rem;">${escapeHtml(store.name)}</strong>
      </div>
      <p style="font-size: 0.83rem; color: var(--text-secondary); margin: 0 0 14px; line-height: 1.5;">${escapeHtml(store.description)}</p>

      <!-- Mini product grid -->
      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 14px;">
        ${previewProducts.map(p => `
          <div style="background: var(--bg-muted); border-radius: 10px; padding: 10px; text-align: center;">
            ${typeof window.renderGeneratedProductPreviewMedia === 'function'
                ? window.renderGeneratedProductPreviewMedia(p, true)
                : `<div style="font-size: 1.2rem; margin-bottom: 4px; color: #6366f1;">${wizardIcons.box}</div>`}
            <div style="font-size: 0.72rem; font-weight: 600; color: var(--text-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(p.name)}</div>
            <div style="font-size: 0.7rem; color: var(--primary-color, #6366f1); font-weight: 700;">${p.priceStatus === 'unconfirmed' || p.price == null ? '· · ·' : escapeHtml(money(p.price) || '')}</div>
          </div>
        `).join('')}
      </div>

      <!-- Stats row -->
      <div style="display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px;">
        <span style="background: var(--bg-muted); padding: 4px 10px; border-radius: 12px; font-size: 0.75rem; font-weight: 600;">
          <i class="fas fa-palette" style="color: #6366f1;"></i> ${escapeHtml(themeLabel)}
        </span>
        <span style="background: var(--bg-muted); padding: 4px 10px; border-radius: 12px; font-size: 0.75rem; font-weight: 600;">
          <i class="fas fa-layer-group" style="color: #6366f1;"></i> ${escapeHtml(presetLabel)}
        </span>
        <span style="background: var(--bg-muted); padding: 4px 10px; border-radius: 12px; font-size: 0.75rem; font-weight: 600;">
          <i class="fas fa-tags" style="color: #6366f1;"></i> ${categories.length} ${wizardText('categorías', 'categories', 'categorias')}
        </span>
        <span style="background: var(--bg-muted); padding: 4px 10px; border-radius: 12px; font-size: 0.75rem; font-weight: 600;">
          <i class="fas fa-box" style="color: #6366f1;"></i> ${products.length} ${wizardText('productos', 'products', 'produtos')}
        </span>
        <span style="background: var(--bg-muted); padding: 4px 10px; border-radius: 12px; font-size: 0.75rem; font-weight: 600;">
          <i class="fas fa-camera" style="color: #6366f1;"></i> ${products.filter(p => p.imageUrl || p.image).length}/${products.length} ${wizardText('con foto', 'with photo', 'com foto')}
        </span>
      </div>

      ${priceRange ? `<div style="display: inline-flex; align-items: center; gap: 6px; font-size: 0.82rem; font-weight: 600; color: var(--text-secondary);">${wizardIcons.price} ${priceRange}</div>` : ''}
      ${unconfirmedCount > 0 ? `<div style="font-size: 0.75rem; margin-top: 6px; color: var(--warning, #b45309); font-weight: 600;">${wizardText(`${unconfirmedCount} precio por confirmar`, `${unconfirmedCount} price${unconfirmedCount === 1 ? '' : 's'} to confirm`, `${unconfirmedCount} preço a confirmar`)}</div>` : ''}
    </div>
  `;

    chatContainer.appendChild(previewEl);
    scrollWizardToBottom();
}

// Save wizard-generated store (reuses existing saveGeneratedStore)
async function saveWizardStore() {
    if (!wizardState.storeData) {
        addWizardMessage('ai', wizardText(
            'No hay tienda para guardar. Completa el proceso primero.',
            'There is no store to save yet. Finish the process first.',
            'Não há loja para salvar. Complete o processo primeiro.'));
        return;
    }

    // Ask for the order WhatsApp before the store is persisted: without it
    // the publish gate blocks every wizard store (see ensureWizardWhatsApp).
    await ensureWizardWhatsApp(getWizardCreationContext());

    const context = getWizardCreationContext();
    if (typeof window.normalizeGeneratedStoreData === 'function') {
        window.normalizeGeneratedStoreData(wizardState.storeData, context);
    }

    // Use the existing save mechanism
    window.generatedStoreData = {
        ...wizardState.storeData,
        whatsappNumber: context.whatsappNumber,
        sourceLocale: context.sourceLocale,
        currency: context.currency,
        operationKey: context.operationKey,
        storeType: context.storeType
    };

    if (typeof saveGeneratedStore === 'function') {
        await saveGeneratedStore();
    } else if (window.StoreCraftAI && typeof window.StoreCraftAI.save === 'function') {
        await window.StoreCraftAI.save();
    } else {
        addWizardMessage('ai', wizardText(
            'Error: función de guardado no disponible. Intenta con el modo rápido.',
            'Error: save function unavailable. Try quick mode instead.',
            'Erro: função de salvamento indisponível. Tente o modo rápido.'));
    }
}

// Preview wizard store
function previewWizardStore() {
    if (!wizardState.storeData) return;

    const context = getWizardCreationContext();

    if (typeof window.normalizeGeneratedStoreData === 'function') {
        window.normalizeGeneratedStoreData(wizardState.storeData, context);
    }

    // Use existing preview mechanism
    window.generatedStoreData = {
        ...wizardState.storeData,
        whatsappNumber: context.whatsappNumber,
        sourceLocale: context.sourceLocale,
        operationKey: context.operationKey,
        storeType: context.storeType,
        // Forward the chosen currency — the preview used to render MXN for
        // 17/18 currencies (ui-audit 2026-10-17 P5).
        currency: context.currency || wizardState.currency || 'MXN'
    };

    if (typeof previewGeneratedStore === 'function') {
        previewGeneratedStore();
    } else if (window.StoreCraftAI && typeof window.StoreCraftAI.preview === 'function') {
        window.StoreCraftAI.preview();
    }
}

// Format wizard message (convert markdown-like to HTML)
function formatWizardMessage(text) {
    const safe = escapeHtml(text);
    return safe
        .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
        .replace(/\*(.*?)\*/g, '<em>$1</em>')
        .replace(/\n/g, '<br>');
}

// Scroll chat to bottom
function scrollWizardToBottom() {
    const chat = document.getElementById('wizard-chat');
    if (chat) {
        requestAnimationFrame(() => {
            chat.scrollTop = chat.scrollHeight;
        });
    }
}
// (Enter-key binding lives in js/dashboard-feature-loader.js, which loads this
// script lazily after DOMContentLoaded has already fired.)

// Make switchAIMode global
window.switchAIMode = switchAIMode;
window.sendWizardMessage = sendWizardMessage;
