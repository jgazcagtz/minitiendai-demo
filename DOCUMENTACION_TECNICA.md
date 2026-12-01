# MiniTiendAI — Documentación Técnica

## Arquitectura General

MiniTiendAI es una plataforma 100% gratuita impulsada por IA para crear tiendas en línea y menús digitales. Está construida con:

- **Frontend:** HTML5, CSS3, JavaScript vanilla (sin framework)
- **Backend:** Vercel Serverless Functions (ESM)
- **Base de datos:** Firebase Firestore
- **Almacenamiento:** Firebase Storage
- **Auth:** Firebase Authentication (Google, Email/Password)
- **AI Engine:** Router con Cerebras → GLM Flash → DeepSeek y límites por endpoint
- **Email:** Resend API
- **Despliegue:** GitHub → Vercel

---

## Estructura de Archivos

```
ministoreai/
├── api/                    # Vercel Serverless Functions (ESM)
│   ├── lib/                # Shared middleware modules
│   │   └── auth-middleware.js  # Auth verification, rate limiting, CORS
│   ├── ai-wizard.js        # Wizard conversacional AI
│   ├── ai-products.js      # AI Product Description Generator (NUEVO)
│   ├── ai-seo.js           # AI SEO & Marketing Copy Generator (NUEVO)
│   ├── chatbot.js          # Chatbot público de catálogo de tienda
│   ├── dashboard-assistant.js # Asistente de ayuda autenticado y de solo lectura
│   ├── generate-store.js   # Generación de tienda con AI
│   ├── notify.js           # Notificaciones por email (Resend)
│   └── telegram-notify.js  # 🔔 Notificaciones Telegram de pedidos (NUEVO)
├── css/                    # Estilos
│   ├── styles.css          # Estilos principales landing
│   ├── dashboard.css       # Estilos del dashboard
│   ├── dashboard-premium.css # Estilos premium (admin)
│   ├── store.css           # Estilos de tiendas públicas (incluye dark mode)
│   ├── kb.css              # Estilos del Centro de Ayuda (NUEVO)
│   └── ...                 # Otros archivos CSS
├── js/                     # JavaScript frontend
│   ├── firebase.js         # Config Firebase
│   ├── auth.js             # Autenticación
│   ├── dashboard.js        # Dashboard principal
│   ├── store.js            # Renderizado de tiendas
│   ├── admin-dashboard.js  # Panel super admin
│   ├── cart.js             # Carrito de compras
│   ├── ai-assistant.js     # StoreCraft AI para generar tiendas
│   ├── ai-wizard-ui.js     # Wizard AI UI
│   ├── orders.js           # Gestión de pedidos
│   ├── import.js           # Importación Excel/CSV
│   ├── templates.js        # Plantillas predefinidas
│   ├── i18n.js             # Internacionalización (es/en)
│   ├── darkmode.js         # Modo oscuro
│   ├── demo-loader.js      # Demos de tienda
│   ├── loading-screen.js   # Pantalla de carga
│   └── scroll-animations.js # Animaciones de scroll
├── firestore.rules         # Reglas de seguridad Firestore
├── storage.rules           # Reglas de seguridad Storage
├── package.json            # Dependencias Node.js (firebase-admin) + ESM config
├── vercel.json             # Configuración de funciones serverless y CORS
└── *.html                  # Páginas HTML
```

---

## Seguridad

### API Security Layer
- **Auth Middleware:** Módulo compartido `api/lib/auth-middleware.js` proporciona:
  - Verificación de token Firebase Admin en todos los endpoints AI
  - Rate limiting por IP (configurable por endpoint)
  - Manejo CORS centralizado
- **Endpoints protegidos:**
  - `ai-wizard.js`: 10 req/min, auth obligatoria
  - `generate-store.js`: 15 req/min, auth obligatoria
  - `ai-products.js`: 30 req/min, auth obligatoria
  - `ai-seo.js`: 20 req/min, auth obligatoria
  - `dashboard-assistant.js`: 10 req/min y 100 req/día por UID, auth obligatoria, contador Firestore fail-closed
  - `chatbot.js`: 20 req/min, sin auth (acceso público de landing page)
  - `notify.js`: 10 req/min, sin auth (se usa durante registro)
  - `telegram-notify.js`: 30 req/min, auth obligatoria para pruebas y cambios de estado; los pedidos nuevos notifican desde el servidor

### Firestore Rules
- **Tiendas:** Solo el dueño (`userId == auth.uid`) o super admin puede escribir
- **Productos/Categorías:** Solo si el usuario es dueño de la tienda referenciada
- **Pedidos:** Cualquiera puede crear (para la tienda pública); solo el dueño de la tienda puede leerlos
- **Leads:** Cualquiera puede enviar; solo super admins pueden leer/gestionar

### Storage Rules
- Lectura pública para todos los archivos
- Escritura en `stores/`: requiere autenticación + propiedad de la tienda + máximo 5MB + solo imágenes
- Escritura en `users/{userId}/`: requiere que `auth.uid == userId` + máximo 5MB + solo imágenes

### Admin Security
- **Determinación de admin server-side:** La lista de emails admin removida del lado del cliente
- `isSuperAdmin` se establece únicamente a través de Firestore Console o admin-dashboard
- Los nuevos usuarios siempre se crean con `isSuperAdmin: false`

### XSS
- `escapeHtml()` aplicada a todos los datos de usuario renderizados via `innerHTML` en `admin-dashboard.js`

### CORS
- **Todos los endpoints** usan el middleware compartido `handleCors()` con whitelist dinámica de orígenes (custom domain, Vercel deploy, localhost) basada en `req.headers.origin`

---

## Variables de Entorno Requeridas

| Variable | Descripción | Obligatorio |
|----------|-------------|-------------|
| `FIREBASE_SERVICE_ACCOUNT` | JSON de credenciales Firebase | ✅ |
| `CEREBRAS_API_KEY` | API key de Cerebras (primera opción AI) | Al menos un proveedor |
| `GLM_API_KEY` | API key de GLM/z.ai, `glm-4.5-flash` (respaldo intermedio, nivel gratuito) | Opcional |
| `DEEPSEEK_API_KEY` | API key de DeepSeek (último respaldo AI) | Al menos un proveedor |
| `ADMIN_EMAIL` | Email del admin para notificaciones | ✅ |
| `RESEND_API_KEY` | API key de Resend para emails | Recomendado |
| `ALLOWED_ORIGIN` | Origen CORS (default: minitiendai.com) | Opcional |
| `AI_PROVIDER_PRIORITY` | Orden de proveedores; default `cerebras,glm,deepseek` | Opcional |
| `TELEGRAM_BOT_TOKEN` | Token de bot Telegram global (fallback) | Opcional |
| `TELEGRAM_CHAT_ID` | Chat ID de Telegram global (fallback) | Opcional |

---

## Funciones de IA

Todas las funciones usan los modelos fijos Cerebras `gpt-oss-120b`, GLM `glm-4.5-flash` y DeepSeek `deepseek-flash`. Las variables antiguas de selección de modelo se ignoran para impedir que cambien el costo o activen modelos retirados.

### StoreCraft AI — Generación de Tiendas
- **Endpoint:** `/api/generate-store`
- **Modelo:** Cerebras → GLM Flash → DeepSeek Flash
- **Uso:** Sujeto a autenticación y límites del endpoint
- **Función:** Genera tiendas completas (nombre, categorías, productos, tema) desde una descripción

### AI Wizard — Asistente Conversacional
- **Endpoint:** `/api/ai-wizard`
- **Modelo:** Cerebras → GLM Flash → DeepSeek Flash
- **Función:** Guía al usuario paso a paso para crear su tienda perfecta

### AI Product Descriptions — Generador de Descripciones (NUEVO)
- **Endpoint:** `/api/ai-products`
- **Modelo:** Cerebras → GLM Flash → DeepSeek Flash
- **Función:** Genera/mejora descripciones de productos, keywords SEO y rangos de precio sugeridos

### AI SEO Optimizer — Generador de SEO (NUEVO)
- **Endpoint:** `/api/ai-seo`
- **Modelo:** Cerebras → GLM Flash → DeepSeek Flash
- **Función:** Genera meta títulos, descripciones, keywords, bios sociales y mensajes de WhatsApp

### Chatbot público — Asistente de catálogo
- **Endpoint:** `/api/chatbot`
- **Modelo:** Cerebras → GLM Flash → DeepSeek Flash, con fallback determinista
- **Función:** Responde preguntas del comprador sobre un catálogo publicado

### MiniTiendAI Assistant — Ayuda del dashboard
- **Endpoint:** `/api/dashboard-assistant`
- **Modelo:** Cerebras `gpt-oss-120b` → GLM `glm-4.5-flash` → DeepSeek `deepseek-flash`
- **Función:** Explica guías verificadas ES/EN/PT y cita artículos; no crea, edita, publica ni realiza pagos
- **Seguridad:** Firebase Auth, CSRF, contexto de tienda con verificación de propiedad y solo estados/conteos agregados, respuestas `private, no-store`
- **Cuota:** 10 solicitudes/minuto y 100/día por UID; falla cerrada si Firestore no puede verificarla

---

### Telegram Notifications — Alertas de Pedidos en Tiempo Real (NUEVO)
- **Endpoint:** `/api/telegram-notify`
- **Rate Limit:** 30 req/min
- **Tipos:** `new_order`, `order_status_change`, `test`
- **Config:** `TELEGRAM_BOT_TOKEN` permanece solo en el servidor; cada tienda guarda únicamente su `telegramChatId`
- **Integración:** Se dispara automáticamente desde `cart.js` → `saveOrderWithCustomerInfo()` al crear un pedido
- **Comportamiento:** Fire-and-forget — no bloquea el flujo de compra del cliente
- **Costo:** $0 (Telegram Bot API es gratuita)

---

## Historial de Cambios (2026-04-21 — Tutorial, Store Dark Mode, Knowledge Base)

### Tutorial/Onboarding — Always Accessible (3 fixes)

**Problema:** El tutorial podía ser "permanentemente descartado" — una vez que el usuario hacía clic en "No mostrar más", no había forma de volver a verlo.

**Archivos modificados:** `js/dashboard.js`, `dashboard.html`

1. **FIX-TUTORIAL-001:** `checkFirstTimeUser()` reordenado — ahora los stores nuevos (creados en los últimos 5 min) **siempre** disparan el tutorial, incluso si el usuario lo descartó anteriormente. El flag `dismissed` solo bloquea el auto-show por primera visita.
2. **FIX-TUTORIAL-002:** Nueva función `resetTutorialProgress()` — limpia todos los flags de localStorage del tutorial y lo muestra inmediatamente desde el paso 1.
3. **FIX-TUTORIAL-003:** Botón "Repetir Tutorial" añadido al footer del modal tutorial. "No mostrar más" renombrado a "No mostrar automáticamente" para mayor claridad.
4. **FIX-SIDEBAR-001:** Enlace "Centro de Ayuda" añadido al sidebar footer del dashboard, apuntando a `/kb.html`.

### Store Dark/Light Mode — Customer-facing Pages (NUEVO)

**Problema:** Las tiendas generadas por usuarios no tenían soporte de modo oscuro — solo la plataforma lo tenía.

**Archivos modificados:** `store.html`, `css/store.css`

1. **[NEW] Store Dark Mode CSS:** ~550 líneas de reglas `[data-theme="dark"]` cubriendo todos los componentes de la tienda: body, categorías, búsqueda, tarjetas de producto, modales (carrito, pago, cliente, confirmación, QR), bottom sheet, barra sticky de carrito, navegación móvil, footer, botones, skeleton loaders, estados vacíos.
2. **[NEW] Store Dark Mode Toggle:** Botón flotante circular (top-left) con ícono sol/luna. Usa `localStorage` key separado (`minitiendai_store_theme`). Respeta `prefers-color-scheme` del sistema como default.
3. **[NEW] Store Dark Mode JS:** IIFE inline en `store.html` (no usa `darkmode.js` del dashboard para aislamiento). Actualiza `meta[theme-color]` para navegadores móviles.

### Bilingual Knowledge Base — Centro de Ayuda (NUEVO)

**Archivos creados:** `kb.html`, `css/kb.css`

1. **[NEW] `kb.html`:** Página standalone de Knowledge Base con 8 categorías y 22 preguntas frecuentes. Incluye:
   - Switcher de idioma ES/EN integrado
   - Acordeones con animaciones suaves
   - Búsqueda en tiempo real por título y contenido
   - Modo oscuro con toggle dedicado
   - Links rápidos por categoría
   - Botón "volver arriba"
   - Diseño premium responsive (mobile-first)
   - **Categorías:** Primeros Pasos, Crear Tienda, Productos, Pedidos, Pagos, Publicar, IA, Soluciones
2. **[NEW] `css/kb.css`:** ~400 líneas de estilos premium con soporte dark mode completo, variables CSS dedicadas, topbar sticky, hero con gradiente, acordeones animados, quick links grid.

---

## Historial de Cambios (2026-04-20 — Business Creation & Dashboard Audit)

### Auditoría de Creación de Negocios — 4 Bugs Resueltos

**Problema reportado:** Nuevos usuarios no podían crear negocios — el flujo se rompía silenciosamente al intentar crear su primer negocio.

**Archivos modificados:** `js/dashboard.js`, `js/auth.js`

#### Críticos (P0) — 1 fix
1. **BUG-023:** `.update()` en documento de usuario inexistente crasheaba la creación de negocio. Afectaba a TODAS las rutas de creación (manual, template, import). **Causa raíz:** Race condition en Google Sign-In — el redirect al dashboard ocurría antes de que `createUserDocument()` completara en `auth.js`, dejando al usuario sin documento Firestore. La llamada `.update()` lanza error si el documento no existe. **Fix dual:** (a) Dashboard init ahora crea el user doc si falta; (b) Todas las llamadas `.update()` cambiadas a `.set({merge: true})` que es idempotente y seguro.

#### Moderados (P1) — 3 fix
2. **BUG-024:** `updateGuidanceSteps()` accedía a elementos DOM sin null checks — los elementos `step-categories`, `step-products`, `step-deploy` solo existen en la sección de categorías, pero la función era llamada por los real-time listeners que se disparan globalmente. Crasheaba silenciosamente impidiendo renders posteriores.
3. **BUG-024b:** `updateDashboardStats()` accedía a `total-products` y `total-categories` sin null checks — podía crashear cuando el DOM no estaba completamente montado.
4. **BUG-025:** `closeAllModals()` en `auth.js` no tenía el guard de AI modal — podía cerrar el AI assistant modal incorrectamente. Añadido guard consistente con la versión canónica en `dashboard.js`.
5. **BUG-026:** `createDefaultStore()` en `auth.js` usaba `.update()` en vez de `.set({merge: true})` — aplicado el mismo fix de BUG-023 para consistencia.

**Líneas afectadas:**
- `dashboard.js`: L47-72 (init), L1596-1602, L2607-2619, L2996-3018, L3881-3887, L4008-4014, L4059-4065
- `auth.js`: L484-498 (closeAllModals), L860-866 (createDefaultStore)

---

## Historial de Cambios (2026-04-11 — Dashboard Comprehensive Audit)

### Auditoría Completa de Dashboard — 6 Bugs Resueltos

**Archivos auditados:** `dashboard.html`, `js/dashboard.js`, `css/dashboard.css`, `css/dashboard-premium.css`, `js/orders.js`, `js/ai-wizard-ui.js`, `js/ai-assistant.js`, `js/templates.js`, `js/auth.js`, `js/import.js`, `js/i18n.js`

**17 componentes verificados ✅:** Script loading, event listener guards, real-time listeners, listener cleanup, modal management, business switcher, mobile bottom nav, QR code generation, AI assistant (embedded), AI wizard, support system, Telegram notifications, import feature, window global exports, orders management, dark mode toggle, free model compliance.

#### Críticos (P0) — 3 fix
1. **BUG-AUD-001:** `showDomainPurchaseModal()` still referenced dead PayPal SDK (`initializePayPal()`). Replaced with `showSupportModal()` redirect consistent with free model (`dashboard.js`)
2. **BUG-AUD-002:** Chatbot pricing response in `getChatbotResponse()` still advertised "MXN $149/mes", "$999/año", "PayPal, Mercado Pago, carrito". Updated to reflect 100% free model with all features included (`dashboard.js`)
3. **BUG-AUD-003:** Tutorial Step 1 stated "Prueba gratis una vez, luego requiere upgrade" for AI creation. Updated to "¡Ilimitado y gratuito!" (`dashboard.html`)

#### Moderados (P1) — 3 fix
4. **BUG-AUD-004:** Removed duplicate stacked comment `// Show create order modal` (copy-paste artifact) (`dashboard.js`)
5. **BUG-AUD-005:** `showDomainPurchaseModal()` tried to open `#domain-purchase-modal` which was removed from HTML during PayPal purge — resolved by AUD-001 redirect (`dashboard.js`)
6. **BUG-AUD-006:** `navigateToSection()` duplicated mobile nav sync already performed by `showSection()` — removed redundant 6-line block (`dashboard.js`)

---

## Historial de Cambios (2026-04-11 — AI Wizard HTTP 500 Fix)

### Fix Crítico: AI Wizard Error 500 en Creación de Negocio

**Problema:** `HTTP 500` al intentar iniciar el AI Wizard (clic en "Tienda Online" o "Menú Digital"). La llamada a `callWizardAPI()` en `ai-wizard-ui.js:200` fallaba.

**Causa raíz:** El directorio `ministoreai/` carecía de `package.json` y `vercel.json`. Sin `package.json`, Vercel no puede instalar `firebase-admin`, causando crash en toda función serverless que use `auth-middleware.js`. Adicionalmente, el Root Directory de Vercel estaba vacío — debe configurarse a `ministoreai` para que el directorio `api/` sea reconocido como funciones serverless.

**Archivos creados:**
1. **[NEW] `package.json`** — Declara `firebase-admin ^12.0.0` como dependencia, `"type": "module"` para ESM
2. **[NEW] `vercel.json`** — `maxDuration` por función (60s para wizard/generate, 30s para products/seo, 15s chatbot, 10s notify/telegram), headers CORS

**Archivos modificados:**
3. **`api/ai-wizard.js`:**
   - Modelo default cambiado de `Claude-Sonnet-4.5` → `GPT-4o-Mini` (disponibilidad garantizada en Poe)
   - Fix: conversation history leak — ahora usa `safeHistory` (capped a 20 mensajes) en respuesta
   - Añadido null-check defensivo en `processWizardResponse()` para respuestas AI vacías
   - Mejorado logging de errores con contexto de step
4. **`js/ai-wizard-ui.js`:**
   - Frontend ahora parsea el body de errores 500 para mostrar mensaje real del servidor
   - Diferenciación 401 (sesión expirada) vs 500 (error servidor) con mensajes específicos
   - Mensajes de error más informativos en vez de genérico "error de conexión"
5. **`dashboard.html`:**
   - Fix: Business Switcher no funcionaba — botón tenía `onclick="toggleBusinessSwitcher()"` inline Y `addEventListener('click')` en dashboard.js, causando doble toggle que se cancelaba mutuamente. Removido el `onclick` inline.

**Acción manual requerida:** Configurar Root Directory = `ministoreai` en Vercel → Settings → General.

---

## Historial de Cambios (2026-04-10 — CSS & Styles Deep Audit)

### Auditoría Profunda de CSS — 17 Bugs + 5 Nuevas Funciones

**Archivos modificados:** `css/dashboard.css`, `css/loading-screen.css`, `dashboard.html`, `js/dashboard.js`

#### Bugs Críticos (P0) — 7 fix
1. **CSS-001:** Añadida variable `--primary-color-light` al `:root` — usada 7 veces en hover states pero nunca declarada
2. **CSS-002:** Añadidos estilos base `.settings-form` — solo existían dark mode overrides
3. **CSS-003:** Añadidos estilos base `.pagination-btn`, `.pagination-info`, `.orders-pagination`
4. **CSS-004:** Añadidos estilos base `.dark-mode-toggle` — botón era invisible
5. **CSS-005:** Añadidos estilos `.subscription-status-*` (card, header, icon, content, details)
6. **CSS-006:** Añadidos estilos `.creation-guidance`, `.guidance-step`, `.guidance-content`
7. **CSS-007:** Añadido `@keyframes fadeIn` — referenciado pero nunca definido

#### Deduplicación (P1) — 4 fix
8. **CSS-008:** Eliminada primera declaración duplicada de `.status-badge` (la tercera es canónica)
9. **CSS-009:** Eliminada primera declaración duplicada de `.product-card` / `.product-image` / `.product-details`
10. **CSS-010:** Consolidados `.business-type-selector` / `.creation-method-option`
11. **CSS-011:** Consolidados `.order-card` / `.order-card-header` / `.order-card-footer`

#### Nuevas Funciones — 5
12. **CSS-FEAT-1:** Skeleton Loading States — shimmer placeholders para productos, pedidos y estadísticas
13. **CSS-FEAT-2:** Animated Counter Stats — slide-up + fade al aparecer valores de estadísticas
14. **CSS-FEAT-3:** Badge Pulse Animation — pulsación animada en badge de pedidos cuando hay ítems
15. **CSS-FEAT-4:** Mobile Bottom Navigation — barra fija con 5 secciones principales (visible < 768px)
16. **CSS-FEAT-5:** Loading Screen Dark Mode — cambiado de `prefers-color-scheme` a `data-theme` para consistencia

#### Misc
17. **`dashboard.html`:** Añadido HTML para mobile bottom navigation bar
18. **`dashboard.js`:** Añadida función `navigateToSection()` + sincronización bidireccional entre sidebar y bottom nav
19. **`dashboard.js`:** Eliminada llamada muerta a `checkSubscriptionStatus()` — removida en cleanup PayPal pero la llamada sobrevivió
20. **`dashboard.js`:** Eliminada llamada muerta a `initializeFloatingCTA()` — removida en cleanup PayPal pero la llamada sobrevivió
21. **`dashboard.js`:** Reemplazada llamada muerta a `setupOrdersRealtimeListener()` con `renderOrders()` + `loadOrders()` fallback — listener consolidado en `setupRealTimeListeners()`

---

## Historial de Cambios (2026-04-10 — Auditoría 6 Pasadas + Telegram)

### Auditoría de 6 Pasadas — Remediación + Telegram Notifications

**Bugs Resueltos (12 confirmados):**

#### Críticos (P0)
1. **BUG-A:** Eliminada definición duplicada de `canCreateStore()` en `dashboard.js` — la versión canónica vive en `auth.js`
2. **BUG-B:** Simplificado `closeAllModals()` en `auth.js` — la versión con guard de AI modal es canónica en `dashboard.js`
3. **BUG-D:** Añadido guard de página al `onAuthStateChanged` en `auth.js` — no ejecuta lógica de redirect en páginas de dashboard
4. **BUG-E:** Eliminada asignación duplicada de `window.updateOrderStatus` en `dashboard.js`

#### Alta Prioridad (P1)
5. **BUG-F:** `closeAllModals()` ahora resetea `document.body.style.overflow` — previene scroll-lock persistente

#### Código Muerto Removido (~350 líneas)
6. Eliminada `checkPaymentAccess()` — lógica PayPal obsoleta
7. Eliminada `checkSubscriptionStatus()` — UI de suscripción PayPal
8. Eliminadas `showPaymentAccessModal()` + `initializePaymentAccessModalButtons()` — modal PayPal completo
9. Eliminadas `showFloatingUpgradeCTA()`, `trackUserActivity()`, `initializeFloatingCTA()` — sistema de upgrade CTA

#### Nueva Funcionalidad: Telegram Notifications
10. **Nuevo:** `api/telegram-notify.js` — endpoint serverless para notificaciones Telegram
11. **Nuevo:** Campos `telegramBotToken` y `telegramChatId` en configuración de tienda (`dashboard.html`)
12. **Nuevo:** Botón "Enviar Notificación de Prueba" en settings del dashboard
13. **Nuevo:** Integración fire-and-forget en `cart.js` al crear pedido

---

## Historial de Cambios (2026-04-10 — Hotfix)

### Fix: AI Wizard "Failed to fetch" CORS Error

**Problema:** `TypeError: Failed to fetch` al abrir el asistente AI Wizard. La llamada a `callWizardAPI()` fallaba silenciosamente.

**Causa raíz:** Las URLs de API usaban rutas absolutas cross-origin (`ministoreai.vercel.app`) cuando el usuario navegaba desde `www.minitiendai.com`, provocando bloqueo CORS ya que el middleware solo permitía un solo origen.

**Correcciones:**
1. **`js/ai-wizard-ui.js`:** `getWizardApiUrl()` ahora siempre retorna `/api/ai-wizard` (relativo, same-origin) en producción. Override via localStorage solo disponible en localhost.
2. **`js/ai-assistant.js`:** `getApiUrl()` ahora siempre retorna `/api/generate-store` (relativo) en producción. Eliminada URL hardcodeada a `ministoreai.vercel.app`.
3. **`api/lib/auth-middleware.js`:** `handleCors()` actualizado para soportar múltiples orígenes (custom domain, Vercel deploy, localhost) dinámicamente basado en `req.headers.origin`.

---

## Historial de Cambios (2026-04-10)

### Auditoría de 14 Pasadas — Remediación Completa Post-Migración de Módulos

**23 bugs resueltos** (8 críticos, 9 moderados, 6 baja prioridad):

#### Críticos (P0)
1. **BUG-001:** Eliminada definición duplicada de `contactOrderCustomer` — la segunda versión sin `encodeURIComponent` sobrescribía silenciosamente la primera, rompiendo enlaces WhatsApp con caracteres especiales (`dashboard.js`)
2. **BUG-002:** Eliminada clave duplicada `categoryId` en objeto de datos de producto (`dashboard.js`)
3. **BUG-003:** Eliminado listener duplicado `visibilitychange` que causaba dobles lecturas Firestore en cada cambio de pestaña (`dashboard.js`)
4. **BUG-004:** Consolidadas exportaciones `window.*` duplicadas — eliminado bloque fallback redundante de `showCreateOrderModal` (`dashboard.js`)
5. **BUG-005:** Eliminados log y comentario duplicados en función `logout()` (`dashboard.js`)
6. **BUG-006:** Eliminados `setupOrdersRealtimeListener()` y `cleanupOrdersListener()` redundantes — el listener en `setupRealTimeListeners()` es la versión canónica (`dashboard.js`)
7. **BUG-007:** Eliminada primera versión de `copyStoreUrl()` (usaba `document.execCommand('copy')` deprecado) — se mantiene la versión moderna con `navigator.clipboard` (`dashboard.js`)
8. **BUG-008:** `markTicketAsRead` ahora persiste `userRead: true` a Firestore en vez de solo memoria local. Reglas Firestore actualizadas para permitir a usuarios actualizar solo `userRead` en sus propios tickets (`dashboard.js`, `firestore.rules`)

#### Moderados (P1)
9. **BUG-009:** `toggleAllPageOrders` ahora actualiza correctamente el Set `selectedOrders` — antes solo cambiaba el estado visual de los checkboxes (`dashboard.js`)
10. **BUG-010:** Eliminado uso de `arguments.callee` (ilegal en strict mode) en `trackUserActivity` — `{ once: true }` ya maneja la limpieza (`dashboard.js`)
11. **BUG-011:** Eliminadas cargas manuales redundantes en `loadBusinessData()` — los listeners real-time ya manejan la carga inicial de datos (`dashboard.js`)
12. **BUG-012:** Eliminados renders prematuros de estados vacíos en `cleanupRealTimeListeners()` — eliminaba el flash visible al cambiar de negocio (`dashboard.js`)
13. **BUG-013:** Regex de `isValidImageUrl` actualizado para soportar URLs de Firebase Storage (que incluyen query params después de la extensión) y dominios de `firebasestorage.googleapis.com` (`dashboard.js`)
14. **BUG-014:** `verifyAllButtons` cambiado de fase de captura a burbujeo con guardia `data-fallback-added` — eliminaba la intercepción de clicks antes de handlers normales (`dashboard.js`)
15. **BUG-015:** Corregido escape doble de regex WhatsApp `\\\\D` → `\\D` en detalle de pedido (`dashboard.js`)
16. **BUG-017:** `exportOrdersToExcel` ahora recibe argumentos correctos `(orders, storeName)` en vez de ser llamada sin argumentos (`dashboard.js`)

#### Baja Prioridad (P2)
17. **BUG-018:** Eliminado `user-select: none` global en mobile — usuarios necesitan copiar direcciones y teléfonos (`store.js`)
18. **BUG-020:** Selector de modal PayPal cambiado de `document.querySelector('.modal.show').remove()` a búsqueda por ID con fallback — evita cerrar el modal incorrecto (`dashboard.js`)
19. **BUG-021:** Eliminado listener `beforeunload` vacío (código muerto) (`dashboard.js`)
20. **BUG-022:** Reemplazado `cloneNode(true) + replaceChild` con guardia `data-type-listener` en selector de tipo de negocio — preserva estado DOM entre aperturas de modal (`dashboard.js`)
21. **BUG-023:** Eliminadas llamadas redundantes `setTimeout(setupImportListeners)` — el handler `DOMContentLoaded` es suficiente (`import.js`)

#### Reglas Firestore
22. **support_messages:** Usuarios ahora pueden actualizar el campo `userRead` en sus propios tickets (restricción `affectedKeys().hasOnly(['userRead'])`)
23. **views counter:** Regla existente para incremento de vistas verificada y confirmada correcta

---

## Historial de Cambios (2026-04-09)

### Auditoría de 14 Pasadas — Remediación de Estabilidad Post-Migración

1. **BUG-1: Auth listener cleanup:** `onAuthStateChanged` ahora guarda `unsubscribe` y limpia listeners previos al re-inicializar (`dashboard.js`)
2. **BUG-2: Event listener idempotency:** `setupEventListeners()` ahora tiene guard booleano `eventListenersInitialized` — no se re-registran listeners en re-auth (`dashboard.js`)
3. **BUG-3: Global click handlers:** `document.addEventListener('click')` para sidebar/business-switcher ahora está protegido con `globalClickHandlersInitialized` y null-checks (`dashboard.js`)
4. **BUG-4: Import drag handler stacking:** Drag/drop handlers en `import.js` ahora usan `data-drag-listener` attribute guard — no más triple-registro desde `initializeImport()`
5. **BUG-5: Duplicate comment:** Removido comentario duplicado en `setupRealTimeListeners()` (`dashboard.js`)
6. **BUG-6: Orders listener race:** Error handler ahora hace `typeof` check + explicit `null` antes de reasignar el fallback listener (`dashboard.js`)
7. **BUG-7: Store.js triple-init:** `initializeStore()` ahora tiene guard `storeInitStarted` — previene ejecución simultánea de 3 mecanismos de detección Firebase (`store.js`)
8. **BUG-8: Form cloneNode eliminado:** Product y category forms usan `data-listener-added` en vez de `cloneNode(true)` que destruía estado de inputs (`dashboard.js`)
9. **BUG-10: Firebase settings:** Removido `merge: true` (propiedad inválida para Firestore settings) (`firebase.js`)
10. **BUG-11: Long-polling condicional:** `experimentalForceLongPolling` ahora es condicional a mobile — desktop usa WebSocket para mejor rendimiento (`firebase.js`)
11. **BUG-12: Duplicate generateOrderNumber:** `cart.js` ahora delega a `window.generateOrderNumber` de `orders.js` con fallback inline
12. **BUG-16: Notify email guard:** `notify.js` retorna 200/skipped cuando `ADMIN_EMAIL` no está configurado en vez de intentar enviar a `undefined`

---

## Historial de Cambios (2026-04-08)

### Transición a Plataforma 100% Gratuita + Mejoras AI

1. **PayPal ELIMINADO completamente:** Removidos `js/paypal.js` (1,103 líneas) y `api/paypal-webhook.js` (282 líneas)
2. **AI sin límites:** Eliminada la restricción de "1 prueba gratis" — uso ilimitado para todos
3. **DeepSeek como modelo primario:** Más económico y rápido, con Poe/Claude como fallback de calidad
4. **Nuevo endpoint `ai-products.js`:** Genera descripciones profesionales de productos con IA
5. **Nuevo endpoint `ai-seo.js`:** Genera metadatos SEO y copy de marketing con IA
6. **Rate limits actualizados:** `generate-store` aumentado de 5 a 15 req/min
7. **Chatbot actualizado:** Sistema prompt refleja plataforma 100% gratuita, menciona nuevas funciones AI
8. **Tracking de analytics:** `aiGenerationCount` reemplaza el sistema de bloqueo `aiFeaturePaid`
9. **Campos de usuario actualizados:** Removidos `hasDomainAccess`, `hasPaymentAccess`, `aiFeaturePaid`
10. **HTML limpiado:** Removidas secciones de dominio, precios PayPal, botones de pago, y messaging de "upgrade"

---

## Historial de Cambios (2026-04-07)

### Auditoría de 6 Pasadas — Remediación Completa de Seguridad

1. **Auth middleware centralizado:** `api/lib/auth-middleware.js` — verificación de token Firebase, rate limiting, CORS
2. **Endpoints AI protegidos:** Requieren token Firebase válido (`Authorization: Bearer <token>`)
3. **Rate limiting implementado:** Todos los endpoints API tienen límites por IP
4. **Admin emails removidos del cliente:** `isSuperAdmin` solo via Firestore
5. **Storage rules fortalecidas:** Propiedad de tienda verificada antes de subida
6. **Console.log reducido:** Solo en desarrollo (localhost)
7. **Frontend actualizado:** Envía `Authorization: Bearer` header en llamadas API

---

## Historial de Cambios (2026-04-03)

### Auditoría de 16 Pasadas — Remediación de Seguridad
1. **PayPal secret eliminado del cliente**
2. **CORS restringido en TODOS los endpoints**
3. **Validación de entrada en endpoints AI**
4. **CSS faltante creado:** `css/dashboard-premium.css`
5. **Firebase SDK alineado:** 9.6.0 en todas las páginas
6. **Métodos HTTP restringidos:** Solo `POST, OPTIONS`
