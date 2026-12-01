# MiniTiendAI — Arquitectura UX/UI incremental

## Principios

1. Mantener HTML/CSS/JavaScript y el comportamiento productivo existente.
2. Endurecer primero la verdad transaccional y la accesibilidad.
3. Introducir fuentes autoritativas detrás de adapters, sin romper globals, IDs, rutas o datos persistidos.
4. Separar el modo de interfaz (`data-theme`) del tema visual de tienda (`data-store-theme`).
5. Distinguir siempre código presente, pruebas automatizadas, ejercicio local en Chrome y prueba publicada.

## Superficies y responsabilidades

| Superficie | Entrada | Responsabilidad principal | Dependencias |
|---|---|---|---|
| Landing | `/`, `/index.html`, `/en/` | Adquisición, demos, auth y StoreCraft | i18n, auth, modal helpers, Firebase compat |
| Dashboard merchant | `/dashboard.html` | Negocios, catálogo, pedidos, configuración, publicación y crecimiento | Firebase Auth/Firestore/Storage, módulos dashboard |
| Storefront | `/store.html?...` | Catálogo público, carrito, checkout, reseñas, QR y chatbot | Store API/fixtures, `/api/create-order`, proveedores externos |
| Admin | `/admin-dashboard.html` | Operación administrativa protegida | Claim admin y reglas/backend |
| Galería | `/design-system.html` | Fixtures versionados de tokens, paletas y componentes | `StoreDesign`, modal helpers y CSS compartido |
| Build | `scripts/build.mjs` | Parciales, generación de temas, CSS por superficie, scripts agrupados y manifest | esbuild, lightningcss, registro `StoreDesign` |

## Flujo transaccional del checkout

```text
Formulario localizado
  -> validación propia y resumen de errores
  -> resolver capacidad del método elegido
  -> POST /api/create-order
  -> exigir ok + orderNumber de servidor
  -> mostrar pedido pendiente y CTA de handoff
  -> activación explícita del usuario
  -> abrir PayPal / Mercado Pago / WhatsApp
```

Reglas de invariantes:

- un error HTTP, offline, respuesta inválida o número faltante no abre proveedor, no limpia carrito y no muestra éxito;
- el número rastreable sólo proviene del servidor;
- abrir un proveedor no equivale a pago confirmado;
- un popup bloqueado conserva pedido pendiente y carrito;
- “Continuar sin registro” sólo se ofrece para WhatsApp después de fallar el registro y omite número/afirmaciones de éxito;
- `js/store-capabilities.js` es la fuente común para checkout y readiness de publicación.

### Contrato interno

`js/cart-checkout.js` documenta el resultado de pedido mediante JSDoc y expone un API focal en `window.MiniTiendAICheckout` para compatibilidad y pruebas. El endpoint HTTP no cambia.

## Resolver de capacidades

`window.MiniTiendAIStoreCapabilities` normaliza:

- teléfonos de 10 a 15 dígitos para WhatsApp;
- URLs HTTPS y hosts permitidos de PayPal;
- URLs HTTPS y hosts permitidos de Mercado Pago/Mercado Libre;
- aliases históricos de campos y métodos, incluido `mercadolibre` → `mercadopago`.

Correo y redes sociales siguen siendo datos de contacto; no cuentan como canal operativo de pedido.

## Ciclo de vida de diálogos

`js/modal-helpers.js` mantiene:

- stack de modales;
- locks de scroll por propietario;
- fondo `inert` restaurable;
- foco inicial y restauración al disparador;
- trampa de Tab y cierre con Escape;
- nombres accesibles y upgrades de cierres legacy a botones reales;
- adopción de diálogos legacy/dinámicos mediante `MutationObserver`;
- namespace `window.ModalHelpers` y adapters históricos (`openModal`, `closeModal`, `switchModal`, etc.).

El adaptador local del dashboard delega al helper y conserva únicamente el reset específico de formularios/estado de edición.

## Estado y navegación del dashboard

El dashboard mantiene sus arrays/globals existentes y añade capas derivadas:

- una máquina simple de etapa visual: `no-store`, `empty-draft`, `ready-draft`, `published`;
- navegación SPA con hash y `aria-current`;
- selector de negocio con navegación ArrowUp/ArrowDown/Home/End;
- promociones reubicadas al destino `growth-promotions`;
- catálogo paginado sobre el array realtime ya existente, sin cambiar Firestore;
- settings reagrupados en paneles creados alrededor de los nodos/IDs existentes;
- baseline serializado del formulario para mostrar la barra sticky sólo si hay cambios.

El panel móvil “Más” es un diálogo standalone administrado por el mismo helper de foco. Tiene altura máxima `80dvh`, scroll interno y restaura foco al botón “Más”.

## Temas y sistema de diseño

### Fuente autoritativa

`js/store-design-registry.js` define:

- 11 paletas;
- ocho presets;
- cuatro familias de layout;
- aliases históricos;
- normalización de `theme`, `designPreset`, `designSettings` y versión.

`scripts/lib/render-store-theme-css.mjs` genera la copia de producción de `css/themes.css`. Emite selectores `.theme-*`, `:root[data-store-theme="*"]` y aliases legacy.

### Separación de atributos

- `data-theme="light|dark"`: modo de interfaz y superficies.
- `data-store-theme="red|modern|..."`: paleta visual de la tienda.

`js/theme-prepaint.js` aplica el modo antes de pintar usando preferencia persistida o `prefers-color-scheme`, reduciendo FOUC.

## Build incremental

`scripts/build.mjs` realiza, en orden:

1. importa `StoreDesign` y genera el CSS de temas;
2. copia assets, CSS y JS de compatibilidad;
3. expande comentarios `@include` con validación de ruta y profundidad;
4. combina/minifica CSS local por página;
5. combina runs consecutivos de scripts clásicos locales conservando orden sync/defer;
6. minifica copias JS individuales para rutas que aún las necesiten;
7. genera un service worker versionado y `build-manifest.json`.

`dashboard.html` usa dos includes activos para los diálogos de importación y QR. El build los expande antes de minificar, valida que no escapen del root y conserva una sola instancia de cada ID raíz. La separación adicional del dashboard y la extracción de estilos/handlers legacy siguen siendo trabajo incremental.

## Lazy loading

El storefront difiere reseñas, QR y chatbot mediante `js/store-lazy-features.js`. El dashboard usa `js/dashboard-feature-loader.js` para cargar al visitar una sección o al invocar su adapter: AI, importación, marketing, tutorial, QR, soporte, reseñas, analíticas, productos, categorías, pedidos, plantillas y chatbot. Los globals históricos permanecen disponibles como facades hasta que llega la implementación real.

El artefacto final medido contiene 8 scripts locales eager y 280,626 bytes minificados iniciales. Cumple las metas de 12 y 300,000 bytes; cinco SDK/scripts CDN eager quedan fuera de esa métrica local y deben considerarse en perfiles de red completos.

## Compatibilidad y migración

Se mantienen sin migración:

- rutas y archivos HTML públicos;
- Firebase compat SDK y colecciones existentes;
- contratos HTTP existentes;
- IDs/clases consumidos por scripts;
- globals legacy mediante adapters;
- `theme`, `designPreset`, `designSettings`, `designVersion` y aliases de temas.

La estrategia para retirar deuda es migrar consumidor por consumidor y conservar el adapter hasta que no existan referencias.

## Límites de seguridad y producción

- La UI no convierte correo/redes en una capacidad transaccional.
- Las URLs de proveedor se normalizan y restringen por protocolo/host.
- El cliente no inventa números de pedido.
- El claim admin debe probarse en backend; una redirección no autoriza ni valida admin.
- Los smokes productivos con escritura requieren tienda desechable, destinatarios controlados y autorización separada.
- Este documento no acredita deploy, SHA publicado ni identidad de assets en producción.
