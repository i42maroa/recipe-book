# Contexto del proyecto

Laurel gestiona recetas e ingredientes compartidos y listas de compra locales por cuenta y navegador. Angular consulta Supabase directamente con RLS; el MCP permite consultar y editar recetas e ingredientes con OAuth.

Actualizado el 16 de diciembre de 2026. Este documento describe lo implementado en el repositorio y las decisiones vigentes. Las migraciones de Supabase y la publicación de cada versión en Vercel se realizan por separado; este documento no confirma su estado remoto.

La optimización del 16 de diciembre requiere aplicar `20261216000100_performance.sql` antes de desplegar: añade consultas filtradas, colecciones paginadas, índices, guardados diferenciales y miniaturas privadas. Está probada localmente, sin aplicar a Supabase remoto. Las preferencias se consultan por las recetas visibles; los detalles resuelven únicamente los ingredientes necesarios. La portada de Mi colección usa agregaciones y sus listas cargan páginas de 20 tarjetas ordenadas en SQL. Los detalles de implementación, medición y compatibilidad están en [OPTIMIZACION.md](OPTIMIZACION.md).

La retirada del inventario requiere aplicar `20261211000100_remove_inventory.sql` antes de desplegar esta versión. Elimina las existencias y sus archivos históricos. Los detalles de aplicación están en [SUPABASE.md](SUPABASE.md).

La funcionalidad de perfiles, roles y publicación requiere además aplicar `20261211000200_profiles_publication.sql` antes de desplegar. [PROFILES.md](PROFILES.md) detalla migración, estados, permisos, compra local y pruebas.

La guía de migraciones está en [supabase/README.md](supabase/README.md). La instalación consolidada ya excluye la planificación. Para la base existente se ha preparado `20261214000100_remove_planning.sql`, que elimina comidas fechadas, planes archivados y sus RPCs. Este cambio no se ha aplicado al servidor.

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
| `/recipes` | Entrada con buscador y cuatro categorías, sin consultas automáticas. `?q=texto` busca por nombre y `?type=Desayuno`, `Entrante`, `Plato` o `Postre` abre el listado de esa categoría. |
| `/recipes/:id` | Detalle de una receta. |
| `/collection` | Mi colección: Favoritos y Pendientes de hacer de la cuenta. Requiere sesión. |
| `/collection/favorites` | Recetas favoritas de la cuenta, con acceso al detalle y acción para quitarlas de la lista. |
| `/collection/pending` | Recetas pendientes de hacer de la cuenta; quitarlas conserva favorito y valoración. |
| `/ingredients` | Catálogo de ingredientes y elaboraciones. |
| `/ingredients/:id` | Detalle, componentes y recetas relacionadas con un ingrediente. |
| `/shopping` | Compra local con guardado automático para cualquier cuenta registrada. |
| `/profile` | Nombre guardado como título y @usuario, con subcategorías en el navbar. |
| `/profile/edit` | Formulario para editar nombre y @usuario único. |
| `/profile/interactions` | Tres pestañas: Favoritas, Pendientes y Anotaciones. |
| `/profile/users` | Directorio de @usuarios, nombres, correos y roles, exclusivo de administradores. |
| `/login` | Callback de Supabase: procesa la sesión y abre el modal global sobre la pantalla de origen. No tiene página propia. |
| Cualquier ruta desconocida | Página 404, conservando la URL introducida. |

El componente raíz compone el navbar, el breadcrumb, el `router-outlet`, las notificaciones y el formulario cuando se abre.

- En escritorio, el navbar se presenta como una barra lateral con Recetas y Mi colección. Ingredientes se retira de la navegación principal; su catálogo, detalles y formularios siguen disponibles desde sus rutas y los enlaces de las recetas.
- En tablet y móvil, hasta 1120 px, un botón hamburguesa abre el menú sobre el contenido y ocupa la pantalla completa. Abrirlo no empuja el detalle hacia abajo y bloquea el scroll del fondo.
- Una barra inferior fija ofrece Recetas y Mi colección hasta 1120 px. Esos dos destinos no se duplican en el menú superior de estas resoluciones. Las rutas activas se indican visualmente y con `aria-current`. El contenido y los botones flotantes reservan espacio para la barra y el área segura del dispositivo.
- Mi colección está protegida por `memberGuard`: los visitantes abren el modal global sobre su pantalla actual y continúan a la lista solicitada después del acceso. Los enlaces privados abiertos directamente utilizan Recetas como fondo. Favoritos y Pendientes de hacer reutilizan las preferencias personales existentes con RLS; no necesitan una tabla o migración nueva. La portada cuenta ambas listas sin descargar recetas y cada lista carga solo sus tarjetas.
- El menú se cierra al navegar o pulsar Escape y contiene el foco del teclado mientras está abierto en estas resoluciones.
- Las acciones **Editar** y **Eliminar** aparecen en el navbar, en filas separadas bajo las opciones principales, con iconos y solo para editores autorizados cuando hay un detalle cargado. Forman un grupo de edición separado por otra línea horizontal. Las puntuaciones personales se gestionan desde el bloque de comunidad del detalle.
- **Perfil** aparece en la navegación principal con sesión iniciada. **Cerrar sesión** queda justo debajo, separado por una línea horizontal, y lleva al listado público de recetas al completarse. Al pie del navbar se conservan el nombre y el correo de la cuenta.
- Se mantienen el breadcrumb y los accesos contextuales entre recetas e ingredientes. Hay accesos flotantes de creación en resoluciones pequeñas para los editores.
- **Compra** enlaza con `/shopping` para cualquier cuenta registrada y tiene su propio breadcrumb. Sus listas se guardan por cuenta y navegador.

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

- Recetas ofrece dos búsquedas independientes: por nombre, sin botón y automática desde dos caracteres tras 300 ms; y específica, con categorías, dificultad e ingredientes, en ese orden. Solo precarga el catálogo de ingredientes; no consulta recetas, preferencias ni contadores administrativos al entrar.
- La búsqueda específica mantiene una selección pendiente de categoría, dificultad e ingredientes. Sus cambios no modifican el listado ni disparan consultas hasta pulsar **Buscar**. Las categorías son botones seleccionables: Desayunos, Aperitivos (`Entrante`), Platos principales y Postres; pulsar de nuevo la seleccionada la desactiva. Se admite buscar por cualquiera de los tres criterios o combinarlos; un formulario sin criterios muestra un error y no consulta todas las recetas.
- `DifficultySliderComponent` presenta un deslizador nativo con teclado y cuatro posiciones: Desactivado, Fácil, Medio y Difícil. Una llama cambia de tamaño e intensidad según la posición; Desactivado muestra una silueta gris y no filtra dificultad. Medio se corresponde con el valor de datos `Media`. Los textos y `aria-valuetext` identifican la selección sin depender del color.
- La búsqueda por nombre usa `q` y no aplica los filtros pendientes de la específica. **Buscar** cancela cualquier búsqueda por nombre pendiente, limpia el nombre y aplica todos los filtros específicos en una sola actualización. La URL utiliza `type`, `difficulty` e `ingredients` (IDs separados por comas) para recuperar la búsqueda al volver del detalle. Limpiar el nombre desconecta primero la lectura sin consultar el catálogo completo.
- Una búsqueda carga hasta 20 recetas filtradas; **Cargar más recetas** añade lotes de 10. Aplicar otros criterios cancela la lectura anterior antes de cambiar filtros. El acceso principal **Recetas** vuelve a la entrada. Categorías y dificultades desconocidas en la URL se ignoran.
- El buscador consulta únicamente el nombre de la receta, sin distinguir mayúsculas y minúsculas. No busca dentro de los ingredientes.
- Un filtro independiente permite buscar ingredientes por nombre (mínimo dos caracteres, sin distinguir acentos ni mayúsculas), seleccionarlos como etiquetas y quitarlos individualmente. Las recetas deben contener al menos uno de los ingredientes seleccionados directamente en su lista; no se expanden componentes de elaboraciones. Primero aparecen las que contienen más ingredientes seleccionados y los empates usan el orden elegido. La RPC `search_recipes_by_ingredients` ordena antes de paginar y conserva RLS, los filtros restantes y los campos resumidos de las tarjetas.
- Las etiquetas de ingredientes tienen fondo blanco dentro del contenedor verde. Se conservan al navegar al detalle y volver, y **Recetas guardadas** limpia también la selección y el texto del buscador de ingredientes.
- Dentro de las tarjetas, las etiquetas usan la variante `card-tag`: tamaño de letra de 10 px, relleno de 3 × 8 px, fondo verde principal y texto blanco. Conservan el ajuste de línea para nombres largos; las etiquetas del filtro mantienen su presentación habitual.
- La consulta filtrada incluye `matched_ingredients:recipe_ingredients(ingredient_id,ingredients(name))` y selecciona en Angular las coincidencias con los IDs del filtro. La RPC mantiene la búsqueda, el orden y la paginación de las recetas en el servidor; solo las etiquetas se calculan en el cliente. No aplicar `.in('matched_ingredients.ingredient_id', ...)`: el proyecto remoto devuelve HTTP 400 / PostgreSQL `42703` (`column pgrst_call.ingredient_id does not exist`) con ese filtro embebido en la RPC. La selección sin ese filtro fue comprobada mediante una consulta pública real y devuelve HTTP 200. Se conserva independiente `recipe_ingredients(count)` para el total de ingredientes, sin cantidades ni detalles completos y sin migración nueva. Las consultas sin filtro de ingredientes mantienen la selección resumida anterior.
- Se mantiene un mínimo de dos caracteres, una espera de 300 ms y el escape de comodines. Vaciar el buscador elimina la búsqueda.
- El formulario específico con fondo verde suave agrupa categorías, llama de dificultad e ingredientes. Permanece visible al mostrar resultados para preparar otra búsqueda. **Orden** aparece a la derecha del título del listado y utiliza exclusivamente los filtros ya aplicados, aunque el formulario tenga cambios pendientes.
- No se muestra un selector de estado de publicación. Solo los administradores ven los contadores **Creadas**, **Por probar** y **Hechas**, con `aria-pressed`. Cambiar de estado conserva los criterios aplicados y el orden; los botones admiten clic, Enter y Espacio.
- Los filtros se aplican en una sola actualización de `RecipeListService`, después de desconectar la lectura anterior. `nameSearchReset` cancela el debounce del nombre al enviar el formulario específico o cambiar la URL, evitando consultas intermedias y respuestas obsoletas. Repetir una búsqueda con los mismos criterios no fuerza otra consulta.
- **Buscar** espera a que se rendericen los resultados y desplaza suavemente hasta la primera receta, con margen para la cabecera móvil. Repetir la misma búsqueda vuelve a desplazar sin recargar. Si no hay recetas o falla la carga, muestra la zona de resultados o el error; respeta la preferencia del sistema de reducir movimiento. La navegación de esta acción usa `scroll: 'manual'` para evitar un salto previo al inicio; Atrás mantiene la restauración habitual.
- La ordenación permite más recientes, nombre A–Z, mejor puntuación o menor tiempo.
- Los contadores administrativos muestran los totales por estado del recetario, no el número de resultados de la búsqueda actual. Se obtienen juntos mediante `get_recipe_stats`, con caché por audiencia. Requieren `20261211000300_recipe_status_stats.sql`; miembros y visitantes no muestran ni solicitan este bloque.
- `RecipeCard` es un modelo resumido para tarjetas: incluye los campos visibles, el número de ingredientes y los metadatos de fotos. El listado no descarga pasos, cantidades, anotaciones ni URL de origen y no guarda tarjetas como si fueran detalles completos.

### Conservación del listado al navegar

`RecipeListService` conserva en memoria una colección con búsqueda, filtros, orden, tarjetas cargadas y posición de paginación. El componente guarda el scroll antes de salir y lo restaura tras renderizar el listado, al volver con Atrás, breadcrumb o navbar, también en móvil.

Volver sin cambios reutiliza las tarjetas sin consultar de nuevo las recetas. Si en esta aplicación se ha creado, editado, puntuado o eliminado una receta, se refresca toda la ventana previamente cargada, manteniendo filtros y scroll. Las ventanas grandes se recuperan por lotes y los cambios de filtro reinician la paginación.

Este estado no se guarda en `localStorage` y se pierde al recargar la web. No recibe actualizaciones en tiempo real de otras pestañas o usuarios. Las cargas interrumpidas y las respuestas antiguas no sustituyen la colección actual.

### Detalle, formularios y acciones

- Requiere `20261201000400_recipe_ingredient_alternatives.sql`, preparada y probada localmente, sin aplicar a Supabase remoto. Las lecturas de listado, detalle y tarjetas reintentan sin alternativas cuando Supabase devuelve un error de esquema de esa relación (`PGRST200`, `PGRST205`, `42P01` o `42703`). El resto de errores se mantiene visible. Mientras no está disponible, el editor conserva el funcionamiento anterior y los guardados omiten las alternativas que no se han podido leer; no se aceptan alternativas nuevas silenciosamente. Tras instalar la migración debe recargarse la aplicación.
- Tras instalar la migración, PostgREST también detecta una relación indirecta entre recetas e ingredientes y entre sus relaciones intermedias. Las consultas fijan explícitamente `recipe_ingredients_recipe_id_fkey`, `recipe_ingredients_ingredient_id_fkey` y las claves de alternativas para evitar `PGRST201`; se aplica al listado, detalle, filtros, recetas relacionadas y lectura MCP. El 2 de diciembre de 2026 se comprobaron esas lecturas contra Supabase con la relación de alternativas disponible, sin errores ni escrituras remotas.

- El detalle presenta fotos, datos generales, ingredientes y cantidades, comensales, pasos, anotaciones, valoración y enlace de origen cuando existe. Los ingredientes se muestran en grupos de importancia: **Principales**, **Secundarios** y **Opcionales**, en ese orden y alfabéticamente dentro de cada grupo. Omite grupos vacíos y encabezados de categoría; elaboraciones y especias siguen su importancia dentro de la receta, sin prioridad especial.
- La importancia se guarda en `recipe_ingredients.role` y se traduce a `Recipe.ingredientRoles` por ID. El formulario permite elegir **Principal**, **Secundario** u **Opcional** en cada ingrediente seleccionado y agrupa la selección con el mismo orden del detalle. Los nuevos ingredientes comienzan como principales; quitar y volver a añadir uno restablece esa importancia. Cambiarla conserva las cantidades de los demás ingredientes. La migración `20261201000300_recipe_ingredient_roles.sql` asigna **Principal** a todas las relaciones existentes y mantiene cantidades, equivalencias, componentes y datos de recetas. `save_recipe` conserva roles omitidos por clientes anteriores y ediciones MCP; los ingredientes nuevos sin rol explícito reciben principal. Preparada y probada localmente, sin aplicar a Supabase remoto.
- El listado de ingredientes del detalle de receta tiene 16 px de padding a cada lado, tanto en escritorio como en móvil. Los nombres y las cantidades mantienen esa separación lateral; el título Ingredientes y los comensales conservan su alineación original, sin ese padding.
- En móvil y tablet (hasta 1120 px), el detalle usa texto principal de 16 px, datos secundarios de 14 px y títulos de sección de 22 px. El detalle de ingredientes aplica también los tamaños mayores en componentes y recetas relacionadas. En móvil (hasta 760 px), Ingredientes y Preparación se apilan en una sola columna, también durante la precarga. Las cabeceras y etiquetas admiten varias filas para conservar la lectura con el texto ampliado.
- El encabezado del detalle reúne la puntuación y los metadatos antes de Ingredientes y Preparación, también en escritorio. La puntuación está centrada horizontalmente en su fila, con 8 px de padding superior, y ya no aparece al final de la receta. Las recetas sin puntuación muestran **Sin valorar**.
- Si no hay pasos con contenido, no se muestra la sección Preparación ni el texto Sin pasos. Ingredientes ocupa entonces una sola columna a todo el ancho, sin reservar una columna vacía. Los pasos vacíos o compuestos solo por espacios se omiten; los demás mantienen su orden y se numeran consecutivamente.
- En móvil (hasta 760 px), el encabezado tiene cuatro filas: nombre y tipos de plato a la derecha; dificultad ampliada a 16 px, tiempo y Compartir a la derecha; cocinas, Fitness y Por probar cuando correspondan; y puntuación con estrella o Sin valorar. Los nombres largos y las etiquetas admiten varias líneas dentro de su fila sin desbordar.
- **Puntuar** aparece en las acciones del navbar para cualquier cuenta registrada en recetas publicadas. Recupera el formulario anterior de diez estrellas bajo la puntuación del encabezado, con Guardar y Cancelar, y lo enfoca al abrirlo. Carga el voto propio, lo guarda en `recipe_preferences` y refresca la media pública sin cambiar el estado editorial. Durante el guardado se bloquean las acciones y un error conserva la selección.
- La estrella de la esquina superior derecha de la foto añade o quita favoritas. Las acciones del navbar permiten marcar pendientes de hacer y abrir un diálogo para **Añadir anotación** o **Modificar anotación** si ya hay una propia; la eliminación está dentro del modal. Las anotaciones públicas aparecen bajo la receta en tarjetas, con el texto a la izquierda y un círculo de avatar y @usuario a la derecha, sin botones de editar o eliminar en las listas. Los detalles están en [PROFILES.md](PROFILES.md#interacciones-en-el-detalle-de-una-receta).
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

## Compra

La lista se guarda automáticamente en `localStorage` por proyecto y UUID del usuario. La usan las cuentas registradas. Añadir, cambiar cantidades, quitar y vaciar no leen ni escriben listas en Supabase. No se sincroniza entre dispositivos ni pestañas y desaparece al borrar los datos del navegador. La clave queda fuera de la limpieza de la caché general.

Se mantienen agrupación por categorías, cantidades reales, equivalencias e ingredientes derivados, selección manual y compartir como texto. Crear ingredientes desde el selector requiere administrador. El catálogo consulta Supabase.

Si falla el guardado local se conserva el borrador en memoria con reintento. Los cambios de cuenta descartan el estado anterior en memoria y cargan la lista correspondiente. Antes de cerrar con cambios sin persistir se avisa. La migración de perfiles elimina `shopping_lists` y `save_shopping_list`; las listas anteriores no se convierten automáticamente.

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
- Los filtros de recetas crean su selector de ingredientes al mostrarse, ya que todos los controles están siempre visibles. El catálogo resumido se comparte y se reutiliza entre pantallas. Abrir el catálogo, un formulario o un detalle de receta pide únicamente el resumen del catálogo. La composición y cantidades se consultan por ingrediente con `ensureDetails`, al abrir su detalle o editarlo; esas peticiones también se comparten y no se presentan resúmenes como detalles completos. Los formularios de edición esperan a recibir esa información. Crear o editar un ingrediente incorpora los datos confirmados al índice local sin refrescar todo el catálogo; una carga que ya estuviera en curso se reinicia para evitar datos antiguos y conserva el detalle guardado. Una recarga fallida o incompleta conserva el catálogo anterior y no convierte una escritura confirmada en un error.

## Autenticación, permisos y sesión

Supabase Auth permite Google y registro/acceso con correo y contraseña. El botón Login del navbar abre un modal global sobre la pantalla actual y, con sesión, se sustituye por el perfil. El registro con correo pide un @usuario único, normalizado a minúsculas y confirmado en la misma transacción del alta de Auth. Las cuentas nuevas de Google eligen su @usuario en el mismo modal; las existentes conservan el suyo. Al completar el acceso se cierra el modal y continúa la pantalla solicitada. La actualización vigente exige guardar anotaciones mediante `save_recipe_comment`, valida la publicación al final de la transacción y rechaza puntuaciones fraccionarias o de texto.

`LoginDialogService` coordina las entradas desde navegación, acciones y guards. `/login` conserva el callback autorizado en Supabase y procesa la sesión antes de recuperar la ruta interna de origen desde `sessionStorage`. Tolera la segunda navegación que provoca el SDK al limpiar el fragmento de tokens. El consentimiento MCP utiliza el mismo modal y mantiene su identificador de autorización en la ruta de origen. El diálogo se carga bajo demanda, bloquea el scroll del fondo, contiene el foco y admite cierre con Escape o botón cuando no hay un envío pendiente.

- Los visitantes ven solo recetas Hechas, ingredientes, medias y aportaciones públicas.
- Los miembros gestionan nombre público, @usuario único, favoritas, pendientes de hacer, puntuaciones, aportaciones y compra local. El perfil separa el formulario de edición y las tres pestañas de Interacciones.
- Los administradores son los miembros de `private.recipe_editors`: editan recetas e ingredientes, publican, moderan y gestionan roles. No se puede retirar al último administrador.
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
- Las rutas de detalle, ingredientes, Compra, login y 404 se cargan con `loadComponent`. El formulario, el visor y el contenido plegable Añadir ingredientes de Compra usan `@defer`, y el optimizador de imágenes se importa al subir fotos nuevas.

### Caché de datos

- `CacheService` centraliza `localStorage` con el prefijo `laurel:cache:`, formato versionado y TTL en milisegundos. Leer una entrada no prolonga su caducidad.
- Los detalles completos y contadores tienen un TTL de 60 segundos, configurable por separado mediante `recipeDetailCacheTtlMs` y `recipeStatsCacheTtlMs` en ambos entornos, con claves separadas por proyecto Supabase y audiencia pública o UUID del administrador.
- Se limpian datos caducados o corruptos, con un máximo de 80 entradas y unos 2 MiB de texto serializado. La colección de detalles completos en memoria se limita a 40 recetas.
- Si el almacenamiento está bloqueado o lleno se usa respaldo en memoria, sujeto también a límites. Ante un error de cuota se liberan datos propios y se reintenta persistir.
- `clearData()` elimina la caché de datos sin borrar la sesión ni claves ajenas. La sesión tiene su TTL independiente y queda fuera de los límites de datos.
- Se comparten peticiones simultáneas al mismo detalle y a los contadores. Guardar, borrar o puntuar invalida las entradas correspondientes, y una respuesta antigua no puede sobrescribir una versión nueva o recuperar una receta borrada.

### Guardado y contadores

- `get_recipe_stats()` obtiene total y pendientes en una consulta agregada. Los contadores se consultan cuando vence su caché o cuando una operación cambia los totales.
- `save_recipe_optimized(uuid,jsonb)` coordina el guardado completo, devuelve la versión e invalida contadores. Al publicar desde la web, el cuerpo se guarda como Por probar, se sincronizan fotos y `set_recipe_publication` valida la versión antes de hacerla pública.
- El guardado completo sincroniza fotos solo si hay cambios reales y realiza una lectura final del detalle y un aviso de cambio. Si no cambian fotos, orden ni textos alternativos, se omite su sincronización.
- `sync_recipe_photos(uuid,jsonb,jsonb)` sustituye los metadatos de fotos en una sola transacción, conserva sus IDs y comprueba que la versión leída no haya cambiado. `delete_recipe_with_photos(uuid)` borra la receta y registra los archivos por limpiar en la misma transacción. Solo tras confirmar el cambio se limpia Storage; un fallo de limpieza no revierte ni presenta como fallido un cambio ya confirmado. La cola `recipe_photo_cleanup`, restringida a editores, conserva los pendientes y se reintenta en posteriores modificaciones de fotos o borrados de recetas. Los archivos todavía referenciados no se borran. Si se pierde la respuesta de una sincronización, las subidas nuevas se conservan por precaución; algunas pueden quedar huérfanas si la transacción no llegó a confirmarse.
- `recipeFilterChanges` centraliza el mínimo de búsqueda, espera de 300 ms, controles y normalización de criterios del listado. `recipeFilterKey` comparte las comparaciones y claves de caché, ignorando el orden y duplicados de ingredientes. `IngredientService` normaliza los nombres una vez por actualización del catálogo y mantiene mapas por ID y nombre normalizado; filtros, formularios y catálogo reutilizan ese índice y conjuntos de IDs seleccionados.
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
10. [20261020000200_recipe_ingredient_search.sql](supabase/history/20261020000200_recipe_ingredient_search.sql): búsqueda pública por ingredientes con orden por número de coincidencias antes de paginar.
11. [20261020000300_atomic_recipe_photos.sql](supabase/history/20261020000300_atomic_recipe_photos.sql): sincronización y borrado transaccionales, comprobación de versión de las fotos y cola privada de limpieza de archivos.
13. [20261021000100_ingredient_categories.sql](supabase/history/20261021000100_ingredient_categories.sql): añade Líquidos y Frutos secos a ingredientes y a las instantáneas de compra; conserva datos y permisos.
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
- **Consultas:** extender la cancelación efectiva a los flujos que todavía no reciben `AbortSignal`, como los detalles y el catálogo de ingredientes. El listado principal ya aborta las lecturas y los refrescos por lotes al cambiar filtros, invalidarse o perder su último suscriptor. Siguen pendientes la reducción de recuentos exactos repetidos de recetas y la revisión de índices y planes de ejecución con datos reales antes de añadirlos.
- **Imágenes:** miniaturas para tarjetas y optimización de fotos antiguas.
- **Interfaz:** reducir cálculos repetidos en otras plantillas cuando las mediciones lo justifiquen.
- **Cambio de día con la página abierta:** la fecha de hoy se fija al montar el componente. No hay actualización automática a medianoche ni al recuperar el foco para cambiar esa fecha; una nueva entrada a la página calcula de nuevo el día local. Cualquier mejora debe conservar los borradores y no cambiar silenciosamente el día que se está editando.
- **Protección global del borrador de Compra:** el borrador sobrevive a navegar a otra página, pero el aviso de cierre solo está instalado mientras Compra está montada. Falta llevar esa protección al ámbito global o persistir un borrador local por usuario para evitar perderlo si se cierra o recarga desde otra ruta.
- **Consistencia del cálculo paginado de Compra:** cada página de la RPC es una consulta independiente. Si las comidas o las recetas cambian entre páginas, puede mezclarse información de momentos distintos sin que la validación detecte todos los casos. La caché reduce cálculos idénticos, pero no aporta una instantánea transaccional única; una futura respuesta agregada del servidor permitiría resolverlo.
- **Evolución funcional:** exportación a otros formatos, información nutricional y ampliación de roles si se necesitan permisos distintos del grupo único de editores.
