# MiniTiendAI — Tiendas online y menús digitales con IA

> ⚠️ **Copia demo pública** del proyecto privado original (`jgazcagtz/ministoreai`). Las credenciales son placeholders — configura tu propia clave Firebase (`globalThis.FIREBASE_WEB_API_KEY`) para ejecutarlo.

Plataforma gratuita para crear tiendas online y menús digitales con IA.
HTML/JS estático + Firebase (Firestore/Auth/Storage) + Vercel serverless —
sin framework. Todo el copy de producto existe en es/en/pt.

## Modelo actual (2026-11)

- **Gratis**: hasta dos negocios activos por cuenta (dos tiendas, dos menús
  digitales o uno de cada uno). Sin mensualidad de plataforma.
- **Pedidos por WhatsApp**: el canal principal — el 80% de los pedidos reales
  de producción llegan así. Enlaces de pago manuales también son gratis.
- **Pagos integrados opcionales con tarjeta**: comisión de plataforma del 1%
  del total capturado (más tarifas del proveedor), sobre Stripe Connect con
  verificación por webhook. Hoy en piloto acotado por tienda
  (`PAYMENT_PILOT_STORE_IDS`); los flags de checkout (`PAYMENT_*_ENABLED`)
  permanecen `false` hasta aprobación explícita.
- **Premium opcional ($999 MXN/año por negocio)**: solo añade, nunca quita —
  tienda sin branding en el pie, 5× cuotas diarias de IA, dominio propio,
  traducción es/en/pt, resumen semanal, push instantáneo de pedidos,
  exportación semanal, respuestas IA a reseñas, campañas por email a
  compradores con opt-in explícito (`api/marketing-campaign.js`, baja en un
  clic con HMAC, máximo 1 por semana por tienda), analítica avanzada
  (`api/stores/insights.js`), soporte prioritario por Telegram y agente de
  ventas en Telegram y WhatsApp. Pago anual único vía Stripe (`api/premium/*`,
  webhook `/api/premium/webhook`, ledger inmutable `premium_ledger`), IVA
  incluido; sin renovación automática.
- **Dominio propio**: función de Premium; se compra directamente con el
  registrador del merchant y se conecta desde el panel.
- La IA tiene límites de uso reales (5–30 req/min por endpoint, fail-closed):
  nunca se promociona como "ilimitada".

## Funcionalidad

### StoreCraft AI
- Creación completa de tienda desde una descripción (chips de ejemplo por
  industria: abarrotes, moda, restaurante, belleza; wizard conversacional en
  4 pasos con chips de industria en el paso 1).
- Router de proveedores IA: Cerebras `gpt-oss-120b` → GLM `glm-4.5-flash`
  (tier gratis) → DeepSeek `deepseek-flash`, vía Vercel Functions. Modelos
  fijos por feature; las variables legacy de override se ignoran.
- Revisión de hechos asistida por IA con gate de confirmación antes de
  publicar (`aiReview`).

### Comercio
- Carrito con checkout y contabilidad de inventario transaccional
  (`/api/orders/mutate`, journal idempotente por `operationKey`).
- Estados canónicos de pedido/pago (`js/state-machines.js` es la única
  fuente de status strings).
- Tarjeta de compra siempre visible en móvil (CTA de pedido sticky), pedidos
  por WhatsApp y seguimiento de pedido para compradores.
- Dashboard: tarjeta "Pedidos por atender" con deep-link WhatsApp/correo al
  cliente, badge de pendientes en sidebar y nav móvil, reportes por periodo
  con zona horaria, y `paidRevenue` que solo existe cuando hay ledgers
  verificados por webhook.

### Crecimiento y medición
- OG/social cards por tienda (logo → primer producto → fallback) — el enlace
  de la tienda compartido por WhatsApp muestra tarjeta rica.
- Share pack al publicar: QR + imagen 1080×1080 descargable con el nombre y
  CTA de pedido, texto de WhatsApp listo, copiar enlace.
- Directorio público `/tiendas` con sección "Tiendas nuevas" (noindex bajo
  umbral de contenido).
- Eventos GA4 con allowlist estricto (`js/gtag-init.js`), consentimiento
  regional, y `purchase` **server-side** solo desde captura verificada por
  webhook (Measurement Protocol, `GA4_MP_API_SECRET`).

## Stack técnico

- **Frontend**: HTML5 + CSS3 + JS (ES6+), sin framework ni build de app.
- **Datos/Auth**: Firebase Firestore, Firebase Auth, Firebase Storage.
- **Hosting/Backend**: Vercel (serverless functions en `api/`, middleware
  edge para SSR de tienda y landing multi-idioma).
- **Correo**: SMTP Hostinger (`hola@minitiendai.com`), Resend opcional.
- **Crons** (`vercel.json`): reconciliación de pagos cada 5 min; engagement
  diario 14:00 UTC (nudges de publicación, share, pedidos pendientes >24h y
  digest operacional a `ADMIN_EMAIL`).

## Setup (Vercel)

1. **Firebase**: crea el proyecto, habilita Firestore/Auth/Storage y copia
   `firebase-server-account.json` (o `FIREBASE_SERVICE_ACCOUNT`) + config web
   en `js/firebase-config.js`.
2. **Vercel**: importa el repo; las functions se detectan solas (`api/`).
   Despliega assets/servidor ANTES de ajustar Firestore rules.
3. **Variables de entorno** (ver `.env.example`): al menos un proveedor IA
   (`CEREBRAS_API_KEY`, `GLM_API_KEY` o `DEEPSEEK_API_KEY`), secretos
   Firebase, `CRON_SECRET`, `ADMIN_EMAIL`; opcionales `SMTP_*`/`RESEND_API_KEY`,
   `GA4_MP_API_SECRET`, credenciales de pagos y `PUBLIC_SITE_ORIGIN`.
4. **Crons**: `vercel.json` ya declara `/api/payments/reconcile` (*/5) y
   `/api/crons/engagement` (0 14 * * *). Verifica que el plan los soporta.
5. **Verificación de deploy**: por content markers, NUNCA comparando
   buildIds (se generan con timestamp).

## Pruebas y calidad

- `npm run verify` — unit + lint + build + e2e.
- `npm run test:rules` / `npm run test:storage-rules` — Firestore/Storage
  rules contra emuladores.
- QA con cuentas `.test` únicamente (firebreak activo: falla cerrado).

## Soporte

- **Web**: https://minitiendai.com
- **Correo**: hola@minitiendai.com

---

**MiniTiendAI™** — La forma más fácil de crear tu tienda en línea.
