# Contexto del proyecto

Laurel gestiona recetas e ingredientes compartidos, planificación diaria y semanal y listas de compra locales por cuenta y navegador. Angular consulta Supabase directamente con RLS; el MCP permite consultar y editar recetas e ingredientes y gestionar la planificación diaria con OAuth.

Actualizado el 11 de diciembre de 2026. Este documento describe lo implementado en el repositorio y las decisiones vigentes. Las migraciones de Supabase y la publicación de cada versión en Vercel se realizan por separado; este documento no confirma su estado remoto.

La retirada del inventario requiere aplicar `20261211000100_remove_inventory.sql` antes de desplegar esta versión. Elimina las existencias y sus archivos históricos, conservando las recetas de los planes. Los detalles de aplicación están en [SUPABASE.md](SUPABASE.md).

Hay tres migraciones activas: `20261211010000_baseline.sql`, instalación completa para proyectos vacíos; `20261211010100_logic_fixes.sql`, correcciones para esta base ya migrada hasta la 005; y `20261211010200_legacy_recipe_annotations.sql`, importación de las notas antiguas como aportaciones de @marinerito. El histórico original está en `supabase/history/` y la consolidación anterior en `supabase/history/20261211/`. Las instrucciones están en [supabase/README.md](supabase/README.md). La consolidación local no modifica la base remota ni su historial.

La funcionalidad de perfiles, roles y publicación requiere además aplicar `20261211000200_profiles_publication.sql` antes de desplegar. [PROFILES.md](PROFILES.md) detalla migración, estados, permisos, compra local y pruebas.

## Propósito y estado actual

**Laurel** es un recetario personal para consultar y organizar recetas preparadas y recetas pendientes de probar, junto con sus ingredientes y elaboraciones.

## Tecnologías y decisiones de arquitectura

- **Frontend:** Angular 22, componentes standalone, formularios reactivos, signals y RxJS.
- **Persistencia:** PostgreSQL en Supabase, consultado directamente desde Angular mediante `supabase-js` y la API PostgREST.
- **Autenticación:** Supabase Auth, con Google y correo/contraseña.
- **Fotografías:** Supabase Storage, bucket privado `recipe-photos`, con enlaces firmados.
- **Alojamiento configurado:** Vercel, con salida estática en `dist/recetario/browser` y reescritura SPA en `vercel.json`.
- **Comprobaciones:** Angular CLI, ESLint y pruebas de servicios con `node:test`.

## Convenciones de desarrollo

- Los componentes son standalone y tienen responsabilidades acotadas.
- Cada componente mantiene su plantilla HTML y sus estilos CSS en archivos separados, mediante `templateUrl` y `styleUrl`. No introducir plantillas ni estilos inline en TypeScript.
- Los colores, tipografías y valores visuales compartidos se centralizan en `src/styles/root.css`; los componentes consumen esas variables. Los estilos globales están en `src/styles.css`.
- Los controles comunes, iconos, navegación, formularios y notificaciones se reutilizan mediante componentes compartidos.
- `SearchFilterComponent` y `SelectFilterComponent` se integran con los formularios mediante `ControlValueAccessor`; `writeValue` y `setDisabledState` notifican la actualización visual con `markForCheck`. Esto permite limpiar los filtros desde los contadores sin dejar textos antiguos en pantalla. El select admite `compact` para ajustar su ancho al valor seleccionado; los demás selects mantienen su tamaño habitual.
- Los componentes compartidos viven en `src/app/components/shared/`; las tarjetas específicas, en `components/`; las pantallas enrutables, en `pages/`; los servicios de dominio y estado, en `services/`.
- El acceso a datos y la lógica reutilizable se mantienen en servicios; los componentes presentan datos y gestionan la interacción.
- Los formularios son reactivos. `BaseFormComponent` presenta el formulario de receta o ingrediente según su tipo, y `FormService` coordina los diálogos y el guardado de recetas.
- `NotificationService` y el centro de notificaciones unifican los avisos de éxito y error.
- Las imágenes tienen textos alternativos; los controles mantienen etiquetas accesibles, estados de carga y navegación por teclado donde está implementada.
- Las comprobaciones de permisos del frontend acompañan a RLS, que es la protección de las escrituras en la base de datos.

## Rutas, navegación y diseño adaptable

| Ruta | Comportamiento |
| --- | --- |
| `/` | Redirige a `/recipes`. |
| `/recipes` | Colección, búsqueda, filtros, contadores y paginación de recetas. |
| `/recipes/:id` | Detalle de una receta. |
| `/ingredients` | Catálogo de ingredientes y elaboraciones. |
| `/ingredients/:id` | Detalle, componentes y recetas relacionadas con un ingrediente. |
| `/planner` | Consulta de las comidas de hoy con tarjetas completas y Editar; si no hay comidas, muestra un contenedor independiente con Planificar Día. El acceso semanal está en el navbar. Exclusiva de editores autenticados. |
| `/planner/day` | Editor de las comidas de hoy, con breadcrumb Planificación / Día. Exclusiva de editores autenticados. |
| `/planner/week` | Calendario de siete días desde hoy, navegación por bloques de siete días y guardado por día. Exclusiva de editores autenticados. |
| `/shopping` | Compra local con guardado automático para cualquier cuenta registrada; cálculo desde planificación solo para administradores. |
| `/profile` | Nombre guardado como título y @usuario, con subcategorías en el navbar. |
| `/profile/edit` | Formulario para editar nombre y @usuario único. |
| `/profile/interactions` | Tres pestañas: Favoritas, Pendientes y Anotaciones. |
| `/profile/users` | Directorio de @usuarios, nombres, correos y roles, exclusivo de administradores. |
| `/login` | Acceso con Google o correo/contraseña y comprobación de permisos. |
| Cualquier ruta desconocida | Página 404, conservando la URL introducida. |

El componente raíz compone el navbar, el breadcrumb, el `router-outlet`, las notificaciones y el formulario cuando se abre.

- En escritorio, el navbar se presenta como una barra lateral.
- En tablet y móvil, hasta 1120 px, un botón hamburguesa abre el menú sobre el contenido y ocupa la pantalla completa. Abrirlo no empuja el detalle hacia abajo y bloquea el scroll del fondo.
- El menú se cierra al navegar o pulsar Escape y contiene el foco del teclado mientras está abierto en estas resoluciones.
- Las acciones **Editar** y **Eliminar** aparecen en el navbar, en filas separadas bajo las opciones principales, con iconos y solo para editores autorizados cuando hay un detalle cargado. Forman un grupo de edición separado por otra línea horizontal. Las puntuaciones personales se gestionan desde el bloque de comunidad del detalle.
- El acceso al perfil está al pie del navbar, en el lugar del correo, y muestra nombre y correo de la cuenta. **Cerrar sesión** aparece en las acciones del perfil y, al completarse, lleva al listado público de recetas.
- Se mantienen el breadcrumb y los accesos contextuales entre recetas e ingredientes. Hay accesos flotantes de creación en resoluciones pequeñas para los editores.
- El acceso del menú se llama **Planificación** y apunta a `/planner`. El calendario semanal está en `/planner/week`, con título **Planificación semanal** y breadcrumb **Planificación / Semanal**. El editor diario está en `/planner/day`, con título **Planificación del día** y breadcrumb **Planificación / Día**. La antigua ruta `/planner/new` no tiene un alias ni redirección configurados y se resuelve como ruta desconocida.
- **Compra** enlaza con `/shopping` para editores autorizados y tiene su propio breadcrumb. Planificación y Compra son secciones privadas; sus datos y borradores no se comparten con otros editores.

### Página 404

`NotFoundPageComponent` se reutiliza para rutas desconocidas, recetas inexistentes e ingredientes inexistentes, con mensajes adecuados a cada caso y enlaces para volver a los listados.

La URL original se conserva. Los UUID mal formados se detectan antes de consultar el detalle de receta o las recetas relacionadas con un ingrediente. Durante la carga no se muestra un falso resultado inexistente: los errores de conexión conservan su mensaje y la opción de reintentar.

La página 404 adapta su diseño a móvil, cambia el título del documento y establece `noindex, nofollow`. Al salir restaura los metadatos anteriores. `vercel.json` permite cargar Angular también al abrir directamente una ruta desconocida.

## Funcionalidades de recetas

### Datos y validaciones

El modelo completo `Recipe` contiene identificador, nombre, ingredientes y cantidades, minutos, comensales, pasos ordenados, estado pendiente, tipos de plato, cocinas, valoración, URL de origen, anotaciones, indicador fitness, dificultad y fotografías.

- Creada (`draft`) solo requiere nombre; Por probar (`testing`) requiere ingredientes, pasos y comensales; Hecha (`published`) requiere además una foto final. Solo Hecha es pública. Las publicaciones antiguas se conservan aunque carezcan de foto.
- El formulario valida tiempo positivo y comensales enteros. La puntuación entera de 1 a 10 pertenece al usuario y se gestiona por separado.
- Al crear una receta, el campo **Comensales** aparece con **2** por defecto y puede modificarse. Al editar se conserva el valor guardado, incluido el campo vacío de las recetas antiguas sin comensales indicados.
- Puntuar no cambia el estado editorial. Favoritas y pendientes de hacer son preferencias privadas por usuario. El detalle muestra la media pública y su número de votos.
- Los tipos de plato son `Desayuno`, `Entrante`, `Plato` y `Postre`; se puede seleccionar más de uno.
- Las dificultades son `Fácil`, `Media` y `Difícil`.
- La dificultad **Fácil** se muestra con fondo azul claro y texto azul en las tarjetas y el detalle, mediante las variables compartidas `--color-info-soft` y `--color-info`.
- Los colores de dificultad se definen una sola vez en `src/styles.css` para las tarjetas y el detalle: **Fácil** azul, **Media** amarillo y **Difícil** rojo, con fondos suaves y texto del mismo tono. Los componentes solo ajustan el tamaño y el espaciado de las etiquetas.
- La etiqueta **Fitness** incluye un icono de músculo 💪 en las tarjetas y el detalle. Es decorativo (`aria-hidden`) y adapta su tamaño al texto de la etiqueta.
- Las cocinas disponibles son española, italiana, mexicana, japonesa, china, india, francesa, peruana, árabe y otra; se muestran con sus etiquetas y banderas.
- Las recetas permiten seleccionar varias herramientas necesarias: horno, batidora, sartén y olla. El selector está en la pestaña Preparación del formulario. En el detalle, las herramientas aparecen únicamente como etiquetas en la cabecera junto a las demás; cada una tiene su propio icono SVG, también en el formulario y las tarjetas habituales. Las tarjetas compactas conservan su contenido reducido. `Recipe.tools` utiliza el catálogo `RECIPE_TOOLS`. Requiere `20261204000100_recipe_tools.sql` y después `20261204000200_recipe_tools_catalog.sql`, preparadas y probadas localmente, pendientes de aplicar a Supabase remoto. Las recetas existentes empiezan sin herramientas. Antes de añadir la columna, las lecturas reintentan sin ella y el formulario oculta el selector; los guardados desde caché comprueban su disponibilidad y no aceptan herramientas silenciosamente.
- Las cantidades permiten no indicar cantidad, usar la medida base del ingrediente (`g` o `ml`), unidades si tienen equivalencia configurada y cucharadas exclusivamente para Especias (1 cucharada = 5 g). Se admiten cantidades positivas y cucharadas fraccionarias. Una cantidad en unidades muestra su equivalencia, por ejemplo **1 unidad (150 g)**. La cantidad pertenece a la relación receta–ingrediente. Los vasos y demás cantidades anteriores se conservan, pero no se ofrecen vasos ni tazas para registros nuevos.

### Listado y búsqueda

- La carga inicial muestra 20 recetas; **Cargar más recetas** añade lotes de 10.
- El buscador consulta únicamente el nombre de la receta, sin distinguir mayúsculas y minúsculas. No busca dentro de los ingredientes.
- Un filtro independiente permite buscar ingredientes por nombre (mínimo dos caracteres, sin distinguir acentos ni mayúsculas), seleccionarlos como etiquetas y quitarlos individualmente. Las recetas deben contener al menos uno de los ingredientes seleccionados directamente en su lista; no se expanden componentes de elaboraciones. Primero aparecen las que contienen más ingredientes seleccionados y los empates usan el orden elegido. La RPC `search_recipes_by_ingredients` ordena antes de paginar y conserva RLS, los filtros restantes y los campos resumidos de las tarjetas. El selector del planner reutiliza este mismo filtro de ingredientes.
- Las etiquetas de ingredientes tienen fondo blanco dentro del contenedor verde. Se conservan al navegar al detalle y volver, y **Recetas guardadas** limpia también la selección y el texto del buscador de ingredientes.
- Al filtrar por ingredientes, cada tarjeta muestra etiquetas con los ingredientes seleccionados que contiene esa receta, en el orden del filtro y sin duplicados. Se utiliza `IngredientTagComponent` tanto en el filtro (con botón para quitar) como en las tarjetas (solo lectura). Se aplica al listado y al selector del planner; al limpiar el filtro o mostrar tarjetas del día no aparecen etiquetas de coincidencias antiguas.
- Dentro de las tarjetas, las etiquetas usan la variante `card-tag`: tamaño de letra de 10 px, relleno de 3 × 8 px, fondo verde principal y texto blanco. Conservan el ajuste de línea para nombres largos; las etiquetas del filtro mantienen su presentación habitual.
- La consulta filtrada incluye `matched_ingredients:recipe_ingredients(ingredient_id,ingredients(name))` y selecciona en Angular las coincidencias con los IDs del filtro. La RPC mantiene la búsqueda, el orden y la paginación de las recetas en el servidor; solo las etiquetas se calculan en el cliente. No aplicar `.in('matched_ingredients.ingredient_id', ...)`: el proyecto remoto devuelve HTTP 400 / PostgreSQL `42703` (`column pgrst_call.ingredient_id does not exist`) con ese filtro embebido en la RPC. La selección sin ese filtro fue comprobada mediante una consulta pública real y devuelve HTTP 200. Se conserva independiente `recipe_ingredients(count)` para el total de ingredientes, sin cantidades ni detalles completos y sin migración nueva. Las consultas sin filtro de ingredientes mantienen la selección resumida anterior.
- Se mantiene un mínimo de dos caracteres, una espera de 300 ms y el escape de comodines. Vaciar el buscador elimina la búsqueda.
- El buscador y **Orden** comparten una fila en escritorio, tablet y móvil. El select **Orden** adapta su ancho al texto seleccionado. Tipo de plato, dificultad y búsqueda por ingredientes con sus etiquetas aparecen siempre debajo, sin botón Filtros ni panel plegable.
- Un único contenedor con fondo verde suave, borde y esquinas redondeadas reúne el buscador por nombre, el orden y el resto de filtros siempre visibles. Solo los administradores ven los tres contadores **Creadas**, **Por probar** y **Hechas**, como botones con `aria-pressed` y resaltado del estado seleccionado.
- El selector administrativo **Estado** ofrece **Todas**, **Creadas**, **Por probar** y **Hechas**. Filtra por `status` en Supabase y se combina con los otros criterios. Cada contador selecciona su estado, limpia búsqueda, tipo de plato, dificultad e ingredientes y conserva el orden. Los botones admiten clic, Enter y Espacio.
- El restablecimiento de filtros se procesa en una sola actualización de `RecipeListService`. Se reinician las suscripciones de controles mediante `filtersReset` para cancelar búsquedas que aún estuvieran esperando los 300 ms y evitar consultas intermedias o que reaparezcan filtros antiguos. Si los criterios ya son los mismos, no se fuerza otra consulta.
- `RecipeFiltersComponent`, en `components/shared/filters/recipe-filters/`, reúne el buscador por nombre, orden compacto, tipo de plato, dificultad, estado e ingredientes en un único contenedor verde adaptable. Los tres selects Tipo de plato, Dificultad y Estado comparten fila. Se reutiliza en el listado principal y al añadir recetas a la planificación diaria o semanal. Recibe controles reactivos de cada pantalla y conserva sus respectivas suscripciones, cancelación y restablecimiento. El selector del planner permite también Todas, Hechas y Pendientes, conserva el estado al reabrirse y mantiene sus criterios, etiquetas y resultados independientes del listado principal. La caché distingue estado y conjuntos de ingredientes sin depender del orden de selección y se limpia al cambiar de cuenta.
- La ordenación permite más recientes, nombre A–Z, mejor puntuación o menor tiempo.
- Los contadores administrativos muestran los totales por estado del recetario, no el número de resultados de la búsqueda actual. Se obtienen juntos mediante `get_recipe_stats`, con caché por audiencia. Requieren `20261211000300_recipe_status_stats.sql`; miembros y visitantes no muestran ni solicitan este bloque.
- `RecipeCard` es un modelo resumido para tarjetas: incluye los campos visibles, el número de ingredientes y los metadatos de fotos. El listado no descarga pasos, cantidades, anotaciones ni URL de origen y no guarda tarjetas como si fueran detalles completos.

### Conservación del listado al navegar

`RecipeListService` conserva en memoria una colección con búsqueda, filtros, orden, tarjetas cargadas y posición de paginación. El componente guarda el scroll antes de salir y lo restaura tras renderizar el listado, al volver con Atrás, breadcrumb o navbar, también en móvil.

Volver sin cambios reutiliza las tarjetas sin consultar de nuevo las recetas. Si en esta aplicación se ha creado, editado, puntuado o eliminado una receta, se refresca toda la ventana previamente cargada, manteniendo filtros y scroll. Las ventanas grandes se recuperan por lotes y los cambios de filtro reinician la paginación.

Este estado no se guarda en `localStorage` y se pierde al recargar la web. No recibe actualizaciones en tiempo real de otras pestañas o usuarios. Las cargas interrumpidas y las respuestas antiguas no sustituyen la colección actual.

### Detalle, formularios y acciones

- Requiere `20261201000400_recipe_ingredient_alternatives.sql`, preparada y probada localmente, sin aplicar a Supabase remoto. Las lecturas de listado, detalle, tarjetas y resúmenes de planificación reintentan sin alternativas cuando Supabase devuelve un error de esquema de esa relación (`PGRST200`, `PGRST205`, `42P01` o `42703`). El resto de errores se mantiene visible. Mientras no está disponible, el editor conserva el funcionamiento anterior y los guardados omiten las alternativas que no se han podido leer; no se aceptan alternativas nuevas silenciosamente. Tras instalar la migración debe recargarse la aplicación.
- Tras instalar la migración, PostgREST también detecta una relación indirecta entre recetas e ingredientes y entre sus relaciones intermedias. Las consultas fijan explícitamente `recipe_ingredients_recipe_id_fkey`, `recipe_ingredients_ingredient_id_fkey` y las claves de alternativas para evitar `PGRST201`; se aplica al listado, detalle, filtros, recetas relacionadas, marcas de planificación y lectura MCP. El 2 de diciembre de 2026 se comprobaron esas lecturas contra Supabase con la relación de alternativas disponible, sin errores ni escrituras remotas.

- El detalle presenta fotos, datos generales, ingredientes y cantidades, comensales, pasos, anotaciones, valoración y enlace de origen cuando existe. Los ingredientes se muestran en grupos de importancia: **Principales**, **Secundarios** y **Opcionales**, en ese orden y alfabéticamente dentro de cada grupo. Omite grupos vacíos y encabezados de categoría; elaboraciones y especias siguen su importancia dentro de la receta, sin prioridad especial.
- La importancia se guarda en `recipe_ingredients.role` y se traduce a `Recipe.ingredientRoles` por ID. El formulario permite elegir **Principal**, **Secundario** u **Opcional** en cada ingrediente seleccionado y agrupa la selección con el mismo orden del detalle. Los nuevos ingredientes comienzan como principales; quitar y volver a añadir uno restablece esa importancia. Cambiarla conserva las cantidades de los demás ingredientes. La migración `20261201000300_recipe_ingredient_roles.sql` asigna **Principal** a todas las relaciones existentes y mantiene cantidades, equivalencias, componentes y datos de recetas. `save_recipe` conserva roles omitidos por clientes anteriores y ediciones MCP; los ingredientes nuevos sin rol explícito reciben principal. Preparada y probada localmente, sin aplicar a Supabase remoto.
- El listado de ingredientes del detalle de receta tiene 16 px de padding a cada lado, tanto en escritorio como en móvil. Los nombres y las cantidades mantienen esa separación lateral; el título Ingredientes y los comensales conservan su alineación original, sin ese padding.
- En móvil y tablet (hasta 1120 px), el detalle usa texto principal de 16 px, datos secundarios de 14 px y títulos de sección de 22 px. El detalle de ingredientes aplica también los tamaños mayores en componentes y recetas relacionadas. En móvil (hasta 760 px), Ingredientes y Preparación se apilan en una sola columna, también durante la precarga. Las cabeceras y etiquetas admiten varias filas para conservar la lectura con el texto ampliado.
- El encabezado del detalle reúne la puntuación y los metadatos antes de Ingredientes y Preparación, también en escritorio. La puntuación está centrada horizontalmente en su fila, con 8 px de padding superior, y ya no aparece al final de la receta. Las recetas sin puntuación muestran **Sin valorar**.
- Si no hay pasos con contenido, no se muestra la sección Preparación ni el texto Sin pasos. Ingredientes ocupa entonces una sola columna a todo el ancho, sin reservar una columna vacía. Los pasos vacíos o compuestos solo por espacios se omiten; los demás mantienen su orden y se numeran consecutivamente.
- En móvil (hasta 760 px), el encabezado tiene cuatro filas: nombre y tipos de plato a la derecha; dificultad ampliada a 16 px, tiempo y Compartir a la derecha; cocinas, Fitness y Por probar cuando correspondan; y puntuación con estrella o Sin valorar. Los nombres largos y las etiquetas admiten varias líneas dentro de su fila sin desbordar.
- **Puntuar** aparece en las acciones del navbar para cualquier cuenta registrada en recetas publicadas. Recupera el formulario anterior de diez estrellas bajo la puntuación del encabezado, con Guardar y Cancelar, y lo enfoca al abrirlo. Carga el voto propio, lo guarda en `recipe_preferences` y refresca la media pública sin cambiar el estado editorial. Durante el guardado se bloquean las acciones y un error conserva la selección.
- La estrella de la esquina superior derecha de la foto añade o quita favoritas. Las acciones del navbar permiten marcar pendientes de hacer y abrir un diálogo para **Añadir anotación** o **Modificar anotación** si ya hay una propia; la eliminación está dentro del modal. Las anotaciones públicas aparecen bajo la receta en tarjetas, con el texto a la izquierda y un círculo de avatar y @usuario a la derecha, sin botones de editar o eliminar en las listas. Los detalles están en [PROFILES.md](PROFILES.md#interacciones-en-el-detalle-de-una-receta).
- **Añadir a planificación** aparece en el navbar del detalle de receta para editores, debajo de Puntuar y antes del grupo de edición. Abre un modal sin salir del detalle y cierra el menú móvil. La fecha comienza vacía y no se consulta ni muestra ningún día hasta elegir una fecha válida desde hoy. Entonces muestra el día mediante `PlannerDayComponent`, compartido con los editores diario y semanal. Presenta Desayuno, Comida y Cena, incluidas las comidas vacías, y sus recetas guardadas. La comida se elige con su botón + y queda resaltada; no hay un select de comida. Las tarjetas existentes son de consulta en el modal. Cambiar de fecha limpia la selección y carga los datos del día sin reutilizar una copia caducada o anterior de la caché. Vaciarla cancela la lectura y oculta el día sin mostrar un error de carga.
- Los comensales aparecen a la derecha de la fecha, en la misma fila también en móvil, dentro de un contenedor de fondo verde suave. El valor inicial es dos, editable entre 1 y 100, y se conserva al seleccionar una comida vacía; una comida existente aplica sus comensales y los presenta como solo lectura. Si no coinciden con los originales de la receta, ofrece **Ajustar proporción** o **Receta completa y sobras**, igual que el planificador, dentro del mismo contenedor superior. No se muestra el texto «Pulsa el +…» ni el bloque inferior «Añadir a…». No se modifica el estado pendiente ni la valoración de la receta.
- La adición evita duplicados y respeta el límite de cinco recetas por comida. Guardar utiliza `add_scheduled_recipe`, que incorpora solo la receta elegida a la última versión guardada de esa comida, conserva los otros huecos y fechas, y obtiene el propietario de la sesión. Repetir una petición confirmada no duplica la receta ni modifica la preparación existente. Si han cambiado los comensales desde la vista previa, se pide **Actualizar comida** antes de reintentar.
- Tras guardar se cierra el modal y permanece el detalle, con un aviso de la comida y fecha elegidas y un enlace **Ver planificación** a `/planner/week?start=<fecha>`. Se invalidan las comidas de esa fecha y los cálculos de Compra antes y después de la escritura, sin guardar una respuesta de un único hueco como si fuera el día completo. Los errores conservan los campos del modal; las lecturas se cancelan al cambiar de fecha o cerrarlo y las respuestas antiguas o de otra cuenta se ignoran. El cierre y los envíos repetidos se bloquean mientras se guarda.
- Esta acción requiere aplicar `20261026000300_add_scheduled_recipe.sql` antes de publicar el frontend. Añade una RPC con `SECURITY INVOKER`, RLS y el mismo bloqueo por propietario/fecha que el guardado diario. No se ha aplicado al proyecto remoto desde esta tarea.
- El editor de recetas se organiza en cuatro secciones: **Datos**, **Ingredientes**, **Preparación** y **Fotos**. Permite crear ingredientes desde el propio formulario.
- Al añadir un ingrediente a la receta desde los resultados, se vacía el texto del buscador para facilitar la siguiente búsqueda. Se conserva la categoría seleccionada. La creación rápida también limpia la búsqueda al completar el alta; quitar un ingrediente no cambia el texto.
- Los campos numéricos del formulario (minutos, comensales y cantidades) declaran `autocomplete="off"` para desactivar las sugerencias de valores guardados del navegador; también se aplica a cantidades de componentes en el formulario compartido.
- Hacer clic fuera del modal de receta no lo cierra ni descarta el borrador. Para salir se usan las acciones explícitas **Cerrar** o **Cancelar**; el fondo conserva su comportamiento anterior en el formulario de ingredientes.
- Se pueden crear, editar, puntuar y eliminar recetas con los permisos adecuados. El borrado desde el navbar solicita confirmación.
- Durante el guardado se deshabilitan los controles y el cierre del formulario, se indica el progreso y se impiden envíos repetidos. Los fallos permiten reintentar.

### Compartir recetas

Se comparte la URL del detalle mediante `navigator.share` cuando está disponible, con copia al portapapeles como alternativa y una opción manual si la copia falla.

El enlace se construye siempre con `publicSiteUrl`, actualmente `https://recipe-book-neon-two.vercel.app`, y el ID de la receta. No utiliza el origen de localhost ni las URLs alternativas de preview de Vercel. El dominio público debe permitir la consulta sin autenticación de Vercel.

En Vercel, las URLs `/recipes/:id` entregan el HTML compilado de Angular con metadatos Open Graph y Twitter específicos: nombre, tiempo, comensales y dificultad cuando existen, y primera foto según su posición. Sin foto se utiliza la imagen de Laurel. `api/recipe-preview.js` consulta datos públicos con la clave publishable de producción, sin sesión de usuario, y conserva los scripts de Angular. Los éxitos se cachean 60 segundos en Vercel; errores, recetas ausentes o IDs inválidos sirven la aplicación sin caché compartida. No requiere migraciones ni variables adicionales. Requiere desplegar; los clientes de mensajería pueden conservar sus propias tarjetas en caché. Véase [PREVIEWS.md](PREVIEWS.md).

### Fotografías

- Se admiten hasta tres fotos por receta, con orden y texto alternativo. Hay carrusel en tarjetas y detalle, y visor ampliado con flechas de teclado y cierre con Escape.
- El formulario permite seleccionar o arrastrar archivos, previsualizarlos y quitar fotos. Los formatos son JPG, PNG, WebP, GIF y AVIF, con un máximo de 5 MiB por archivo. El bucket configura también tamaño y tipos MIME permitidos.
- Las fotos nuevas JPG/PNG se procesan en el navegador: lado máximo de 1600 píxeles y WebP con calidad 0,82, conservando el resultado solo si ocupa menos. Si la conversión no está disponible o falla, se usa el original. GIF, WebP y AVIF no se recomprimen.
- Las fotos ya almacenadas mantienen su tamaño. No se han generado miniaturas independientes para las tarjetas ni añadido transformaciones de imagen en el servidor.
- Las dos primeras tarjetas priorizan sus imágenes; el resto usa carga diferida. El detalle prioriza su foto principal. Se usa decodificación asíncrona y se declaran dimensiones en tarjetas, detalle y previsualizaciones.
- Las subidas utilizan nombres únicos y caché HTTP de un año. Los metadatos viven en PostgreSQL y los archivos en Storage.
- Añadir, eliminar o reorganizar fotos utiliza `sync_recipe_photos`: los metadatos se sustituyen de forma transaccional, se conservan los IDs retenidos y se comprueba la versión anterior. Un conflicto no borra fotos de otra edición. Borrar una receta confirma primero la operación en PostgreSQL y después limpia Storage; los archivos pendientes quedan en una cola para reintentar sin dejar una receta existente sin foto por un fallo de borrado.
- Si falta `sync_recipe_photos` y Supabase devuelve `PGRST202`/404, se informa de que la receta ya se ha guardado y de la migración `20261020000300_atomic_recipe_photos.sql` pendiente. Se conserva el ID para reintentar como edición, evitando recetas duplicadas. El frontend requiere esa RPC para guardar las fotos; la compilación local no la instala en Supabase.

## Planificación

El selector de recetas abre directamente el recetario con filtros por nombre, ingredientes, estado, tipo y dificultad. Las tarjetas muestran coincidencias con los filtros. La vista previa de planificación reutiliza la receta abierta; las alternativas elegidas se conservan en `ingredientChoices`.

- Las comidas se guardan directamente por usuario, fecha y hueco (desayuno, comida o cena), sin nombres, identificadores de plan, favoritos, listados de planes ni precarga de menús favoritos. No hay botón de nuevo plan ni selector global de fecha o comensales.
- `/planner` es una vista de consulta de hoy mediante `PlannerPageComponent`. Presenta las comidas en orden desayuno, comida y cena con `RecipeCardComponent`, fotos, metadatos y acceso al detalle. Cuando hay comidas guardadas, muestra **Editar** (`/planner/day`) a la derecha de la fecha, con ajuste de filas para pantallas pequeñas. No hay controles de modificación en la vista principal. Si hoy está vacío, oculta la tarjeta del día, su fecha y **Editar** y muestra un contenedor independiente verde suave, del mismo color que los filtros de recetas, con **Todavía no has añadido comidas para hoy.** y el botón **Planificar Día**. Durante la carga no se muestran esas acciones. El botón semanal se encuentra en el navbar y no se repite dentro del contenido de `/planner`.
- `/planner/day` reutiliza `PlannerEditorPageComponent` para editar solo hoy, siempre en modo de planificación, incluso con comidas guardadas. Su título es **Planificación del día** y el breadcrumb **Planificación / Día**; no muestra el enlace Ver planificación semanal ni la antigua frase de invitación a añadir los platos de hoy. Conserva selector, filtros, duplicados, límite de cinco recetas por comida, ajustes de proporción/sobras, eliminación y guardado diario. Entrar no genera cambios pendientes. Guardar correctamente actualiza la caché de hoy y vuelve automáticamente a `/planner`, con las tarjetas actualizadas. Los fallos mantienen el borrador y salir con cambios pendientes solicita confirmación.
- En `/planner`, `/planner/day` y `/planner/week`, el navbar añade **Planificar día** y **Planificar semana**, con iconos, estilo y separador compartidos con las acciones de detalle. Abren `/planner/day` y `/planner/week`, cierran el menú móvil al navegar y aparecen tanto con comidas guardadas como con el día vacío. Este grupo aparece en las tres rutas de planificación y para editores; los accesos existentes dentro de la página se conservan.
- Las tarjetas completas de hoy se consultan por los UUID elegidos mediante `RecipeService.getCardsByIds`, usando la misma selección y conversión que el listado. Se incluyen recuentos y fotos sin descargar pasos, cantidades, anotaciones ni URL de origen, y sin poblar la caché de detalles con tarjetas incompletas. Una receta eliminada muestra «Receta no disponible» sin abrir un falso modo vacío.
- `/planner/week` muestra siete fechas consecutivas desde hoy, sin ajustar el inicio al lunes: el martes 20 de octubre muestra del martes 20 al lunes 26. Dos botones con solo flechas, etiquetados para accesibilidad, desplazan la ventana siete días atrás o adelante (13–19 o 27–2 en ese ejemplo).
- `localDate()` toma el día local del navegador al crear la página. `dateNumber` valida fechas reales y `shiftDate` desplaza días de calendario usando UTC, con pruebas de cambios de hora, años bisiestos y cambios de año. La fecha semanal elegida queda en la URL; el editor diario siempre corresponde a hoy, no a una fecha arbitraria recibida por parámetros.
- Durante la carga semanal se mantienen visibles el mes, la fila de días y los siete encabezados con sus fechas. Los contadores y el contenido de desayuno, comida y cena muestran bloques de precarga animados, sin presentar ceros ni recetas antiguas como datos actuales. Los controles se deshabilitan hasta terminar, se anuncia la carga a lectores de pantalla y se respeta la preferencia de movimiento reducido. También se aplica al cambiar de semana y al reintentar una carga fallida.
- `/planner` y `/planner/day` mantienen la fecha y los huecos de desayuno, comida y cena con bloques animados durante la carga, también al reintentar tras un error. Al terminar, la vista principal muestra tarjetas completas o el mensaje vacío; `/planner/day` muestra el editor.
- El encabezado del calendario muestra mes y año: **Octubre 2026** en un mes, **Octubre - Noviembre 2026** si cruza meses del mismo año, o **Diciembre 2026 - Enero 2027** cuando cruza años. Los días muestran un único título con el formato **Miércoles, 21 Oct**.
- En los editores diario y semanal, **seleccionar una receta en el modal la añade e inicia automáticamente el guardado del día**, sin pulsar Guardar. El selector se cierra y se muestra **Guardando…** durante la escritura, sin botón adicional. Se guardan los tres huecos del día de forma atómica, conservando las demás comidas, comensales y modos de preparación del borrador, sin modificar otras fechas. El editor semanal permanece abierto; el diario vuelve a `/planner` después de confirmar el guardado y liberar el bloqueo de salida. Un fallo conserva la receta seleccionada y permite reintentar con Guardar. Las eliminaciones y ajustes de preparación siguen mostrando **Cambios sin guardar** y **Guardar** hasta confirmarlos; quitar la última receta y guardar vacía ese día. Ambas rutas protegen los cambios pendientes al navegar.
- Se mantienen los botones **+** del encabezado y de cada comida ya creada, el modal de recetas con buscador, filtros, paginación y reintento, y el límite de cinco recetas distintas por hueco. No aparece **+ Añadir comida** bajo el día. La misma receta puede usarse en otros días o comidas, pero nunca dos veces en un mismo hueco, tampoco con otro modo de preparación ni variando mayúsculas del UUID. Se valida en la interfaz, en el servicio y en SQL.
- El modal usa `dialog` nativo: bloquea el scroll de fondo y restaura el foco al cerrarse; permite cerrar con Escape o pulsando fuera. Carga 20 recetas por lote, excluye de la selección las ya añadidas a ese hueco y conserva las tarjetas anteriores al reintentar una página adicional.
- Las recetas muestran el nombre enlazado al detalle en la misma pestaña, comensales con su icono y tipos de plato a la izquierda, y una **×** para quitarlas en el editor. Se pueden abrir en otra pestaña mediante los controles habituales del navegador. No se muestran cantidades de ingredientes. El selector de proporción o sobras aparece solo cuando los comensales originales no coinciden con los de esa comida.
- Los enlaces al detalle llevan `fromPlanner=today` desde la vista principal, `fromPlanner=day` desde el editor diario o `fromPlanner=week` desde el semanal; los semanales incluyen `plannerStart`. El calendario conserva su fecha inicial en `?start=AAAA-MM-DD`. El breadcrumb comienza en **Planificación** y añade **Día** o **Semanal** cuando procede, permitiendo volver a la página de origen. El origen y la fecha se conservan al recargar y consultar ingredientes desde la receta; las recetas abiertas desde el recetario mantienen su breadcrumb habitual.
- En modo de planificación, las recetas pendientes muestran **Nueva** a la derecha de la fila de comensales y tipo de plato, tanto al añadirlas como al recuperar comidas guardadas. El resumen consulta `pending` sin cargar ingredientes ni cantidades. Las tarjetas completas de hoy mantienen las etiquetas propias del listado.
- Cada comida conserva sus comensales y el modo elegido por receta. Las comidas nuevas usan dos comensales por defecto; no hay selector global de fecha ni comensales. La migración conserva los valores existentes.
- Los cambios pendientes se registran por fecha: guardar un día no marca como guardados los demás. Se pide confirmación al salir o cambiar de semana con cambios pendientes; los errores conservan el borrador para reintentar.
- Durante un guardado se bloquean los controles y la salida para evitar escrituras repetidas. En `/planner/day`, la navegación de vuelta solo se inicia después del éxito, de limpiar los cambios pendientes y de liberar el estado de guardado; por eso no aparece una confirmación de descarte tras guardar. Al eliminar la última receta también vuelve a `/planner`, mostrando el estado vacío y **Planificar Día**.
- Los borradores editables viven en el componente: no se persisten ni se recuperan después de descartar o recargar. La caché de comidas contiene selecciones guardadas, no cambios pendientes.
- Se compara el contenido actual con una copia del día guardado, ignorando huecos vacíos: deshacer una modificación o añadir y quitar la misma receta elimina el aviso y evita guardados innecesarios. Las entradas, identificadores y contadores por comida/fecha se derivan mediante un único `computed`.
- Las tres rutas requieren un editor autenticado, usan `noindex, nofollow` y permiten volver mediante el breadcrumb. Cerrar sesión o cambiar de usuario limpia el estado privado. No hay caché local persistente de comidas.
- `ScheduledMealService` consulta solo la fecha actual en `/planner` y `/planner/day`, y las siete fechas visibles en `/planner/week`, siempre restringidas al propietario. Usa `save_scheduled_day(date,jsonb)` para guardar un día. `scheduled_meals` tiene clave `(owner_id, meal_date, slot)`, RLS de propietario/editor y validaciones de comensales, tipos, modos, UUID, duplicados y límite de recetas. No hay una entidad que agrupe la semana.
- `ScheduledMealService` conserva hasta 56 fechas, incluidas las vacías, durante cinco minutos en memoria. Volver desde una receta reutiliza esas comidas sin consultarlas de nuevo; guardar sustituye la fecha afectada e invalida respuestas anteriores al guardado. Se comprueban permisos incluso al reutilizar comidas. No hay persistencia de comidas en `localStorage` ni se comparte la caché entre pestañas.
- `PlannerStateService` conserva durante cinco minutos hasta 300 tarjetas y 300 resúmenes, además de los filtros y hasta ocho resultados del selector con un máximo de 200 recetas cada uno. Reabrir el selector o volver del detalle reutiliza estos datos. Crear, editar, puntuar o eliminar una receta en esta aplicación invalida metadatos y resultados del selector, conservando las comidas. Ambas cachés se limpian al cambiar de usuario, cerrar sesión o revocarse permisos.
- Las cachés del planner están limitadas y separadas por usuario; devuelven copias para que la edición no modifique lo guardado en memoria. No se comparten entre pestañas ni sobreviven a recargar. La caducidad no inicia una consulta por sí sola mientras la pantalla permanece abierta: los cambios externos se recuperan en una consulta posterior con la entrada caducada o al recargar la web. Los resultados del selector de más de 200 recetas siguen siendo utilizables, pero esa ventana no se conserva para reabrirla.
- Las consultas de lectura del planner y selector reciben `AbortSignal`: cambiar filtros, cambiar de carga o abandonar/cerrar la vista cancela las peticiones que ya no sirven. Los guardados no se cancelan. Las respuestas tardías no repueblan cachés invalidadas.
- La migración `20261020000100_daily_meals.sql` transfiere las comidas antiguas a sus fechas. En rangos solapados gana el registro actualizado más recientemente por usuario y fecha, incluidos huecos vacíos; se quitan duplicados del mismo hueco conservando la primera entrada. Los favoritos no se convierten en comidas fechadas. Los datos antiguos se conservan como archivo sin acceso de navegador.
- No incluye texto libre en las comidas, generación automática de menús, menús individuales por persona ni sincronización en tiempo real. La lista de la compra usa las comidas guardadas mediante `/shopping`.

La nueva migración debe aplicarse después de las anteriores y antes de desplegar este frontend. Las pruebas locales no ejecutan migraciones ni confirman RLS en el proyecto remoto.

## Compra

La lista se guarda automáticamente en `localStorage` por proyecto y UUID del usuario. La usan las cuentas registradas. Añadir, cambiar cantidades, quitar y vaciar no leen ni escriben listas en Supabase. No se sincroniza entre dispositivos ni pestañas y desaparece al borrar los datos del navegador. La clave queda fuera de la limpieza de la caché general.

Se mantienen agrupación por categorías, cantidades reales, equivalencias e ingredientes derivados, selección manual y compartir como texto. Crear ingredientes desde el selector y calcular una lista desde planificación requieren administrador. El catálogo y el cálculo de planificación sí consultan Supabase.

Si falla el guardado local se conserva el borrador en memoria con reintento. Los cambios de cuenta descartan el estado anterior en memoria y cargan la lista correspondiente. Antes de cerrar con cambios sin persistir se avisa. La migración de perfiles elimina `shopping_lists` y `save_shopping_list`; las listas anteriores no se convierten automáticamente.

El cálculo por fechas conserva paginación completa, cancelación, deduplicación y caché en memoria de cinco minutos por administrador. Cambiar recetas, catálogo o planificación invalida sus resultados. Ver [PROFILES.md](PROFILES.md).

## Funcionalidades de ingredientes y elaboraciones

- Al activar **Permitir unidades**, la medida base y el contenido por unidad aparecen en la misma fila, también en móvil; la etiqueta **Medida base \*** se mantiene en una sola línea. Los inputs numéricos de la aplicación ocultan las flechas nativas de incremento y decremento.
- El detalle del ingrediente muestra **Por unidad: 150 g** o el volumen equivalente en ml cuando tiene una equivalencia configurada; si no la tiene, no muestra ese dato.
- La migración `20261027000200_ingredient_measures.sql` asigna inicialmente gramos a los ingredientes existentes, salvo Líquidos en mililitros, sin inventar equivalencias ni convertir sus cantidades. Las equivalencias se completan manualmente editando el ingrediente. Los registros históricos incompatibles conservan su medida marcada como guardada; pueden mantenerse, retirarse o trasladarse sin una conversión inventada.
- Las cantidades nuevas en unidades conservan `baseUnit` y `unitQuantity` como instantánea de la equivalencia utilizada. Editar después la configuración del ingrediente no cambia el peso de cantidades ya guardadas. Las recetas y componentes muestran la cantidad en unidades y su equivalente entre paréntesis; para cantidades antiguas sin instantánea se utiliza la equivalencia del catálogo cuando esté configurada.
- Listado con búsqueda, filtro de categoría, agrupación por categorías y número de resultados.
- Creación, edición y eliminación para editores autorizados.
- Las categorías del modelo son `Verdura`, `Fruta`, `Legumbre`, `Pescado`, `Carne`, `Lacteo`, `Cereal`, `Liquidos`, `FrutosSecos`, `Especia`, `Elaboracion` y `Otro`. `Liquidos` se muestra como **Líquidos** y `FrutosSecos` como **Frutos secos**. `INGREDIENT_CATEGORIES` centraliza la lista utilizada por formularios, filtros y validación de compra. Ambas categorías tienen iconos y están disponibles en la creación rápida desde recetas y compra. Requieren aplicar `20261021000100_ingredient_categories.sql`, que amplía el CHECK de ingredientes y la validación de listas guardadas sin modificar datos ni RLS.
- Una elaboración tiene componentes y cantidades propias y se puede utilizar en recetas como otro ingrediente.
- El editor de componentes usa el mismo formato de selección que los ingredientes de una receta: búsqueda por nombre desde dos caracteres o filtro por categoría, resultados agrupados con botón **+** y lista de seleccionados con categoría, botón de quitar y cantidades. No muestra todo el catálogo al entrar ni usa casillas. Excluye los componentes ya seleccionados, otras elaboraciones y el propio ingrediente editado. Quitar un componente borra su cantidad del borrador; volver a añadirlo empieza sin cantidad. Las cantidades de los demás componentes y las recuperadas al editar se conservan.
- Si no hay resultados se puede crear un componente simple desde el mismo editor, con nombre y categoría, sin cerrar la elaboración. Recetas y elaboraciones comparten la lógica de creación rápida: reutilizan el índice normalizado para evitar duplicados, bloquean envíos repetidos y conservan los datos tras errores. No se permite crear o seleccionar otra elaboración como componente mediante esta vía. Los controles de cantidad usan la misma cuadrícula adaptable en ambos formularios, con selector en una fila y valor/unidad debajo en móvil.
- Los ingredientes tienen **anotaciones propias opcionales**, editables en su formulario y visibles en su detalle cuando contienen texto. Conservan los saltos de línea y se cargan junto con los componentes, sin añadir texto al catálogo de búsqueda. El guardado utiliza la nueva firma de siete argumentos de `save_ingredient`; la firma de seis argumentos y las ediciones MCP conservan las anotaciones. Requiere `20261201000200_ingredient_annotations.sql`, preparada y probada localmente, sin confirmar su aplicación remota.
- El detalle muestra los componentes de la elaboración y las recetas donde se utiliza el ingrediente. En **Recetas con este ingrediente**, cada fila muestra el **nombre enlazado de la receta**, sus **tipos de plato** y la **cantidad de ese ingrediente guardada en ella**, sin tiempo de preparación. Si no tiene tipos muestra **Sin tipo de plato**. Mantiene g/ml, unidades con su equivalencia guardada y cucharadas de especias con equivalencia de 5 g. Si no hay cantidad se omite, sin aplicar el valor por defecto de Compra ni escalar por comensales. `RecipeService.getForIngredient` consulta nombre, `meal_types` y cantidades de `recipe_ingredients!inner`, conserva las instantáneas de equivalencias y completa la lectura paginada antes de mostrar el resultado, incluso con límites de API inferiores al tamaño solicitado. Las recetas relacionadas tienen carga, error y reintento independientes del detalle del ingrediente.
- Las claves foráneas impiden eliminar ingredientes referenciados por recetas o elaboraciones.
- El catálogo se solicita bajo demanda, solo con `id,name,category`, por páginas de hasta 200 filas ordenadas por ID. La siguiente página parte del número real de filas recibidas, para respetar límites de respuesta menores; solo la primera consulta pide recuento exacto. Se publica el catálogo completo al terminar, sin emitir páginas parciales que puedan borrar selecciones de formularios. Las cargas simultáneas se comparten y una carga fallida permite reintentar conservando el catálogo anterior.
- Los filtros de recetas crean su selector de ingredientes al mostrarse, ya que todos los controles están siempre visibles, también en el selector del planner. El catálogo resumido se comparte y se reutiliza entre pantallas. Abrir el catálogo, un formulario o un detalle de receta pide únicamente el resumen del catálogo. La composición y cantidades se consultan por ingrediente con `ensureDetails`, al abrir su detalle o editarlo; esas peticiones también se comparten y no se presentan resúmenes como detalles completos. Los formularios de edición esperan a recibir esa información. Crear o editar un ingrediente incorpora los datos confirmados al índice local sin refrescar todo el catálogo; una carga que ya estuviera en curso se reinicia para evitar datos antiguos y conserva el detalle guardado. Una recarga fallida o incompleta conserva el catálogo anterior y no convierte una escritura confirmada en un error.

## Autenticación, permisos y sesión

Supabase Auth permite Google y registro/acceso con correo y contraseña. El acceso Login está al pie del navbar y, con sesión, se sustituye por el perfil. El registro con correo pide un @usuario único, normalizado a minúsculas y confirmado en la misma transacción del alta de Auth. Las cuentas nuevas de Google eligen su @usuario al volver del proveedor, antes de ir a las recetas; las existentes conservan el suyo. La migración histórica de registro ya está aplicada según la confirmación del usuario y forma parte de la instalación consolidada actual. La actualización vigente exige guardar anotaciones mediante `save_recipe_comment`, valida la publicación al final de la transacción y rechaza puntuaciones fraccionarias o de texto.

- Los visitantes ven solo recetas Hechas, ingredientes, medias y aportaciones públicas.
- Los miembros gestionan nombre público, @usuario único, favoritas, pendientes de hacer, puntuaciones, aportaciones y compra local. El perfil separa el formulario de edición y las tres pestañas de Interacciones.
- Los administradores son los miembros de `private.recipe_editors`: editan recetas e ingredientes, publican, planifican, moderan y gestionan roles. No se puede retirar al último administrador.
- El perfil solo expone identificador y nombre, nunca correo. Las aportaciones se editan por su autor y se eliminan por su autor o un administrador. Las notas editoriales se importan como aportaciones de @marinerito y se muestran con la misma tarjeta que las notas nuevas, sin fecha y con el usuario como autor; el original se archiva para compatibilidad.
- RLS protege las tablas y Storage. Las funciones con `SECURITY DEFINER` comprueban expresamente la cuenta y el permiso; los ayudantes internos no son ejecutables desde el navegador.
- Angular y MCP usan claves públicas y la sesión del usuario, sin `service_role`. El estado y las respuestas pendientes se aíslan por cuenta y audiencia.

Los detalles de migración y el tratamiento de puntuaciones anteriores están en [PROFILES.md](PROFILES.md).

## Carga, caché y optimizaciones de acceso a datos

### Carga por sección y código bajo demanda

- `SupabaseService` centraliza el cliente y utiliza el transporte normal de Supabase. Se eliminó la cola global que serializaba peticiones y la clonación completa de respuestas.
- `LoadingService.run(operation, section)` registra operaciones concurrentes por sección. El estado continúa activo hasta finalizar todas las operaciones de esa sección, también si fallan.
- Listados, detalles, ingredientes, contadores, recetas relacionadas y formularios muestran sus propios estados. No hay un overlay global que bloquee toda la aplicación durante cualquier petición.
- Los listados de recetas e ingredientes mantienen visibles encabezados y filtros durante la carga y muestran tarjetas de precarga animadas con sus cuadrículas habituales; los contadores también usan bloques de precarga. Cargar más recetas conserva las tarjetas anteriores y añade bloques al final hasta recibir el siguiente lote. Los errores, resultados vacíos y reintentos conservan sus estados propios.
- Los detalles de receta e ingrediente muestran su estructura de imagen/icono, título, metadatos y secciones mientras esperan los datos. Los ingredientes de la receta y las recetas relacionadas del ingrediente cargan por separado, con precarga solo en su sección. Las páginas 404 no aparecen antes de resolver la consulta.
- `SkeletonComponent`, en `components/shared/skeleton/`, reutiliza bloques, tarjetas, filas y párrafos de precarga. Usa las variables visuales existentes y respeta `prefers-reduced-motion`. Los bloques son decorativos (`aria-hidden`); los contenedores usan `aria-busy` y los mensajes de carga para lectores de pantalla se presentan aparte. No genera datos ficticios ni cambia consultas o cachés.
- Se diferencian carga, vacío, elemento inexistente y error recuperable. Cargar más mantiene las tarjetas anteriores; los errores permiten reintentar.
- Las rutas de detalle, ingredientes, las tres páginas del planner, Compra, login y 404 se cargan con `loadComponent`. `PlannerPageComponent` contiene solo consulta y navegación; `PlannerEditorPageComponent` comparte la modificación entre `/planner/day` y `/planner/week` mediante los datos de la ruta. El formulario, el visor y el contenido plegable Añadir ingredientes de Compra usan `@defer`, y el optimizador de imágenes se importa al subir fotos nuevas.

### Caché de datos

- `CacheService` centraliza `localStorage` con el prefijo `laurel:cache:`, formato versionado y TTL en milisegundos. Leer una entrada no prolonga su caducidad.
- Los detalles completos y contadores tienen un TTL de 60 segundos, configurable por separado mediante `recipeDetailCacheTtlMs` y `recipeStatsCacheTtlMs` en ambos entornos, con claves separadas por proyecto Supabase y audiencia pública o UUID del administrador.
- Se limpian datos caducados o corruptos, con un máximo de 80 entradas y unos 2 MiB de texto serializado. La colección de detalles completos en memoria se limita a 40 recetas.
- Si el almacenamiento está bloqueado o lleno se usa respaldo en memoria, sujeto también a límites. Ante un error de cuota se liberan datos propios y se reintenta persistir.
- `clearData()` elimina la caché de datos sin borrar la sesión ni claves ajenas. La sesión tiene su TTL independiente y queda fuera de los límites de datos.
- Se comparten peticiones simultáneas al mismo detalle y a los contadores. Guardar, borrar o puntuar invalida las entradas correspondientes, y una respuesta antigua no puede sobrescribir una versión nueva o recuperar una receta borrada.
- Los resultados de intervalos de Compra usan una caché independiente en memoria, privada por sesión, de cinco minutos y hasta veinte entradas. No se escriben en `localStorage`. Comparten peticiones, devuelven copias y se invalidan por cambios de recetas, catálogo o comidas, como se detalla en Compra. La caché de comidas y el estado de navegación del planner mantienen sus límites propios.

### Guardado y contadores

- `get_recipe_stats()` obtiene total y pendientes en una consulta agregada. Los contadores se consultan cuando vence su caché o cuando una operación cambia los totales.
- `save_recipe_optimized(uuid,jsonb)` coordina el guardado completo, devuelve la versión e invalida contadores. Al publicar desde la web, el cuerpo se guarda como Por probar, se sincronizan fotos y `set_recipe_publication` valida la versión antes de hacerla pública.
- El guardado completo sincroniza fotos solo si hay cambios reales y realiza una lectura final del detalle y un aviso de cambio. Si no cambian fotos, orden ni textos alternativos, se omite su sincronización.
- `sync_recipe_photos(uuid,jsonb,jsonb)` sustituye los metadatos de fotos en una sola transacción, conserva sus IDs y comprueba que la versión leída no haya cambiado. `delete_recipe_with_photos(uuid)` borra la receta y registra los archivos por limpiar en la misma transacción. Solo tras confirmar el cambio se limpia Storage; un fallo de limpieza no revierte ni presenta como fallido un cambio ya confirmado. La cola `recipe_photo_cleanup`, restringida a editores, conserva los pendientes y se reintenta en posteriores modificaciones de fotos o borrados de recetas. Los archivos todavía referenciados no se borran. Si se pierde la respuesta de una sincronización, las subidas nuevas se conservan por precaución; algunas pueden quedar huérfanas si la transacción no llegó a confirmarse.
- `recipeFilterChanges` centraliza el mínimo de búsqueda, espera de 300 ms, controles y normalización de criterios del listado y selector del planner. `recipeFilterKey` comparte las comparaciones y claves de caché, ignorando el orden y duplicados de ingredientes. `IngredientService` normaliza los nombres una vez por actualización del catálogo y mantiene mapas por ID y nombre normalizado; filtros, formularios y catálogo reutilizan ese índice y conjuntos de IDs seleccionados.
- Si la receta se guarda pero falla una foto o la lectura final, se conserva el ID para reintentar como edición y evitar duplicados. Un fallo al refrescar contadores no se presenta como un fallo de un guardado ya confirmado.
- `set_recipe_preferences` guarda cambios parciales privados. Los votos recalculan media y recuento mediante trigger; cambiar solo favorita o pendiente no recalcula la media. `rate_recipe` queda como API compatible para puntuaciones personales.
- El componente de comunidad guarda la puntuación y refresca el detalle. El formulario editorial ya no contiene controles de puntuación.

Los cambios de otros usuarios no se sincronizan en tiempo real. El detalle y los contadores se revalidan conforme a sus cargas y TTL; el estado de navegación del listado tiene el comportamiento descrito en su sección.

Detalles de implementación, llamadas esperadas y pruebas: [OPTIMIZACION.md](OPTIMIZACION.md).

## Identidad visual, metadatos y despliegue

- La identidad visible es **Laurel**, con variables visuales compartidas, tipografías y componentes adaptados a las distintas resoluciones.
- Se incluyen favicon SVG, PNG e ICO y un icono para dispositivos Apple.
- Las recetas compartidas utilizan metadatos específicos entregados por `api/recipe-preview.js` en el HTML inicial. Las demás rutas conservan la tarjeta genérica estática de `src/index.html`.
- `vercel.json` conserva el framework Angular, la carpeta de salida y una reescritura general a `index.html`, precedida por la ruta `/recipes/:id` a la función de previsualización. La función incluye el HTML compilado y el entorno público de producción. Las rutas de detalle, login y desconocidas pueden abrirse directamente en el navegador.
- El dominio público configurado es `https://recipe-book-neon-two.vercel.app`. Las URLs de preview pueden tener protección de Vercel, pero esa autenticación no debe exigirse a visitantes del dominio público.

## Base de datos y migraciones

El esquema usa relaciones explícitas para ingredientes de receta, cantidades, pasos, cocinas, componentes de elaboraciones y fotos. La propuesta ampliada y el modelo relacional están documentados en [DB.md](DB.md); ese documento también incluye posibilidades futuras que no implican funcionalidades implementadas en la interfaz.

Para una instalación nueva, el orden de migraciones del repositorio es:

1. [20261015000100_initial_schema.sql](supabase/history/20261015000100_initial_schema.sql): esquema y guardados iniciales.
2. [20261016000100_recipe_photos.sql](supabase/history/20261016000100_recipe_photos.sql): fotos y bucket.
3. [20261016000100_recipe_servings.sql](supabase/history/20261016000100_recipe_servings.sql): comensales y guardado actualizado.
4. [20261018000100_editor_access.sql](supabase/history/20261018000100_editor_access.sql): grupo de editores, RLS y permisos de datos, RPC y Storage.
5. [20261019000100_recipe_query_optimization.sql](supabase/history/20261019000100_recipe_query_optimization.sql): contadores agregados y guardado optimizado.
6. [20261019000200_partial_recipe_rating.sql](supabase/history/20261019000200_partial_recipe_rating.sql): valoración parcial.
7. [20261019000300_meal_plans.sql](supabase/history/20261019000300_meal_plans.sql): planes y favoritos privados, validaciones y RLS de propietario/editor.
8. [20261019000400_unique_meal_plan_recipes.sql](supabase/history/20261019000400_unique_meal_plan_recipes.sql): impide recetas duplicadas en el mismo día y comida en nuevas escrituras.
9. [20261020000100_daily_meals.sql](supabase/history/20261020000100_daily_meals.sql): comidas privadas por fecha y hueco, migración de datos previos y retirada del acceso a los antiguos planes.
10. [20261020000200_recipe_ingredient_search.sql](supabase/history/20261020000200_recipe_ingredient_search.sql): búsqueda pública por ingredientes con orden por número de coincidencias antes de paginar.
11. [20261020000300_atomic_recipe_photos.sql](supabase/history/20261020000300_atomic_recipe_photos.sql): sincronización y borrado transaccionales, comprobación de versión de las fotos y cola privada de limpieza de archivos.
12. [20261020000400_shopping_lists.sql](supabase/history/20261020000400_shopping_lists.sql): lista de compra personal con RLS, guardado con versión y cálculo de apariciones desde las comidas planificadas.
13. [20261021000100_ingredient_categories.sql](supabase/history/20261021000100_ingredient_categories.sql): añade Líquidos y Frutos secos a ingredientes y a las instantáneas de compra; conserva datos y permisos.
16. [20261026000300_add_scheduled_recipe.sql](supabase/history/20261026000300_add_scheduled_recipe.sql): añade una receta desde su detalle a una comida guardada, de forma atómica, sin duplicados ni reemplazos del día completo.
18. [20261027000200_ingredient_measures.sql](supabase/history/20261027000200_ingredient_measures.sql): medida base obligatoria, equivalencia opcional por unidad, instantáneas en cantidades y cucharadas de 5 g solo para especias; conserva cantidades históricas y valida guardados y traslados.

Las migraciones necesarias deben aplicarse antes de desplegar la versión correspondiente del frontend. No volver a ejecutar las migraciones iniciales de forma aislada después de configurar la seguridad: contienen permisos antiguos de escritura anónima que la migración de editores reemplaza. La gestión de proyectos existentes, OAuth y miembros se explica en [SUPABASE.md](SUPABASE.md).

## Comprobaciones y ejecución

| Comando | Propósito |
| --- | --- |
| `npm start` | Servidor de desarrollo Angular. |
| `npm run build` | Compilación de producción. |
| `npm run lint` | Reglas TypeScript y plantillas. |
| `npm run test:session` | Caché, sesión, renovación, reanudación y permisos. |
| `npm run test:optimization` | Consultas, listado conservado, concurrencia, guardados, valoraciones parciales e imágenes. |
| `npm run test:assets` | Textos alternativos y dimensiones de los recursos de marca. |
| `node --test tests/recipe-preview.test.cjs` | Metadatos por receta, foto ordenada, imagen alternativa, escape HTML, errores de lectura, IDs inválidos y configuración de rutas de Vercel. |
| `npm run test:photos:sql` | Nueve pruebas SQL en PostgreSQL/WASM local de atomicidad, conflictos, borrado y permisos de fotos. Requiere instalar PGlite temporalmente como indica `OPTIMIZACION.md`. |
| `npm run test:measures` | Pruebas de configuración y validación de medidas, equivalencias guardadas, cucharadas de 5 g, totales por medida y migración SQL real, incluidos datos históricos y permisos. Requiere PGlite temporal. |
| `node --test tests/*.test.cjs` | Todas las pruebas del repositorio, incluidas las SQL locales cuando está disponible PGlite. |

## Mejoras y funcionalidades pendientes

Estas propuestas se han comentado, pero no deben describirse como implementadas:

- **Colecciones de recetas (solicitado el 27 de octubre de 2026):** permitir crear, renombrar y eliminar colecciones temáticas, añadir o quitar recetas y consultar las recetas de cada colección. Ejemplos: Navidad, Otoño o Para ver el fútbol. Una receta podrá pertenecer a varias colecciones; quitarla de una colección o eliminar la colección no eliminará la receta del recetario. Esta petición se centra en colecciones y no incluye por sí sola favoritos ni notas personales.
- **Versión imprimible y PDF (solicitado el 27 de octubre de 2026):** preparar una presentación para imprimir o guardar como PDF las recetas, el menú semanal y la lista de la compra. El documento deberá incluir el contenido correspondiente en un formato legible, sin menús, botones ni otros controles de la aplicación. Esta petición no incluye importación de recetas ni exportación e importación de copias de datos.
- **Protección frente a abuso:** límites de peticiones por IP y usuario, cuotas adicionales, límites de trabajo por petición y revisión de límites de autenticación y consumo en Supabase. La caché y los bloqueos del frontend no constituyen una defensa frente a llamadas directas. No se han configurado desde el repositorio reglas de rate limiting en Vercel ni límites personalizados de peticiones en Supabase. El firewall de Vercel no limita las consultas que el navegador envía directamente a Supabase.
- **API propia aplazada:** una capa intermedia, en Vercel Functions o Spring Boot, con contadores compartidos y restricciones de acceso directo se valorará solo en desarrollos posteriores. Actualmente no forma parte del trabajo autorizado ni de la arquitectura desplegable del repositorio.
- **Ingredientes:** reducir el refresco completo del catálogo que todavía realiza la modificación de un ingrediente y paginar en la interfaz las recetas relacionadas. El alta ya actualiza el índice local sin descargar de nuevo el catálogo; la carga selectiva, las peticiones compartidas y la lectura paginada también están implementadas. La edición aún espera al refresco posterior: un fallo de esa lectura puede presentarse como error pese a haberse confirmado la escritura.
- **Consultas:** extender la cancelación efectiva a los flujos que todavía no reciben `AbortSignal`, como los detalles y el catálogo de ingredientes. El listado principal ya aborta las lecturas y los refrescos por lotes al cambiar filtros, invalidarse o perder su último suscriptor; el planner y su selector también cancelan sus lecturas. Siguen pendientes la reducción de recuentos exactos repetidos de recetas y la revisión de índices y planes de ejecución con datos reales antes de añadirlos.
- **Imágenes:** miniaturas para tarjetas y optimización de fotos antiguas.
- **Interfaz:** reducir cálculos repetidos en otras plantillas cuando las mediciones lo justifiquen. El editor del planner ya deriva entradas, identificadores y contadores por fecha/comida mediante `computed`.
- **Conflictos de planificación entre pestañas/dispositivos:** `save_scheduled_day` bloquea por usuario y fecha para serializar escrituras, pero no compara una versión esperada. Un guardado del día completo basado en datos antiguos puede reemplazar otro posterior a la carga; no hay detección ni resolución de conflictos.
- **Referencias a recetas eliminadas:** los UUID de las recetas planificadas viven en JSON, sin clave foránea a `recipes`. Se valida su formato y la ausencia de duplicados, pero no su existencia. El estado actual presenta **Receta no disponible** y permite quitarla desde el editor; no hay limpieza automática de esas referencias.
- **Cambio de día con la página abierta:** la fecha de hoy se fija al montar el componente. No hay actualización automática a medianoche ni al recuperar el foco para cambiar esa fecha; una nueva entrada a la página calcula de nuevo el día local. Cualquier mejora debe conservar los borradores y no cambiar silenciosamente el día que se está editando.
- **Protección global del borrador de Compra:** el borrador sobrevive a navegar a otra página, pero el aviso de cierre solo está instalado mientras Compra está montada. Falta llevar esa protección al ámbito global o persistir un borrador local por usuario para evitar perderlo si se cierra o recarga desde otra ruta.
- **Consistencia del cálculo paginado de Compra:** cada página de la RPC es una consulta independiente. Si las comidas o las recetas cambian entre páginas, puede mezclarse información de momentos distintos sin que la validación detecte todos los casos. La caché reduce cálculos idénticos, pero no aporta una instantánea transaccional única; una futura respuesta agregada del servidor permitiría resolverlo.
- **Cálculos de Compra:** los cambios de fechas que producen intervalos distintos siguen consultándose inmediatamente y los cambios de contador vuelven a agrupar y ordenar la lista. Debounce para selecciones rápidas y evitar reordenar cuando solo cambia un contador siguen pendientes; la deduplicación y caché de intervalos idénticos sí están implementadas.
- **Evolución funcional:** exportación a otros formatos, información nutricional y ampliación de roles si se necesitan permisos distintos del grupo único de editores.
