# Matriz WCAG y accesibilidad

Meta: WCAG 2.2 AA. Esta matriz registra evidencia del árbol local; no es una certificación ni prueba el deployment actual.

## Evidencia transversal

- `npm run verify`: 394 tests pasan, 15 omitidos, lint/build verdes y 12 E2E pasan.
- Playwright + axe: 320, 375, 768, 1024, 1280, 1440 y 844×390; ES/EN; light/dark; reduced motion; forced colors y reflow representativo al 200%.
- Cero violaciones axe `critical`/`serious` en las superficies públicas ejercidas.
- Chrome real local a 320×568: foco auth inicial y entre modos, Escape, restauración, `inert`, overflow y fixed-action stack verificados.

| Criterio | Área | Implementación/evidencia local | Pendiente | Estado |
| --- | --- | --- | --- | --- |
| 1.3.1 Información y relaciones | Formularios, tabs, navegación y diálogos | Labels, roles, estados y `aria-describedby`; contratos y axe verdes | Lector de pantalla en journey merchant completo | Automatizado; manual pendiente |
| 1.3.2 Secuencia significativa | Landing y dashboard | Landing ordenada y dashboard repriorizado; reflow público verde | Orden DOM/visual del dashboard autenticado | Parcial |
| 1.4.3 Contraste mínimo | 11 paletas y estados | Cálculo ≥4.5:1 para sólido/extremos; axe detectó y cerró contraste de error checkout | Texto sobre imágenes y legacy no cubierto | Automatizado verde; manual parcial |
| 1.4.10 Reflow | Landing y tienda | Matriz responsive y 200% representativo verdes; Chrome 320 sin overflow | Datos largos y dashboard autenticado | Público verificado |
| 1.4.11 Contraste no textual | Foco y controles | Tokens, forced colors y axe verdes | Inspección visual completa de legacy | Automatizado; manual pendiente |
| 2.1.1 Teclado | Modales y dashboard | Tab trap, Escape, flechas, tabs/toggles y SPA con contratos; auth ejercido | Journey merchant completo sólo con teclado | Parcial |
| 2.1.2 Sin trampas | Auth, lead y panel Más | Auth registro/login y lead→login restauran disparador en E2E; Chrome auth directo verde | Todos los diálogos con datos reales | Verificado en alcance |
| 2.4.3 Orden del foco | Diálogos | Foco inicial, cambio de modo y restauración; fallback para Chrome en segundo plano | Creación/publicación autenticada completa | Verificado en auth; parcial global |
| 2.4.7 Foco visible | Controles | Tokens compartidos y forced colors ejercidos | Calidad visual completa/dispositivo físico | Manual pendiente |
| 2.5.8 Tamaño del objetivo | Móvil | Cierres y controles primarios ≥44×44 en la matriz ejercida | Controles legacy/dinámicos no recorridos | Público verificado |
| 3.1.1 Idioma de página | ES/EN | `lang`, locale, tema y matriz pública ES/EN verdes | Dashboard histórico y proveedores | Público verificado; merchant parcial |
| 3.1.2 Idioma de partes | Texto híbrido | Títulos identificados y superficies modernizadas corregidos | Cadenas tardías/legacy | Parcial |
| 3.2.2 Al recibir entradas | Forms/settings | Dirty-save y checkout sin validación nativa; contratos verdes | Persistencia merchant real | Implementado; manual pendiente |
| 3.3.1 Identificación de errores | Checkout | `novalidate`, resumen, inline, `aria-invalid`; fallo 500 E2E y 409/429/offline contractuales | Lector de pantalla/proveedores reales | Automatizado verde |
| 3.3.2 Etiquetas/instrucciones | Checkout, auth, importación | Nombres accesibles y cierres reales; axe/contratos verdes | Formularios legacy restantes | Parcial |
| 3.3.3 Sugerencias ante errores | Checkout | Reintento localizado conserva carrito/formulario | Validación de lenguaje con usuarios | Automatizado verde |
| 3.3.4 Prevención de errores | Pedidos/pagos | Pedido pendiente antes del handoff; sin falso éxito; popup bloqueado E2E | Smoke productivo controlado | Local verificado |
| 4.1.2 Nombre, función, valor | Diálogos, iconos y toggles | Roles/nombres/estados/adapters y axe verdes en alcance público | Controles merchant dinámicos | Parcial |
| 4.1.3 Mensajes de estado | Checkout y features lazy | Live regions, `aria-busy`, error persistente y retry | Homogeneizar todos los módulos legacy | Parcial |

## Límites y condición de cierre

- Axe no valida por sí solo orden lógico, claridad, lector de pantalla o ausencia perceptual de solapes.
- El dashboard merchant completo necesita una cuenta QA y datos controlados.
- Admin publicado requiere claim autorizado; una redirección al dashboard merchant no prueba esa superficie.
- No se hicieron escrituras transaccionales reales. Producción exige tienda desechable y notificaciones controladas.
- La evidencia local no acredita SHA, deployment ni identidad de assets publicados.

La aceptación de producción requiere sumar recorrido asistivo/manual, journeys merchant/admin autorizados y repetir los gates sobre el SHA exacto a desplegar.
