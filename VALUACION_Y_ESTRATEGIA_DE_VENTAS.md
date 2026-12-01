# MiniTiendAI — Valuación y Estrategia de Ventas

## Resumen de la Plataforma

MiniTiendAI es una plataforma **freemium** impulsada por inteligencia artificial que permite a usuarios crear tiendas en línea y menús digitales. Incluye generación con IA (con límites de uso reales por endpoint), integración con WhatsApp, y gestión de pedidos en tiempo real. **El plan gratuito no tiene mensualidad; los pagos integrados con tarjeta son opcionales con una comisión del 1% del monto capturado; y existe un plan Premium anual opcional de $999 MXN por negocio que solo añade funciones.**

---

## Modelo de Negocio: Gratuito + 1% opcional en pagos con tarjeta + Premium anual opcional

### Filosofía
MiniTiendAI adopta un modelo freemium para maximizar adopción en el mercado latinoamericano de e-commerce para PyMEs. La monetización actual tiene dos vías: una comisión de plataforma del 1% sobre pagos integrados con tarjeta (verificados por webhook, Stripe Connect), hoy en piloto acotado por tienda, y el plan **Premium anual ($999 MXN/año por negocio)**, un pago único vía Stripe que añade capacidades sin quitar nada del plan gratuito (sin renovación automática; ledger inmutable en `premium_ledger`).

### Todo Incluido — Sin Costo
| Función | Estado | Descripción |
|------|--------|-------------|
| Plataforma completa | ✅ GRATIS | Creación de tiendas, hasta 2 negocios activos (2 tiendas, 2 menús o 1+1) |
| StoreCraft AI | ✅ GRATIS | Generación de tiendas con IA dentro de los límites por endpoint (ver tabla canónica abajo) |
| AI Product Descriptions | ✅ GRATIS | Generación de descripciones de productos con IA (límites por endpoint) |
| AI SEO Optimizer | ✅ GRATIS | Optimización SEO automática con IA (límites por endpoint) |
| AI Chatbot | ✅ GRATIS | Asistente virtual inteligente (límites por endpoint) |
| WhatsApp Integration | ✅ GRATIS | Pedidos directos por WhatsApp (80% de los pedidos reales) |
| Carrito de compras | ✅ GRATIS | Carrito inteligente con resumen |
| 10+ Temas | ✅ GRATIS | Personalización completa de diseño |
| Importación CSV/Excel | ✅ GRATIS | Importación masiva de productos |
| Enlaces de pago manuales | ✅ GRATIS | Enlaces de pago de cualquier proveedor, sin comisión de MiniTiendAI |
| Pagos integrados con tarjeta | 1% opcional | Comisión del 1% del monto capturado + tarifas del proveedor (piloto) |
| 🔔 Notificaciones Telegram | ✅ GRATIS | Alertas instantáneas de nuevos pedidos |
| 🌙 Dark Mode en Tiendas | ✅ GRATIS | Modo oscuro/claro en tiendas de usuarios |
| 📚 Centro de Ayuda Trilingüe | ✅ GRATIS | Knowledge Base completo ES/EN/PT |
| 👑 Premium anual | $999 MXN/año opcional | Solo añade: sin branding en el pie, 5× cuotas diarias de IA, dominio propio, traducción es/en/pt, resumen semanal, push instantáneo de pedidos, exportación semanal, respuestas IA a reseñas y agente de ventas en Telegram/WhatsApp (pago único vía Stripe, sin renovación automática) |

---

## Propuesta de Valor

1. **IA gratuita con límites claros** — Genera tiendas, descripciones y SEO con IA dentro de límites por endpoint que fallan cerrado (nunca se promociona como ilimitada)
2. **Creación en 60 segundos** — AI genera la tienda completa incluyendo categorías y productos
3. **WhatsApp Integration** — Pedidos directos por WhatsApp (sin costo adicional)
4. **Trilingüe** — Soporte completo en español, inglés y portugués
5. **Cero código** — No se requiere conocimiento técnico
6. **Multi-negocio** — Hasta 2 negocios activos por usuario (2 tiendas, 2 menús o 1+1)
7. **6 Funciones AI** — StoreCraft AI, Product Descriptions, SEO Optimizer, Wizard, Chatbot, Auto-categorización
8. **Notificaciones Telegram** — Alertas instantáneas de pedidos, gratis, sin apps extra
9. **Dark Mode en Tiendas** — Las tiendas de clientes soportan modo oscuro/claro con toggle dedicado
10. **Centro de Ayuda Trilingüe** — Knowledge Base standalone con búsqueda, acordeones y dark mode

---

## Funciones de IA (Motor de la Plataforma)

Esta tabla es la declaración **canónica** de los límites de IA (fail-closed,
por endpoint y por usuario; `api/lib/*` los aplica). Ningún material de
venta o marketing puede describir la IA como ilimitada.

| Función AI | Descripción | Cascade de modelos | Límite |
|---|---|---|---|
| **StoreCraft AI** | Genera tiendas completas desde una descripción | Cerebras → GLM → DeepSeek Flash | 15 req/min |
| **AI Wizard** | Asistente conversacional para creación guiada | Cerebras → GLM → DeepSeek Flash | 10 req/min |
| **AI Product Descriptions** | Genera/mejora descripciones de productos | Cerebras → GLM → DeepSeek Flash | 30 req/min |
| **AI SEO Optimizer** | Meta tags, keywords, bios, slogans | Cerebras → GLM → DeepSeek Flash | 20 req/min |
| **AI Chatbot** | Asistente virtual para usuarios y visitantes | Cerebras → GLM → DeepSeek Flash | 20 req/min |

---

## Métricas Clave (verificadas 2026-11-16)

Fuente: lectura directa de Firestore en producción + GA4/GSC. Este es el
funnel real verificado; los conteos anteriores de este documento eran
estimaciones.

- **Cuentas creadas:** 463 · **Tiendas:** 280 · **Publicadas:** 70 · **Con ≥1 pedido:** 26
- **Pedidos totales:** 60 (11 completados, 29 pendientes) · **GMV completado:** $10,436 MXN
- **Canales:** WhatsApp = 80% de pedidos · **$0 procesados vía pasarela** (Stripe en piloto)
- **GA4 (28d):** 1,200 usuarios activos · first_visit ≈1,000 · store_created 15 → store_published 8 → order_created 6
- **Conversión visitante→creador:** ≈4% (meta del roadmap: 8%)
- **GSC (3m):** 440 clics · 10,295 impresiones · CTR 4.3% · posición media 5.8
- **Mediana de vistas por tienda: 0** — el cuello de botella #1 es tráfico de compradores, no creación

Métricas operativas: stores/orders en Firestore; usuarios en Firebase Auth;
generaciones IA por usuario; `notification_failures` para salud de canales.

---

## Seguridad y Estabilidad (acumulada hasta 2026-04-10)

1. ✅ Reglas de Firestore endurecidas — datos de usuarios aislados
2. ✅ Protección XSS en panel de administración
3. ✅ CORS dinámico con whitelist multi-origen en todos los endpoints (custom domain, Vercel, localhost)
4. ✅ Límites de subida de archivos (5MB, solo imágenes, verificación de propiedad)
5. ✅ **Auth token obligatorio** en endpoints AI (Firebase Admin verification)
6. ✅ **Rate limiting por IP** en todos los endpoints API
7. ✅ **Admin emails removidos** del código cliente — determinación server-side only
8. ✅ **Console.log reducido** en producción
9. ✅ **PayPal ELIMINADO** — no hay procesamiento de pagos ni webhooks
10. ✅ **Event listener lifecycle** — guards de idempotencia previenen memory leaks (2026-04-09)
11. ✅ **Firebase transport optimizado** — WebSocket en desktop, long-polling solo en mobile (2026-04-09)
12. ✅ **Form handlers estandarizados** — `data-listener-added` reemplaza `cloneNode` (2026-04-09)
13. ✅ **API hardening** — `notify.js` hace early-return cuando `ADMIN_EMAIL` no está configurado (2026-04-09)
14. ✅ **23 bugs resueltos** — Auditoría de 14 pasadas post-migración de módulos (2026-04-10)
15. ✅ **Firestore listeners consolidados** — eliminados listeners duplicados que causaban dobles lecturas (2026-04-10)
16. ✅ **WhatsApp deep-links corregidos** — `encodeURIComponent` aplicado correctamente (2026-04-10)
17. ✅ **Support tickets persistentes** — estado de lectura sobrevive recargas de página (2026-04-10)
18. ✅ **Código muerto PayPal removido** — ~350 líneas de modal/suscripción/CTA eliminadas (2026-04-10)
19. ✅ **Duplicados de funciones eliminados** — `canCreateStore`, `closeAllModals`, `updateOrderStatus` consolidados (2026-04-10)
20. ✅ **Telegram Notifications** — alertas de pedidos en tiempo real via Telegram Bot API, $0 costo (2026-04-10)
21. ✅ **CSS Deep Audit** — 17 bugs corregidos (7 P0), eliminada deduplicación de ~150 líneas, 5 nuevas funciones de UX (skeleton loaders, counter animations, badge pulse, mobile bottom nav, dark mode consistency) (2026-04-10)
22. ✅ **AI Wizard 500 Fix + Business Switcher** — Creados `package.json` + `vercel.json`, modelo default actualizado a `GPT-4o-Mini`, frontend muestra errores reales del servidor, conversation history leak corregido, business switcher dropdown reparado (doble handler eliminado) (2026-04-11)
23. ✅ **Dashboard Comprehensive Audit** — 11 archivos auditados, 17 componentes verificados, 6 bugs resueltos (PayPal muerto en modal de dominio, chatbot con precios obsoletos, tutorial contradecía modelo gratuito, modal HTML inexistente, comentario duplicado, sincronización redundante). Free model compliance restaurada al 100% (2026-04-11)
24. ✅ **Business Creation Fix** — BUG-023 (crítico): nuevos usuarios no podían crear negocios por race condition en Google Sign-In que dejaba user doc inexistente. Fix: `.set({merge: true})` en 5 ubicaciones + creación defensiva de user doc en dashboard init. También: BUG-024 (null checks guidance steps), BUG-025 (closeAllModals AI guard), BUG-026 (createDefaultStore set+merge) (2026-04-20)
25. ✅ **Store Dark Mode** — Tiendas de usuarios soportan dark/light mode con toggle flotante, CSS variables, respeta `prefers-color-scheme` del sistema (2026-04-21)
26. ✅ **Bilingual Knowledge Base** — Centro de Ayuda standalone (`/kb.html`) con 8 categorías, 22 FAQs, búsqueda, acordeones, dark mode, switcher ES/EN (2026-04-21)
27. ✅ **Tutorial Always Accessible** — Tutorial del dashboard siempre accesible via botón sidebar. Stores nuevos ignoran flag de descarte. Botón "Repetir Tutorial" añadido (2026-04-21)

---

## Estrategia de Crecimiento

### Fase 1: Adopción Masiva (Actual — en ejecución)
- Plataforma gratuita con límites de IA transparentes
- WhatsApp como canal principal de ventas
- Prioridad por datos (funnel verificado 2026-11-16): el cuello de botella
  #1 es el **tráfico de compradores** a las tiendas publicadas (mediana de
  vistas = 0), seguido de la conversión visitante→creador (4%, meta 8%).
  El roadmap prioriza: share pack/QR/OG cards por tienda, directorio
  público, arranque 1-clic desde contenido y loop de pedidos pendientes.

### Fase 2: Monetización Directa (Premium anual — EJECUTADA 2026-11)
- **Plan Premium anual ($999 MXN/año por negocio): EJECUTADO** — checkout
  Stripe separado del flujo de pagos de tiendas (`api/premium/checkout`),
  webhook firmado con transición atómica e idempotente (`api/premium/webhook`),
  ledger inmutable y gating fail-closed en todos los endpoints premium.
- Configuración profesional por expertos (servicio premium): **NO EJECUTADA**
- Integraciones empresariales: **NO EJECUTADA**
- El servicio de expertos y las integraciones empresariales no están
  implementados ni vendidos a la fecha.

### Fase 3: Marketplace (Largo plazo — NO EJECUTADA)
- Marketplace de plantillas premium
- API de integración para desarrolladores
- White-label para agencias
- Ninguna de estas iniciativas está implementada a la fecha.
