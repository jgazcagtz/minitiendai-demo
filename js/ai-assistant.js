// StoreCraft AI Assistant - Completely Redesigned
// Handles AI-powered store generation using DeepSeek API via Vercel

// Configuration
// API URL can be configured via:
// 1. localStorage.setItem('aiApiUrl', 'https://your-api-url.com/api/generate-store')
// 2. Or update the default below
function getApiUrl() {
  const hostname = window.location.hostname;

  // Localhost: allow localStorage override for development flexibility
  if (hostname === 'localhost' || hostname === '127.0.0.1') {
    const storedUrl = localStorage.getItem('aiApiUrl');
    if (storedUrl && !storedUrl.includes('your-vercel-app')) {
      // Validate URL: only allow relative paths or same-origin / known Vercel URLs
      try {
        const parsed = new URL(storedUrl, window.location.origin);
        const allowedHosts = [window.location.hostname, 'localhost', '127.0.0.1'];
        const isVercelApp = parsed.hostname.endsWith('.vercel.app');
        if (allowedHosts.includes(parsed.hostname) || isVercelApp) {
          return parsed.href;
        }
        console.warn('Ignoring untrusted aiApiUrl override:', storedUrl);
      } catch (e) {
        console.warn('Invalid aiApiUrl in localStorage:', storedUrl);
      }
    }
    return 'http://localhost:3000/api/generate-store';
  }

  // Production: always use relative path (same-origin, no CORS issues)
  return '/api/generate-store';
}

const AI_ASSISTANT_CONFIG = {
  get apiUrl() {
    return getApiUrl();
  },
  defaultLanguage: 'es',
  supportedLanguages: ['es', 'en', 'pt'],
  maxRetries: 3,
  // Leave enough headroom to receive the server's bounded timeout response.
  timeout: 65000
};

const AI_PROMPT_UI_MAX_LENGTH = 1800;

// State management
let aiAssistantState = {
  isGenerating: false,
  isSaving: false,
  currentLanguage: 'es',
  generationHistory: [],
  retryCount: 0
};

function isStoreStudioAIEnabled() {
  return window.MiniTiendaFeatureFlags?.isEnabled?.('storeStudioV3') === true && Boolean(window.StoreStudio);
}

function getActiveAICreationContext() {
  const draft = isStoreStudioAIEnabled() ? window.StoreStudio.read(window.currentUser?.uid) : {};
  return {
    storeType: draft.storeType || 'store',
    storeName: draft.businessName || '',
    storeDescription: draft.businessDescription || '',
    whatsappNumber: draft.whatsappNumber || '',
    sourceLocale: draft.sourceLocale || aiAssistantState.currentLanguage || 'es',
    currency: draft.currency || window.aiWizardCurrency || '',
    industry: draft.industry || '',
    theme: draft.theme || '',
    designPreset: draft.designPreset || '',
    layoutId: draft.layoutId || '',
    operationKey: draft.operationKey || '',
    ...(window.aiGenerationData || {})
  };
}

const AI_LOCALIZED_COPY = Object.freeze({
  es: Object.freeze({
    'ai-language-label': 'Idioma',
    'ai-subtitle': 'Describe tu tienda o menú y la IA creará una base editable',
    'ai-prompt-placeholder': 'Ej.: Una boutique de ropa casual para mujeres jóvenes en Guadalajara, con colores cálidos y precios accesibles.',
    'ai-hint': 'Incluye productos, estilo, ciudad y cliente ideal para obtener un mejor resultado',
    'ai-whatsapp-label': 'Número de WhatsApp (opcional)',
    'ai-whatsapp-placeholder': '+52 55 1234 5678',
    'ai-whatsapp-hint': 'Tus clientes podrán enviarte el resumen de su pedido por WhatsApp',
    'ai-example-fashion': 'Moda femenina',
    'ai-example-restaurant': 'Restaurante',
    'ai-example-grocery': 'Abarrotes',
    'ai-example-beauty': 'Belleza',
    'ai-example-fashion-prompt': 'Una boutique de ropa casual para mujeres jóvenes, con estilo moderno y precios accesibles',
    'ai-example-restaurant-prompt': 'Un restaurante mexicano con menú completo, desde tacos hasta platillos especiales',
    'ai-example-grocery-prompt': 'Una tienda de abarrotes con despensa básica: arroz, frijol, aceites, enlatados y productos de limpieza',
    'ai-example-beauty-prompt': 'Una tienda de productos de belleza: cremas, shampoo, maquillaje y perfumes',
    'ai-generate-btn': 'Generar tienda',
    'ai-generating-title': 'Generando tu tienda…',
    'ai-generating-text': 'StoreCraft AI está creando una base editable a partir de tu descripción',
    'ai-step-1': 'Creando la estructura',
    'ai-step-2': 'Organizando categorías',
    'ai-step-3': 'Preparando productos',
    'ai-preview-title': '¡Tu tienda está lista para revisar!',
    'ai-preview-text': 'Revisa la vista previa y edita lo que necesites antes de publicar',
    'ai-regenerate': 'Generar de nuevo',
    'ai-preview': 'Ver tienda',
    'ai-save': 'Guardar tienda',
    authRequired: 'Debes iniciar sesión para usar la IA.',
    descriptionRequired: 'Ingresa una descripción de tu tienda o menú.',
    descriptionMin: 'La descripción debe tener al menos 10 caracteres.',
    slowGeneration: 'La generación está tomando más tiempo de lo esperado. Espera un momento…',
    retrying: 'No se pudo generar. Reintentando ({retry}/{max})…',
    generationTimeout: 'La generación tomó demasiado tiempo. Prueba con una descripción más corta o inténtalo más tarde.',
    generationError: 'No se pudo generar la tienda: {error}',
    generatedSuccess: '¡Tienda generada correctamente!',
    apiUnavailable: 'El servicio de creación no está disponible. Inténtalo más tarde.',
    serverStoreLimit: 'Alcanzaste el límite de tiendas activas de tu plan. Archiva una tienda existente (o elimínala) para crear una nueva.',
    serverRateLimited: 'Vas muy rápido: hicimos una pausa de seguridad. Espera {retry} e inténtalo de nuevo.',
    serverDailyCap: 'Llegaste al límite de generaciones de hoy. Volverá a estar disponible mañana; tu progreso guardado no se pierde.',
    serverContentPolicy: 'La descripción no pasó el filtro de contenido. Ajusta el texto (sin contenido sensible o prohibido) e inténtalo de nuevo.',
    serverAuthRequired: 'Tu sesión expiró. Vuelve a iniciar sesión para continuar.',
    requestTimeout: 'La solicitud tardó demasiado. Prueba con una descripción más corta o inténtalo más tarde.',
    connectionError: 'Error de conexión. Verifica tu internet e inténtalo de nuevo.',
    withPhotos: 'con foto',
    generatedWith: 'Generado con {provider}',
    categories: 'Categorías',
    products: 'Productos',
    productCount: '{count} productos',
    moreProducts: 'más productos',
    productFallback: 'Producto',
    uncategorized: 'Sin categoría',
    generalIndustry: 'General',
    defaultStoreName: 'Mi tienda',
    defaultMenuName: 'Mi menú digital',
    defaultStoreIndustry: 'Comercio',
    defaultMenuIndustry: 'Gastronomía',
    storeApiUnavailable: 'Actualiza la página para usar el creador seguro.',
    storeLimit: 'Ya tienes 2 negocios activos. Archiva uno para liberar un espacio.',
    noPreview: 'No hay una tienda generada para previsualizar.',
    noSave: 'No hay una tienda generada para guardar.',
    authSave: 'Debes iniciar sesión para guardar la tienda.',
    dataUnavailable: 'Los datos de la tienda no están disponibles. Inténtalo de nuevo.',
    incomplete: 'Los datos generados están incompletos. Genera la tienda de nuevo.',
    maxStores: 'Ya alcanzaste el máximo de negocios permitidos.',
    created: '¡Tienda creada correctamente! Redirigiendo al panel…',
    saveError: 'No se pudo guardar la tienda: {error}',
    descriptionFirst: 'Ingresa una descripción primero.',
    generating: 'Generando…',
    aiRequestStage: 'Enviando tu descripción a StoreCraft… ({seconds} s)',
    aiValidatingStage: 'Validando el resultado para que nada se guarde a medias… ({seconds} s)',
    reviewNotice: 'La IA creó un borrador ilustrativo: precios, textos de vitrina, horarios y datos comerciales son sugerencias. Revísalos y ajústalos; podrás publicar cuando confirmes los datos de tu catálogo.',
    reviewEdit: 'Revisar y editar',
    reviewSummary: 'Resumen',
    priceSuggested: 'Precio sugerido',
    priceUnconfirmed: 'Falta precio',
    priceUnconfirmedHint: 'Escribe el precio real. Usa 0 solo para artículos gratuitos.',
    priceMerchant: 'Precio revisado',
    fieldName: 'Nombre',
    fieldPrice: 'Precio',
    fieldCategory: 'Categoría',
    fieldDescription: 'Descripción',
    storeIdentity: 'Identidad del negocio',
    merchandisingSection: 'Texto de la vitrina',
    heroHeadlineLabel: 'Titular',
    heroSubheadlineLabel: 'Subtítulo',
    announcementLabel: 'Anuncio',
    trustBadgesLabel: 'Diferenciales (uno por línea)',
    refineDescription: 'Mejorar descripción con IA',
    refineWorking: 'Mejorando…',
    refineApply: 'Usar propuesta',
    refineKeep: 'Descartar',
    refineFailed: 'No se pudo mejorar la descripción. Inténtalo de nuevo.',
    previewBlocked: 'Tu navegador bloqueó la ventana emergente. Ábrela desde este enlace:',
    previewOpenHere: 'Abrir aquí',
    illustrativeNote: 'Contenido ilustrativo generado por IA'
  }),
  en: Object.freeze({
    'ai-language-label': 'Language',
    'ai-subtitle': 'Describe your store or menu and AI will create an editable starting point',
    'ai-prompt-placeholder': 'Example: A casual clothing boutique for young women, with warm colors and affordable prices.',
    'ai-hint': 'Include products, style, location, and ideal customer for a better result',
    'ai-whatsapp-label': 'WhatsApp number (optional)',
    'ai-whatsapp-placeholder': '+1 212 555 0123',
    'ai-whatsapp-hint': 'Customers will be able to send their order summary to you on WhatsApp',
    'ai-example-fashion': "Women's fashion",
    'ai-example-restaurant': 'Restaurant',
    'ai-example-grocery': 'Grocery store',
    'ai-example-beauty': 'Beauty',
    'ai-example-fashion-prompt': 'A casual clothing boutique for young women, with a modern style and affordable prices',
    'ai-example-restaurant-prompt': 'A Mexican restaurant with a complete menu, from tacos to specialty dishes',
    'ai-example-grocery-prompt': 'A grocery store with pantry staples: rice, beans, oils, canned goods and cleaning supplies',
    'ai-example-beauty-prompt': 'A beauty products store: creams, shampoo, makeup and fragrances',
    'ai-generate-btn': 'Generate store',
    'ai-generating-title': 'Generating your store…',
    'ai-generating-text': 'StoreCraft AI is creating an editable starting point from your description',
    'ai-step-1': 'Creating the structure',
    'ai-step-2': 'Organizing categories',
    'ai-step-3': 'Preparing products',
    'ai-preview-title': 'Your store is ready to review!',
    'ai-preview-text': 'Review the preview and edit anything you need before publishing',
    'ai-regenerate': 'Generate again',
    'ai-preview': 'View store',
    'ai-save': 'Save store',
    authRequired: 'You must sign in to use AI.',
    descriptionRequired: 'Enter a description of your store or menu.',
    descriptionMin: 'The description must be at least 10 characters.',
    slowGeneration: 'Generation is taking longer than expected. Please wait…',
    retrying: 'Generation failed. Retrying ({retry}/{max})…',
    generationTimeout: 'Generation took too long. Try a shorter description or try again later.',
    generationError: 'We could not generate the store: {error}',
    generatedSuccess: 'Store generated successfully!',
    apiUnavailable: 'The creation service is unavailable. Please try again later.',
    serverStoreLimit: 'You reached the active-store limit for your plan. Archive (or delete) an existing store to create a new one.',
    serverRateLimited: 'That was too fast: we applied a short safety pause. Wait {retry} and try again.',
    serverDailyCap: 'You reached today’s generation limit. It resets tomorrow — your saved progress is not lost.',
    serverContentPolicy: 'The description did not pass the content filter. Adjust the text (no sensitive or prohibited content) and try again.',
    serverAuthRequired: 'Your session expired. Sign in again to continue.',
    requestTimeout: 'The request took too long. Try a shorter description or try again later.',
    connectionError: 'Connection error. Check your internet connection and try again.',
    withPhotos: 'with photos',
    generatedWith: 'Generated with {provider}',
    categories: 'Categories',
    products: 'Products',
    productCount: '{count} products',
    moreProducts: 'more products',
    productFallback: 'Product',
    uncategorized: 'Uncategorized',
    generalIndustry: 'General',
    defaultStoreName: 'My store',
    defaultMenuName: 'My digital menu',
    defaultStoreIndustry: 'Retail',
    defaultMenuIndustry: 'Food service',
    storeApiUnavailable: 'Refresh the page to use the secure creator.',
    storeLimit: 'You already have 2 active businesses. Archive one to free up a slot.',
    noPreview: 'There is no generated store to preview.',
    noSave: 'There is no generated store to save.',
    authSave: 'You must sign in to save the store.',
    dataUnavailable: 'The store data is unavailable. Please try again.',
    incomplete: 'The generated data is incomplete. Generate the store again.',
    maxStores: 'You have reached the maximum number of businesses allowed.',
    created: 'Store created successfully! Redirecting to the dashboard…',
    saveError: 'We could not save the store: {error}',
    descriptionFirst: 'Enter a description first.',
    generating: 'Generating…',
    aiRequestStage: 'Sending your brief to StoreCraft… ({seconds}s)',
    aiValidatingStage: 'Validating the result so nothing half-made gets saved… ({seconds}s)',
    reviewNotice: 'The AI created an illustrative draft: prices, storefront copy, hours and commercial facts are suggestions. Review and adjust them; you can publish once you confirm your catalog facts.',
    reviewEdit: 'Review & edit',
    reviewSummary: 'Summary',
    priceSuggested: 'Suggested price',
    priceUnconfirmed: 'Missing price',
    priceUnconfirmedHint: 'Enter the real price. Use 0 only for genuinely free items.',
    priceMerchant: 'Reviewed price',
    fieldName: 'Name',
    fieldPrice: 'Price',
    fieldCategory: 'Category',
    fieldDescription: 'Description',
    storeIdentity: 'Business identity',
    merchandisingSection: 'Storefront copy',
    heroHeadlineLabel: 'Headline',
    heroSubheadlineLabel: 'Subheadline',
    announcementLabel: 'Announcement',
    trustBadgesLabel: 'Differentiators (one per line)',
    refineDescription: 'Improve description with AI',
    refineWorking: 'Improving…',
    refineApply: 'Use proposal',
    refineKeep: 'Discard',
    refineFailed: 'Could not improve the description. Try again.',
    previewBlocked: 'Your browser blocked the pop-up window. Open it from this link:',
    previewOpenHere: 'Open here',
    illustrativeNote: 'AI-generated illustrative content'
  }),
  pt: Object.freeze({
    'ai-language-label': 'Idioma',
    'ai-subtitle': 'Descreva sua loja ou cardápio e a IA criará uma base editável',
    'ai-prompt-placeholder': 'Ex.: Uma boutique de roupas casuais para mulheres jovens em São Paulo, com cores quentes e preços acessíveis.',
    'ai-hint': 'Inclua produtos, estilo, cidade e cliente ideal para obter um resultado melhor',
    'ai-whatsapp-label': 'Número de WhatsApp (opcional)',
    'ai-whatsapp-placeholder': '+55 11 91234 5678',
    'ai-whatsapp-hint': 'Seus clientes poderão enviar o resumo do pedido pelo WhatsApp',
    'ai-example-fashion': 'Moda feminina',
    'ai-example-restaurant': 'Restaurante',
    'ai-example-grocery': 'Mercearia',
    'ai-example-beauty': 'Beleza',
    'ai-example-fashion-prompt': 'Uma boutique de roupas casuais para mulheres jovens, com estilo moderno e preços acessíveis',
    'ai-example-restaurant-prompt': 'Um restaurante brasileiro com cardápio completo, de pratos do dia a sobremesas',
    'ai-example-grocery-prompt': 'Uma mercearia com itens básicos: arroz, feijão, óleos, enlatados e produtos de limpeza',
    'ai-example-beauty-prompt': 'Uma loja de produtos de beleza: cremes, shampoo, maquilagem e perfumes',
    'ai-generate-btn': 'Gerar loja',
    'ai-generating-title': 'Gerando sua loja…',
    'ai-generating-text': 'StoreCraft AI está criando uma base editável a partir da sua descrição',
    'ai-step-1': 'Criando a estrutura',
    'ai-step-2': 'Organizando categorias',
    'ai-step-3': 'Preparando produtos',
    'ai-preview-title': 'Sua loja está pronta para revisar!',
    'ai-preview-text': 'Revise a pré-visualização e edite o que precisar antes de publicar',
    'ai-regenerate': 'Gerar novamente',
    'ai-preview': 'Ver loja',
    'ai-save': 'Salvar loja',
    authRequired: 'Você precisa entrar para usar a IA.',
    descriptionRequired: 'Digite uma descrição da sua loja ou cardápio.',
    descriptionMin: 'A descrição deve ter pelo menos 10 caracteres.',
    slowGeneration: 'A geração está demorando mais que o esperado. Aguarde um momento…',
    retrying: 'Não foi possível gerar. Tentando novamente ({retry}/{max})…',
    generationTimeout: 'A geração demorou demais. Tente uma descrição mais curta ou tente novamente mais tarde.',
    generationError: 'Não foi possível gerar a loja: {error}',
    generatedSuccess: 'Loja gerada com sucesso!',
    apiUnavailable: 'O serviço de criação não está disponível. Tente novamente mais tarde.',
    serverStoreLimit: 'Você atingiu o limite de lojas ativas do seu plano. Arquive (ou exclua) uma loja existente para criar uma nova.',
    serverRateLimited: 'Foi rápido demais: aplicamos uma pequena pausa de segurança. Espere {retry} e tente novamente.',
    serverDailyCap: 'Você atingiu o limite de gerações de hoje. Volta a estar disponível amanhã — seu progresso salvo não se perde.',
    serverContentPolicy: 'A descrição não passou no filtro de conteúdo. Ajuste o texto (sem conteúdo sensível ou proibido) e tente novamente.',
    serverAuthRequired: 'Sua sessão expirou. Entre novamente para continuar.',
    requestTimeout: 'A solicitação demorou demais. Tente uma descrição mais curta ou tente novamente mais tarde.',
    connectionError: 'Erro de conexão. Verifique sua internet e tente novamente.',
    withPhotos: 'com foto',
    generatedWith: 'Gerado com {provider}',
    categories: 'Categorias',
    products: 'Produtos',
    productCount: '{count} produtos',
    moreProducts: 'mais produtos',
    productFallback: 'Produto',
    uncategorized: 'Sem categoria',
    generalIndustry: 'Geral',
    defaultStoreName: 'Minha loja',
    defaultMenuName: 'Meu cardápio digital',
    defaultStoreIndustry: 'Comércio',
    defaultMenuIndustry: 'Gastronomia',
    storeApiUnavailable: 'Atualize a página para usar o criador seguro.',
    storeLimit: 'Você já tem 2 negócios ativos. Arquive um para liberar uma vaga.',
    noPreview: 'Não há uma loja gerada para visualizar.',
    noSave: 'Não há uma loja gerada para salvar.',
    authSave: 'Você precisa entrar para salvar a loja.',
    dataUnavailable: 'Os dados da loja não estão disponíveis. Tente novamente.',
    incomplete: 'Os dados gerados estão incompletos. Gere a loja novamente.',
    maxStores: 'Você atingiu o número máximo de negócios permitidos.',
    created: 'Loja criada com sucesso! Redirecionando ao painel…',
    saveError: 'Não foi possível salvar a loja: {error}',
    descriptionFirst: 'Digite uma descrição primeiro.',
    generating: 'Gerando…',
    aiRequestStage: 'Enviando seu briefing para o StoreCraft… ({seconds}s)',
    aiValidatingStage: 'Validando o resultado para não salvar nada incompleto… ({seconds}s)',
    reviewNotice: 'A IA criou um rascunho ilustrativo: preços, textos da vitrine, horários e dados comerciais são sugestões. Revise e ajuste; você poderá publicar ao confirmar os dados do catálogo.',
    reviewEdit: 'Revisar e editar',
    reviewSummary: 'Resumo',
    priceSuggested: 'Preço sugerido',
    priceUnconfirmed: 'Falta preço',
    priceUnconfirmedHint: 'Digite o preço real. Use 0 apenas para itens gratuitos.',
    priceMerchant: 'Preço revisado',
    fieldName: 'Nome',
    fieldPrice: 'Preço',
    fieldCategory: 'Categoria',
    fieldDescription: 'Descrição',
    storeIdentity: 'Identidade do negócio',
    merchandisingSection: 'Texto da vitrine',
    heroHeadlineLabel: 'Título',
    heroSubheadlineLabel: 'Subtítulo',
    announcementLabel: 'Anúncio',
    trustBadgesLabel: 'Diferenciais (um por linha)',
    refineDescription: 'Melhorar descrição com IA',
    refineWorking: 'Melhorando…',
    refineApply: 'Usar proposta',
    refineKeep: 'Descartar',
    refineFailed: 'Não foi possível melhorar a descrição. Tente novamente.',
    previewBlocked: 'Seu navegador bloqueou a janela pop-up. Abra por este link:',
    previewOpenHere: 'Abrir aqui',
    illustrativeNote: 'Conteúdo ilustrativo gerado por IA'
  })
});

function normalizeAIAssistantLanguage(value) {
  const normalized = String(value || '').toLowerCase();
  if (normalized.startsWith('en')) return 'en';
  if (normalized.startsWith('pt')) return 'pt';
  return 'es';
}

function aiText(key, replacements = {}) {
  const language = normalizeAIAssistantLanguage(aiAssistantState.currentLanguage);
  let value = AI_LOCALIZED_COPY[language]?.[key] || AI_LOCALIZED_COPY.es[key] || key;
  Object.entries(replacements).forEach(([name, replacement]) => {
    value = value.replaceAll(`{${name}}`, String(replacement));
  });
  return value;
}

// Activation honesty (2026-11 audit): the server explains WHY a generation or
// save was refused (store limit, rate/daily cap, content policy, auth) with a
// stable error.code — map each to actionable trilingual copy instead of the
// old catch-all "service unavailable", which told merchants the platform was
// down when the real fix was on their side.
function aiServerErrorMessage(error) {
  const code = error?.serverCode || error?.code || '';
  if (code === 'store_limit_reached') return aiText('serverStoreLimit');
  if (code === 'content_policy') return aiText('serverContentPolicy');
  if (code === 'auth_required') return aiText('serverAuthRequired');
  if (code === 'rate_limited') {
    const retrySeconds = Number(error?.retryAfter);
    if (Number.isFinite(retrySeconds) && retrySeconds >= 3600) return aiText('serverDailyCap');
    const retryMinutes = Number.isFinite(retrySeconds) && retrySeconds > 0
      ? `${Math.max(1, Math.ceil(retrySeconds / 60))} min`
      : '~1 min';
    return aiText('serverRateLimited', { retry: retryMinutes });
  }
  // Server-provided message last: even unmapped codes deserve their words.
  const message = String(error?.message || '').trim();
  return message && message !== 'Failed to fetch' ? message : aiText('dataUnavailable');
}

let aiAssistantListenersInitialized = false;
let aiAssistantUrlParametersApplied = false;
window.initializeStoreCraftAIRuntime = initializeStoreCraftAIRuntime;

function getAIAssistantElement(baseId, preferEmbedded = false) {
  const embeddedId = `${baseId}-embedded`;
  const ids = preferEmbedded ? [embeddedId, baseId] : [baseId, embeddedId];
  for (const id of ids) {
    const element = document.getElementById(id);
    if (element) return element;
  }
  return null;
}

function updateCharCounterForInput(input) {
  if (!input) return;
  const preferEmbedded = input.id.endsWith('-embedded');
  const counter = getAIAssistantElement('ai-char-counter', preferEmbedded);
  if (!counter) return;

  const length = input.value.length;
  const maxLength = parseInt(input.getAttribute('maxlength') || String(AI_PROMPT_UI_MAX_LENGTH), 10);
  counter.textContent = `${length} / ${maxLength}`;

  counter.classList.remove('warning', 'error');
  if (length > maxLength * 0.9) {
    counter.classList.add('error');
  } else if (length > maxLength * 0.7) {
    counter.classList.add('warning');
  }
}

function buildAIPrompt(storeType, storeName, storeDescription = '') {
  const trimmedName = (storeName || '').trim();
  const trimmedDescription = (storeDescription || '').trim();
  const language = normalizeAIAssistantLanguage(aiAssistantState.currentLanguage);
  const promptCopy = {
    es: {
      brief: (kind, description) => `Crea ${kind} completo usando este brief del negocio: ${description}`,
      details: (description) => `\n\nBrief real del negocio: ${description}`,
      menu: (name, details) => `Crea un menú digital para el negocio "${name}". Usa solamente la información del negocio del usuario para proponer categorías, platillos, bebidas, precios y estilo visual.${details}`,
      store: (name, details) => `Crea una tienda en línea para el negocio "${name}". Usa solamente la información del negocio del usuario para proponer categorías, productos, precios y estilo visual.${details}`,
      kinds: { menu: 'un menú digital', store: 'una tienda en línea' }
    },
    en: {
      brief: (kind, description) => `Create ${kind} from this real business brief: ${description}`,
      details: (description) => `\n\nReal business brief: ${description}`,
      menu: (name, details) => `Create a digital menu for "${name}". Use only the user's business information to propose categories, dishes, drinks, prices, and visual style.${details}`,
      store: (name, details) => `Create an online store for "${name}". Use only the user's business information to propose categories, products, prices, and visual style.${details}`,
      kinds: { menu: 'a complete digital menu', store: 'a complete online store' }
    },
    pt: {
      brief: (kind, description) => `Crie ${kind} usando este briefing real do negócio: ${description}`,
      details: (description) => `\n\nBriefing real do negócio: ${description}`,
      menu: (name, details) => `Crie um cardápio digital para "${name}". Use somente as informações do usuário para propor categorias, pratos, bebidas, preços e estilo visual.${details}`,
      store: (name, details) => `Crie uma loja online para "${name}". Use somente as informações do usuário para propor categorias, produtos, preços e estilo visual.${details}`,
      kinds: { menu: 'um cardápio digital completo', store: 'uma loja online completa' }
    }
  }[language];

  if (!trimmedName && !trimmedDescription) return '';
  if (!trimmedName) {
    const kind = storeType === 'menu' ? promptCopy.kinds.menu : promptCopy.kinds.store;
    return promptCopy.brief(kind, trimmedDescription);
  }

  const details = trimmedDescription
    ? promptCopy.details(trimmedDescription)
    : '';

  return storeType === 'menu'
    ? promptCopy.menu(trimmedName, details)
    : promptCopy.store(trimmedName, details);
}

function normalizeGeneratedStoreData(storeData, context = {}) {
  if (storeData && storeData.store) {
    const merchandising = sanitizeGeneratedStoreMerchandising(storeData.store.merchandising);
    if (merchandising) {
      storeData.store.merchandising = merchandising;
    } else {
      delete storeData.store.merchandising;
    }
  }

  if (window.StoreDesign && storeData && storeData.store) {
    const merchantContext = { ...getActiveAICreationContext(), ...context };
    const storeType = merchantContext.storeType || storeData.storeType || 'store';
    if (merchantContext.storeName) storeData.store.name = merchantContext.storeName;
    if (merchantContext.industry) storeData.store.industry = merchantContext.industry;
    if (merchantContext.theme) storeData.store.theme = merchantContext.theme;
    if (merchantContext.designPreset) storeData.store.designPreset = merchantContext.designPreset;
    if (merchantContext.layoutId) {
      storeData.store.designSettings = {
        ...(storeData.store.designSettings && typeof storeData.store.designSettings === 'object'
          ? storeData.store.designSettings
          : {}),
        layoutId: merchantContext.layoutId
      };
    }
    window.StoreDesign.applyStoreDesignFields(storeData.store, {
      storeType,
      name: storeData.store.name,
      description: storeData.store.description,
      industry: storeData.store.industry,
      keywords: storeData.store.keywords
    });
    const sourceLocale = window.StoreStudio?.normalizeLocale?.(merchantContext.sourceLocale) || 'es';
    storeData.store.defaultLocale = sourceLocale;
    storeData.store.enabledLocales = [sourceLocale];
    storeData.sourceLocale = sourceLocale;
    storeData.storeType = storeType;
    storeData.currency = window.StoreFormat?.normalizeCurrency?.(merchantContext.currency) || 'MXN';
    if (merchantContext.whatsappNumber) storeData.whatsappNumber = merchantContext.whatsappNumber;
  }
  return storeData;
}

function getGeneratedProductPhoto(product) {
  const value = String(product?.imageUrl || product?.image || '').trim();
  try {
    const parsed = new URL(value, window.location.href);
    return parsed.protocol === 'https:' ? parsed.href : '';
  } catch {
    return '';
  }
}

function renderGeneratedProductPreviewMedia(product, compact = false) {
  const photo = getGeneratedProductPhoto(product);
  const initial = String(product?.name || 'P').trim().charAt(0).toUpperCase() || 'P';
  return `<div class="ai-product-preview-media${compact ? ' compact' : ''}">
    ${photo ? `<img src="${escapeHtml(photo)}" alt="${escapeHtml(product?.name || aiText('productFallback'))}" loading="lazy" data-ai-preview-photo>` : ''}
    <span class="ai-product-preview-fallback${photo ? ' hidden' : ''}" data-ai-preview-fallback>${escapeHtml(initial)}</span>
  </div>`;
}

window.renderGeneratedProductPreviewMedia = renderGeneratedProductPreviewMedia;
document.addEventListener('error', function (event) {
  const image = event.target;
  if (image?.tagName !== 'IMG' || !image.hasAttribute('data-ai-preview-photo')) return;
  image.hidden = true;
  image.parentElement?.querySelector('[data-ai-preview-fallback]')?.classList.remove('hidden');
}, true);

function cleanAIMerchText(value, maxLength) {
  return Array.from(String(value || ''))
    .map(function (char) {
      const code = char.charCodeAt(0);
      return code < 32 || code === 127 ? ' ' : char;
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function cleanAIMerchList(value, maxItems, maxLength) {
  if (!Array.isArray(value)) return [];
  return value
    .map(function (item) { return cleanAIMerchText(item, maxLength); })
    .filter(Boolean)
    .slice(0, maxItems);
}

function sanitizeGeneratedStoreMerchandising(value) {
  if (!value || typeof value !== 'object') return null;
  // Same limits the server finalizer enforces (js/store-design-registry.js is
  // the single source of truth shared by prompts, gate and this preview).
  const limits = window.StoreDesign?.MERCHANDISING_LIMITS || { heroHeadline: 90, heroSubheadline: 180, announcement: 120, trustBadgeMaxItems: 4, trustBadgeMaxLength: 36, featuredMaxItems: 6, featuredMaxLength: 80 };
  const merchandising = {
    heroHeadline: cleanAIMerchText(value.heroHeadline, limits.heroHeadline),
    heroSubheadline: cleanAIMerchText(value.heroSubheadline, limits.heroSubheadline),
    announcement: cleanAIMerchText(value.announcement, limits.announcement),
    trustBadges: cleanAIMerchList(value.trustBadges, limits.trustBadgeMaxItems, limits.trustBadgeMaxLength),
    featuredProductNames: cleanAIMerchList(value.featuredProductNames, limits.featuredMaxItems, limits.featuredMaxLength)
  };
  const hasContent = merchandising.heroHeadline ||
    merchandising.heroSubheadline ||
    merchandising.announcement ||
    merchandising.trustBadges.length > 0 ||
    merchandising.featuredProductNames.length > 0;
  return hasContent ? merchandising : null;
}

function getDesignPresetLabel(preset, locale) {
  const design = window.StoreDesign;
  if (!design) return preset || 'essentials';
  if (typeof design.getDesignPresetLabel === 'function') {
    return design.getDesignPresetLabel(preset, locale || window.I18N?.currentLanguage || 'es');
  }
  const normalized = design.normalizeDesignPreset(preset);
  return design.DESIGN_PRESET_LABELS[normalized] || normalized;
}

window.normalizeGeneratedStoreData = normalizeGeneratedStoreData;
window.getDesignPresetLabel = getDesignPresetLabel;

function setAIPromptValue(input, value) {
  if (!input || !value) return;

  const maxLength = parseInt(input.getAttribute('maxlength') || String(AI_PROMPT_UI_MAX_LENGTH), 10);
  input.value = value.length > maxLength ? value.slice(0, maxLength) : value;
  updateCharCounterForInput(input);
}

function setAICreationContext(context = {}) {
  const storeType = context.storeType || context.type || 'store';
  const storeName = context.storeName || context.name || '';
  const storeDescription = context.storeDescription || context.description || '';
  const whatsappNumber = context.whatsappNumber || context.phone || '';
  const sourceLocale = window.StoreStudio?.normalizeLocale?.(context.sourceLocale || context.language || aiAssistantState.currentLanguage) || 'es';
  const preferEmbedded = Boolean(document.getElementById('ai-assistant-embedded'));

  window.aiGenerationData = {
    ...(window.aiGenerationData || {}),
    storeType,
    storeName,
    storeDescription,
    whatsappNumber,
    sourceLocale,
    industry: context.industry || '',
    theme: context.theme || '',
    designPreset: context.designPreset || '',
    layoutId: context.layoutId || '',
    operationKey: context.operationKey || window.aiGenerationData?.operationKey || ''
  };

  if (isStoreStudioAIEnabled()) {
    window.StoreStudio.write({
      step: 4,
      storeType,
      businessName: storeName,
      businessDescription: storeDescription,
      whatsappNumber,
      sourceLocale,
      industry: context.industry || '',
      theme: context.theme || '',
      designPreset: context.designPreset || '',
      layoutId: context.layoutId || '',
      ...(context.operationKey ? { operationKey: context.operationKey } : {})
    }, window.currentUser?.uid);
  }

  aiAssistantState.currentLanguage = sourceLocale;
  document.querySelectorAll('#ai-language-toggle, #ai-language-toggle-embedded').forEach(select => {
    select.value = sourceLocale;
  });
  updateLanguageUI(sourceLocale);

  const promptInput = getAIAssistantElement('ai-prompt-input', preferEmbedded);
  setAIPromptValue(promptInput, buildAIPrompt(storeType, storeName, storeDescription));

  const whatsappInput = getAIAssistantElement('ai-whatsapp-input', preferEmbedded);
  if (whatsappInput && whatsappNumber) {
    whatsappInput.value = whatsappNumber;
  }
}

// Initialize AI Assistant
function initializeAIAssistant(options = {}) {
  // Check API configuration
  const apiUrl = AI_ASSISTANT_CONFIG.apiUrl;
  if (!apiUrl || apiUrl.includes('your-vercel-app')) {
    console.warn('API URL not configured!');
    console.warn('To configure the API URL, run in browser console:');
    console.warn('localStorage.setItem("aiApiUrl", "https://your-actual-vercel-app.vercel.app/api/generate-store")');
    console.warn('Or update the productionUrl in js/ai-assistant.js');
  }

  // Set up event listeners
  setupAIAssistantListeners();

  // Load saved language preference
  let savedLanguage = null;
  try { savedLanguage = localStorage.getItem('aiAssistantLanguage'); } catch (_) { /* storage blocked */ }
  const requestedLanguage = AI_ASSISTANT_CONFIG.supportedLanguages.includes(options.locale)
    ? options.locale
    : normalizeAIAssistantLanguage(document.documentElement.lang);
  const initialLanguage = AI_ASSISTANT_CONFIG.supportedLanguages.includes(savedLanguage)
    ? savedLanguage
    : requestedLanguage;
  aiAssistantState.currentLanguage = initialLanguage;
  document.querySelectorAll('#ai-language-toggle, #ai-language-toggle-embedded').forEach((languageToggle) => {
    languageToggle.value = initialLanguage;
  });
  updateLanguageUI(initialLanguage);

  // Ensure currentUser and db are available globally
  if (typeof currentUser !== 'undefined') {
    window.currentUser = currentUser;
  }
  if (typeof db !== 'undefined') {
    window.db = db;
  }

  if (isStoreStudioAIEnabled() && window.currentUser?.uid) {
    const draft = window.StoreStudio.read(window.currentUser.uid);
    if (draft && (draft.businessName || draft.businessDescription || draft.whatsappNumber || draft.industry)) {
      const savedStep = draft.step;
      setAICreationContext({
        storeType: draft.storeType,
        storeName: draft.businessName,
        storeDescription: draft.businessDescription,
        whatsappNumber: draft.whatsappNumber,
        sourceLocale: draft.sourceLocale,
        industry: draft.industry,
        theme: draft.theme,
        designPreset: draft.designPreset,
        layoutId: draft.layoutId,
        operationKey: draft.operationKey
      });
      window.StoreStudio.write({ step: savedStep }, window.currentUser.uid);
    }
    // Recover the last generated package so a refresh (or a crashed save)
    // restores the review workspace instead of a blank preview.
    if (!window.generatedStoreData && draft?.generatedPackage?.store) {
      window.generatedStoreData = draft.generatedPackage;
    }
  }

  // Handle URL parameters for pre-filled data
  handleURLParameters();
}

// Handle URL parameters for pre-filled store creation
function handleURLParameters() {
  if (aiAssistantUrlParametersApplied) return;

  const urlParams = new URLSearchParams(window.location.search);
  const storeType = urlParams.get('type');
  const storeName = urlParams.get('name');
  const phone = urlParams.get('phone');
  const description = urlParams.get('description');

  if (storeType || storeName || phone || description) {
    aiAssistantUrlParametersApplied = true;
    setAICreationContext({
      storeType: storeType || 'store',
      storeName: storeName || '',
      storeDescription: description || '',
      whatsappNumber: phone || ''
    });
    return;
  }

}

// Setup event listeners
function setupAIAssistantListeners() {
  if (aiAssistantListenersInitialized) return;
  aiAssistantListenersInitialized = true;

  // Generate store button - handle both regular and embedded versions
  const generateBtn = document.getElementById('ai-generate-btn');
  const generateBtnEmbedded = document.getElementById('ai-generate-btn-embedded');

  if (generateBtn) {
    generateBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      handleGenerateStore();
    });
  }

  if (generateBtnEmbedded) {
    generateBtnEmbedded.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      handleGenerateStore(true); // Pass true to indicate embedded version
    });
  }

  // Language toggle - handle both versions
  const languageToggle = document.getElementById('ai-language-toggle');
  const languageToggleEmbedded = document.getElementById('ai-language-toggle-embedded');
  if (languageToggle) {
    languageToggle.addEventListener('change', handleLanguageChange);
  }
  if (languageToggleEmbedded) {
    languageToggleEmbedded.addEventListener('change', handleLanguageChange);
  }

  // Prompt input enter key and character counter - handle both versions
  const promptInput = document.getElementById('ai-prompt-input');
  const promptInputEmbedded = document.getElementById('ai-prompt-input-embedded');

  if (promptInput) {
    promptInput.addEventListener('keypress', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleGenerateStore();
      }
    });

    // Character counter
    promptInput.addEventListener('input', updateCharCounter);
    updateCharCounter(); // Initialize counter
  }

  if (promptInputEmbedded) {
    promptInputEmbedded.addEventListener('keypress', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleGenerateStore(true); // Pass true for embedded
      }
    });

    // Character counter for embedded
    promptInputEmbedded.addEventListener('input', () => {
      updateCharCounterForInput(promptInputEmbedded);
    });
    // Initialize counter
    updateCharCounterForInput(promptInputEmbedded);
  }

  // Example prompts - handle both versions
  const examplePrompts = document.querySelectorAll('.ai-example-prompt');
  examplePrompts.forEach(prompt => {
    prompt.addEventListener('click', () => {
      const promptText = prompt.getAttribute('data-prompt');
      const targetInput = promptInputEmbedded || promptInput;
      if (targetInput && promptText) {
        targetInput.value = promptText;
        targetInput.focus();
        if (promptInputEmbedded) {
          updateCharCounterForInput(targetInput);
        } else {
          updateCharCounter();
        }
        // Animate the clicked prompt
        prompt.style.transform = 'scale(0.95)';
        setTimeout(() => {
          prompt.style.transform = '';
        }, 150);
      }
    });
  });

  // Close modal buttons - simplified
  const closeModalBtns = document.querySelectorAll('.ai-close-modal');
  closeModalBtns.forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeAIModal();
    });
  });

  // Close modal when clicking outside
  const modal = document.getElementById('ai-assistant-modal');
  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        closeAIModal();
      }
    });

    // Prevent closing when clicking inside modal content
    const modalContent = modal.querySelector('.ai-modal-content');
    if (modalContent) {
      modalContent.addEventListener('click', (e) => {
        e.stopPropagation();
      });
    }
  }

  // Preview store button - handle both versions
  const previewBtn = document.getElementById('ai-preview-store');
  const previewBtnEmbedded = document.getElementById('ai-preview-store-embedded');
  if (previewBtn) {
    previewBtn.addEventListener('click', (e) => {
      e.preventDefault();
      previewGeneratedStore();
    });
  }
  if (previewBtnEmbedded) {
    previewBtnEmbedded.addEventListener('click', (e) => {
      e.preventDefault();
      previewGeneratedStore();
    });
  }

  // Editable review of the generated package (delegated, bound once).
  ensureAIReviewEditorListeners();

  // Save store button - handle both versions
  const saveBtn = document.getElementById('ai-save-store');
  const saveBtnEmbedded = document.getElementById('ai-save-store-embedded');
  if (saveBtn) {
    saveBtn.addEventListener('click', (e) => {
      e.preventDefault();
      saveGeneratedStore();
    });
  }
  if (saveBtnEmbedded) {
    saveBtnEmbedded.addEventListener('click', (e) => {
      e.preventDefault();
      saveGeneratedStore();
    });
  }

  // Regenerate button - handle both versions
  const regenerateBtn = document.getElementById('ai-regenerate-btn');
  const regenerateBtnEmbedded = document.getElementById('ai-regenerate-btn-embedded');
  if (regenerateBtn) {
    regenerateBtn.addEventListener('click', (e) => {
      e.preventDefault();
      handleRegenerate();
    });
  }
  if (regenerateBtnEmbedded) {
    regenerateBtnEmbedded.addEventListener('click', (e) => {
      e.preventDefault();
      handleRegenerate(true); // Pass true for embedded
    });
  }
}

// Update character counter
function updateCharCounter() {
  const promptInput = document.getElementById('ai-prompt-input');
  updateCharCounterForInput(promptInput);
}

// Handle generate store - improved with retry logic
async function handleGenerateStore(isEmbedded = false) {
  if (aiAssistantState.isGenerating) return;

  // Availability and creation limits are enforced by the existing server-side checks.

  const promptInput = isEmbedded
    ? document.getElementById('ai-prompt-input-embedded') || document.getElementById('ai-prompt-input')
    : document.getElementById('ai-prompt-input') || document.getElementById('ai-prompt-input-embedded');
  const whatsappInput = isEmbedded
    ? document.getElementById('ai-whatsapp-input-embedded') || document.getElementById('ai-whatsapp-input')
    : document.getElementById('ai-whatsapp-input') || document.getElementById('ai-whatsapp-input-embedded');
  const prompt = promptInput?.value.trim();

  if (!prompt) {
    showAINotification(aiText('descriptionRequired'), 'error');
    if (promptInput) {
      promptInput.focus();
      promptInput.style.animation = 'shake 0.5s';
      setTimeout(() => {
        promptInput.style.animation = '';
      }, 500);
    }
    return;
  }

  if (prompt.length < 10) {
    showAINotification(aiText('descriptionMin'), 'error');
    promptInput?.focus();
    return;
  }

  // Validate the idea before requesting an account. Opening the landing form
  // itself does not require remote authentication or database assets.
  if (!isEmbedded && window.LandingRuntime?.prepareGeneration) {
    const ready = await window.LandingRuntime.prepareGeneration();
    if (!ready || aiAssistantState.isGenerating || promptInput?.value.trim() !== prompt) return;
  }
  if (!window.currentUser) {
    showAINotification(aiText('authRequired'), 'error');
    try { document.dispatchEvent(new CustomEvent('storecraft-auth-required')); } catch (_) { /* optional */ }
    return;
  }
  const generationUser = window.currentUser;
  const generationLanguage = aiAssistantState.currentLanguage;
  const whatsappNumber = whatsappInput?.value.trim() || '';

  // Get store type from URL parameter
  const urlParams = new URLSearchParams(window.location.search);
  const storeType = window.aiGenerationData?.storeType || urlParams.get('type') || 'store';
  const businessContext = {
    storeName: window.aiGenerationData?.storeName || urlParams.get('name') || '',
    storeDescription: window.aiGenerationData?.storeDescription || urlParams.get('description') || '',
    whatsappNumber
  };

  // Reset retry count
  aiAssistantState.retryCount = 0;

  // Show loading state
  setAIGeneratingState(true, isEmbedded);
  showAIModal('generating', isEmbedded);

  // Store WhatsApp number and store type for later use
  window.aiGenerationData = {
    ...(window.aiGenerationData || {}),
    whatsappNumber: whatsappNumber,
    storeType: storeType,
    ...businessContext
  };
  const generationContext = { ...window.aiGenerationData };
  const contextSnapshot = JSON.stringify(generationContext);
  const isCurrentGeneration = () => window.currentUser?.uid === generationUser.uid &&
    aiAssistantState.currentLanguage === generationLanguage &&
    promptInput?.value.trim() === prompt &&
    (whatsappInput?.value.trim() || '') === whatsappNumber &&
    JSON.stringify(window.aiGenerationData || {}) === contextSnapshot;

  // Honest request-stage feedback: each step lights up when its real stage
  // happens, never on a timer. The provider gives no intermediate progress,
  // so waiting stages show elapsed time instead of a manufactured percentage.
  const steps = document.querySelectorAll('.ai-step');
  const setAIStage = stage => {
    if (steps.length === 0) return;
    const activeCount = stage === 'validating' ? steps.length : 1;
    steps.forEach((step, index) => step.classList.toggle('active', index < activeCount));
    const generatingMessage = document.querySelector('.ai-generating-message');
    if (generatingMessage) {
      const elapsed = Math.max(0, Math.round((Date.now() - generationStartedAt) / 1000));
      generatingMessage.textContent = stage === 'validating'
        ? aiText('aiValidatingStage', { seconds: elapsed })
        : aiText('aiRequestStage', { seconds: elapsed });
    }
  };
  const generationStartedAt = Date.now();
  setAIStage('requesting');
  const elapsedInterval = setInterval(() => {
    if (!aiAssistantState.isGenerating) return;
    setAIStage(stageReached);
  }, 1000);
  let stageReached = 'requesting';

  // Show progress message after 30 seconds
  let progressTimeout = setTimeout(() => {
    const progressMsg = document.querySelector('.ai-generating-message');
    if (progressMsg && aiAssistantState.isGenerating) {
      progressMsg.textContent = aiText('slowGeneration');
    }
  }, 30000); // Show after 30 seconds

  try {
    const generated = await generateStoreWithAI(prompt, generationLanguage, storeType, generationContext, generationUser.uid);
    stageReached = 'validating';
    setAIStage('validating');
    if (!isCurrentGeneration()) {
      if (window.currentUser?.uid === generationUser.uid) showAIModal('input', isEmbedded);
      return;
    }
    const storeData = normalizeGeneratedStoreData(generated, generationContext);

    // Clear progress timeout if generation completed
    if (progressTimeout) {
      clearTimeout(progressTimeout);
    }

    // Store the generated data with WhatsApp and store type
    window.generatedStoreData = {
      ...storeData,
      whatsappNumber: generationContext.whatsappNumber || '',
      storeType
    };
    if (typeof persistGeneratedPackageDraft === 'function') persistGeneratedPackageDraft();

    // AI usage analytics are incremented server-side by /api/generate-store
    // (audit A2): users.aiGenerationCount/aiFeatureUsed are deny-listed in
    // firestore.rules, so the browser must not write them.

    // Show success animation before preview
    showSuccessAnimation(() => {
      if (!isCurrentGeneration()) return;
      showAIModal('preview', isEmbedded);
      displayGeneratedStorePreview(storeData, isEmbedded);
    });

    // Add to history
    aiAssistantState.generationHistory.push({
      prompt,
      timestamp: new Date(),
      data: storeData
    });

  } catch (error) {
    // Clear progress timeout on error
    if (progressTimeout) {
      clearTimeout(progressTimeout);
    }

    console.error('Error generating store:', error);
    if (window.currentUser?.uid !== generationUser.uid) return;

    // The server already performs a bounded provider cascade. A new billable
    // generation requires the merchant to explicitly retry from the input.
    const allowedMessages = ['apiUnavailable', 'requestTimeout', 'connectionError', 'dataUnavailable']
      .map(key => aiText(key));
    const errorMessage = allowedMessages.includes(error?.message)
      ? error.message
      : aiText('dataUnavailable');

    showAINotification(aiText('generationError', { error: errorMessage }), 'error');
    showAIModal('input', isEmbedded); // Return to input screen
  } finally {
    clearTimeout(progressTimeout);
    clearInterval(elapsedInterval);
    setAIGeneratingState(false, isEmbedded);
  }
}

// Show success animation
function showSuccessAnimation(callback) {
  const generatingContainer = document.querySelector('.ai-generating-container');
  if (!generatingContainer) {
    callback();
    return;
  }

  // Create success checkmark
  const successMark = document.createElement('div');
  successMark.className = 'ai-success-checkmark';
  successMark.innerHTML = '<i class="fas fa-check"></i>';

  // Replace animation with success
  const animation = generatingContainer.querySelector('.ai-generating-animation');
  if (animation) {
    animation.style.display = 'none';
  }

  generatingContainer.insertBefore(successMark, generatingContainer.firstChild);

  // Update text
  const h3 = generatingContainer.querySelector('h3');
  if (h3) {
    h3.textContent = aiText('generatedSuccess');
  }

  // Call callback after animation
  setTimeout(callback, 1000);
}

// Generate store with AI - improved error handling
async function generateStoreWithAI(prompt, language, storeType = 'store', context = window.aiGenerationData || {}, expectedUid = window.currentUser?.uid) {
  // Check if API URL is configured
  const apiUrl = AI_ASSISTANT_CONFIG.apiUrl;
  if (!apiUrl) {
    throw new Error(aiText('apiUnavailable'));
  }

  // Check if URL is still a placeholder
  if (apiUrl.includes('your-vercel-app')) {
    throw new Error(aiText('apiUnavailable'));
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), AI_ASSISTANT_CONFIG.timeout);

  try {
    // Get Firebase auth token for authenticated API calls
    let authToken = '';
    try {
      const currentUser = firebase.auth().currentUser;
      if (currentUser && currentUser.uid === expectedUid) {
        authToken = await currentUser.getIdToken();
      }
    } catch (e) {
      console.warn('Could not get auth token:', e.message);
    }

    if (!authToken || firebase.auth().currentUser?.uid !== expectedUid) throw new Error(aiText('authRequired'));

    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
      },
      body: JSON.stringify({
        prompt,
        language,
        storeType: storeType, // 'store' or 'menu'
        // Active draft fills gaps (notably the chosen currency) without
        // overriding the caller's explicit context values.
        context: { ...getActiveAICreationContext(), ...context }
      }),
      signal: controller.signal
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      // Handle CORS errors specifically
      if (response.status === 0 || response.type === 'opaque') {
        throw new Error(aiText('connectionError'));
      }

      // The refusal reason travels in the JSON body (error.code) and the
      // Retry-After header (rate limits) — surface both.
      const failure = await response.json().catch(() => null);
      const error = new Error(aiServerErrorMessage({
        code: failure?.error?.code,
        message: failure?.error?.message,
        retryAfter: Number(response.headers.get('Retry-After'))
      }));
      error.serverCode = failure?.error?.code || `http_${response.status}`;
      error.status = response.status;
      throw error;
    }

    const result = await response.json();

    if (!result.success || !result.data) {
      throw new Error(aiText('dataUnavailable'));
    }

    // Validate the structure
    if (!result.data.store || !result.data.categories || !result.data.products) {
      throw new Error(aiText('dataUnavailable'));
    }

    // Surface which provider actually answered (the server cascades
    // Cerebras → GLM → DeepSeek; a fallback answer is not a secret).
    window.aiLastGenerationMeta = {
      provider: String(result.provider || ''),
      model: String(result.model || ''),
      at: Date.now()
    };

    return result.data;
  } catch (error) {
    clearTimeout(timeoutId);

    if (error.name === 'AbortError') {
      throw new Error(aiText('requestTimeout'), { cause: error });
    }

    // Handle network/CORS errors
    if (error.message.includes('Failed to fetch') ||
      error.message.includes('NetworkError') ||
      error.message.includes('CORS') ||
      error.name === 'TypeError') {

      // Check if it's a CORS issue
      if (error.message.includes('CORS') || error.message.includes('Access-Control')) {
        throw new Error(aiText('connectionError'), { cause: error });
      }

      // Generic network error
      throw new Error(aiText('connectionError'), { cause: error });
    }

    // Re-throw if it's already a formatted error
    if (error.message && !error.message.includes('Network error') && !error.message.includes('CORS')) {
      throw error;
    }

    // Generic error fallback
    throw new Error(aiText('dataUnavailable'), { cause: error });
  }
}

// Money helper for generated-package previews: same formatter, locale and
// currency contract as the public storefront (StoreFormat defaults to MXN).
function formatAIPreviewMoney(value) {
  const currency = window.generatedStoreData?.currency || window.aiGenerationData?.currency || 'MXN';
  const options = { currency, locale: window.generatedStoreData?.sourceLocale || aiAssistantState.currentLanguage || 'es' };
  if (window.StoreFormat?.formatMoney) return window.StoreFormat.formatMoney(value, options);
  const amount = Number(value);
  return `$${(Number.isFinite(amount) ? amount : 0).toFixed(2)}`;
}

function generatedPriceBadge(product) {
  if (product.priceStatus === 'merchant_set') {
    return `<span class="ai-preview-price-status ai-preview-price-reviewed"><i class="fas fa-check" aria-hidden="true"></i> ${escapeHtml(aiText('priceMerchant'))}</span>`;
  }
  if (product.priceStatus === 'unconfirmed' || product.price == null) {
    return `<span class="ai-preview-price-status ai-preview-price-missing"><i class="fas fa-exclamation-circle" aria-hidden="true"></i> ${escapeHtml(aiText('priceUnconfirmed'))}</span>`;
  }
  return `<span class="ai-preview-price-status ai-preview-price-suggested"><i class="fas fa-wand-magic-sparkles" aria-hidden="true"></i> ${escapeHtml(aiText('priceSuggested'))}</span>`;
}

function aiPreviewPriceHtml(product) {
  if (product.priceStatus === 'unconfirmed' || product.price == null) {
    return `<span class="ai-preview-product-price">—</span>${generatedPriceBadge(product)}`;
  }
  return `<span class="ai-preview-product-price">${escapeHtml(formatAIPreviewMoney(product.price))}</span>${generatedPriceBadge(product)}`;
}

// Display generated store preview
function displayGeneratedStorePreview(storeData, isEmbedded = false) {
  const previewContainer = isEmbedded
    ? document.getElementById('ai-preview-content-embedded') || document.getElementById('ai-preview-content')
    : document.getElementById('ai-preview-content') || document.getElementById('ai-preview-content-embedded');
  if (!previewContainer) return;
  aiAssistantState.reviewMode = false;
  updateAIReviewEditButton();

  const { store, categories, products } = storeData;
  const merchandising = sanitizeGeneratedStoreMerchandising(store.merchandising);
  const photoCount = products.filter(getGeneratedProductPhoto).length;
  const unconfirmedCount = products.filter(product => product.priceStatus === 'unconfirmed' || product.price == null).length;

  previewContainer.innerHTML = `
    <div class="ai-preview-review-notice" role="note">
      <i class="fas fa-circle-info" aria-hidden="true"></i>
      <span>${escapeHtml(aiText('reviewNotice'))}</span>
    </div>
    <div class="ai-preview-store" style="animation-delay: 0.1s">
      <h3><i class="fas fa-store" style="color: #667eea; margin-right: 8px;"></i>${escapeHtml(store.name)}</h3>
      <p class="ai-preview-description">${escapeHtml(store.description || '')}</p>
      ${merchandising ? `<p class="ai-preview-description"><strong>${escapeHtml(merchandising.heroHeadline || '')}</strong>${merchandising.announcement ? ` · ${escapeHtml(merchandising.announcement)}` : ''}</p>` : ''}
      <div class="ai-preview-details">
        <span class="ai-preview-badge"><i class="fas fa-industry"></i> ${escapeHtml(store.industry || aiText('generalIndustry'))}</span>
        <span class="ai-preview-badge"><i class="fas fa-palette"></i> ${escapeHtml(store.theme || 'modern')}</span>
        <span class="ai-preview-badge"><i class="fas fa-layer-group"></i> ${escapeHtml(getDesignPresetLabel(store.designPreset))}</span>
        <span class="ai-preview-badge"><i class="fas fa-box"></i> ${escapeHtml(aiText('productCount', { count: products.length }))}</span>
        <span class="ai-preview-badge"><i class="fas fa-camera"></i> ${photoCount}/${products.length} ${aiText('withPhotos')}</span>
        ${window.aiLastGenerationMeta?.provider ? `<span class="ai-preview-badge"><i class="fas fa-microchip"></i> ${escapeHtml(aiText('generatedWith', { provider: window.aiLastGenerationMeta.provider }))}</span>` : ''}
        ${unconfirmedCount > 0 ? `<span class="ai-preview-badge ai-preview-badge-warning"><i class="fas fa-exclamation-circle"></i> ${unconfirmedCount} ${escapeHtml(aiText('priceUnconfirmed')).toLowerCase()}</span>` : ''}
      </div>
    </div>

    <div class="ai-preview-categories" style="animation-delay: 0.2s">
      <h4><i class="fas fa-tags" style="color: #667eea; margin-right: 8px;"></i>${aiText('categories')} <span style="color: #718096; font-weight: 500;">(${categories.length})</span></h4>
      <div class="ai-preview-categories-list">
        ${categories.map((cat, index) => `
          <div class="ai-preview-category" style="animation-delay: ${0.3 + index * 0.1}s">
            <strong><i class="fas fa-folder" style="color: #667eea; margin-right: 8px;"></i>${escapeHtml(cat.name)}</strong>
            <span>${escapeHtml(cat.description || '')}</span>
          </div>
        `).join('')}
      </div>
    </div>

    <div class="ai-preview-products" style="animation-delay: 0.4s">
      <h4><i class="fas fa-box" style="color: #667eea; margin-right: 8px;"></i>${aiText('products')} <span style="color: #718096; font-weight: 500;">(${products.length})</span></h4>
      <div class="ai-preview-products-list">
        ${products.slice(0, 6).map((product, index) => {
    const category = categories[product.categoryIndex] || { name: aiText('uncategorized') };
    return `
            <div class="ai-preview-product" style="animation-delay: ${0.5 + index * 0.1}s">
              ${renderGeneratedProductPreviewMedia(product)}
              <div class="ai-preview-product-info">
                <strong><i class="fas fa-circle" style="font-size: 6px; color: #667eea; margin-right: 8px; vertical-align: middle;"></i>${escapeHtml(product.name)}</strong>
                <span class="ai-preview-product-category"><i class="fas fa-tag" style="font-size: 10px; margin-right: 4px;"></i>${escapeHtml(category.name)}</span>
                ${aiPreviewPriceHtml(product)}
              </div>
            </div>
          `;
  }).join('')}
        ${products.length > 6 ? `<p class="ai-preview-more"><i class="fas fa-ellipsis-h"></i> +${products.length - 6} ${aiText('moreProducts')}</p>` : ''}
      </div>
    </div>
  `;

  // Add animation to elements
  const animatedElements = previewContainer.querySelectorAll('[style*="animation-delay"]');
  animatedElements.forEach((el, index) => {
    el.style.animation = 'aiPreviewSlideIn 0.5s ease forwards';
    el.style.opacity = '0';
    setTimeout(() => {
      el.style.opacity = '1';
    }, index * 50);
  });
}

function updateAIReviewEditButton() {
  const button = document.getElementById('ai-review-edit-btn-embedded') || document.getElementById('ai-review-edit-btn');
  if (button) {
    button.textContent = aiAssistantState.reviewMode ? aiText('reviewSummary') : aiText('reviewEdit');
    button.setAttribute('aria-pressed', aiAssistantState.reviewMode ? 'true' : 'false');
  }
}

function toggleAIReviewEditor() {
  if (!window.generatedStoreData) return;
  aiAssistantState.reviewMode = !aiAssistantState.reviewMode;
  updateAIReviewEditButton();
  if (aiAssistantState.reviewMode) {
    renderAIReviewEditor();
  } else {
    displayGeneratedStorePreview(window.generatedStoreData, true);
  }
}

function aiReviewField(labelText, inner) {
  return `<label class="ai-review-field"><span class="ai-review-field-label">${escapeHtml(labelText)}</span>${inner}</label>`;
}

// Editable review of the generated package: identity, merchandising copy and
// every catalog entry (name, price, category, description). Edits apply to the
// live package and persist into the Store Studio draft, so a refresh or a
// failed save never loses them. Merchant-entered prices are marked as
// merchant facts; the AI never overwrites them.
function renderAIReviewEditor() {
  const previewContainer = document.getElementById('ai-preview-content-embedded')
    || document.getElementById('ai-preview-content');
  if (!previewContainer || !window.generatedStoreData) return;
  const data = window.generatedStoreData;
  const merchandising = data.store.merchandising || {};

  previewContainer.innerHTML = `
    <div class="ai-preview-review-notice" role="note">
      <i class="fas fa-circle-info" aria-hidden="true"></i>
      <span>${escapeHtml(aiText('reviewNotice'))}</span>
    </div>
    <h4 class="ai-review-section-title"><i class="fas fa-store" aria-hidden="true"></i> ${escapeHtml(aiText('storeIdentity'))}</h4>
    <div class="ai-review-grid">
      ${aiReviewField(aiText('fieldName'), `<input type="text" data-ai-review-edit="store.name" value="${escapeHtml(data.store.name || '')}" maxlength="100" autocomplete="off">`)}
      ${aiReviewField(aiText('fieldDescription'), `<textarea data-ai-review-edit="store.description" rows="3" maxlength="500">${escapeHtml(data.store.description || '')}</textarea>`)}
    </div>
    <h4 class="ai-review-section-title"><i class="fas fa-bullhorn" aria-hidden="true"></i> ${escapeHtml(aiText('merchandisingSection'))} <span class="ai-review-illustrative-tag">${escapeHtml(aiText('illustrativeNote'))}</span></h4>
    <div class="ai-review-grid">
      ${aiReviewField(aiText('heroHeadlineLabel'), `<input type="text" data-ai-review-edit="merch.heroHeadline" value="${escapeHtml(merchandising.heroHeadline || '')}" maxlength="90" autocomplete="off">`)}
      ${aiReviewField(aiText('heroSubheadlineLabel'), `<input type="text" data-ai-review-edit="merch.heroSubheadline" value="${escapeHtml(merchandising.heroSubheadline || '')}" maxlength="180" autocomplete="off">`)}
      ${aiReviewField(aiText('announcementLabel'), `<input type="text" data-ai-review-edit="merch.announcement" value="${escapeHtml(merchandising.announcement || '')}" maxlength="120" autocomplete="off">`)}
      ${aiReviewField(aiText('trustBadgesLabel'), `<textarea data-ai-review-edit="merch.trustBadges" rows="2" maxlength="160">${escapeHtml((merchandising.trustBadges || []).join('\n'))}</textarea>`)}
    </div>
    <h4 class="ai-review-section-title"><i class="fas fa-box" aria-hidden="true"></i> ${escapeHtml(aiText('products'))} (${data.products.length})</h4>
    <div class="ai-review-products">
      ${data.products.map((product, index) => `
        <div class="ai-review-product" data-ai-review-index="${index}">
          <div class="ai-review-grid">
            ${aiReviewField(aiText('fieldName'), `<input type="text" data-ai-review-edit="product.name" value="${escapeHtml(product.name || '')}" maxlength="120" autocomplete="off">`)}
            ${aiReviewField(aiText('fieldCategory'), `
              <select data-ai-review-edit="product.categoryIndex" aria-label="${escapeHtml(aiText('fieldCategory'))}">
                ${data.categories.map((category, categoryIndex) => `<option value="${categoryIndex}" ${product.categoryIndex === categoryIndex ? 'selected' : ''}>${escapeHtml(category.name)}</option>`).join('')}
              </select>`)}
          </div>
          <div class="ai-review-grid ai-review-grid-price">
            ${aiReviewField(aiText('fieldPrice'), `
              <input type="number" data-ai-review-edit="product.price" value="${product.price == null ? '' : product.price}" min="0" max="999999" step="0.01" inputmode="decimal" placeholder="0.00" ${product.priceStatus === 'unconfirmed' ? 'data-ai-review-missing="true"' : ''}>
              <span class="ai-review-price-status">${generatedPriceBadge(product)}</span>`)}
          </div>
          ${aiReviewField(aiText('fieldDescription'), `<textarea data-ai-review-edit="product.description" rows="2" maxlength="500">${escapeHtml(product.description || '')}</textarea>`)}
          <div class="ai-review-product-actions">
            <button type="button" class="btn btn-outline btn-small" data-ai-review-refine="${index}" ${aiAssistantState.isRefining ? 'disabled' : ''}>
              <i class="fas fa-wand-magic-sparkles" aria-hidden="true"></i> ${escapeHtml(aiText('refineDescription'))}
            </button>
          </div>
          <div class="ai-review-refine-proposal hidden" data-ai-review-proposal="${index}" role="region" aria-live="polite"></div>
        </div>
      `).join('')}
    </div>
  `;
}

function persistGeneratedPackageDraft() {
  if (!isStoreStudioAIEnabled() || !window.generatedStoreData) return;
  try {
    window.StoreStudio.saveGeneratedPackage(window.generatedStoreData, window.currentUser?.uid);
  } catch (_) { /* draft persistence is best-effort recovery, never a blocker */ }
}

function setAIReviewEditValue(target, value) {
  const data = window.generatedStoreData;
  if (!data) return;
  const match = target.getAttribute('data-ai-review-edit');
  const productRow = target.closest('[data-ai-review-index]');
  const index = productRow ? Number(productRow.getAttribute('data-ai-review-index')) : -1;

  if (match === 'store.name') data.store.name = String(value).slice(0, 100);
  else if (match === 'store.description') data.store.description = String(value).slice(0, 500);
  else if (match === 'merch.heroHeadline') setAIMerchField('heroHeadline', value, 90);
  else if (match === 'merch.heroSubheadline') setAIMerchField('heroSubheadline', value, 180);
  else if (match === 'merch.announcement') setAIMerchField('announcement', value, 120);
  else if (match === 'merch.trustBadges') {
    setAIMerchField('trustBadges', String(value).split('\n').map(line => line.trim()).filter(Boolean).slice(0, 4), 160);
  } else if (match === 'product.name' && data.products[index]) {
    data.products[index].name = String(value).slice(0, 120);
  } else if (match === 'product.description' && data.products[index]) {
    data.products[index].description = String(value).slice(0, 500);
  } else if (match === 'product.categoryIndex' && data.products[index]) {
    const categoryIndex = Number(value);
    if (Number.isInteger(categoryIndex) && categoryIndex >= 0 && categoryIndex < data.categories.length) {
      data.products[index].categoryIndex = categoryIndex;
    }
  } else if (match === 'product.price' && data.products[index]) {
    const product = data.products[index];
    if (value === '' || value == null) {
      product.price = null;
      product.priceStatus = 'unconfirmed';
      target.setAttribute('data-ai-review-missing', 'true');
    } else {
      const parsed = parseFloat(value);
      if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 999999) {
        product.price = Math.round(parsed * 100) / 100;
        // An explicit merchant entry is a reviewed fact, not a suggestion.
        product.priceStatus = 'merchant_set';
        target.removeAttribute('data-ai-review-missing');
      }
    }
    const status = productRow.querySelector('.ai-review-price-status');
    if (status) status.innerHTML = generatedPriceBadge(product);
  }
  if (typeof persistGeneratedPackageDraft === 'function') persistGeneratedPackageDraft();
}

function setAIMerchField(field, value, maxLength) {
  const store = window.generatedStoreData?.store;
  if (!store) return;
  if (!store.merchandising) store.merchandising = {};
  if (field === 'trustBadges') {
    store.merchandising.trustBadges = Array.isArray(value)
      ? value.map(item => String(item).slice(0, 36)).slice(0, 4)
      : [];
  } else {
    store.merchandising[field] = String(value ?? '').slice(0, maxLength);
  }
  if (Object.values(store.merchandising).every(fieldValue => !fieldValue || (Array.isArray(fieldValue) && fieldValue.length === 0))) {
    delete store.merchandising;
  }
}

// Bounded selective refinement: one product description at a time through the
// existing grounded /api/ai-products endpoint. The proposal is shown next to
// the current text and only replaces it when the merchant applies it.
async function refineAIProductDescription(index) {
  const data = window.generatedStoreData;
  const product = data?.products[index];
  if (!product || aiAssistantState.isRefining) return;
  const proposalBox = document.querySelector(`[data-ai-review-proposal="${index}"]`);
  const refineButton = document.querySelector(`[data-ai-review-refine="${index}"]`);
  aiAssistantState.isRefining = true;
  if (refineButton) {
    refineButton.disabled = true;
    refineButton.innerHTML = `<i class="fas fa-spinner fa-spin" aria-hidden="true"></i> ${escapeHtml(aiText('refineWorking'))}`;
  }
  try {
    const token = await window.firebase.auth().currentUser?.getIdToken?.();
    const response = await fetch('/api/ai-products', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: JSON.stringify({
        productName: product.name,
        categoryName: data.categories[product.categoryIndex]?.name || '',
        currentDescription: product.description || '',
        industry: data.store.industry || '',
        language: data.sourceLocale || aiAssistantState.currentLanguage || 'es',
        mode: 'enhance'
      })
    });
    const result = await response.json();
    const proposal = result?.data?.description;
    if (!response.ok || !result?.success || !proposal) throw new Error(aiText('refineFailed'));
    if (proposalBox) {
      proposalBox.classList.remove('hidden');
      proposalBox.innerHTML = `
        <div class="ai-review-proposal-text">${escapeHtml(proposal)}</div>
        <div class="ai-review-proposal-actions">
          <button type="button" class="btn btn-primary btn-small" data-ai-review-apply-proposal="${index}">${escapeHtml(aiText('refineApply'))}</button>
          <button type="button" class="btn btn-outline btn-small" data-ai-review-discard-proposal="${index}">${escapeHtml(aiText('refineKeep'))}</button>
        </div>`;
    }
  } catch (error) {
    showAINotification(error?.message || aiText('refineFailed'), 'error');
  } finally {
    aiAssistantState.isRefining = false;
    if (refineButton) {
      refineButton.disabled = false;
      refineButton.innerHTML = `<i class="fas fa-wand-magic-sparkles" aria-hidden="true"></i> ${escapeHtml(aiText('refineDescription'))}`;
    }
  }
}

function ensureAIReviewEditorListeners() {
  ['ai-preview-content-embedded', 'ai-preview-content'].forEach(id => {
    const container = document.getElementById(id);
    if (!container || container.dataset.aiReviewReady === 'true') return;
    container.dataset.aiReviewReady = 'true';
    container.addEventListener('input', event => {
      if (event.target.matches('[data-ai-review-edit]')) setAIReviewEditValue(event.target, event.target.value);
    });
    container.addEventListener('change', event => {
      if (event.target.matches('[data-ai-review-edit]')) {
        setAIReviewEditValue(event.target, event.target.value);
        if (typeof persistGeneratedPackageDraft === 'function') persistGeneratedPackageDraft();
      }
    });
    container.addEventListener('click', event => {
      const refine = event.target.closest('[data-ai-review-refine]');
      if (refine) {
        void refineAIProductDescription(Number(refine.getAttribute('data-ai-review-refine')));
        return;
      }
      const apply = event.target.closest('[data-ai-review-apply-proposal]');
      if (apply) {
        const index = Number(apply.getAttribute('data-ai-review-apply-proposal'));
        const box = document.querySelector(`[data-ai-review-proposal="${index}"]`);
        const text = box?.querySelector('.ai-review-proposal-text')?.textContent || '';
        if (window.generatedStoreData?.products[index] && text) {
          window.generatedStoreData.products[index].description = text.slice(0, 500);
          const row = box.closest('[data-ai-review-index]');
          const field = row?.querySelector('[data-ai-review-edit="product.description"]');
          if (field) field.value = window.generatedStoreData.products[index].description;
          if (typeof persistGeneratedPackageDraft === 'function') persistGeneratedPackageDraft();
        }
        box?.classList.add('hidden');
        return;
      }
      const discard = event.target.closest('[data-ai-review-discard-proposal]');
      if (discard) {
        document.querySelector(`[data-ai-review-proposal="${discard.getAttribute('data-ai-review-discard-proposal')}"]`)?.classList.add('hidden');
      }
    });
  });
  const editButton = document.getElementById('ai-review-edit-btn-embedded') || document.getElementById('ai-review-edit-btn');
  if (editButton && editButton.dataset.aiReviewReady !== 'true') {
    editButton.dataset.aiReviewReady = 'true';
    editButton.addEventListener('click', toggleAIReviewEditor);
  }
}

// Preview generated store (opens in new tab)
// The package is kept in a versioned, user-scoped, expiring envelope so the
// preview tab survives reloads and reopens until the store is saved, the
// account changes or the envelope expires.
const AI_PREVIEW_STORAGE_KEY = 'minitiendai:ai-store-preview:v1';
const AI_PREVIEW_TTL_MS = 24 * 60 * 60 * 1000;

function writeAIPreviewEnvelope() {
  const uid = window.currentUser?.uid || '';
  const envelope = {
    version: 1,
    uid,
    savedAt: Date.now(),
    package: window.generatedStoreData
  };
  try {
    sessionStorage.setItem(AI_PREVIEW_STORAGE_KEY, JSON.stringify(envelope));
  } catch (_) {
    // Storage can be unavailable (private mode); the preview still opens once.
  }
  return envelope;
}

function previewGeneratedStore() {
  if (!window.generatedStoreData) {
    showAINotification(aiText('noPreview'), 'error');
    return;
  }

  normalizeGeneratedStoreData(window.generatedStoreData, {
    storeType: window.generatedStoreData?.storeType || window.aiGenerationData?.storeType || 'store'
  });

  const previewUrl = 'store.html?demo=ai-generated';
  // The envelope must exist before window.open: the new tab receives a copy
  // of this tab's sessionStorage at creation time, not a live reference.
  writeAIPreviewEnvelope();
  const opened = window.open(previewUrl, '_blank');
  if (opened) {
    return;
  }
  // Popup blocked: keep the handoff recoverable and surface explicit links —
  // a direct user-gesture click still opens even when window.open was blocked.
  showAINotification(aiText('previewBlocked'), 'warning');
  const previewContainer = document.getElementById('ai-preview-content-embedded') || document.getElementById('ai-preview-content');
  if (previewContainer) {
    let notice = previewContainer.querySelector('.ai-preview-open-notice');
    if (!notice) {
      notice = document.createElement('div');
      notice.className = 'ai-preview-open-notice';
      previewContainer.prepend(notice);
    }
    notice.innerHTML = `
      <a class="ai-preview-fallback-link" href="${previewUrl}" target="_blank" rel="noopener"><i class="fas fa-external-link-alt" aria-hidden="true"></i> ${escapeHtml(aiText('aiPreview'))}</a>
      <a class="ai-preview-fallback-link" href="${previewUrl}"><i class="fas fa-internal-link-alt" aria-hidden="true"></i> ${escapeHtml(aiText('previewOpenHere'))}</a>`;
  }
}

// Save generated store to Firebase - improved error handling
async function saveGeneratedStore() {
  if (aiAssistantState.isSaving) return;
  if (!window.generatedStoreData) {
    showAINotification(aiText('noSave'), 'error');
    return;
  }

  // Check authentication
  if (!window.currentUser) {
    showAINotification(aiText('authSave'), 'error');
    return;
  }

  // Check Firebase availability
  if (!window.db || !window.firebase) {
    showAINotification(aiText('dataUnavailable'), 'error');
    return;
  }

  aiAssistantState.isSaving = true;
  setAIGeneratingState(true);

  try {
    const { store, categories, products } = window.generatedStoreData;

    // Validate AI output before saving
    if (!store || !store.name || !Array.isArray(categories) || categories.length === 0 || !Array.isArray(products) || products.length === 0) {
      throw new Error(aiText('incomplete'));
    }

    // Prices keep their server-decided provenance: suggested prices stay
    // suggestions and missing prices stay explicitly unconfirmed. The review
    // editor marks merchant-entered prices as merchant facts; nothing here
    // invents a sellable number.

    // Get store type and WhatsApp number from generation data
    const creationContext = getActiveAICreationContext();
    const storeType = window.generatedStoreData?.storeType || creationContext.storeType || 'store';
    const whatsappNumber = window.generatedStoreData?.whatsappNumber || creationContext.whatsappNumber || '';
    const sourceLocale = window.StoreStudio?.normalizeLocale?.(
      window.generatedStoreData?.sourceLocale || creationContext.sourceLocale || aiAssistantState.currentLanguage
    ) || 'es';
    normalizeGeneratedStoreData(window.generatedStoreData, { ...creationContext, storeType, sourceLocale, whatsappNumber });
    const merchandising = sanitizeGeneratedStoreMerchandising(store.merchandising);
    const normalizedDesign = window.StoreDesign
      ? window.StoreDesign.normalizeStoreDesign(store, {
        storeType,
        name: store.name,
        description: store.description,
        industry: store.industry,
        keywords: store.keywords
      })
      : { theme: store.theme || 'modern', designPreset: store.designPreset || 'essentials', designVersion: 3 };

    // Check if user can create a store
    const canCreate = await checkCanCreateStore(window.currentUser.uid, storeType);
    if (!canCreate.canCreate) {
      throw new Error(canCreate.message || aiText('maxStores'));
    }

    // Create store document
    const storeData = {
      userId: window.currentUser.uid,
      name: store.name || aiText(storeType === 'menu' ? 'defaultMenuName' : 'defaultStoreName'),
      description: store.description || '',
      email: window.currentUser.email,
      phone: whatsappNumber, // Use WhatsApp number from input
      address: store.address || '',
      theme: normalizedDesign.theme,
      designPreset: normalizedDesign.designPreset,
      designSettings: normalizedDesign.designSettings,
      designVersion: normalizedDesign.designVersion,
      industry: store.industry || aiText(storeType === 'menu' ? 'defaultMenuIndustry' : 'defaultStoreIndustry'),
      keywords: Array.isArray(store.keywords) ? store.keywords : (store.keywords || '').split(',').map(k => k.trim()),
      hours: store.businessHours || '',
      businessHours: store.businessHours || '',
      storeType: storeType, // 'store' or 'menu'
      isAIGenerated: true, // Mark as AI-generated
      currency: window.generatedStoreData?.currency || 'MXN',
      createdAt: window.firebase.firestore.FieldValue.serverTimestamp(),
      updatedAt: window.firebase.firestore.FieldValue.serverTimestamp()
    };
    // Server-owned review marker: which generated facts still need merchant
    // confirmation before publication (the API recomputes the durable state).
    if (window.generatedStoreData?.review) {
      storeData.review = window.generatedStoreData.review;
    }
    if (merchandising) {
      storeData.merchandising = merchandising;
    }

    if (!window.StoreApi) throw new Error(aiText('storeApiUnavailable'));
    const creation = await window.StoreApi.createStore({
      source: 'ai',
      store: {
        ...storeData,
        defaultLocale: sourceLocale,
        enabledLocales: [sourceLocale]
      },
      categories,
      products,
      idempotencyKey: creationContext.operationKey || `ai-${crypto.randomUUID()}`
    });
    const storeId = creation.storeId;

    try {
      if (typeof window.rememberCreationSuccess === 'function') {
        window.rememberCreationSuccess('ai', storeId, storeData.name, {
          categoryCount: Number.isInteger(creation.categoryCount) ? creation.categoryCount : categories.length,
          productCount: Number.isInteger(creation.productCount) ? creation.productCount : products.length
        });
      } else {
        window.sessionStorage.setItem('minitiendai:creation-success', JSON.stringify({
          method: 'ai',
          businessId: storeId,
          businessName: storeData.name,
          categoryCount: Number.isInteger(creation.categoryCount) ? creation.categoryCount : categories.length,
          productCount: Number.isInteger(creation.productCount) ? creation.productCount : products.length
        }));
      }
    } catch (error) {
      console.warn('Could not persist AI creation success state:', error);
    }

    if (isStoreStudioAIEnabled()) {
      window.StoreStudio.clear(window.currentUser.uid);
    }
    try {
      sessionStorage.removeItem(AI_PREVIEW_STORAGE_KEY);
      sessionStorage.removeItem('aiGeneratedStore');
    } catch (_) { /* storage unavailable */ }

    // Clear the wizard conversation too: a stale generated package would let
    // "Guardar" create a second store on the next wizard run (2026-11 audit).
    if (typeof window.resetWizardStateAfterSave === 'function') {
      window.resetWizardStateAfterSave();
    }

    // Show success message
    showAINotification(aiText('created'), 'success');

    // Close modal
    closeAIModal();

    // Redirect to dashboard after a short delay. On the marketing origin the
    // routing helper bridges the fresh session over to app.minitiendai.com.
    setTimeout(() => {
      const appRouting = window.MiniTiendAIAppRouting;
      if (typeof appRouting?.goToDashboard === 'function') {
        appRouting.goToDashboard();
        return;
      }
      window.location.href = '/dashboard.html';
    }, 2000);

  } catch (error) {
    console.error('Error saving store:', error);
    // StoreApi throws with the server's error.code — store_limit_reached and
    // friends must read as their real reason, not a generic save failure.
    window.MiniTiendGrowth?.record('store_save_failed', {
      method: 'ai',
      code: String(error?.code || 'unknown').slice(0, 60)
    });
    showAINotification(aiText('saveError', { error: aiServerErrorMessage(error) }), 'error');
  } finally {
    aiAssistantState.isSaving = false;
    setAIGeneratingState(false);
  }
}

// Free accounts can create any two active businesses, regardless of type.
async function checkCanCreateStore(userId, storeType = 'store') {
  try {
    const requestedType = storeType === 'menu' ? 'menu' : 'store';
    const authUser = firebase.auth().currentUser;
    if (authUser) {
      const token = await authUser.getIdTokenResult();
      if (token.claims.admin === true) {
        return { canCreate: true, reason: 'super_admin' };
      }
    }
    const userDoc = await window.db.collection('users').doc(userId).get();

    if (userDoc.exists) {
      const userData = userDoc.data();
      // Check if user has multiple store access (premium)
      if (userData.hasMultipleStores === true) {
        return { canCreate: true, reason: 'paid' };
      }
    }

    // Check existing stores count and types
    const storesSnapshot = await window.db
      .collection('stores')
      .where('userId', '==', userId)
      .get();

    const existingStores = storesSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    const lifecycle = window.MiniTiendAIStoreLifecycle;
    const activeStores = existingStores.filter(store => lifecycle
      ? lifecycle.isStoreActive(store)
      : store.lifecycleStatus === undefined || store.lifecycleStatus === 'active');
    const activeStoreCount = activeStores.length;

    // Lifetime counters do not consume active business slots.
    if (activeStoreCount === 0) {
      return { canCreate: true, reason: 'first_store', storeType: requestedType, activeStoreCount };
    }

    // Check if user has reached the limit of 2 stores
    if (activeStoreCount >= 2) {
      return { canCreate: false, reason: 'limit_reached', activeStoreCount, message: aiText('storeLimit') };
    }

    // The second business may use the same type as the first.
    return { canCreate: true, reason: 'second_store', storeType: requestedType, activeStoreCount };
  } catch (error) {
    console.error('Error checking store creation permission:', error);
    return { canCreate: false, reason: 'error' };
  }
}

// Handle language change
function handleLanguageChange(e) {
  const newLanguage = e.target.value;
  if (!AI_ASSISTANT_CONFIG.supportedLanguages.includes(newLanguage)) return;
  aiAssistantState.currentLanguage = newLanguage;
  window.aiGenerationData = { ...(window.aiGenerationData || {}), sourceLocale: newLanguage };
  if (isStoreStudioAIEnabled()) {
    window.StoreStudio.write({ sourceLocale: newLanguage }, window.currentUser?.uid);
  }
  try { localStorage.setItem('aiAssistantLanguage', newLanguage); } catch (_) { /* storage blocked */ }
  if (window.I18N?.setLanguage) {
    window.I18N.setLanguage(newLanguage);
    return;
  }
  updateLanguageUI(newLanguage);
}

// Update language UI
function updateLanguageUI(language) {
  // Fallback for pages that load the assistant without the shared i18n module.
  const elements = document.querySelectorAll('#ai-assistant-modal [data-i18n], #ai-assistant-embedded [data-i18n]');
  elements.forEach(el => {
    const key = el.getAttribute('data-i18n');
    el.textContent = getI18nText(key, language);
  });
  document.querySelectorAll('#ai-assistant-modal [data-i18n-placeholder], #ai-assistant-embedded [data-i18n-placeholder]')
    .forEach(el => {
      const key = el.getAttribute('data-i18n-placeholder');
      el.placeholder = getI18nText(key, language);
    });
  document.querySelectorAll('#ai-assistant-modal [data-i18n-data-prompt], #ai-assistant-embedded [data-i18n-data-prompt]')
    .forEach(el => {
      const key = el.getAttribute('data-i18n-data-prompt');
      el.dataset.prompt = getI18nText(key, language);
    });
}

// Get i18n text
function getI18nText(key, language) {
  const locale = normalizeAIAssistantLanguage(language);
  return AI_LOCALIZED_COPY[locale]?.[key] || AI_LOCALIZED_COPY.es[key] || key;
}

// Handle regenerate
function handleRegenerate(isEmbedded = false) {
  const promptInput = isEmbedded
    ? document.getElementById('ai-prompt-input-embedded') || document.getElementById('ai-prompt-input')
    : document.getElementById('ai-prompt-input') || document.getElementById('ai-prompt-input-embedded');
  if (promptInput && promptInput.value.trim()) {
    handleGenerateStore(isEmbedded);
  } else {
    showAINotification(aiText('descriptionFirst'), 'error');
  }
}

// Set generating state
function setAIGeneratingState(isGenerating, isEmbedded = false) {
  aiAssistantState.isGenerating = isGenerating;

  const generateBtn = isEmbedded
    ? document.getElementById('ai-generate-btn-embedded') || document.getElementById('ai-generate-btn')
    : document.getElementById('ai-generate-btn') || document.getElementById('ai-generate-btn-embedded');
  const regenerateBtn = isEmbedded
    ? document.getElementById('ai-regenerate-btn-embedded') || document.getElementById('ai-regenerate-btn')
    : document.getElementById('ai-regenerate-btn') || document.getElementById('ai-regenerate-btn-embedded');
  const saveBtn = isEmbedded
    ? document.getElementById('ai-save-store-embedded') || document.getElementById('ai-save-store')
    : document.getElementById('ai-save-store') || document.getElementById('ai-save-store-embedded');

  if (generateBtn) {
    generateBtn.disabled = isGenerating;
    generateBtn.innerHTML = isGenerating
      ? `<i class="fas fa-spinner fa-spin"></i> ${aiText('generating')}`
      : `<i class="fas fa-magic"></i> ${aiText('ai-generate-btn')}`;
  }

  if (regenerateBtn) {
    regenerateBtn.disabled = isGenerating;
  }

  if (saveBtn) {
    saveBtn.disabled = isGenerating;
  }
}

// Show AI modal/section - works for both modal and page
function showAIModal(type, isEmbedded = false, options = {}) {
  // Check if we're on the dedicated page, in a modal, or embedded in dashboard
  const isPage = window.location.pathname.includes('ai-assistant.html');

  if (isPage || isEmbedded) {
    // On dedicated page or embedded in dashboard - just show/hide sections
    const sections = document.querySelectorAll('.ai-modal-section');
    sections.forEach(section => section.classList.add('hidden'));

    const targetSection = document.querySelector(`.ai-modal-section[data-section="${type}"]`);
    if (targetSection) {
      targetSection.classList.remove('hidden');
    }
  } else {
    // In modal - show modal and section
    const modal = document.getElementById('ai-assistant-modal');
    if (!modal) return;

    const isClosed = modal.classList.contains('hidden') || modal.getAttribute('aria-hidden') === 'true';
    if (isClosed && typeof window.openModal === 'function') {
      window.openModal(modal, {
        initialFocus: '#ai-prompt-input',
        restoreFocus: options.restoreFocus || null
      });
    } else if (isClosed) {
      modal.classList.remove('hidden');
      modal.classList.add('show');
      modal.style.display = 'flex';
      modal.setAttribute('aria-hidden', 'false');
      modal.removeAttribute('inert');
      modal.inert = false;
      document.body.style.overflow = 'hidden';
    }

    // Show appropriate section
    const sections = modal.querySelectorAll('.ai-modal-section');
    sections.forEach(section => section.classList.add('hidden'));

    const targetSection = modal.querySelector(`.ai-modal-section[data-section="${type}"]`);
    if (targetSection) {
      targetSection.classList.remove('hidden');
    }
  }
}

// Close AI modal - simplified
function closeAIModal(options = {}) {
  // Check if we're on the dedicated page
  const isPage = window.location.pathname.includes('ai-assistant.html');

  if (isPage) {
    // On dedicated page - redirect to dashboard
    window.location.href = 'dashboard.html';
    return;
  }

  // In modal - close modal
  const modal = document.getElementById('ai-assistant-modal');
  if (modal) {
    const usedSharedLifecycle = typeof window.closeModal === 'function';
    if (usedSharedLifecycle) {
      window.closeModal(modal);
    } else {
      modal.style.removeProperty('display');
      modal.classList.remove('show');
      modal.classList.add('hidden');
      modal.setAttribute('aria-hidden', 'true');
      modal.setAttribute('inert', '');
      modal.inert = true;
      modal.style.display = 'none';
    }

    // Clear any generated data
    window.generatedStoreData = null;

    // Clear prompt input
    const promptInput = document.getElementById('ai-prompt-input');
    if (promptInput && !options.preserveDraft) {
      promptInput.value = '';
      updateCharCounter();
    }

    // Reset sections to input state
    const sections = modal.querySelectorAll('.ai-modal-section');
    sections.forEach(section => section.classList.add('hidden'));

    const inputSection = modal.querySelector('.ai-modal-section[data-section="input"]');
    if (inputSection) {
      inputSection.classList.remove('hidden');
    }

    if (!usedSharedLifecycle) document.body.style.overflow = '';
  }
}

// Show AI notification
function showAINotification(message, type = 'info') {
  // Use existing notification system if available
  if (typeof showNotification === 'function') {
    showNotification(message, type);
  } else {
    // Fallback notification
    const notification = document.createElement('div');
    notification.className = `notification notification-${type}`;
    notification.style.cssText = `
      position: fixed;
      top: 20px;
      right: 20px;
      padding: 15px 20px;
      background: ${type === 'error' ? '#dc3545' : type === 'success' ? '#28a745' : '#17a2b8'};
      color: white;
      border-radius: 8px;
      z-index: 10000;
      box-shadow: 0 4px 12px rgba(0,0,0,0.2);
      animation: slideIn 0.3s ease;
    `;
    notification.textContent = message;
    document.body.appendChild(notification);

    setTimeout(() => {
      notification.style.animation = 'slideOut 0.3s ease';
      setTimeout(() => {
        if (notification.parentNode) {
          notification.parentNode.removeChild(notification);
        }
      }, 300);
    }, 5000);
  }
}

function hasAICreationContext(context = {}) {
  return Boolean(
    context.storeType ||
    context.type ||
    context.storeName ||
    context.name ||
    context.storeDescription ||
    context.description ||
    context.whatsappNumber ||
    context.phone
  );
}

function focusAIPrompt(preferEmbedded = false) {
  setTimeout(() => {
    const promptInput = getAIAssistantElement('ai-prompt-input', preferEmbedded);
    if (promptInput) promptInput.focus();
  }, 0);
}

function activateEmbeddedAIAssistantSection() {
  if (typeof showSection === 'function') {
    showSection('ai-assistant');
    return;
  }

  const selectedSection = document.getElementById('ai-assistant-section');
  if (!selectedSection) return;

  document.querySelectorAll('.content-section').forEach(section => {
    section.classList.remove('active');
  });
  selectedSection.classList.add('active');

  document.querySelectorAll('.nav-link').forEach(link => {
    link.classList.toggle('active', link.getAttribute('data-section') === 'ai-assistant');
  });

  document.querySelectorAll('.mobile-nav-item').forEach(item => {
    item.classList.toggle('active', item.getAttribute('data-section') === 'ai-assistant');
  });

  const pageTitle = document.querySelector('.top-bar-content h2');
  if (pageTitle) pageTitle.textContent = 'StoreCraft AI';
}

function switchToQuickAIMode() {
  if (typeof window.switchAIMode === 'function') {
    window.switchAIMode('quick');
    return;
  }

  const quickContainer = document.getElementById('quick-mode-container');
  const wizardContainer = document.getElementById('wizard-mode-container');
  if (quickContainer) quickContainer.classList.remove('hidden');
  if (wizardContainer) wizardContainer.classList.add('hidden');

  document.querySelectorAll('.ai-mode-toggle button').forEach(button => {
    button.classList.toggle('active', button.getAttribute('data-mode') === 'quick');
  });
}

function prepareEmbeddedAIAssistant(context = {}) {
  initializeAIAssistant();
  switchToQuickAIMode();
  showAIModal('input', true);

  if (hasAICreationContext(context)) {
    setAICreationContext(context);
  }

  focusAIPrompt(true);
}

function openEmbeddedAIAssistant(context = {}) {
  activateEmbeddedAIAssistantSection();
  prepareEmbeddedAIAssistant(context);
}

// Export functions for global use. The explicit initializer lets the landing
// loader recover from a post-download validation failure without re-executing
// this classic script and its global lexical declarations.
function initializeStoreCraftAIRuntime() {
  const existing = window.StoreCraftAI;
  // The dashboard feature loader installs a lazy facade before this script
  // runs; that facade always exposes `open`, so its presence is not evidence
  // this runtime already evaluated. Only a non-facade runtime is — keep it.
  if (existing?.open && existing.__dashboardFeatureAdapter !== true) return existing;
  window.StoreCraftAI = {
    initialize: initializeAIAssistant,
    prepareEmbedded: prepareEmbeddedAIAssistant,
    openEmbedded: openEmbeddedAIAssistant,
    setContext: setAICreationContext,
    getContext: getActiveAICreationContext,
    generate: handleGenerateStore,
    preview: previewGeneratedStore,
    save: saveGeneratedStore,
    close: closeAIModal,
    open: (context = {}) => {
      const hasEmbeddedAssistant = Boolean(
        document.getElementById('ai-assistant-embedded') ||
        document.getElementById('ai-assistant-section')
      );

      if (hasEmbeddedAssistant) {
        openEmbeddedAIAssistant(context);
        return;
      }

      if (hasAICreationContext(context)) {
        setAICreationContext(context);
      }
      showAIModal('input', false, { restoreFocus: context.restoreFocus || null });
      focusAIPrompt(false);
    }
  };
  return window.StoreCraftAI;
}

initializeStoreCraftAIRuntime();
