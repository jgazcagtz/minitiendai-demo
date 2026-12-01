import { GROCERY_ROUTES, HARDWARE_ROUTES, HELP_ROUTES, safeContentUrl } from '../../api/lib/blog-content.js';
import { escapeHtml } from '../../api/lib/seo-content.js';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

const ORIGIN = 'https://minitiendai.com';
const HOME = { es: '/', en: '/en/', pt: '/pt/' };
const LANGUAGE = { es: 'es-MX', en: 'en', pt: 'pt-BR' };
const LANGUAGE_NAV = { es: 'Idioma', en: 'Language', pt: 'Idioma' };
export const EDITORIAL_COPY = {
  es: { answer: 'La respuesta en pocas palabras', reviewed: 'Revisado', author: 'Equipo MiniTiendAI', sources: 'Fuentes y guías del producto', contents: 'En esta guía', use: 'Ponlo en práctica', help: 'Centro de ayuda', grocery: 'Tienda de abarrotes online', updated: 'Actualizado' },
  en: { answer: 'The short answer', reviewed: 'Reviewed', author: 'MiniTiendAI team', sources: 'Sources and product guides', contents: 'In this guide', use: 'Put it into practice', help: 'Help center', grocery: 'Online grocery store', updated: 'Updated' },
  pt: { answer: 'A resposta em poucas palavras', reviewed: 'Revisado', author: 'Equipe MiniTiendAI', sources: 'Fontes e guias do produto', contents: 'Neste guia', use: 'Coloque em prática', help: 'Central de ajuda', grocery: 'Mercadinho online', updated: 'Atualizado' }
};

export function renderContentLinks(links = []) {
  if (!links.length) return '';
  return `<ul class="content-links">${links.map(({ href, label }) => `<li><a href="${escapeHtml(safeContentUrl(href))}">${escapeHtml(label)}</a></li>`).join('')}</ul>`;
}

export function renderSolutionLinks(locale) {
  const copy = {
    es: { label: 'Guías por tipo de negocio', hardware: 'Catálogo online para ferreterías' },
    en: { label: 'Guides by business type', hardware: 'Online catalogs for hardware stores' },
    pt: { label: 'Guias por tipo de negócio', hardware: 'Catálogo online para lojas de ferragens' }
  }[locale];
  return `<nav class="blog-contents" aria-label="${copy.label}"><p><strong>${copy.label}</strong></p>${renderContentLinks([{ href: GROCERY_ROUTES[locale], label: EDITORIAL_COPY[locale].grocery }, { href: HARDWARE_ROUTES[locale], label: copy.hardware }])}</nav>`;
}

export function renderStarterCta(locale, label, starter = {}) {
  const values = { topic: 'create-store', templateId: 'fashion-women', method: 'ai', storeType: 'store', ...starter };
  const query = new URLSearchParams({ topic: values.topic, template: values.templateId, method: values.method, storeType: values.storeType });
  return `<a class="blog-button" href="${escapeHtml(HOME[locale] + '?' + query + '#main-content')}" data-growth-cta data-topic="${escapeHtml(values.topic)}" data-template="${escapeHtml(values.templateId)}" data-method="${escapeHtml(values.method)}" data-store-type="${escapeHtml(values.storeType)}" data-locale="${locale}">${escapeHtml(label)}</a>`;
}

export function renderArticleExtras(article, locale) {
  const copy = EDITORIAL_COPY[locale];
  return `${article.answer ? `<aside class="blog-answer"><h2>${copy.answer}</h2><p>${escapeHtml(article.answer)}</p></aside>` : ''}
    <nav class="blog-contents" aria-label="${copy.contents}"><p><strong>${copy.contents}</strong></p><ol>${article.sections.map((section, index) => `<li><a href="#article-section-${index + 1}">${escapeHtml(section.heading)}</a></li>`).join('')}</ol></nav>`;
}

export function renderEditorialMeta(post, locale) {
  const copy = EDITORIAL_COPY[locale];
  return `<p class="blog-byline"><a href="${HELP_ROUTES[locale]}">${copy.author}</a> · ${copy.reviewed} <time datetime="${post.reviewedAt || post.updatedAt}">${post.reviewedAt || post.updatedAt}</time></p>`;
}

export function renderSources(article, locale) {
  return article.sources?.length ? `<section class="blog-sources"><h2>${EDITORIAL_COPY[locale].sources}</h2>${renderContentLinks(article.sources)}</section>` : '';
}

export function renderEditorialImage(image) {
  if (!image) return '';
  const src = escapeHtml(safeContentUrl(image.src, { image: true }));
  const width = Number(image.width) || 1280;
  const smallWidth = 640;
  // WebP variants are opt-in per image: the build only emits <picture> when
  // the converted files exist next to the PNG, so images without variants
  // (worksheets, future posts) keep the plain <img> contract.
  const webpBase = src.replace(/\.png$/, '');
  const webpFull = `${webpBase}.webp`;
  const webpSmall = `${webpBase}-${smallWidth}.webp`;
  const hasWebpSet = /\.png$/.test(src) && width > smallWidth &&
    [webpFull, webpSmall].every((candidate) => existsSync(join(REPO_ROOT, candidate.replace(/^\//, ''))));
  const img = `<img src="${src}"${hasWebpSet ? ` srcset="${src} ${width}w"` : ''} sizes="(max-width: 760px) 92vw, 680px" alt="${escapeHtml(image.alt)}" width="${image.width}" height="${image.height}" loading="lazy" decoding="async">`;
  return `<figure class="blog-evidence">${hasWebpSet ? `<picture><source type="image/webp" srcset="${webpFull} ${width}w, ${webpSmall} ${smallWidth}w">${img}</picture>` : img}${image.caption ? `<figcaption>${image.caption}</figcaption>` : ''}</figure>`;
}

const MARGIN = {
  es: { title: 'Calcula cuánto queda por pedido', intro: 'Ejemplo editable, en una misma moneda. Incluye los costos que tú pagas; no envía ni guarda tus cifras.', price: 'Precio de venta', cost: 'Costo del producto', packaging: 'Empaque', delivery: 'Entrega pagada por el negocio', fee: 'Comisión de cobro (%)', result: 'Contribución estimada', percent: 'Margen sobre la venta', empty: 'Completa los cinco campos con valores válidos. El precio debe ser mayor que cero.', note: 'Contribución = precio − producto − empaque − entrega − (precio × comisión / 100). No incluye impuestos, salarios, renta ni costos no ingresados; no es una previsión de ganancias.' },
  en: { title: 'Work out what remains per order', intro: 'Editable example, all amounts in one currency. Include the costs you pay; your figures are neither sent nor saved.', price: 'Selling price', cost: 'Product cost', packaging: 'Packaging', delivery: 'Delivery paid by the business', fee: 'Payment processing fee (%)', result: 'Estimated contribution', percent: 'Margin on sales', empty: 'Complete all five fields with valid values. The selling price must be greater than zero.', note: 'Contribution = price − product − packaging − delivery − (price × fee / 100). Excludes taxes, wages, rent and costs you have not entered; this is not an earnings forecast.' },
  pt: { title: 'Calcule quanto sobra por pedido', intro: 'Exemplo editável, com valores na mesma moeda. Inclua os custos que você paga; seus números não são enviados nem salvos.', price: 'Preço de venda', cost: 'Custo do produto', packaging: 'Embalagem', delivery: 'Entrega paga pelo negócio', fee: 'Taxa de pagamento (%)', result: 'Contribuição estimada', percent: 'Margem sobre a venda', empty: 'Preencha os cinco campos com valores válidos. O preço deve ser maior que zero.', note: 'Contribuição = preço − produto − embalagem − entrega − (preço × taxa / 100). Não inclui impostos, salários, aluguel nem custos não informados; não é uma previsão de lucro.' }
};

export function renderMarginWorksheet(locale) {
  const copy = MARGIN[locale];
  const defaults = { price: 100, cost: 45, packaging: 5, delivery: 10, fee: 3 };
  return `<section class="margin-worksheet" data-margin-worksheet data-locale="${locale}" aria-labelledby="margin-title">
    <h2 id="margin-title">${copy.title}</h2><p>${copy.intro}</p>
    <div class="margin-fields">${Object.entries(defaults).map(([key, value]) => `<label for="margin-${key}">${copy[key]}<input id="margin-${key}" data-margin-field="${key}" type="number" inputmode="decimal" min="${key === 'price' ? '0.01' : '0'}" max="${key === 'fee' ? '100' : '1000000000'}" step="0.01" value="${value}" required></label>`).join('')}</div>
    <p data-margin-error hidden>${copy.empty}</p><output aria-live="polite" aria-atomic="true"><span>${copy.result}: <strong data-margin-contribution>37.00</strong></span><span>${copy.percent}: <strong data-margin-percent>37%</strong></span></output><p class="margin-note">${copy.note}</p>
    <noscript><p>${copy.price}: 100; ${copy.cost}: 45; ${copy.packaging}: 5; ${copy.delivery}: 10; ${copy.fee}: 3%. 100 − 45 − 5 − 10 − 3 = 37 (37%).</p></noscript>
  </section>`;
}

const GROCERY = {
  es: { title: 'Tienda de abarrotes online gratis con IA | MiniTiendAI', heading: 'Recibe pedidos de tu tienda de abarrotes por WhatsApp', description: 'Crea un catálogo de abarrotes gratis con IA o una plantilla editable. Organiza productos, inventario y pedidos; comparte tu tienda por enlace o QR.', intro: 'Empieza con los productos que ya vendes. Revisa nombres, precios y existencias, publica tu catálogo y recibe un resumen claro para confirmar cada pedido con tu cliente.', cta: 'Crear mi catálogo de abarrotes', stepsTitle: 'De tu anaquel a un catálogo compartible', steps: ['Elige la plantilla de abarrotes o describe tu negocio a StoreCraft AI.', 'Revisa las categorías, cambia las fotos de ejemplo y coloca tus precios y existencias reales.', 'Configura tu WhatsApp y explica zonas, horarios y condiciones de entrega o recolección.', 'Publica, prueba un pedido desde otro teléfono y comparte tu enlace o QR.'], features: [['Un catálogo que puedes mantener', 'Organiza alimentos, bebidas y limpieza por categoría. Edita precios y disponibilidad; usa importación CSV cuando tu catálogo ya esté en una hoja de cálculo.'], ['Pedidos que puedes confirmar', 'El cliente reúne productos en el carrito y abre WhatsApp con el resumen. Verifica existencias, posibles sustituciones, entrega y pago antes de aceptar el pedido.'], ['Una rutina sencilla de inventario', 'Revisa las existencias de tu catálogo y el estado de los pedidos en el dashboard. Comprueba también los movimientos de tu local: una venta externa no se sincroniza por sí sola.']], freeTitle: 'Qué significa gratis', free: 'La plataforma no cobra mensualidad. WhatsApp y los enlaces manuales no generan comisión de MiniTiendAI. Los pagos integrados opcionales tienen una comisión del 1% más las tarifas del proveedor. La cuenta permite hasta dos negocios activos: dos tiendas online, dos menús digitales o uno de cada tipo; la generación con IA tiene límites de uso. Un dominio propio y la ayuda de especialistas son opcionales y pueden tener costo. Los proveedores de cobro pueden aplicar sus propias comisiones.', boundaryTitle: '¿Buscas un programa gratis para una tienda de abarrotes?', boundary: 'MiniTiendAI te ayuda a vender online con catálogo, inventario y gestión de pedidos. No sustituye una caja registradora, un sistema contable, un lector de códigos de barras ni una balanza. Si ya usas un punto de venta, confirma por separado cómo actualizarás las existencias del catálogo.', guide: 'Guía: publica tu catálogo de abarrotes paso a paso', demo: 'Explorar la demostración de abarrotes' },
  en: { title: 'Free online grocery store with AI | MiniTiendAI', heading: 'Take neighborhood grocery orders through WhatsApp', description: 'Build a free grocery catalog with AI or an editable template. Organize products, inventory and orders, then share your store link or QR code.', intro: 'Start with the products you already sell. Check names, prices and stock, publish your catalog and receive a clear summary to confirm each order with your customer.', cta: 'Create my grocery catalog', stepsTitle: 'From your shelves to a shareable catalog', steps: ['Choose the grocery template or describe your business to StoreCraft AI.', 'Review categories, replace sample photos and enter your actual prices and stock.', 'Set up WhatsApp and explain service areas, hours and delivery or pickup conditions.', 'Publish, test an order on another phone and share your link or QR code.'], features: [['A catalog you can maintain', 'Organize food, drinks and household items into categories. Edit prices and availability; import a CSV when your catalog already lives in a spreadsheet.'], ['Orders you can confirm', 'Customers gather products in a cart and open WhatsApp with the summary. Check stock, substitutions, fulfilment and payment before accepting an order.'], ['A simple inventory routine', 'Review catalog stock and order status in the dashboard. Reconcile sales made at your physical store as well: an external sale does not synchronize by itself.']], freeTitle: 'What free means', free: 'There is no monthly platform subscription. WhatsApp and manual payment links have no MiniTiendAI commission. Optional integrated payments carry a 1% fee plus provider fees. An account supports up to two active businesses: two online stores, two digital menus or one of each; AI generation has usage limits. A custom domain and specialist setup are optional services that may cost extra. Payment providers may charge their own processing fees.', boundaryTitle: 'Looking for free grocery store software?', boundary: 'MiniTiendAI supports online selling with a catalog, inventory and order management. It does not replace a cash register, accounting software, barcode scanner or weighing scale. If you already use a point of sale, separately plan how you will update online stock.', guide: 'Guide: publish your grocery catalog step by step', demo: 'Explore the grocery demonstration' },
  pt: { title: 'Mercadinho online grátis com IA | MiniTiendAI', heading: 'Receba pedidos do seu mercadinho pelo WhatsApp', description: 'Crie um catálogo de mercearia grátis com IA ou um modelo editável. Organize produtos, estoque e pedidos e compartilhe sua loja por link ou QR code.', intro: 'Comece pelos produtos que você já vende. Confira nomes, preços e estoque, publique o catálogo e receba um resumo claro para confirmar cada pedido com o cliente.', cta: 'Criar meu catálogo de mercearia', stepsTitle: 'Da prateleira a um catálogo compartilhável', steps: ['Escolha o modelo de mercearia ou descreva seu negócio ao StoreCraft AI.', 'Revise as categorias, substitua as fotos de exemplo e informe seus preços e estoques reais.', 'Configure o WhatsApp e explique áreas atendidas, horários e condições de entrega ou retirada.', 'Publique, teste um pedido em outro celular e compartilhe seu link ou QR code.'], features: [['Um catálogo que você consegue manter', 'Organize alimentos, bebidas e limpeza em categorias. Edite preços e disponibilidade; importe um CSV quando o catálogo já estiver em uma planilha.'], ['Pedidos que você pode confirmar', 'O cliente reúne produtos no carrinho e abre o WhatsApp com o resumo. Confira estoque, substituições, entrega e pagamento antes de aceitar o pedido.'], ['Uma rotina simples de estoque', 'Revise o estoque do catálogo e o status dos pedidos no painel. Confira também as vendas do estabelecimento físico: uma venda externa não é sincronizada sozinha.']], freeTitle: 'O que significa grátis', free: 'A plataforma não cobra mensalidade. WhatsApp e links manuais não têm comissão da MiniTiendAI. Pagamentos integrados opcionais têm comissão de 1% mais tarifas do provedor. Uma conta permite até dois negócios ativos: duas lojas online, dois cardápios digitais ou um de cada tipo; a geração com IA tem limites de uso. Domínio próprio e configuração por especialistas são opcionais e podem ter custo. Provedores de pagamento podem cobrar suas próprias taxas.', boundaryTitle: 'Procurando um programa grátis para mercadinho?', boundary: 'O MiniTiendAI ajuda a vender online com catálogo, estoque e gestão de pedidos. Não substitui caixa registradora, sistema contábil, leitor de código de barras ou balança. Se você já usa um PDV, planeje separadamente como atualizar o estoque online.', guide: 'Guia: publique seu catálogo de mercearia passo a passo', demo: 'Explorar a demonstração de mercearia' }
};

export function grocerySolutionData(locale, guidePath) {
  const copy = GROCERY[locale];
  const evidenceCopy = {
    es: { alt: 'Demostración de abarrotes en español con pedido por WhatsApp y categorías', caption: 'Demostración real de MiniTiendAI. Los precios y existencias son ejemplos editables.' },
    en: { alt: 'Grocery demonstration in English with WhatsApp ordering and categories', caption: 'Actual MiniTiendAI demonstration. Prices and stock are editable examples.' },
    pt: { alt: 'Demonstração de mercearia em português com pedidos pelo WhatsApp e categorias', caption: 'Demonstração real do MiniTiendAI. Preços e estoques são exemplos editáveis.' }
  };
  const editorialImage = { src: `/assets/images/guides/grocery-${locale}.png`, width: 1280, height: 900, ...evidenceCopy[locale] };
  const canonical = ORIGIN + GROCERY_ROUTES[locale];
  const alternates = Object.entries(GROCERY_ROUTES).map(([lang, path]) => `<link rel="alternate" hreflang="${LANGUAGE[lang]}" href="${ORIGIN + path}">`).join('\n') + `<link rel="alternate" hreflang="x-default" href="${ORIGIN + GROCERY_ROUTES.es}">`;
  return {
    title: copy.title, description: copy.description, canonicalPath: GROCERY_ROUTES[locale], alternates, editorialImage,
    schema: { data: { '@context': 'https://schema.org', '@type': 'WebPage', '@id': canonical + '#webpage', url: canonical, name: copy.heading, description: copy.description, image: ORIGIN + editorialImage.src, inLanguage: LANGUAGE[locale], about: { '@id': ORIGIN + '/#software' } } },
    body: `<header class="blog-hero"><a class="blog-brand" href="${HOME[locale]}">MiniTiendAI</a><nav class="blog-lang" aria-label="${LANGUAGE_NAV[locale]}">${Object.entries(GROCERY_ROUTES).map(([lang, path]) => `<a href="${path}"${locale === lang ? ' aria-current="page"' : ''}>${{ es: 'Español', en: 'English', pt: 'Português' }[lang]}</a>`).join('')}</nav><h1>${copy.heading}</h1><p>${copy.intro}</p>${renderStarterCta(locale, copy.cta, { topic: 'grocery', templateId: 'grocery', method: 'template' })}</header>
      <main class="blog-main"><section class="blog-article"><h2>${copy.stepsTitle}</h2><ol>${copy.steps.map((step) => `<li>${step}</li>`).join('')}</ol><p><a href="/store.html?demo=grocery&amp;lang=${locale}">${copy.demo}</a></p>${renderEditorialImage(editorialImage)}</section>
      <section class="blog-grid">${copy.features.map(([heading, text]) => `<article class="blog-card"><h2>${heading}</h2><p>${text}</p></article>`).join('')}</section>
      <section class="blog-article"><h2>${copy.freeTitle}</h2><p>${copy.free}</p><h2>${copy.boundaryTitle}</h2><p>${copy.boundary}</p>${renderContentLinks([{ href: guidePath, label: copy.guide }, { href: HELP_ROUTES[locale] + '#help-products-categories', label: EDITORIAL_COPY[locale].help }])}</section>
      ${renderMarginWorksheet(locale)}<section class="blog-cta"><h2>${EDITORIAL_COPY[locale].use}</h2>${renderStarterCta(locale, copy.cta, { topic: 'grocery', templateId: 'grocery', method: 'template' })}</section></main>`
  };
}

const HARDWARE = {
  es: {
    title: 'Catálogo online para ferreterías | MiniTiendAI',
    heading: 'Tu ferretería online, con pedidos por WhatsApp',
    description: 'Crea un catálogo para tu ferretería con una plantilla editable. Organiza herramientas, tornillos y plomería; confirma medidas, stock y entrega por WhatsApp.',
    intro: 'Ayuda a tus clientes a encontrar la herramienta o pieza correcta antes de visitar el mostrador. Publica medidas, unidades de venta y precios claros, y confirma cada pedido con los datos reales de tu negocio.',
    cta: 'Crear el catálogo de mi ferretería',
    stepsTitle: 'Del mostrador a un catálogo que puedas compartir',
    steps: ['Elige la plantilla de ferretería o describe tu negocio a StoreCraft AI.', 'Organiza tus categorías y reemplaza precios, fotos y existencias de ejemplo.', 'Revisa medidas, materiales y unidades de venta con la ficha de cada producto.', 'Configura WhatsApp y entrega o recolección, publica y prueba el carrito desde un teléfono.'],
    features: [['Fichas con medidas y unidades claras', 'Distingue pieza, paquete, metro y rollo en nombres y descripciones. Crea fichas separadas cuando las medidas tengan distinto precio o stock.'], ['Categorías según tu surtido', 'Agrupa herramientas, fijación, pintura y plomería. Si ya tienes una hoja de productos, revisa una muestra en la importación CSV antes de guardar.'], ['Pedidos preparados con confirmación', 'El carrito reúne los artículos para abrir un resumen en WhatsApp. Confirma existencias, compatibilidad y costo de entrega antes de aceptar; abrir un mensaje no demuestra pago.']],
    boundaryTitle: 'Mantén bajo revisión los datos técnicos',
    boundary: 'Los productos de la plantilla y el contenido generado con IA son un punto de partida editable. Verifica cada medida y especificación con información del fabricante. El catálogo no realiza cálculos de obra, no convierte inventario entre unidades ni sincroniza por sí solo las ventas de mostrador con un punto de venta.',
    guide: 'Guía: crear fichas de ferretería sin confundir medidas'
  },
  en: {
    title: 'Online hardware store catalog | MiniTiendAI',
    heading: 'Bring your hardware shop online with WhatsApp orders',
    description: 'Create a hardware catalog with an editable template. Organize tools, screws and plumbing supplies; confirm sizes, stock and delivery through WhatsApp.',
    intro: 'Help customers find the right tool or part before visiting your counter. Publish clear sizes, sales units and prices, then confirm each order using your shop’s actual information.',
    cta: 'Create my hardware store catalog',
    stepsTitle: 'From the counter to a shareable catalog',
    steps: ['Choose the hardware template or describe your shop to StoreCraft AI.', 'Organize categories and replace example prices, photos and stock.', 'Check sizes, materials and sales units against each product’s documentation.', 'Set up WhatsApp and delivery or pickup, publish and test the cart on a phone.'],
    features: [['Clear sizes and sales units', 'Distinguish pieces, packs, metres and rolls in names and descriptions. Create separate listings when sizes have different prices or stock.'], ['Categories that fit your range', 'Group tools, fasteners, painting and plumbing supplies. If you have a product spreadsheet, review a CSV import sample before saving.'], ['Orders prepared after confirmation', 'The cart collects products into a summary that opens in WhatsApp. Confirm stock, compatibility and delivery cost before accepting; opening a message does not prove payment.']],
    boundaryTitle: 'Keep technical details under review',
    boundary: 'Template products and AI-generated content are an editable starting point. Verify each size and specification against manufacturer information. The catalog does not calculate construction quantities, convert inventory between units or automatically synchronize counter sales with a point of sale.',
    guide: 'Guide: write hardware listings with clear sizes'
  },
  pt: {
    title: 'Catálogo online para lojas de ferragens | MiniTiendAI',
    heading: 'Sua loja de ferragens online, com pedidos pelo WhatsApp',
    description: 'Crie um catálogo de ferragens com um modelo editável. Organize ferramentas, parafusos e hidráulica; confirme medidas, estoque e entrega pelo WhatsApp.',
    intro: 'Ajude seus clientes a encontrar a ferramenta ou peça certa antes de visitar o balcão. Publique medidas, unidades de venda e preços claros e confirme cada pedido com os dados reais do negócio.',
    cta: 'Criar o catálogo da minha loja de ferragens',
    stepsTitle: 'Do balcão a um catálogo que você pode compartilhar',
    steps: ['Escolha o modelo de ferragens ou descreva o negócio ao StoreCraft AI.', 'Organize categorias e substitua preços, fotos e estoques de exemplo.', 'Confira medidas, materiais e unidades de venda na documentação de cada produto.', 'Configure WhatsApp e entrega ou retirada, publique e teste o carrinho em um celular.'],
    features: [['Fichas com medidas e unidades claras', 'Diferencie peça, pacote, metro e rolo nos nomes e descrições. Crie fichas separadas quando as medidas tiverem preços ou estoques diferentes.'], ['Categorias conforme seu sortimento', 'Agrupe ferramentas, fixação, pintura e hidráulica. Se já tiver uma planilha de produtos, confira uma amostra da importação CSV antes de salvar.'], ['Pedidos preparados com confirmação', 'O carrinho reúne artigos para abrir um resumo no WhatsApp. Confirme estoque, compatibilidade e custo de entrega antes de aceitar; abrir uma mensagem não comprova pagamento.']],
    boundaryTitle: 'Mantenha os dados técnicos sob revisão',
    boundary: 'Os produtos do modelo e o conteúdo gerado por IA são um ponto de partida editável. Verifique medidas e especificações nas informações do fabricante. O catálogo não calcula quantidades para obras, não converte estoque entre unidades nem sincroniza sozinho as vendas do balcão com um PDV.',
    guide: 'Guia: criar fichas de ferragens com medidas claras'
  }
};

export function hardwareSolutionData(locale, guidePath) {
  const copy = HARDWARE[locale];
  const canonical = ORIGIN + HARDWARE_ROUTES[locale];
  const alternates = Object.entries(HARDWARE_ROUTES).map(([lang, path]) => `<link rel="alternate" hreflang="${LANGUAGE[lang]}" href="${ORIGIN + path}">`).join('\n') + `<link rel="alternate" hreflang="x-default" href="${ORIGIN + HARDWARE_ROUTES.es}">`;
  return {
    title: copy.title, description: copy.description, canonicalPath: HARDWARE_ROUTES[locale], alternates,
    schema: { data: { '@context': 'https://schema.org', '@type': 'WebPage', '@id': canonical + '#webpage', url: canonical, name: copy.heading, description: copy.description, inLanguage: LANGUAGE[locale], about: { '@id': ORIGIN + '/#software' } } },
    body: `<header class="blog-hero"><a class="blog-brand" href="${HOME[locale]}">MiniTiendAI</a><nav class="blog-lang" aria-label="${LANGUAGE_NAV[locale]}">${Object.entries(HARDWARE_ROUTES).map(([lang, path]) => `<a href="${path}"${locale === lang ? ' aria-current="page"' : ''}>${{ es: 'Español', en: 'English', pt: 'Português' }[lang]}</a>`).join('')}</nav><h1>${copy.heading}</h1><p>${copy.intro}</p>${renderStarterCta(locale, copy.cta, { topic: 'hardware', templateId: 'hardware', method: 'template' })}</header>
      <main class="blog-main"><section class="blog-article"><h2>${copy.stepsTitle}</h2><ol>${copy.steps.map((step) => `<li>${step}</li>`).join('')}</ol></section>
      <section class="blog-grid">${copy.features.map(([heading, text]) => `<article class="blog-card"><h2>${heading}</h2><p>${text}</p></article>`).join('')}</section>
      <section class="blog-article"><h2>${copy.boundaryTitle}</h2><p>${copy.boundary}</p><h2>${GROCERY[locale].freeTitle}</h2><p>${GROCERY[locale].free}</p>${renderContentLinks([{ href: guidePath, label: copy.guide }, { href: HELP_ROUTES[locale] + '#help-products-categories', label: EDITORIAL_COPY[locale].help }])}</section>
      ${renderSolutionLinks(locale)}<section class="blog-cta"><h2>${EDITORIAL_COPY[locale].use}</h2>${renderStarterCta(locale, copy.cta, { topic: 'hardware', templateId: 'hardware', method: 'template' })}</section></main>`
  };
}
