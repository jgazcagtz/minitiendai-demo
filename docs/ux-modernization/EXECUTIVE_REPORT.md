# MiniTiendAI — Informe ejecutivo de modernización UX/UI

Fecha del snapshot: 2026-08-24  
Estado: implementación local verificada; no desplegada, no publicada y sin escrituras transaccionales reales.

## Resultado ejecutivo

La modernización conserva HTML/CSS/JavaScript, Firebase/Vercel, rutas públicas y contratos persistidos. El árbol local cierra los riesgos UX prioritarios y deja evidencia reproducible:

- checkout fail-closed: registra primero un pedido pendiente, conserva carrito y formulario ante 409/429/500/offline/respuesta inválida, ofrece reintento y sólo después habilita el handoff;
- resolver único de capacidades para WhatsApp, PayPal y Mercado Pago; email y redes no cuentan como métodos de pedido;
- diálogos compartidos con nombre accesible, fondo `inert`, foco inicial, Tab, Escape, restauración y fallback cuando Chrome suspende `requestAnimationFrame` en segundo plano;
- navegación móvil sin solapes entre los cinco destinos, carrito y chatbot; panel “Más” limitado a `80dvh` y FAB comercial oculto en dashboard móvil;
- landing visible condensada a seis bloques, catálogo paginado 20/50 y Configuración dividida en siete paneles con guardado condicionado a cambios;
- validación localizada, semántica y estados ARIA; light/dark aplicado antes del primer pintado; ampliación ES/EN en las superficies modernizadas;
- 11 paletas con contraste calculado, CSS generado desde `StoreDesign`, tokens semánticos y galería estática versionada;
- dos parciales reales de build para dashboard y carga lazy con adapters para AI, importación, marketing, tutorial, QR, soporte, reseñas, analíticas, productos, categorías, pedidos, plantillas y chatbot.

## Evidencia cerrada

| Gate | Resultado |
| --- | --- |
| `npm run verify` | Verde: 394 tests pasan, 15 omitidos intencionalmente; lint verde; build de 11 páginas; Playwright 12/12 |
| Playwright + axe | Siete viewports, ES/EN, light/dark, 200% representativo, reduced motion y forced colors; cero violaciones `critical`/`serious` en las superficies ejercidas |
| Checkout | Fallo 500 sintético conserva datos y carrito; pedido pendiente y popup bloqueado verificados sin crear pedidos reales |
| Chrome real local | A 320×568: auth enfoca, cambia registro/login sin hash, Escape restaura al disparador; fondo inert y cero overflow horizontal |
| Storefront Chrome local | Los cinco destinos caben; navegación, carrito y chatbot no se solapan a 320×568 |
| Presupuesto dashboard | 8 scripts locales eager y 280,626 bytes minificados iniciales; metas `≤12` y `≤300,000` cumplidas |
| Parciales | `import-modal` y `qr-code-modal` se expanden sin includes residuales ni IDs raíz duplicados |

## Compatibilidad preservada

- No se introdujo una migración incompatible de API HTTP o Firestore.
- Se conservan `theme`, `designPreset`, `designSettings`, `designVersion` y aliases históricos.
- Se conservan rutas, IDs y selectores existentes, junto con `window.openModal`, `window.closeModal`, `window.StoreDesign` y globals diferidos mediante adapters.
- `/api/create-order` conserva su endpoint; cambia la secuencia y la verdad del estado del cliente.
- `data-theme` representa light/dark y `data-store-theme` la paleta de la tienda.

## Límites de la aceptación

- La evidencia verde corresponde al árbol local. No hubo commit, push, merge ni deploy.
- Chrome en producción confirmó que el dashboard publicado todavía sirve la versión anterior: el panel “Más” observado medía alrededor de 900 px. Esto no contradice el resultado local; demuestra que el cambio aún no está promovido.
- La sesión de Chrome disponible está autorizada como merchant, no como admin. El recorrido administrativo publicado requiere un claim admin válido y no debe simularse ni relajarse.
- No se ejecutó el journey merchant completo sobre una cuenta local controlada ni se probó persistencia real de creación/publicación.
- No se crearon pedidos, tickets, pagos, reseñas ni notificaciones reales. Un smoke productivo requiere tienda desechable, destinatarios controlados y autorización separada.
- Persisten estilos/handlers inline y cadenas legacy fuera de las superficies modernizadas; la convergencia total del sistema de diseño e i18n sigue siendo incremental.
- Axe y los contratos no sustituyen una auditoría manual con lector de pantalla ni pruebas en dispositivos físicos.

## Decisión de entrega

El cambio queda **aceptado localmente para revisión**: gate automatizado verde, presupuesto cumplido y evidencia directa en Chrome. No se declara listo para producción hasta cerrar credenciales merchant/admin controladas, revisión manual asistiva y autorización de release sobre un SHA exacto.
