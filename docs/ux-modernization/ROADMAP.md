# Roadmap de modernización UX/UI

Snapshot local: 24 de agosto de 2026. La implementación y los gates públicos/locales están verdes; producción no fue modificada.

## Entregado — Tier 0

- Checkout fail-closed con pedido pendiente previo al handoff.
- Conservación de carrito/formulario, reintento, popup bloqueado y WhatsApp sin registro.
- Resolver compartido de WhatsApp, PayPal y Mercado Pago.
- ModalHelpers autoritativo para auth, soporte, lead, importación, QR y modales legacy.
- Panel “Más”, navegación/storefront fixed-action stack y FAB móvil reparados.
- Lint bloqueante corregido y regresiones añadidas.

## Entregado — Tier 1

- Landing visible de seis bloques y header/CTA desde 320 px.
- Primer viewport del dashboard orientado a operación y publicación.
- Productos con búsqueda, paginación 20/50, toggle y tarjetas compactas.
- Configuración en siete paneles con dirty-save bar.
- Checkout localizado con `novalidate`, errores inline, resumen y ARIA.
- Mejoras de teclado/semántica, sincronización ES/EN en superficies modernizadas, contraste de 11 paletas y theme prepaint.
- Estados loading/error/retry accesibles en los features diferidos y checkout.

## Entregado — Tier 2 incremental

- Tokens semánticos y primitivas compartidas reforzadas.
- CSS de paletas generado desde `StoreDesign`; `data-theme` y `data-store-theme` separados con aliases.
- Estilos propios de admin/toast extraídos en el alcance definido.
- Dos parciales activos de dashboard con expansión segura de build.
- Feature loader lazy con adapters para AI, importación, marketing, tutorial, QR, soporte, reseñas, analíticas, productos, categorías, pedidos, plantillas y chatbot.
- Galería estática versionada en `design-system.html`.
- Presupuesto final: 8 scripts locales eager y 280,626 bytes minificados.

## Evidencia completada

- [x] `npm run verify`: 394 tests pasan, 15 omitidos; lint/build verdes; 12 E2E pasan.
- [x] Build reproducible de 11 páginas y temas generados.
- [x] Matriz Playwright en 320, 375, 768, 1024, 1280, 1440 y 844×390.
- [x] ES/EN, light/dark, 200% representativo, reduced motion y forced colors.
- [x] Cero axe critical/serious en las superficies automatizadas.
- [x] Checkout 500 y popup bloqueado sin falso éxito ni pérdida de carrito; 409/429/offline cubiertos por contratos.
- [x] Chrome real local a 320×568 para auth/foco/overflow y storefront fixed-action stack.
- [x] Presupuesto `≤12` scripts y `≤300,000` bytes.
- [x] `git diff --check` verde después de la documentación final.

## Trabajo restante — consolidación

1. Migrar variantes legacy restantes de botón, formulario, tarjeta y modal a modificadores compartidos.
2. Extraer los estilos/handlers inline restantes de dashboard, admin y renderizado dinámico.
3. Extender parciales a más secciones del dashboard sin cambiar el HTML emitido.
4. Completar paridad ES/EN en módulos tardíos, mensajes de proveedores y cadenas históricas.
5. Normalizar fixtures loading/empty/error/retry para todos los features, no sólo los modernizados.
6. Añadir presupuesto automático de bytes al gate para evitar regresiones.
7. Revisar la galería completa con lector de pantalla y dispositivos físicos.

## Trabajo restante — evidencia autenticada y release

1. Crear una cuenta merchant QA y datos desechables controlados.
2. Recorrer creación → catálogo → ajustes → publicación → storefront sin tocar datos reales.
3. Obtener una cuenta con claim admin autorizado; no simular ni relajar el gate.
4. Repetir seguridad y verificación sobre el SHA exacto que se pretenda promover.
5. Desplegar sólo con autorización separada y probar identidad de deployment/assets.
6. Ejecutar smoke transaccional sólo con tienda desechable y notificaciones controladas.

No deben crearse pedidos, tickets, reseñas, pagos ni mensajes reales como prueba de humo.

## Checklist de promoción

- [x] Gate local automatizado verde.
- [x] Evidencia pública/local en Chrome y Playwright.
- [x] Presupuesto inicial cumplido.
- [ ] Journey merchant autenticado completo.
- [ ] Journey administrativo con claim válido.
- [ ] Auditoría manual con lector de pantalla/dispositivo físico.
- [ ] SHA y revisión de seguridad exactos.
- [ ] Autorización y deployment verificado.
- [ ] Smoke publicado controlado.

La evidencia local no prueba producción. Cada promoción debe cerrar nuevamente los gates sobre su SHA exacto.
