# MiniTiendAI — Guía de Despliegue

## Requisitos Previos

1. Cuenta de GitHub con acceso al repositorio
2. Cuenta de Vercel conectada al repositorio
3. Proyecto Firebase configurado (Firestore, Auth, Storage)
4. Credenciales de APIs de IA (Cerebras, DeepSeek)

---

## Variables de Entorno en Vercel

> **Compatibilidad Firebase Admin 14:** `npm install` aplica un parche acotado a
> `jwks-rsa` para cargar `jose` v6 mediante `import()` dentro de las funciones de
> Vercel. El mismo script reemplaza los tres usos heredados de `url.parse()` en
> el transporte transitivo de Firebase por `URL`. Falla de forma segura si cambia la estructura del paquete;
> no debe retirarse sin verificar `/api/health` y autenticación en Preview.

Configurar en **Vercel → Settings → Environment Variables**:

### Obligatorias
```
FIREBASE_SERVICE_ACCOUNT={"type":"service_account",...}
DEEPSEEK_API_KEY=tu_api_key
CEREBRAS_API_KEY=tu_api_key
GLM_API_KEY=tu_api_key
ADMIN_EMAIL=tu_email@dominio.com
```

Se requiere al menos una de las claves AI; configurar varias habilita la cascada completa: Cerebras como primera opción, GLM `glm-4.5-flash` (nivel gratuito) como respaldo intermedio y DeepSeek como último respaldo. Los modelos son fijos para todas las funciones: `gpt-oss-120b`, `glm-4.5-flash` y `deepseek-flash`. Las variables antiguas de selección de modelo se ignoran.

### Recomendadas
```
RESEND_API_KEY=tu_resend_key
ALLOWED_ORIGIN=https://www.minitiendai.com
```

### Opcionales
```
AI_PROVIDER_PRIORITY=cerebras,glm,deepseek
TELEGRAM_BOT_TOKEN=tu_telegram_bot_token
TELEGRAM_CHAT_ID=tu_telegram_chat_id
```

> 📢 **Telegram (2026-04-10):** `TELEGRAM_BOT_TOKEN` y `TELEGRAM_CHAT_ID` son opcionales a nivel global. Cada tienda puede configurar su propio bot desde Dashboard → Configuración → Notificaciones por Telegram.

> 🔴 **CRÍTICO:** Los endpoints AI (`ai-wizard.js`, `generate-store.js`, `ai-products.js`, `ai-seo.js`) requieren un token Firebase válido (`Authorization: Bearer <token>`). El frontend envía este token automáticamente.

> ⚠️ **Rate Limiting:** Todos los endpoints API tienen límites de velocidad por IP. Si ves errores 429, espera y reintenta.

> ✅ **PayPal REMOVIDO (2026-04-08):** Las variables `PAYPAL_CLIENT_ID`, `PAYPAL_SECRET` y `PAYPAL_WEBHOOK_ID` ya NO son necesarias y pueden ser eliminadas de Vercel.

> ⚠️ **Admin Email:** `ADMIN_EMAIL` es **obligatorio**. No hay fallback a email hardcoded.

---

## Proceso de Despliegue

### 1. Push a GitHub
```bash
git add .
git commit -m "descripción del cambio"
git push origin main
```

### 2. Configurar Root Directory en Vercel
**CRÍTICO:** En Vercel → Settings → General → Root Directory, configurar:
```
ministoreai
```
> Sin esto, Vercel no reconoce el directorio `api/` como funciones serverless y todas las APIs fallarán con HTTP 500.

### 3. Despliegue Automático
Vercel detecta el push y despliega automáticamente.

### 3. Desplegar Reglas de Firebase
Después de cambios en `firestore.rules` o `storage.rules`:
```bash
firebase deploy --only firestore:rules
firebase deploy --only storage
```

---

## Verificación Post-Despliegue

### Auth & Rate Limiting
- ✅ Llamar `/api/ai-wizard` SIN token → retorna 401
- ✅ Llamar `/api/generate-store` SIN token → retorna 401
- ✅ Llamar `/api/ai-products` SIN token → retorna 401
- ✅ Llamar `/api/ai-seo` SIN token → retorna 401
- ✅ Llamar cualquier endpoint > límite de velocidad → retorna 429
- ✅ Llamar `/api/chatbot` SIN token → funciona (no requiere auth)
- ✅ Firebase Console → Authentication → Settings → User actions → Password policy = **Enforced** (mínimo 8 caracteres). El único refuerzo dentro del repo es client-side (`js/auth.js:1076`, `password.length < 8`), así que la política del servidor debe reforzarse manualmente en la consola.

### AI Features (100% Gratis)
- ✅ Crear tienda con StoreCraft AI → funciona sin límite de usos
- ✅ Generar descripción de producto con AI → retorna JSON con descripción y keywords
- ✅ Generar SEO con AI → retorna meta título, descripción y keywords
- ✅ Usar AI múltiples veces → NO aparece "prueba gratuita usada"

### Firestore Rules
- ✅ Un usuario logueado PUEDE crear/editar/eliminar su propia tienda
- ✅ Un usuario logueado NO PUEDE modificar la tienda de otro usuario
- ✅ Usuarios públicos PUEDEN ver tiendas sin autenticarse

### CORS
- ✅ Todos los endpoints usan middleware CORS dinámico con whitelist de orígenes
- ✅ AI endpoints accesibles desde `minitiendai.com`, `ministoreai.vercel.app` y localhost
- ✅ AI endpoints NO son accesibles desde dominios externos no autorizados

### Telegram Notifications
- ✅ Configurar bot token y chat ID en Dashboard → Configuración → clic "Enviar Notificación de Prueba" → llega mensaje a Telegram
- ✅ Crear pedido desde storefront → notificación automática llega a Telegram del dueño
- ✅ Si Telegram no está configurado, pedidos se crean normalmente sin notificación

---

## Troubleshooting

| Problema | Solución |
|----------|----------|
| AI endpoints retornan 401 | Verificar que el frontend envíe `Authorization: Bearer <token>` |
| API retorna 429 "Too many requests" | Esperar y reintentar. Límites: generate 15/min, wizard 10/min, products 30/min, seo 20/min, chatbot 20/min |
| Usuarios no pueden guardar tiendas | Desplegar `firestore.rules` con `firebase deploy --only firestore:rules` |
| Imágenes no se suben | Verificar que el archivo sea imagen <5MB y el usuario sea dueño de la tienda |
| Emails no se envían | Configurar `RESEND_API_KEY` y `ADMIN_EMAIL` en Vercel |
| CORS error en endpoints | Middleware soporta múltiples orígenes automáticamente. `ALLOWED_ORIGIN` es opcional (default: `minitiendai.com`). Si es "Failed to fetch", verificar que las URLs API usen rutas relativas (`/api/...`) |
| AI retorna 400 "too long" | Reducir la longitud del mensaje (máx 2000 chars chatbot, 5000 chars generate/wizard) |
| Admin dashboard estilos rotos | Verificar que `css/dashboard-premium.css` exista |
| Nuevo usuario no es admin | Ejecuta `npm run admin:claims:dry-run` y luego el migrador con `--apply`; el claim `admin: true` es la autoridad. |
| Notify retorna `"status": "skipped"` | Configurar `ADMIN_EMAIL` en Vercel. Sin esta variable, las notificaciones de email no se envían (2026-04-09) |
| Real-time updates lentos en desktop | Verificar que `firebase.js` use long-polling condicional (solo mobile). Desktop debe usar WebSocket (2026-04-09) |
| Telegram no envía notificaciones | Verificar bot token y chat ID en Dashboard → Configuración. Usar botón "Enviar Notificación de Prueba". Verificar que el bot tenga acceso al chat/grupo (2026-04-10) |
| AI Wizard retorna HTTP 500 | Verificar: 1) Root Directory = `ministoreai` en Vercel Settings. 2) `package.json` existe con `firebase-admin`. 3) `FIREBASE_SERVICE_ACCOUNT` está configurado en Vercel env vars. 4) `CEREBRAS_API_KEY`, `GLM_API_KEY` o `DEEPSEEK_API_KEY` están configurados |
| Nuevo usuario no puede crear negocio | BUG-023 resuelto en 2026-04-20. Causa: `.update()` fallaba en user doc inexistente por race condition en Google Sign-In redirect. Fix: `.set({merge: true})` + creación de user doc en dashboard init |

> ℹ️ **Firestore Transport (2026-04-09):** `experimentalForceLongPolling` ahora es condicional — activado solo en dispositivos móviles. En desktop se usa WebSocket/fetch streams para mejor rendimiento. Si experimentas problemas de conectividad en redes corporativas con firewalls restrictivos, puedes forzar long-polling modificando `firebase.js`.

> ✅ **Auditoría 14 Pasadas (2026-04-10):** 23 bugs resueltos post-migración de módulos. Cambios en `firestore.rules` requieren redespliegue de reglas: `firebase deploy --only firestore:rules`. Los cambios incluyen permiso para usuarios de actualizar `userRead` en sus tickets de soporte.

> 🔧 **Hotfix CORS (2026-04-10):** Resuelto `TypeError: Failed to fetch` en AI Wizard. Las URLs de API cambiadas de absolutas (`ministoreai.vercel.app`) a relativas (`/api/...`) para evitar cross-origin. CORS middleware actualizado a whitelist dinámica multi-origen.

> 🎨 **CSS Deep Audit (2026-04-10):** 17 bugs de CSS corregidos, incluyendo 7 P0 (variable `--primary-color-light` faltante, estilos base `.settings-form`/`.pagination`/`.dark-mode-toggle` ausentes). 5 nuevas funciones: skeleton loaders, counter animations, badge pulse, mobile bottom nav, loading screen dark mode fix. Verificar hover states de tarjetas post-deploy.

> 🔧 **AI Wizard 500 Fix (2026-04-11):** Creados `package.json` y `vercel.json` faltantes. Root Directory de Vercel debe configurarse a `ministoreai`. Modelo default actualizado a `GPT-4o-Mini`. Frontend ahora muestra mensajes de error reales del servidor en vez de genérico "error de conexión". Fix: Business Switcher dropdown no abría — doble handler `onclick` + `addEventListener` se cancelaban mutuamente.

> 🔍 **Dashboard Audit (2026-04-11):** Auditoría completa de 11 archivos del dashboard. 6 bugs resueltos: 3 P0 (PayPal muerto en modal de dominio, chatbot mostraba precios de planes pagos obsoletos, tutorial decía "requiere upgrade" para IA), 3 P1 (modal HTML inexistente, comentario duplicado, sincronización redundante de nav móvil). 17 componentes verificados correctos. Free model compliance restaurada al 100%.

> 🔴 **Business Creation Fix (2026-04-20):** BUG-023 (crítico) — nuevos usuarios no podían crear negocios. Race condition en Google Sign-In dejaba user doc inexistente, causando crash en `.update()`. Fix: dashboard init crea user doc si falta + todas las llamadas cambiadas a `.set({merge: true})`. También resueltos: BUG-024 (null checks en guidance steps), BUG-025 (closeAllModals guard de AI modal), BUG-026 (createDefaultStore set+merge).

> 🌙 **Store Dark Mode + Knowledge Base (2026-04-21):** Tiendas de usuarios ahora soportan dark/light mode con toggle flotante. Nuevo Centro de Ayuda bilingüe (ES/EN) en `/kb.html` con 8 categorías y 22 FAQs. Tutorial del dashboard siempre accesible — botón "Repetir Tutorial" añadido, stores nuevos ignoran flag de descarte. **Nuevos archivos:** `kb.html`, `css/kb.css`. **Archivos modificados:** `store.html`, `css/store.css`, `dashboard.html`, `js/dashboard.js`.
