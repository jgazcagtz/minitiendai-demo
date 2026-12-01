# Inventario del sistema de diseño

## Alcance de este inventario

Este documento describe el sistema presente en el árbol de trabajo local al 23 de agosto de 2026. Distingue las fuentes autoritativas, los adaptadores de compatibilidad y la deuda que todavía impide considerar terminada la consolidación del sistema.

## Tokens

`css/tokens.css` contiene 246 declaraciones de tokens únicas. Los nombres históricos se conservan como aliases para evitar cambios incompatibles en HTML, CSS y JavaScript existentes.

| Familia | Propósito | Ejemplos representativos |
| --- | --- | --- |
| Fundamentos | Escala visual compartida | espaciado, tipografía, radios, sombras y capas `z-index` |
| Superficies | Fondos y elevación semántica | `--surface-page`, `--surface-card`, `--surface-raised`, `--surface-overlay` |
| Contenido | Texto e iconografía por jerarquía | `--content-primary`, `--content-secondary`, `--content-muted`, `--content-inverse` |
| Controles | Estados de campos y controles interactivos | `--control-bg`, `--control-border`, `--control-focus`, `--control-disabled` |
| Estados | Feedback consistente | aliases semánticos para éxito, advertencia, error e información |
| Movimiento | Duraciones y curvas | `--motion-duration-*`, `--motion-easing-*` y aliases compatibles con reduced motion |
| Compatibilidad | Consumo histórico | variables de color, fondo, texto, borde y acción que siguen resolviendo a tokens semánticos |

### Reglas de autoridad

- Los tokens semánticos expresan intención; los componentes no deben introducir nuevos valores arbitrarios cuando ya existe un token equivalente.
- Los aliases actuales siguen siendo válidos durante la migración incremental.
- `data-theme` controla exclusivamente light/dark.
- `data-store-theme` identifica la paleta visual de la tienda.
- Los selectores `.theme-*` y aliases históricos continúan disponibles como capa de compatibilidad.

## Paletas de tienda

`window.StoreDesign`, definido por `js/store-design-registry.js`, es la fuente de las 11 paletas. El generador de build emite sus selectores y variables CSS desde ese registro.

| ID | Nombre funcional | Selector moderno | Contraste de acción |
| --- | --- | --- | --- |
| `red` | Coral/rojo de marca | `[data-store-theme="red"]` | `--on-primary` calculado para el color sólido y ambos extremos del gradiente |
| `modern` | Moderno | `[data-store-theme="modern"]` | mismo contrato |
| `dark` | Oscuro | `[data-store-theme="dark"]` | mismo contrato |
| `purple` | Morado | `[data-store-theme="purple"]` | mismo contrato |
| `orange` | Naranja | `[data-store-theme="orange"]` | mismo contrato |
| `pink` | Rosa | `[data-store-theme="pink"]` | mismo contrato |
| `cyan` | Cian | `[data-store-theme="cyan"]` | mismo contrato |
| `yellow` | Amarillo | `[data-store-theme="yellow"]` | mismo contrato |
| `lime` | Lima | `[data-store-theme="lime"]` | mismo contrato |
| `rose` | Rosa intenso | `[data-store-theme="rose"]` | mismo contrato |
| `indigo` | Índigo | `[data-store-theme="indigo"]` | mismo contrato |

Existe una prueba de contrato que calcula contraste para el primario sólido y los dos extremos de cada gradiente y exige al menos 4.5:1. La presencia de la prueba no sustituye su ejecución dentro del gate final de verificación.

## Presets y familias de layout

El registro contiene ocho presets que se resuelven sobre cuatro familias estructurales.

| Preset | Familia |
| --- | --- |
| `essentials` | `balanced` |
| `wellness` | `balanced` |
| `boutique` | `editorial` |
| `premium` | `editorial` |
| `catalog` | `catalog` |
| `tech` | `catalog` |
| `fresh` | `lively` |
| `playful` | `lively` |

Se preservan `theme`, `designPreset`, `designSettings`, `designVersion` y sus aliases históricos.

## Primitivas y responsables actuales

| Primitiva | Fuente principal | Estado de consolidación |
| --- | --- | --- |
| Botón | CSS compartido y tokens de control/acción | Autoridad semántica añadida; todavía existen variantes e inline styles por migrar |
| Formulario | CSS compartido, validación localizada de checkout | Checkout modernizado; otros formularios requieren convergencia progresiva |
| Tarjeta | CSS compartido por superficie | Tokens disponibles; quedan duplicados específicos de sección |
| Modal/diálogo | `js/modal-helpers.js` y CSS de modal | Helper autoritativo con adapters globales; adopta markup legado sin romper IDs/clases |
| Toast | `js/toast.js` y `css/components/toast.css` | API y estilos compartidos; sin inyección de `<style>` ni mutaciones `node.style` en el módulo modernizado |
| Fixed-action stack | `css/store/mobile.css`, `css/store/cart.css`, `css/store/chatbot.css` | Offsets y safe-area coordinados para navegación, carrito y chat |
| Navegación móvil del dashboard | `css/dashboard/mobile-nav.css` y funciones acotadas de `js/dashboard.js` | Panel Más limitado a `80dvh`, con scroll, foco, Escape y restauración |
| Estados asíncronos | tokens, live regions y utilidades por superficie | Parcial: catálogo y checkout avanzados; falta normalizar todos los módulos |

## Galería versionada

La galería estática vive en:

- `design-system.html`
- `css/design-system-gallery.css`
- `js/design-system-gallery.js`

Sirve como catálogo versionado y superficie de fixtures sin introducir Storybook ni migrar el stack a React. Su revisión visual en todas las combinaciones de tema y viewport sigue siendo parte del gate manual.

## Aplicación de tema

`js/theme-prepaint.js` aplica light/dark antes del primer pintado para reducir FOUC. StoreCraft tiene reglas oscuras específicas, y el generador conserva simultáneamente los selectores modernos y los aliases de tienda anteriores.

## Implementado localmente

- Tokens semánticos para superficie, contenido, controles, estados y movimiento.
- Registro único de 11 paletas y ocho presets.
- Cálculo de `on-primary` considerando ambos extremos de gradiente.
- Separación conceptual entre `data-theme` y `data-store-theme`.
- CSS de temas generado durante build desde `StoreDesign`.
- Galería HTML estática versionada.
- Compatibilidad con contratos persistidos y selectores históricos.

## Deuda restante

- Reemplazar variantes duplicadas de botones, formularios, tarjetas y toasts por modificadores de las primitivas.
- Extraer los estilos y handlers inline restantes del dashboard y superficies generadas.
- Activar parciales de build en el HTML fuente; la infraestructura existe, pero todavía no se usa mediante directivas `@include`.
- Añadir fixtures de estados loading, empty, error y retry para cada componente relevante.
- Ejecutar y revisar visualmente la galería en light/dark, ES/EN, forced colors, reduced motion y zoom de 200%.
- Medir el CSS y JavaScript realmente entregados antes de declarar cumplido cualquier presupuesto de rendimiento.
