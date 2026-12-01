// Side-effect-free acquisition copy shared by the static renderer and browser i18n controller.

import {
  AFFILIATE_PLACEMENTS,
  renderHostingerAffiliateCard
} from './affiliate-config.js';

export const LANDING_ORIGIN = 'https://minitiendai.com';

export const LANDING_ROUTES = Object.freeze({
  es: '/',
  en: '/en/',
  pt: '/pt/'
});

const es = Object.freeze({
  'meta-title': 'Crea tu tienda online gratis con IA | MiniTiendAI',
  'meta-description':
    'MiniTiendAI crea tu tienda online o menú digital gratis con IA en minutos: describe tu negocio, añade productos y recibe pedidos por WhatsApp. Sin tarjeta.',
  'social-title': 'Crea tu tienda online gratis con IA | MiniTiendAI',
  'social-description':
    'MiniTiendAI: crea un catálogo editable con IA, personaliza tu diseño y recibe pedidos por WhatsApp sin mensualidad de plataforma.',
  'social-image-alt': 'Vista de una tienda online creada con MiniTiendAI',
  'skip-link': 'Saltar al contenido principal',
  'logo-label': 'MiniTiendAI, inicio',
  'landing-home-href': '/',
  'nav-label': 'Navegación principal',
  'nav-toggle-label': 'Abrir navegación',
  'nav-demo': 'Demo',
  'nav-how': 'Cómo funciona',
  'nav-free': 'Gratis',
  'nav-faq': 'Preguntas',
  'dark-mode-title': 'Cambiar tema',
  'dark-mode-label': 'Cambiar entre modo claro y oscuro',
  'language-label': 'Idioma',
  'language-es-title': 'Ver MiniTiendAI en español',
  'language-en-title': 'View MiniTiendAI in English',
  'language-pt-title': 'Ver MiniTiendAI en portugués',
  'language-es-label': 'Español, idioma actual',
  'language-en-label': 'English',
  'language-pt-label': 'Português (Brasil)',
  'header-login': 'Ya tengo cuenta',
  'hero-badge': 'Una base editable creada a partir de tu negocio',
  'hero-title': 'Crea tu tienda online o menú digital con IA',
  'hero-description':
    'Describe tu negocio y recibe una base editable con productos, categorías y carrito. Personalízala, publica tu enlace y recibe pedidos por WhatsApp.',
  'hero-ai-button': 'Crear gratis con IA',
  'hero-demo-button': 'Explorar las demos',
  'hero-reassurance': 'Gratis para empezar • Sin tarjeta • WhatsApp gratis • Pagos integrados: 1%',
  'hero-screenshot-alt': 'Carrito real de una tienda creada con MiniTiendAI, con el resumen del pedido listo para enviar',
  'hero-visual-caption': 'Demo real: catálogo, carrito y pedido por WhatsApp',
  'hero-login-hint': '¿Ya tienes cuenta?',
  'hero-login-link': 'Iniciar sesión',
  'runtime-loading': 'Preparando el creador con IA…',
  'runtime-error': 'No pudimos cargar el creador. Inténtalo de nuevo.',
  'runtime-auth-loading': 'Preparando el acceso seguro…',
  'runtime-auth-error': 'No pudimos cargar el acceso seguro. Inténtalo de nuevo.',
  'runtime-retry': 'Reintentar',
  'help-label': 'Abrir ayuda',
  'help-close-label': 'Cerrar ayuda',
  'help-heading': '¿Necesitas ayuda?',
  'help-copy': 'Cuéntanos qué quieres crear y te orientamos por WhatsApp.',
  'help-whatsapp': 'Abrir WhatsApp',
  'help-whatsapp-href':
    'https://wa.me/14242345402?text=Hola%2C%20necesito%20ayuda%20con%20MiniTiendAI',
  'help-dismiss': 'No mostrar de nuevo',
  'consent-title': 'Analítica opcional',
  'consent-copy': 'Según tu región, las cookies de analítica se activan por defecto o requieren tu consentimiento. Si eliges solo necesarias, Google puede recibir señales limitadas de visitas sin cookies.',
  'consent-privacy': 'Consulta la política de privacidad',
  'consent-accept': 'Aceptar analítica',
  'consent-reject': 'Solo necesarias',
  'consent-details': 'Detalles',
  'steps-kicker': 'Crea, personaliza y comparte',
  'steps-title': 'Tres pasos para publicar tu negocio',
  'steps-description':
    'MiniTiendAI convierte la información de tu negocio en una tienda editable con catálogo, carrito y pedidos por WhatsApp.',
  'steps-describe-title': 'Describe lo que vendes',
  'steps-describe-copy': 'Cuenta qué productos ofreces, el estilo de tu marca y a quién quieres llegar.',
  'steps-customize-title': 'Personaliza el catálogo',
  'steps-customize-copy': 'Edita productos, categorías, precios, imágenes, colores y composición visual.',
  'steps-publish-title': 'Publica y comparte',
  'steps-publish-copy': 'Activa tu enlace y compártelo para empezar a recibir pedidos por WhatsApp.',
  'ai-language-label': 'Idioma',
  'ai-subtitle': 'Describe tu tienda o menú y la IA creará una base editable',
  'ai-prompt-placeholder':
    'Ej.: Una boutique de ropa casual para mujeres jóvenes en Guadalajara, con colores cálidos y precios accesibles.',
  'ai-hint': 'Incluye productos, estilo, ciudad y cliente ideal para obtener un mejor resultado',
  'ai-whatsapp-label': 'Número de WhatsApp (opcional)',
  'ai-whatsapp-placeholder': '+52 55 1234 5678',
  'ai-whatsapp-hint': 'Tus clientes podrán enviarte el resumen de su pedido por WhatsApp',
  'ai-example-fashion': 'Moda femenina',
  'ai-example-restaurant': 'Restaurante',
  'ai-example-grocery': 'Abarrotes',
  'ai-example-beauty': 'Belleza',
  'ai-example-fashion-prompt':
    'Una boutique de ropa casual para mujeres jóvenes, con estilo moderno y precios accesibles',
  'ai-example-restaurant-prompt': 'Un restaurante mexicano con menú completo, desde tacos hasta platillos especiales',
  'ai-example-grocery-prompt': 'Una tienda de abarrotes con despensa básica: arroz, frijol, aceites, enlatados y productos de limpieza',
  'ai-example-beauty-prompt': 'Una tienda de productos de belleza: cremas, shampoo, maquillaje y perfumes',
  'ai-generate-btn': 'Generar tienda',
  'ai-generating-title': 'Generando tu tienda...',
  'ai-generating-text': 'StoreCraft AI está creando una base editable a partir de tu descripción',
  'ai-step-1': 'Creando la estructura',
  'ai-step-2': 'Organizando categorías',
  'ai-step-3': 'Preparando productos',
  'ai-preview-title': '¡Tu tienda está lista para revisar!',
  'ai-preview-text': 'Revisa la vista previa y edita lo que necesites antes de publicar',
  'ai-regenerate': 'Generar de nuevo',
  'ai-preview': 'Ver tienda',
  'ai-save': 'Guardar tienda',
  'ai-close-label': 'Cerrar asistente de IA',
  'auth-close-label': 'Cerrar',
  'auth-register-title': 'Crea tu cuenta gratis',
  'auth-register-subtitle': 'Continúa al creador con IA • Sin tarjeta requerida',
  'auth-login-title': 'Te damos la bienvenida',
  'auth-login-subtitle': 'Accede para continuar con tu tienda o menú digital',
  'auth-email-label': 'Correo electrónico',
  'auth-email-placeholder': 'tu@email.com',
  'auth-password-label': 'Contraseña',
  'auth-new-password-placeholder': 'Mínimo 8 caracteres',
  'auth-current-password-placeholder': 'Tu contraseña',
  'auth-accept-prefix': 'Acepto los',
  'auth-terms-link': 'Términos y condiciones',
  'auth-and': 'y la',
  'auth-privacy-link': 'Política de privacidad',
  'auth-register-button': 'Crear cuenta gratis',
  'auth-divider': 'o continúa con',
  'auth-google-button': 'Continuar con Google',
  'auth-have-account': '¿Ya tienes cuenta?',
  'auth-sign-in': 'Iniciar sesión',
  'auth-forgot-password': '¿Olvidaste tu contraseña?',
  'auth-no-account': '¿No tienes cuenta?',
  'auth-create-account': 'Crear una cuenta gratis',
  'faq-1-question': '¿MiniTiendAI es gratis?',
  'faq-1-answer':
    'Sí. Crear y publicar tu tienda o menú es gratis y no hay mensualidad de plataforma. WhatsApp y los enlaces manuales no generan comisión de MiniTiendAI. Los pagos integrados opcionales tienen una comisión del 1% más las tarifas del proveedor. Puedes tener hasta 2 negocios activos. Existe un plan Premium opcional de $999 MXN/año por negocio que añade funciones como dominio propio, más cuotas de IA y un agente de ventas en Telegram y WhatsApp.',
  'faq-2-question': '¿Cómo crea la IA mi tienda?',
  'faq-2-answer':
    'Describe tus productos, el estilo de tu marca y tu cliente ideal. StoreCraft AI prepara una base editable con catálogo, categorías y contenido para que la revises antes de publicar.',
  'faq-3-question': '¿Cómo recibo los pedidos?',
  'faq-3-answer':
    'El cliente agrega productos al carrito y envía el resumen por WhatsApp. Tú confirmas disponibilidad, entrega y forma de pago directamente con el cliente.',
  'faq-4-question': '¿Puedo crear un menú digital para mi restaurante?',
  'faq-4-answer':
    'Sí. Puedes organizar platillos por categorías, añadir fotos y precios, y recibir solicitudes de pedido por WhatsApp.',
  'faq-5-question': '¿Qué puedo personalizar?',
  'faq-5-answer':
    'Puedes cambiar el nombre, logotipo, colores, tema, composición, productos, categorías, precios, descripciones y textos SEO de tu tienda.',
  'faq-6-question': '¿Qué pasa con mis datos y los de mis clientes?',
  'faq-6-answer':
    'Los datos de tu tienda y pedidos se usan para operar el servicio. La política de privacidad detalla qué datos se recogen y qué proveedores los procesan, como Firebase y Google Analytics. La analítica queda activada por defecto fuera de las regiones que exigen consentimiento previo (EEE, Reino Unido, Suiza y Brasil) y siempre puedes desactivarla desde Preferencias de analítica; en esas regiones se envían a Google señales limitadas de visitas sin cookies hasta que aceptes.',
  'faq-7-question': '¿Hay contrato o permanencia? ¿Puedo cancelar?',
  'faq-7-answer':
    'La plataforma no cobra mensualidad y Premium es un pago anual único por negocio, sin renovación automática: si no lo renuevas, tu tienda vuelve al plan gratuito sin perder su contenido. Puedes archivar tu tienda para retirarla del público, o eliminarla permanentemente desde el panel.',
  'faq-8-question': '¿Cómo obtengo ayuda si me atasco?',
  'faq-8-answer':
    'Cuentas con guías paso a paso en el Centro de ayuda y un canal de WhatsApp para contactar al equipo cuando necesites orientación sobre tu tienda o menú.',
  'faq-9-question': '¿Puedo usar mi propio dominio?',
  'faq-9-answer':
    'Sí. Con el plan Premium opcional ($999 MXN/año) puedes conectar un dominio propio desde el panel. Sin Premium, tu tienda se publica en tu enlace de MiniTiendAI y no cambia cómo recibes pedidos.',
  'answer-first':
    'MiniTiendAI es una plataforma gratis para crear una tienda online o un menú digital con IA: describes tu negocio, recibes un catálogo editable con carrito y compartes tu enlace para recibir pedidos por WhatsApp. No hay mensualidad; los pagos integrados opcionales cuestan 1% más las tarifas del proveedor y existe un plan Premium anual opcional de $999 MXN.',
  'info-updated': 'Información revisada: septiembre de 2026.',
  'hero-proof-link': 'Mira tiendas reales ya publicadas con MiniTiendAI',
  'template-gallery-kicker': 'Plantillas listas para vender',
  'template-gallery-title': 'Elige una plantilla y hazla tuya',
  'template-gallery-description': 'Catálogos de ejemplo con diseño, categorías y productos incluidos. Elige el tuyo y personaliza cada detalle.',
  'template-gallery-cta': 'Empezar con esta plantilla',
  'template-gallery-store': 'Tienda',
  'template-gallery-menu': 'Menú',
  'template-gallery-count': '{count} plantillas listas',
  'template-gallery-categories': '{count} categorías',
  'template-gallery-products': '{count} productos',
  'software-description':
    'Plataforma web para crear tiendas online y menús digitales editables con ayuda de IA, carrito y pedidos por WhatsApp.',
  'website-description': 'Crea una tienda online o menú digital gratis con IA y recibe pedidos por WhatsApp.'
});

const en = Object.freeze({
  ...es,
  'meta-title': 'Create a Free Online Store with AI | MiniTiendAI',
  'meta-description':
    'MiniTiendAI creates your online store or digital menu free with AI in minutes: describe your business, add products, and take orders on WhatsApp. No card needed.',
  'social-title': 'Create a Free Online Store with AI | MiniTiendAI',
  'social-description':
    'MiniTiendAI: build an editable catalog with AI, customize your design, and take WhatsApp orders with no platform subscription.',
  'social-image-alt': 'Preview of an online store created with MiniTiendAI',
  'skip-link': 'Skip to main content',
  'logo-label': 'MiniTiendAI home',
  'landing-home-href': '/en/',
  'nav-label': 'Primary navigation',
  'nav-toggle-label': 'Open navigation',
  'nav-demo': 'Demo',
  'nav-how': 'How it works',
  'nav-free': 'Free',
  'nav-faq': 'FAQ',
  'dark-mode-title': 'Change theme',
  'dark-mode-label': 'Switch between light and dark mode',
  'language-label': 'Language',
  'language-es-title': 'View MiniTiendAI in Spanish',
  'language-en-title': 'View MiniTiendAI in English',
  'language-pt-title': 'View MiniTiendAI in Portuguese',
  'language-es-label': 'Español',
  'language-en-label': 'English, current language',
  'language-pt-label': 'Português (Brasil)',
  'header-login': 'I already have an account',
  'hero-badge': 'An editable starting point built from your business',
  'hero-title': 'Create your online store or digital menu with AI',
  'hero-description':
    'Describe your business and get an editable starting point with products, categories, and a cart. Customize it, publish your link, and receive orders on WhatsApp.',
  'hero-ai-button': 'Create with AI for free',
  'hero-demo-button': 'Explore the demos',
  'hero-reassurance': 'Free to start • No card • Free WhatsApp orders • Integrated payments: 1%',
  'hero-screenshot-alt': 'Real cart of a store created with MiniTiendAI, with the order summary ready to send',
  'hero-visual-caption': 'Live demo: catalog, cart, and WhatsApp ordering',
  'hero-login-hint': 'Already have an account?',
  'hero-login-link': 'Sign in',
  'runtime-loading': 'Preparing the AI creator…',
  'runtime-error': 'We could not load the creator. Please try again.',
  'runtime-auth-loading': 'Preparing secure access…',
  'runtime-auth-error': 'We could not load secure access. Please try again.',
  'runtime-retry': 'Try again',
  'help-label': 'Open help',
  'help-close-label': 'Close help',
  'help-heading': 'Need help?',
  'help-copy': 'Tell us what you want to create and we will guide you on WhatsApp.',
  'help-whatsapp': 'Open WhatsApp',
  'help-whatsapp-href': 'https://wa.me/14242345402?text=Hi%2C%20I%20need%20help%20with%20MiniTiendAI',
  'help-dismiss': 'Do not show again',
  'consent-title': 'Optional analytics',
  'consent-copy': 'Depending on your region, analytics cookies are on by default or require your consent. If you choose essential only, Google may receive limited cookieless visit signals.',
  'consent-privacy': 'Read the privacy policy (Spanish)',
  'consent-accept': 'Allow analytics',
  'consent-reject': 'Necessary only',
  'consent-details': 'Details',
  'steps-kicker': 'Create, customize, and share',
  'steps-title': 'Three steps to publish your business',
  'steps-description':
    'MiniTiendAI turns your business information into an editable store with a catalog, cart, and WhatsApp ordering.',
  'steps-describe-title': 'Describe what you sell',
  'steps-describe-copy': 'Tell us what you offer, your brand style, and the customers you want to reach.',
  'steps-customize-title': 'Customize the catalog',
  'steps-customize-copy': 'Edit products, categories, prices, images, colors, and the visual layout.',
  'steps-publish-title': 'Publish and share',
  'steps-publish-copy': 'Activate your link and share it to start receiving orders on WhatsApp.',
  'ai-language-label': 'Language',
  'ai-subtitle': 'Describe your store or menu and AI will create an editable starting point',
  'ai-prompt-placeholder':
    'Example: A casual clothing boutique for young women, with warm colors and affordable prices.',
  'ai-hint': 'Include products, style, location, and ideal customer for a better result',
  'ai-whatsapp-label': 'WhatsApp number (optional)',
  'ai-whatsapp-placeholder': '+1 212 555 0123',
  'ai-whatsapp-hint': 'Customers will be able to send their order summary to you on WhatsApp',
  'ai-example-fashion': "Women's fashion",
  'ai-example-restaurant': 'Restaurant',
  'ai-example-grocery': 'Grocery store',
  'ai-example-beauty': 'Beauty',
  'ai-example-fashion-prompt':
    'A casual clothing boutique for young women, with a modern style and affordable prices',
  'ai-example-restaurant-prompt': 'A Mexican restaurant with a complete menu, from tacos to specialty dishes',
  'ai-example-grocery-prompt': 'A grocery store with pantry staples: rice, beans, oils, canned goods and cleaning supplies',
  'ai-example-beauty-prompt': 'A beauty products store: creams, shampoo, makeup and fragrances',
  'ai-generate-btn': 'Generate store',
  'ai-generating-title': 'Generating your store...',
  'ai-generating-text': 'StoreCraft AI is creating an editable starting point from your description',
  'ai-step-1': 'Creating the structure',
  'ai-step-2': 'Organizing categories',
  'ai-step-3': 'Preparing products',
  'ai-preview-title': 'Your store is ready to review!',
  'ai-preview-text': 'Review the preview and edit anything you need before publishing',
  'ai-regenerate': 'Generate again',
  'ai-preview': 'View store',
  'ai-save': 'Save store',
  'ai-close-label': 'Close AI creator',
  'auth-close-label': 'Close',
  'auth-register-title': 'Create your free account',
  'auth-register-subtitle': 'Continue to the AI creator • No card required',
  'auth-login-title': 'Welcome back',
  'auth-login-subtitle': 'Sign in to continue with your store or digital menu',
  'auth-email-label': 'Email address',
  'auth-email-placeholder': 'you@example.com',
  'auth-password-label': 'Password',
  'auth-new-password-placeholder': 'At least 8 characters',
  'auth-current-password-placeholder': 'Your password',
  'auth-accept-prefix': 'I accept the',
  'auth-terms-link': 'Terms and conditions (Spanish)',
  'auth-and': 'and the',
  'auth-privacy-link': 'Privacy policy (Spanish)',
  'auth-register-button': 'Create free account',
  'auth-divider': 'or continue with',
  'auth-google-button': 'Continue with Google',
  'auth-have-account': 'Already have an account?',
  'auth-sign-in': 'Sign in',
  'auth-forgot-password': 'Forgot your password?',
  'auth-no-account': "Don't have an account?",
  'auth-create-account': 'Create a free account',
  'faq-1-question': 'Is MiniTiendAI free?',
  'faq-1-answer':
    'Yes. Creating and publishing your store or menu is free, with no monthly platform fee. WhatsApp and manual payment links have no MiniTiendAI commission. Optional integrated payments carry a 1% fee plus provider fees. You can have up to 2 active businesses. There is an optional Premium plan at $999 MXN per year per business that adds features such as a custom domain, higher AI quotas, and a sales agent on Telegram and WhatsApp.',
  'faq-2-question': 'How does AI create my store?',
  'faq-2-answer':
    'Describe your products, brand style, and ideal customer. StoreCraft AI prepares an editable starting point with a catalog, categories, and content for you to review before publishing.',
  'faq-3-question': 'How do I receive orders?',
  'faq-3-answer':
    'The customer adds products to the cart and sends the summary through WhatsApp. You confirm availability, delivery, and payment directly with the customer.',
  'faq-4-question': 'Can I create a digital menu for my restaurant?',
  'faq-4-answer':
    'Yes. You can organize dishes by category, add photos and prices, and receive order requests through WhatsApp.',
  'faq-5-question': 'What can I customize?',
  'faq-5-answer':
    'You can change the name, logo, colors, theme, layout, products, categories, prices, descriptions, and SEO copy for your store.',
  "faq-6-question": "What happens to my data and my customers' data?",
  'faq-6-answer':
    'Store and order data is used to operate the service. The privacy policy details which data is collected and which providers process it, such as Firebase and Google Analytics. Analytics is on by default outside regions that require prior consent (EEA, UK, Switzerland and Brazil) and you can always turn it off in Analytics preferences; in those regions Google may receive limited cookieless visit signals until you accept.',
  'faq-7-question': 'Is there a contract or lock-in? Can I cancel?',
  'faq-7-answer':
    'The platform has no monthly fee, and Premium is a single annual payment per business with no automatic renewal: if you do not renew, your store returns to the free plan without losing content. You can archive your store to take it offline, or delete it permanently from the dashboard.',
  'faq-8-question': 'How do I get help if I get stuck?',
  'faq-8-answer':
    'The Help Center offers step-by-step guides, and a WhatsApp channel is available to contact the team when you need guidance about your store or menu.',
  'faq-9-question': 'Can I use my own domain?',
  'faq-9-answer':
    'Yes. With the optional Premium plan ($999 MXN/year) you can connect a custom domain from the dashboard. Without Premium, your store publishes on your MiniTiendAI link and nothing changes about how you receive orders.',
  'answer-first':
    'MiniTiendAI is a free platform for creating an online store or digital menu with AI: you describe your business, get an editable catalog with a cart, and share your link to receive orders on WhatsApp. There is no subscription; optional integrated payments cost 1% plus provider fees, and there is an optional annual Premium plan for $999 MXN.',
  'info-updated': 'Information reviewed: September 2026.',
  'hero-proof-link': 'See real stores already published with MiniTiendAI',
  'template-gallery-kicker': 'Templates ready to sell',
  'template-gallery-title': 'Pick a template and make it yours',
  'template-gallery-description': 'Example catalogs with design, categories and products included. Pick yours and customize every detail.',
  'template-gallery-cta': 'Start with this template',
  'template-gallery-store': 'Store',
  'template-gallery-menu': 'Menu',
  'template-gallery-count': '{count} ready-made templates',
  'template-gallery-categories': '{count} categories',
  'template-gallery-products': '{count} products',
  'software-description':
    'A web platform for creating editable online stores and digital menus with AI assistance, a cart, and WhatsApp ordering.',
  'website-description': 'Create a free online store or digital menu with AI and receive orders on WhatsApp.'
});

const pt = Object.freeze({
  ...en,
  'meta-title': 'Crie sua loja online grátis com IA | MiniTiendAI',
  'meta-description':
    'A MiniTiendAI cria sua loja online ou cardápio digital grátis com IA em minutos: descreva seu negócio, adicione produtos e receba pedidos pelo WhatsApp. Sem cartão.',
  'social-title': 'Crie sua loja online grátis com IA | MiniTiendAI',
  'social-description':
    'MiniTiendAI: crie um catálogo editável com IA, personalize o design e receba pedidos pelo WhatsApp sem mensalidade.',
  'social-image-alt': 'Prévia de uma loja online criada com MiniTiendAI',
  'skip-link': 'Pular para o conteúdo principal',
  'logo-label': 'MiniTiendAI, início',
  'landing-home-href': '/pt/',
  'nav-label': 'Navegação principal',
  'nav-toggle-label': 'Abrir navegação',
  'nav-demo': 'Demo',
  'nav-how': 'Como funciona',
  'nav-free': 'Grátis',
  'nav-faq': 'Perguntas',
  'dark-mode-title': 'Alterar tema',
  'dark-mode-label': 'Alternar entre modo claro e escuro',
  'language-label': 'Idioma',
  'language-es-title': 'Ver MiniTiendAI em espanhol',
  'language-en-title': 'Ver MiniTiendAI em inglês',
  'language-pt-title': 'Ver MiniTiendAI em português',
  'language-es-label': 'Español',
  'language-en-label': 'English',
  'language-pt-label': 'Português (Brasil), idioma atual',
  'header-login': 'Já tenho conta',
  'hero-badge': 'Uma base editável criada a partir do seu negócio',
  'hero-title': 'Crie sua loja online ou cardápio digital com IA',
  'hero-description':
    'Descreva seu negócio e receba uma base editável com produtos, categorias e carrinho. Personalize, publique seu link e receba pedidos pelo WhatsApp.',
  'hero-ai-button': 'Criar grátis com IA',
  'hero-demo-button': 'Explorar as demos',
  'hero-reassurance': 'Grátis para começar • Sem cartão • WhatsApp grátis • Pagamentos integrados: 1%',
  'hero-screenshot-alt': 'Carrinho real de uma loja criada com MiniTiendAI, com o resumo do pedido pronto para enviar',
  'hero-visual-caption': 'Demo real: catálogo, carrinho e pedido pelo WhatsApp',
  'hero-login-hint': 'Já tem conta?',
  'hero-login-link': 'Entrar',
  'runtime-loading': 'Preparando o criador com IA…',
  'runtime-error': 'Não foi possível carregar o criador. Tente novamente.',
  'runtime-auth-loading': 'Preparando o acesso seguro…',
  'runtime-auth-error': 'Não foi possível carregar o acesso seguro. Tente novamente.',
  'runtime-retry': 'Tentar novamente',
  'help-label': 'Abrir ajuda',
  'help-close-label': 'Fechar ajuda',
  'help-heading': 'Precisa de ajuda?',
  'help-copy': 'Conte o que você quer criar e orientamos você pelo WhatsApp.',
  'help-whatsapp': 'Abrir WhatsApp',
  'help-whatsapp-href': 'https://wa.me/14242345402?text=Oi%2C%20preciso%20de%20ajuda%20com%20MiniTiendAI',
  'help-dismiss': 'Não mostrar novamente',
  'consent-title': 'Análise opcional',
  'consent-copy': 'Conforme a sua região, os cookies de análise ficam ativados por padrão ou exigem o seu consentimento. Se você escolher apenas as necessárias, o Google pode receber sinais limitados de visitas sem cookies.',
  'consent-privacy': 'Consulte a política de privacidade (em espanhol)',
  'consent-accept': 'Permitir análise',
  'consent-reject': 'Somente necessárias',
  'consent-details': 'Detalhes',
  'steps-kicker': 'Crie, personalize e compartilhe',
  'steps-title': 'Três passos para publicar seu negócio',
  'steps-description':
    'MiniTiendAI transforma as informações do seu negócio em uma loja editável com catálogo, carrinho e pedidos pelo WhatsApp.',
  'steps-describe-title': 'Descreva o que você vende',
  'steps-describe-copy': 'Conte quais produtos você oferece, o estilo da sua marca e os clientes que quer alcançar.',
  'steps-customize-title': 'Personalize o catálogo',
  'steps-customize-copy': 'Edite produtos, categorias, preços, imagens, cores e composição visual.',
  'steps-publish-title': 'Publique e compartilhe',
  'steps-publish-copy': 'Ative seu link e compartilhe para começar a receber pedidos pelo WhatsApp.',
  'ai-language-label': 'Idioma',
  'ai-subtitle': 'Descreva sua loja ou cardápio e a IA criará uma base editável',
  'ai-prompt-placeholder':
    'Ex.: Uma boutique de roupas casuais para mulheres jovens em São Paulo, com cores quentes e preços acessíveis.',
  'ai-hint': 'Inclua produtos, estilo, cidade e cliente ideal para obter um resultado melhor',
  'ai-whatsapp-label': 'Número de WhatsApp (opcional)',
  'ai-whatsapp-placeholder': '+55 11 91234 5678',
  'ai-whatsapp-hint': 'Seus clientes poderão enviar o resumo do pedido pelo WhatsApp',
  'ai-example-fashion': 'Moda feminina',
  'ai-example-restaurant': 'Restaurante',
  'ai-example-grocery': 'Mercearia',
  'ai-example-beauty': 'Beleza',
  'ai-example-fashion-prompt':
    'Uma boutique de roupas casuais para mulheres jovens, com estilo moderno e preços acessíveis',
  'ai-example-restaurant-prompt': 'Um restaurante brasileiro com cardápio completo, de pratos do dia a sobremesas',
  'ai-example-grocery-prompt': 'Uma mercearia com itens básicos: arroz, feijão, óleos, enlatados e produtos de limpeza',
  'ai-example-beauty-prompt': 'Uma loja de produtos de beleza: cremes, shampoo, maquilagem e perfumes',
  'ai-generate-btn': 'Gerar loja',
  'ai-generating-title': 'Gerando sua loja...',
  'ai-generating-text': 'StoreCraft AI está criando uma base editável a partir da sua descrição',
  'ai-step-1': 'Criando a estrutura',
  'ai-step-2': 'Organizando categorias',
  'ai-step-3': 'Preparando produtos',
  'ai-preview-title': 'Sua loja está pronta para revisar!',
  'ai-preview-text': 'Revise a pré-visualização e edite o que precisar antes de publicar',
  'ai-regenerate': 'Gerar novamente',
  'ai-preview': 'Ver loja',
  'ai-save': 'Salvar loja',
  'ai-close-label': 'Fechar criador com IA',
  'auth-close-label': 'Fechar',
  'auth-register-title': 'Crie sua conta grátis',
  'auth-register-subtitle': 'Continue para o criador com IA • Sem cartão necessário',
  'auth-login-title': 'Boas-vindas de volta',
  'auth-login-subtitle': 'Entre para continuar com sua loja ou cardápio digital',
  'auth-email-label': 'E-mail',
  'auth-email-placeholder': 'voce@exemplo.com',
  'auth-password-label': 'Senha',
  'auth-new-password-placeholder': 'Mínimo de 8 caracteres',
  'auth-current-password-placeholder': 'Sua senha',
  'auth-accept-prefix': 'Aceito os',
  'auth-terms-link': 'Termos e condições (em espanhol)',
  'auth-and': 'e a',
  'auth-privacy-link': 'Política de privacidade (em espanhol)',
  'auth-register-button': 'Criar conta grátis',
  'auth-divider': 'ou continue com',
  'auth-google-button': 'Continuar com Google',
  'auth-have-account': 'Já tem conta?',
  'auth-sign-in': 'Entrar',
  'auth-forgot-password': 'Esqueceu sua senha?',
  'auth-no-account': 'Não tem conta?',
  'auth-create-account': 'Criar uma conta grátis',
  'faq-1-question': 'MiniTiendAI é grátis?',
  'faq-1-answer':
    'Sim. Criar e publicar sua loja ou cardápio é grátis e não há mensalidade da plataforma. WhatsApp e links manuais não têm comissão da MiniTiendAI. Pagamentos integrados opcionais têm comissão de 1% mais tarifas do provedor. Você pode ter até 2 negócios ativos. Existe um plano Premium opcional de $999 MXN por ano por negócio que adiciona recursos como domínio próprio, mais cotas de IA e um agente de vendas no Telegram e WhatsApp.',
  'faq-2-question': 'Como a IA cria minha loja?',
  'faq-2-answer':
    'Descreva seus produtos, o estilo da marca e seu cliente ideal. StoreCraft AI prepara uma base editável com catálogo, categorias e conteúdo para você revisar antes de publicar.',
  'faq-3-question': 'Como recebo os pedidos?',
  'faq-3-answer':
    'O cliente adiciona produtos ao carrinho e envia o resumo pelo WhatsApp. Você confirma disponibilidade, entrega e forma de pagamento diretamente com o cliente.',
  'faq-4-question': 'Posso criar um cardápio digital para meu restaurante?',
  'faq-4-answer':
    'Sim. Você pode organizar pratos por categorias, adicionar fotos e preços, e receber solicitações de pedido pelo WhatsApp.',
  'faq-5-question': 'O que posso personalizar?',
  'faq-5-answer':
    'Você pode alterar nome, logotipo, cores, tema, composição, produtos, categorias, preços, descrições e textos SEO da sua loja.',
  'faq-6-question': 'O que acontece com meus dados e os dos meus clientes?',
  'faq-6-answer':
    'Os dados da sua loja e dos pedidos são usados para operar o serviço. A política de privacidade detalha quais dados são coletados e quais provedores os processam, como Firebase e Google Analytics. A análise fica ativada por padrão fora das regiões que exigem consentimento prévio (EEE, Reino Unido, Suíça e Brasil) e você sempre pode desativá-la em Preferências de análise; nessas regiões, sinais limitados de visitas sem cookies podem ser enviados ao Google até o seu consentimento.',
  'faq-7-question': 'Existe contrato ou fidelidade? Posso cancelar?',
  'faq-7-answer':
    'A plataforma não cobra mensalidade e o Premium é um pagamento anual único por negócio, sem renovação automática: se você não renovar, sua loja volta ao plano grátis sem perder o conteúdo. Você pode arquivar sua loja para tirá-la do ar, ou excluí-la permanentemente pelo painel.',
  'faq-8-question': 'Como obtenho ajuda se eu travar?',
  'faq-8-answer':
    'A Central de Ajuda tem guias passo a passo, e há um canal de WhatsApp para falar com a equipe quando você precisar de orientação sobre sua loja ou cardápio.',
  'faq-9-question': 'Posso usar meu próprio domínio?',
  'faq-9-answer':
    'Sim. Com o plano Premium opcional ($999 MXN/ano) você pode conectar um domínio próprio pelo painel. Sem o Premium, sua loja é publicada no seu link da MiniTiendAI e nada muda em como você recebe pedidos.',
  'answer-first':
    'MiniTiendAI é uma plataforma gratuita para criar uma loja online ou um cardápio digital com IA: você descreve seu negócio, recebe um catálogo editável com carrinho e compartilha seu link para receber pedidos pelo WhatsApp. Não há mensalidade; pagamentos integrados opcionais custam 1% mais tarifas do provedor e existe um plano Premium anual opcional de $999 MXN.',
  'info-updated': 'Informação revisada: setembro de 2026.',
  'hero-proof-link': 'Veja lojas reais já publicadas com a MiniTiendAI',
  'template-gallery-kicker': 'Modelos prontos para vender',
  'template-gallery-title': 'Escolha um modelo e torne-o seu',
  'template-gallery-description': 'Catálogos de exemplo com design, categorias e produtos incluídos. Escolha o seu e personalize cada detalhe.',
  'template-gallery-cta': 'Começar com este modelo',
  'template-gallery-store': 'Loja',
  'template-gallery-menu': 'Cardápio',
  'template-gallery-count': '{count} modelos prontos',
  'template-gallery-categories': '{count} categorias',
  'template-gallery-products': '{count} produtos',
  'software-description':
    'Plataforma web para criar lojas online e cardápios digitais editáveis com ajuda de IA, carrinho e pedidos pelo WhatsApp.',
  'website-description': 'Crie uma loja online ou cardápio digital grátis com IA e receba pedidos pelo WhatsApp.'
});

export const LANDING_COPY = Object.freeze({ es, en, pt });

const sectionCopy = Object.freeze({
  es: Object.freeze({
    demoKicker: 'Producto real, no una promesa',
    demoTitle: 'Prueba los dos formatos antes de empezar',
    demoIntro: 'Navega por productos, añade artículos al carrito y revisa cómo llega el pedido a WhatsApp.',
    demoTabs: 'Elige una demostración',
    storeTab: 'Tienda online',
    menuTab: 'Menú digital',
    storeAlt: 'Catálogo de la tienda de demostración Moda Elegante',
    storeType: 'Tienda online',
    storeName: 'Moda Elegante',
    storeCopy: 'Un catálogo de ropa con categorías, fichas de producto, carrito y resumen de pedido.',
    storeButton: 'Abrir tienda en vivo',
    menuAlt: 'Menú digital del restaurante de demostración El Sabor',
    menuType: 'Menú digital',
    menuName: 'Restaurante El Sabor',
    menuCopy: 'Un menú organizado por categorías con platillos, carrito y solicitud de pedido por WhatsApp.',
    menuButton: 'Abrir menú en vivo',
    capabilitiesKicker: 'Lo esencial para vender directo',
    capabilitiesTitle: 'Cuatro herramientas, un flujo sencillo',
    capabilitiesIntro: 'Crea el catálogo, adáptalo a tu marca y recibe cada pedido sin intermediarios.',
    capabilities: [
      ['fa-wand-magic-sparkles', 'Base creada con IA', 'Recibe productos, categorías y contenido inicial para revisar y editar.'],
      ['fa-box-open', 'Catálogo editable', 'Cambia productos, precios, imágenes, categorías, colores y diseño cuando lo necesites.'],
      ['fa-cart-shopping', 'Carrito claro', 'El cliente combina productos y revisa cantidades antes de enviar su solicitud.'],
      ['fab fa-whatsapp', 'Pedidos por WhatsApp', 'El resumen se prepara para enviarlo directamente al número de tu negocio.']
    ],
    freeTitle: 'Sin mensualidad de plataforma',
    freeCopy: 'Publica gratis. El plan Premium opcional añade funciones por $999 MXN/año.',
    premiumTitle: 'Premium opcional',
    premiumPrice: '$999 MXN/año',
    premiumCopy: 'Todo lo gratuito, y además: tu tienda sin branding en el pie, 5× más cuotas de IA, dominio propio, traducción es/en/pt, resumen semanal y agente de ventas en Telegram y WhatsApp.',
    premiumEquivalents: 'Equivalente aproximado solo informativo: ≈ US$55 · ≈ €51 · ≈ R$290. El cobro se realiza en MXN.',
    manualPayTitle: 'WhatsApp y enlaces manuales',
    manualPayPrice: '0% de MiniTiendAI',
    manualPayCopy: 'Verifica el abono en tu cuenta. Pueden aplicar tarifas del proveedor.',
    integratedPayTitle: 'Pagos integrados opcionales',
    integratedPayPrice: '1% por pago confirmado',
    integratedPayCopy: 'Cobra en tu cuenta. Tarifas del proveedor adicionales.',
    integratedPayAvailability: 'Piloto: México, MXN y cuentas verificadas. Pagos sujetos a habilitación y aprobación.',
    integratedPayHint: 'Disponibilidad: Configuración → Administrar pagos.',
    faqKicker: 'Preguntas frecuentes',
    faqTitle: 'Lo que necesitas saber antes de empezar',
    faqIntro: 'Respuestas claras sobre creación, personalización y pedidos.',
    finalKicker: 'Tu idea ya puede tener un enlace',
    finalTitle: 'Crea una base y hazla tuya',
    finalCopy: 'Empieza gratis, edita cada detalle y comparte tu tienda o menú cuando esté listo.',
    finalCreate: 'Crear gratis con IA',
    finalDemo: 'Explorar las demos',
    finalTrust: 'Sin tarjeta • WhatsApp gratis • Pagos integrados opcionales: 1%',
    footerDescription: 'Crea una tienda online o menú digital y recibe pedidos por WhatsApp.',
    footerNavLabel: 'Enlaces del pie de página',
    footerHow: 'Cómo funciona',
    footerBlog: '/blog/',
    footerHelp: 'Ayuda',
    footerStores: 'Tiendas',
    footerBrandPage: 'Qué es MiniTiendAI',
    footerBrandHref: '/que-es-minitiendai/',
    footerLegalLabel: 'Enlaces legales',
    footerTerms: 'Términos y condiciones',
    footerPrivacy: 'Política de privacidad',
    footerPrivacyChoices: 'Preferencias de analítica',
    footerRights: 'Todos los derechos reservados.',
    footerMade: 'Hecho en México'
  }),
  en: Object.freeze({
    demoKicker: 'A real product, not a promise',
    demoTitle: 'Try both formats before you start',
    demoIntro: 'Browse products, add items to the cart, and see how an order reaches WhatsApp.',
    demoTabs: 'Choose a demo',
    storeTab: 'Online store',
    menuTab: 'Digital menu',
    storeAlt: 'Catalog from the Elegant Fashion demo store',
    storeType: 'Online store',
    storeName: 'Elegant Fashion',
    storeCopy: 'A clothing catalog with categories, product details, a cart, and an order summary.',
    storeButton: 'Open live store',
    menuAlt: 'Digital menu from the El Sabor demo restaurant',
    menuType: 'Digital menu',
    menuName: 'El Sabor Restaurant',
    menuCopy: 'A menu organized by category with dishes, a cart, and WhatsApp order requests.',
    menuButton: 'Open live menu',
    capabilitiesKicker: 'The essentials for direct selling',
    capabilitiesTitle: 'Four tools, one simple flow',
    capabilitiesIntro: 'Create the catalog, adapt it to your brand, and receive every order directly.',
    capabilities: [
      ['fa-wand-magic-sparkles', 'AI-created starting point', 'Get products, categories, and initial content to review and edit.'],
      ['fa-box-open', 'Editable catalog', 'Change products, prices, images, categories, colors, and layout whenever you need.'],
      ['fa-cart-shopping', 'Clear cart', 'Customers combine products and review quantities before sending a request.'],
      ['fab fa-whatsapp', 'WhatsApp orders', 'The summary is prepared to send directly to your business number.']
    ],
    freeTitle: 'No monthly platform fee',
    freeCopy: 'Publish for free. Optional Premium adds features for $999 MXN/year.',
    premiumTitle: 'Optional Premium',
    premiumPrice: '$999 MXN/year',
    premiumCopy: 'Everything free, plus: no branding in your store footer, 5× higher AI quotas, a custom domain, es/en/pt translation, a weekly summary, and a sales agent on Telegram and WhatsApp.',
    premiumEquivalents: 'Approximate, informational only: ≈ US$55 · ≈ €51 · ≈ R$290. Charges are made in MXN.',
    manualPayTitle: 'WhatsApp and manual links',
    manualPayPrice: '0% MiniTiendAI fee',
    manualPayCopy: 'Check funds in your account. Provider fees may apply.',
    integratedPayTitle: 'Optional integrated payments',
    integratedPayPrice: '1% per confirmed payment',
    integratedPayCopy: 'Paid to your account. Provider fees are additional.',
    integratedPayAvailability: 'Mexico/MXN pilot for verified accounts. Provider enablement and approval required.',
    integratedPayHint: 'Availability: Settings → Manage payments.',
    faqKicker: 'Frequently asked questions',
    faqTitle: 'What to know before you start',
    faqIntro: 'Clear answers about creation, customization, and ordering.',
    finalKicker: 'Your idea can have its own link',
    finalTitle: 'Create a starting point and make it yours',
    finalCopy: 'Start for free, edit every detail, and share your store or menu when it is ready.',
    finalCreate: 'Create with AI for free',
    finalDemo: 'Explore the demos',
    finalTrust: 'No card required • Free WhatsApp orders • Optional integrated payments: 1%',
    footerDescription: 'Create an online store or digital menu and receive orders on WhatsApp.',
    footerNavLabel: 'Footer links',
    footerHow: 'How it works',
    footerBlog: '/en/blog/',
    footerHelp: 'Help',
    footerStores: 'Stores',
    footerBrandPage: 'What is MiniTiendAI',
    footerBrandHref: '/en/what-is-minitiendai/',
    footerLegalLabel: 'Legal links',
    footerTerms: 'Terms and conditions (Spanish)',
    footerPrivacy: 'Privacy policy (Spanish)',
    footerPrivacyChoices: 'Analytics preferences',
    footerRights: 'All rights reserved.',
    footerMade: 'Made in Mexico'
  }),
  pt: Object.freeze({
    demoKicker: 'Produto real, não uma promessa',
    demoTitle: 'Teste os dois formatos antes de começar',
    demoIntro: 'Navegue pelos produtos, adicione itens ao carrinho e veja como o pedido chega ao WhatsApp.',
    demoTabs: 'Escolha uma demonstração',
    storeTab: 'Loja online',
    menuTab: 'Cardápio digital',
    storeAlt: 'Catálogo da loja de demonstração Moda Elegante',
    storeType: 'Loja online',
    storeName: 'Moda Elegante',
    storeCopy: 'Um catálogo de roupas com categorias, detalhes de produto, carrinho e resumo do pedido.',
    storeButton: 'Abrir loja ao vivo',
    menuAlt: 'Cardápio digital do restaurante de demonstração El Sabor',
    menuType: 'Cardápio digital',
    menuName: 'Restaurante El Sabor',
    menuCopy: 'Um cardápio organizado por categorias com pratos, carrinho e solicitação de pedido pelo WhatsApp.',
    menuButton: 'Abrir cardápio ao vivo',
    capabilitiesKicker: 'O essencial para vender direto',
    capabilitiesTitle: 'Quatro ferramentas, um fluxo simples',
    capabilitiesIntro: 'Crie o catálogo, adapte à sua marca e receba cada pedido sem intermediários.',
    capabilities: [
      ['fa-wand-magic-sparkles', 'Base criada com IA', 'Receba produtos, categorias e conteúdo inicial para revisar e editar.'],
      ['fa-box-open', 'Catálogo editável', 'Altere produtos, preços, imagens, categorias, cores e design quando precisar.'],
      ['fa-cart-shopping', 'Carrinho claro', 'O cliente combina produtos e revisa quantidades antes de enviar a solicitação.'],
      ['fab fa-whatsapp', 'Pedidos pelo WhatsApp', 'O resumo é preparado para ser enviado diretamente ao número do seu negócio.']
    ],
    freeTitle: 'Sem mensalidade da plataforma',
    freeCopy: 'Publique grátis. O Premium opcional adiciona recursos por $999 MXN/ano.',
    premiumTitle: 'Premium opcional',
    premiumPrice: '$999 MXN/ano',
    premiumCopy: 'Tudo o que é grátis, e mais: sua loja sem branding no rodapé, 5× mais cotas de IA, domínio próprio, tradução es/en/pt, resumo semanal e agente de vendas no Telegram e WhatsApp.',
    premiumEquivalents: 'Equivalente aproximado, apenas informativo: ≈ US$55 · ≈ €51 · ≈ R$290. A cobrança é feita em MXN.',
    manualPayTitle: 'WhatsApp e links manuais',
    manualPayPrice: '0% da MiniTiendAI',
    manualPayCopy: 'Confira o valor recebido. Podem se aplicar tarifas do provedor.',
    integratedPayTitle: 'Pagamentos integrados opcionais',
    integratedPayPrice: '1% por pagamento confirmado',
    integratedPayCopy: 'Receba em sua conta. Tarifas do provedor adicionais.',
    integratedPayAvailability: 'Piloto México/MXN para contas verificadas. Sujeito à habilitação e aprovação.',
    integratedPayHint: 'Disponibilidade: Configurações → Gerenciar pagamentos.',
    faqKicker: 'Perguntas frequentes',
    faqTitle: 'O que você precisa saber antes de começar',
    faqIntro: 'Respostas claras sobre criação, personalização e pedidos.',
    finalKicker: 'Sua ideia já pode ter um link',
    finalTitle: 'Crie uma base e deixe tudo com a sua cara',
    finalCopy: 'Comece grátis, edite cada detalhe e compartilhe sua loja ou cardápio quando estiver pronto.',
    finalCreate: 'Criar grátis com IA',
    finalDemo: 'Explorar as demos',
    finalTrust: 'Sem cartão • WhatsApp grátis • Pagamentos integrados opcionais: 1%',
    footerDescription: 'Crie uma loja online ou cardápio digital e receba pedidos pelo WhatsApp.',
    footerNavLabel: 'Links do rodapé',
    footerHow: 'Como funciona',
    footerBlog: '/pt/blog/',
    footerHelp: 'Ajuda',
    footerStores: 'Lojas',
    footerBrandPage: 'O que é MiniTiendAI',
    footerBrandHref: '/pt/o-que-e-minitiendai/',
    footerLegalLabel: 'Links jurídicos',
    footerTerms: 'Termos e condições (em espanhol)',
    footerPrivacy: 'Política de privacidade (em espanhol)',
    footerPrivacyChoices: 'Preferências de análise',
    footerRights: 'Todos os direitos reservados.',
    footerMade: 'Feito no México'
  })
});

function demoPicture(kind, alt) {
  return `<picture>
    <source type="image/webp" srcset="/assets/images/landing/${kind}-demo-640.webp 640w, /assets/images/landing/${kind}-demo-960.webp 960w" sizes="(max-width: 760px) 92vw, 58vw">
    <img src="/assets/images/landing/${kind}-demo-960.jpg" srcset="/assets/images/landing/${kind}-demo-640.jpg 640w, /assets/images/landing/${kind}-demo-960.jpg 960w" sizes="(max-width: 760px) 92vw, 58vw" width="960" height="640" alt="${alt}" loading="lazy" decoding="async">
  </picture>`;
}

function createSections(locale) {
  const copy = sectionCopy[locale];
  const faqCopy = LANDING_COPY[locale];
  const route = LANDING_ROUTES[locale];
  const featureCards = copy.capabilities.map(([icon, title, description], index) => `
    <article class="feature-card">
      <div class="feature-icon${index === 3 ? ' feature-icon--whatsapp' : ''}"><i class="${icon.startsWith('fab') ? icon : `fas ${icon}`}"></i></div>
      <h3>${title}</h3><p>${description}</p>
    </article>`).join('');
  const faqItems = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((index) => `
    <details class="landing-faq-item"><summary>${faqCopy[`faq-${index}-question`]}</summary><p>${faqCopy[`faq-${index}-answer`]}</p></details>`).join('');

  return Object.freeze({
    demos: `
      <div class="section-header"><span class="section-kicker">${copy.demoKicker}</span><h2 id="demo-title">${copy.demoTitle}</h2><p>${copy.demoIntro}</p></div>
      <div class="proof-tabs" role="tablist" aria-label="${copy.demoTabs}">
        <button type="button" role="tab" id="proof-tab-boutique" aria-selected="true" aria-controls="proof-panel-boutique" data-proof-tab="boutique">${copy.storeTab}</button>
        <button type="button" role="tab" id="proof-tab-restaurant" aria-selected="false" tabindex="-1" aria-controls="proof-panel-restaurant" data-proof-tab="restaurant">${copy.menuTab}</button>
      </div>
      <article class="proof-panel" id="proof-panel-boutique" role="tabpanel" aria-labelledby="proof-tab-boutique" data-proof-panel="boutique">
        ${demoPicture('boutique', copy.storeAlt)}
        <div class="proof-panel-copy"><p class="proof-type">${copy.storeType}</p><h3>${copy.storeName}</h3><p>${copy.storeCopy}</p><a class="btn btn-outline" href="/store.html?demo=boutique&amp;lang=${locale}" data-landing-demo data-demo-id="boutique" data-placement="proof"><i class="fas fa-arrow-up-right-from-square" aria-hidden="true"></i> ${copy.storeButton}</a></div>
      </article>
      <article class="proof-panel" id="proof-panel-restaurant" role="tabpanel" aria-labelledby="proof-tab-restaurant" data-proof-panel="restaurant">
        ${demoPicture('restaurant', copy.menuAlt)}
        <div class="proof-panel-copy"><p class="proof-type">${copy.menuType}</p><h3>${copy.menuName}</h3><p>${copy.menuCopy}</p><a class="btn btn-outline" href="/store.html?demo=restaurant&amp;lang=${locale}" data-landing-demo data-demo-id="restaurant" data-placement="proof"><i class="fas fa-arrow-up-right-from-square" aria-hidden="true"></i> ${copy.menuButton}</a></div>
      </article>`,
    benefits: `
      <div class="section-header"><span class="section-kicker">${copy.capabilitiesKicker}</span><h2 id="capabilities-title">${copy.capabilitiesTitle}</h2><p>${copy.capabilitiesIntro}</p></div>
      <div class="features-grid">${featureCards}</div>`,
    offer: `
      <div class="free-offer-copy"><h2 id="free-title">${copy.freeTitle}</h2><p>${copy.freeCopy}</p></div>
      <div class="landing-payment-options">
        <article class="landing-payment-option"><h3>${copy.manualPayTitle}</h3><strong>${copy.manualPayPrice}</strong><p>${copy.manualPayCopy}</p></article>
        <article class="landing-payment-option landing-payment-option--integrated"><h3>${copy.integratedPayTitle}</h3><strong>${copy.integratedPayPrice}</strong><p>${copy.integratedPayCopy}</p><ul class="landing-payment-providers" aria-label="${copy.integratedPayTitle}"><li>Stripe</li><li>Mercado Pago</li><li>PayPal</li></ul></article>
        <article class="landing-payment-option landing-payment-option--premium"><h3>${copy.premiumTitle}</h3><strong>${copy.premiumPrice}</strong><p>${copy.premiumCopy}</p><p class="landing-payment-premium-equivalents">${copy.premiumEquivalents}</p></article>
        <p class="landing-payment-availability">${copy.integratedPayAvailability}<span>${copy.integratedPayHint}</span></p>${copy.infoUpdated ? `
        <p class="landing-info-updated">${copy.infoUpdated}</p>` : ''}
      </div>`,
    affiliate: renderHostingerAffiliateCard(locale, {
      placement: AFFILIATE_PLACEMENTS.LANDING,
      headingId: `hostinger-affiliate-landing-${locale}-title`,
      className: 'hostinger-affiliate-card--landing'
    }),
    faq: `
      <div class="section-header"><span class="section-kicker">${copy.faqKicker}</span><h2 id="faq-title">${copy.faqTitle}</h2><p>${copy.faqIntro}</p></div>
      <div class="landing-faq-list">${faqItems}</div>`,
    finalCta: `
      <div class="cta-content"><p class="section-kicker">${copy.finalKicker}</p><h2 id="final-cta-title">${copy.finalTitle}</h2><p>${copy.finalCopy}</p><div class="cta-actions">
        <button class="btn btn-primary btn-large" id="cta-create-store" type="button" data-landing-cta data-cta-name="create_with_ai" data-placement="final" data-outcome="unified" data-post-auth-intent="open-ai-assistant" data-method="ai"><i class="fas fa-magic" aria-hidden="true"></i> ${copy.finalCreate}</button>
        <a class="btn btn-outline btn-large" id="cta-demo" href="#demo" data-landing-cta data-cta-name="view_demo" data-placement="final" data-outcome="unified"><i class="fas fa-arrow-down" aria-hidden="true"></i> ${copy.finalDemo}</a>
      </div><p class="cta-guarantee"><i class="fas fa-check-circle" aria-hidden="true"></i> ${copy.finalTrust}</p></div>`,
    footer: `
      <div class="footer-content">
        <div class="footer-brand"><a href="${route}" class="logo" aria-label="${LANDING_COPY[locale]['logo-label']}">Mini<span class="logo-red">Tiend</span>AI<span class="logo-tm">™</span></a><p>${copy.footerDescription}</p></div>
        <nav aria-label="${copy.footerNavLabel}"><a href="#demo">Demo</a><a href="#how-it-works">${copy.footerHow}</a><a href="${copy.footerBlog}">Blog</a><a href="/kb.html">${copy.footerHelp}</a><a href="/tiendas" data-landing-cta data-cta-name="open_directory" data-placement="footer">${copy.footerStores}</a><a href="${copy.footerBrandHref}" data-landing-cta data-cta-name="brand_page" data-placement="footer">${copy.footerBrandPage}</a></nav>
        <nav aria-label="${copy.footerLegalLabel}"><a href="/terms.html">${copy.footerTerms}</a><a href="/privacy.html">${copy.footerPrivacy}</a><button type="button" class="button-link footer-consent-link" data-analytics-consent-open>${copy.footerPrivacyChoices}</button></nav>
      </div><div class="footer-bottom"><p>&copy; 2026 MiniTiendAI. ${copy.footerRights}</p><p>${copy.footerMade}</p></div>`
  });
}

export const LANDING_SECTIONS = Object.freeze({
  es: createSections('es'),
  en: createSections('en'),
  pt: createSections('pt')
});

export function getLandingLocale(value) {
  if (value === 'en') return 'en';
  if (value === 'pt' || value === 'pt-BR' || value === 'pt_BR') return 'pt';
  return 'es';
}

export function getLandingCopy(locale) {
  return LANDING_COPY[getLandingLocale(locale)];
}

export function getLandingSections(locale) {
  return LANDING_SECTIONS[getLandingLocale(locale)];
}
