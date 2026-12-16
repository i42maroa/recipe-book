# Optimización de carga y llamadas

## Correcciones tras la revisión funcional del 16 de diciembre

Las colecciones mantienen «Cargar más recetas» cuando se eliminan todas las tarjetas cargadas y todavía quedan recetas en el servidor. Solo se muestra el estado vacío cuando no queda ninguna página disponible. Se conserva el desplazamiento del servidor ajustado por cada eliminación, tanto en Favoritos como en Pendientes.

Las imágenes de tarjetas, detalle y visor incorporan `RecipePhotoDirective`. Ante un error de carga renuevan su URL firmada y reintentan una sola vez por foto mostrada. La renovación evita reutilizar el token rechazado aunque la caché aún lo considere vigente; errores simultáneos de la misma ruta comparten la petición y reutilizan una renovación ya completada. Las miniaturas renuevan su propia ruta. Un cambio de foto o la destrucción del elemento descarta la respuesta anterior; una ruta ausente, un acceso denegado o una firma idéntica no provocan un bucle.

Son cambios del frontend y no requieren una migración nueva. Las regresiones están cubiertas por `tests/collection.test.cjs`, `tests/photo-cache.test.cjs` y `tests/recipe-photo-recovery.test.cjs`. Después de `npm run build`, `npm run test:browser:recovery` ejecuta las reproducciones en Chrome con datos locales interceptados: paginación, recuperación de errores, última página visible eliminada, ingredientes por necesidad y foto caducada. No modifica datos reales ni necesita conexión con Supabase; admite `CHROME_PATH` para indicar el ejecutable de Chrome/Chromium.

## Revisión del 16 de diciembre de 2026

Aplicar [20261216000100_performance.sql](supabase/migrations/20261216000100_performance.sql) después de las migraciones anteriores y antes de desplegar Angular y el MCP. La instalación consolidada del día 11 sigue siendo la base; esta optimización es incremental. Se ha validado localmente, sin modificar Supabase remoto.

- `save_recipe_optimized` compara el estado editorial antes y después bajo bloqueo: cambiar solo el nombre no consulta contadores; crear o cambiar entre `draft`, `testing` y `published` sí. La publicación posterior a las fotos invalida también las estadísticas, aunque el guardado previo conserve `testing`.
- `search_recipes_filtered` recibe nombre, estado, categoría, dificultad y tiempo. Filtra antes de agrupar y une búsquedas indexadas de ingredientes y alternativas con `UNION`, conservando una coincidencia por ingrediente original. La RPC anterior conserva su firma para clientes existentes. Los nuevos frontend y MCP usan la función filtrada.
- Los índices incluyen nombres mediante `pg_trgm`, ordenaciones por estado, tipos de plato y las relaciones inversas de componentes y cocinas. Los patrones de dos caracteres siguen siendo válidos; no se garantiza que aprovechen trigramas. Los lotes posteriores de una búsqueda reutilizan su total exacto durante cinco minutos y se invalidan por cambios.
- Mi colección cuenta favoritos y pendientes con una agregación. Sus listas solicitan páginas de 20 recetas ordenadas en SQL. Las preferencias se consultan por los IDs visibles, se comparten lecturas iguales y se reutilizan durante un minuto, con separación por cuenta. Las respuestas anteriores a una escritura no restauran sus valores viejos.
- Los detalles de ingredientes y recetas cargan solo los ingredientes referenciados. Los selectores y el catálogo mantienen su carga completa independiente; una colección parcial no se marca como catálogo completo.
- Los guardados conservan ingredientes, alternativas, pasos, cocinas y componentes que no han cambiado, dentro de la misma transacción y con las validaciones anteriores. No se borran y recrean relaciones al modificar solo el nombre.
- Las nuevas fotos JPEG/PNG pueden generar una miniatura WebP de 640 píxeles además del original optimizado. Las tarjetas firman la miniatura y el detalle firma el original. Ambos archivos tienen las mismas reglas de publicación y se encolan para borrado juntos; las fotos existentes y formatos animados siguen funcionando con el original. No se necesita un plan de transformación de imágenes de Storage.
- Las URLs firmadas se reutilizan en memoria por ruta, cuenta y permisos, con máximo de 500 rutas. Se renuevan a los nueve minutos para dejar margen a los cinco minutos de una ventana del listado. Los navegadores reciben el HTML de la SPA sin consultas previas de preview; solo lectores de enlaces y rastreadores generan metadatos. Se conserva `no-store` para evitar previews compartidas tras despublicar.
- La caché persistente realiza una limpieza por escritura de datos y reutiliza metadatos ya deserializados. La compra local escucha cambios entre pestañas, utiliza Web Locks cuando está disponible y conserva el borrador si detecta una escritura ajena. Sin Web Locks, la comparación previa no sustituye a una exclusión mutua entre escrituras estrictamente simultáneas.

Validación: `npm test`, `npm run lint`, `npm run build` y `npm run benchmark:performance` con una versión de Node compatible con Angular 22 (se utiliza Node 24). Las pruebas SQL nuevas usan PGlite y la extensión `pg_trgm`; no simulan las funciones ni las políticas.

Medición local de referencia: 5000 recetas, 30000 relaciones de ingredientes y 90000 alternativas. La búsqueda de un ingrediente combinada con categoría, con `EXPLAIN (ANALYZE, BUFFERS)`, dio medianas de cinco ejecuciones calientes de 20,305 ms para la RPC anterior y 2,710 ms para la nueva. Se comprueba que ambas devuelven los mismos IDs y orden. Es una medición sintética en PostgreSQL embebido, sin la latencia HTTP ni la identidad RLS de producción; no es una promesa de tiempos del servidor. El comando de benchmark genera el plan en `.angular/performance-plan.json` y permite repetir la comparación.

Las secciones siguientes documentan las revisiones anteriores; esta sección describe los cambios vigentes sobre ellas.

## Entrada de Recetas por categorías

`/recipes` separa la búsqueda automática por nombre (dos caracteres, 300 ms) de la específica. Esta última agrupa categorías, dificultad mediante una llama con cuatro posiciones e ingredientes. Sus selecciones son pendientes y no consultan recetas hasta pulsar **Buscar**; se aplican juntas en una sola petición. Solo se precarga el catálogo de ingredientes para ofrecer sugerencias. El nombre utiliza `q`; la específica guarda `type`, `difficulty` e `ingredients`. Al enviar la específica se cancela cualquier debounce de nombre pendiente. Las búsquedas sin criterios nunca solicitan todas las recetas. Los aperitivos utilizan el tipo existente `Entrante`; no se requiere una migración.

La propia ruta de Recetas utiliza `loadComponent`, para cargar su interfaz bajo demanda sin aumentar el paquete inicial de las demás pantallas. Preferencias y contadores esperan a que haya una búsqueda activa.

Aplicar criterios desconecta primero la lectura y cancela su transporte antes de actualizar filtros. Cambiar el orden usa los criterios aplicados y no los pendientes. Los contadores administrativos conservan los criterios al cambiar de estado. Atrás desde el detalle recupera la URL, filtros, orden, ventana paginada y scroll guardados; el acceso principal Recetas vuelve a la entrada. `tests/recipe-browse.test.cjs` comprueba peticiones reales del servicio, filtros pendientes, envío conjunto, cancelación, búsqueda automática, dificultad desactivada y restauración.

## Revisión tras retirar el inventario

Los listados sin filtro de ingredientes solicitan únicamente los recuentos de ingredientes y alternativas. Ya no descargan los nombres e IDs de todos ellos para comparar existencias. Los nombres se consultan al activar el filtro de ingredientes, incluidas las coincidencias con alternativas; los detalles completos siguen cargándose al abrir la receta.

El recuento de alternativas conserva la acción **Ver alternativas** en el detalle de una receta.

Se retira también la opción de ocultar el filtro de ingredientes, utilizada por los selectores de inventario eliminados. Estos cambios no requieren migraciones ni modifican datos guardados. Las pruebas verifican los campos solicitados, las coincidencias por alternativas, las fotos, la compatibilidad con esquemas anteriores y la reutilización de caché.

## Aplicación en Supabase

Ejecuta [20261019000100_recipe_query_optimization.sql](supabase/history/20261019000100_recipe_query_optimization.sql) en SQL Editor después de las migraciones anteriores y antes de desplegar este frontend. La migración conserva los datos, los miembros y las políticas existentes.

- `get_recipe_stats()` devuelve total y pendientes en una sola consulta agregada. Se permite su ejecución pública para mantener la lectura pública.
- `save_recipe_optimized(uuid,jsonb)` llama a `save_recipe` dentro de la misma transacción y compara el estado pendiente anterior con el nuevo. Solo los usuarios autenticados pueden ejecutarla y todas sus escrituras siguen sujetas a RLS. El estado anterior se lee y bloquea en el servidor para no decidir el refresco de contadores con una caché local obsoleta.

La función anterior `save_recipe` se conserva para mantener compatibles los frontends ya desplegados. Esta nueva migración puede ejecutarse de nuevo: usa `create or replace` y vuelve a fijar los permisos. No se ha aplicado contra el proyecto remoto desde esta tarea.

Para las valoraciones parciales, ejecuta también [20261019000200_partial_recipe_rating.sql](supabase/history/20261019000200_partial_recipe_rating.sql), después de las anteriores y antes de desplegar. Añade `rate_recipe(uuid,integer)` con `SECURITY INVOKER`, comprobación de editor y ejecución restringida a `authenticated`.

## Cambios en el frontend

- El guardado completo, incluidas las fotos, se coordina en `RecipeService`. Solo consulta el detalle una vez, al terminar, y emite un único aviso de cambio para que el listado se recargue una vez.
- Todas las modificaciones de metadatos de fotos, también al añadirlas, pasan por `sync_recipe_photos`: sustitución transaccional y comprobación de versión, sin borrado/restauración desde el navegador.
- Si no cambian fotos, orden o textos alternativos, no se consulta `recipe_photos`, no se comprueban permisos adicionales para fotos y no se escribe en Storage. Para los cambios reales se conserva la comprobación de permisos y la sincronización.
- Los contadores solo se consultan al cargar el listado con caché caducada o después de crear, borrar o cambiar el estado pendiente. Cambiar un nombre, una valoración o las fotos no requiere recalcularlos si el estado pendiente no cambia.
- Detalles completos y contadores se guardan en `CacheService` con claves separadas por proyecto y una caducidad de 60 segundos. `recipeDetailCacheTtlMs` y `recipeStatsCacheTtlMs`, en ambos entornos, permiten ajustar los plazos. Leer la caché no prolonga el plazo.
- El listado usa `RecipeCard`, con campos visibles, número de ingredientes y metadatos de fotos. No descarga pasos, cantidades, anotaciones ni URL de origen. Las tarjetas nunca alimentan la caché de detalles: el detalle completo se pide al abrir la receta. Se conservan filtros, paginación y carrusel.
- Se comparten peticiones simultáneas al mismo detalle o a los contadores. Un guardado o borrado invalida la caché correspondiente; una respuesta antigua no puede sobrescribir una versión nueva ni recuperar una receta borrada.
- Si falla una foto o la lectura final después de guardar la receta, el formulario conserva el ID y permite reintentar como edición, evitando crear una receta duplicada. Un fallo al actualizar contadores no convierte un guardado ya confirmado en un guardado fallido.

La caché de datos públicos no contiene autorizaciones. La sesión y las comprobaciones de permisos mantienen su comportamiento. Los cambios de otros usuarios se ven en la siguiente carga con caché vencida o al refrescar explícitamente; no se ha añadido sincronización en tiempo real.

## Listado, búsqueda y valoraciones

- `RecipeListService` mantiene en memoria un solo listado con filtros, búsqueda, tarjetas y paginación. El componente guarda el scroll antes de salir y lo restaura al volver con Atrás a la URL de la categoría, una vez renderizado el listado. Los accesos principales Recetas del breadcrumb y del navbar llevan a las cuatro categorías.
- Volver del detalle sin cambios reutiliza las tarjetas y no repite su consulta. Si se ha guardado, puntuado o eliminado una receta en esta aplicación, se refresca toda la ventana que estaba cargada, conservando filtros y scroll. Las listas grandes se recuperan por lotes y se respetan los límites de respuesta de la API. Cambiar filtros reinicia la paginación.
- Este estado de navegación no usa `localStorage`, se pierde al recargar la web y no recibe cambios de otras pestañas o usuarios en tiempo real. Los fallos y las cargas interrumpidas no sustituyen una página ya cargada por una respuesta antigua.
- El buscador consulta únicamente `recipes.name`, sin distinguir mayúsculas y minúsculas. Se mantienen el mínimo de dos caracteres, la espera de 300 ms y el escape de comodines. No consulta relaciones para buscar por ingredientes.
- Puntuar envía únicamente ID y valoración. La RPC valida el valor, bloquea la receta y actualiza valoración, pendiente y fecha; no reescribe los demás campos ni relaciones. Devuelve si ha cambiado el contador de pendientes. El detalle visible se actualiza en memoria y se invalida su caché persistente para no prolongar datos ajenos a la escritura parcial.
- El formulario completo continúa utilizando el guardado transaccional para editar el conjunto de la receta.

## Carga por sección y código bajo demanda

- Supabase utiliza su transporte normal: se ha eliminado la cola global y la copia completa de cada respuesta. Las consultas independientes pueden ejecutarse a la vez.
- `LoadingService.run(operation, section)` cuenta operaciones simultáneas por sección; `isLoading(section)` solo termina cuando finalizan todas las de esa sección, también si fallan. Las peticiones compartidas de detalles/contadores cuentan como una operación.
- Los listados, el detalle y las recetas relacionadas diferencian carga, error recuperable, vacío y elemento inexistente. Cargar más mantiene las tarjetas ya visibles. El catálogo de ingredientes y las estadísticas tienen estados independientes. Se ha eliminado el overlay global que bloqueaba la aplicación.
- Los detalles de receta/ingrediente y el listado de ingredientes se cargan mediante rutas `loadComponent`. El formulario y el visor de fotos usan `@defer`; el optimizador de imágenes se importa únicamente al subir fotos nuevas.
- Mientras se guarda un formulario se deshabilitan sus controles y el cierre. Se evitan envíos repetidos, y una operación fallida vuelve a habilitarlo.

## Imágenes

Las dos primeras tarjetas dan prioridad a sus fotos; las demás usan `loading="lazy"`. El detalle prioriza su foto principal. Las imágenes se decodifican de forma asíncrona, y tarjetas, detalle y previsualizaciones declaran dimensiones.

Las fotos nuevas JPG/PNG se convierten a WebP con calidad 0,82 y un lado máximo de 1600 píxeles, solo si el resultado ocupa menos. Si el navegador no puede convertirlas se conserva el original. GIF, WebP y AVIF no se recomprimen. Las subidas tienen nombres únicos y una duración de caché HTTP de un año. Las fotos ya existentes no se modifican ni se generan miniaturas en el servidor; esta mejora no añade llamadas a servicios de transformación.

## Caché acotada

La caché de datos se limpia al iniciar y guardar: caducados/corruptos, máximo 80 entradas y unos 2 MiB de texto serializado, descartando las más antiguas. La memoria de detalles completos se limita a 40 recetas. La sesión queda fuera de esos límites y mantiene su plazo independiente. Ver [CACHE.md](CACHE.md).

## Llamadas esperadas

Sin contar renovación de tokens, eventos de autenticación independientes ni recargas adicionales del listado:

| Operación | Llamadas |
| --- | --- |
| Entrar en `/recipes` sin criterios | 0 consultas de recetas, preferencias o contadores; catálogo de ingredientes para sugerencias |
| Editar categoría, dificultad o ingredientes | 0 consultas de recetas; selección pendiente hasta Buscar |
| Pulsar Buscar en la específica | Una lectura filtrada inicial de hasta 20 recetas con todos los criterios enviados |
| Escribir un nombre | Una lectura por nombre desde dos caracteres tras 300 ms; nunca se solicita un listado sin criterio |
| Editar texto sin cambiar fotos ni pendiente | 3: permiso, guardado, detalle final |
| Crear una receta sin fotos | 4: permiso, guardado, detalle final, contadores |
| Cambiar pendiente sin cambiar fotos | 4 |
| Puntuar una receta ya probada | 2: permiso y valoración parcial |
| Puntuar una receta pendiente | 3: permiso, valoración parcial y contadores |
| Volver al listado sin cambios | 0 consultas de recetas; los contadores conservan su TTL independiente |
| Abrir un detalle aún en caché | 0 |
| Cargar ambos contadores sin caché | 1 |
| Volver a pedir contadores aún en caché | 0 |

Los cambios de fotos añaden las lecturas, escrituras y subidas necesarias. Los `SELECT` y escrituras dentro de las funciones SQL siguen teniendo coste de base de datos: reducir peticiones HTTP no elimina ese trabajo.

## Validación

`npm run test:optimization` verifica los flujos reales de los servicios con transporte Supabase simulado: número de llamadas, caché, caducidad, deduplicación, guardado, fotos, borrado y reintentos. `npm run build` y `npm run lint` comprueban el frontend. Las pruebas no ejecutan SQL contra Supabase; después de aplicar la migración, confirma la lectura con un visitante y el guardado con un editor autorizado.

## Fotos: borrado y sincronización seguros

Aplica [20261020000300_atomic_recipe_photos.sql](supabase/history/20261020000300_atomic_recipe_photos.sql) después de las anteriores y antes de desplegar este frontend. `sync_recipe_photos` bloquea la receta, compara los metadatos actuales con la versión leída y aplica todos los cambios o ninguno. Una edición antigua recibe un conflicto en lugar de sustituir fotos nuevas. Conserva los identificadores de las fotos retenidas. Las funciones usan `SECURITY INVOKER`, RLS y comprobación de editor.

`delete_recipe_with_photos` elimina la receta y registra sus rutas en `recipe_photo_cleanup` dentro de una misma transacción. El cliente solo toca Storage después de recibir la confirmación. La cola conserva los archivos pendientes si Storage falla; `cleanupPending` comparte peticiones simultáneas, comprueba que no existan referencias activas y procesa hasta 100 archivos. Se reintenta en posteriores modificaciones de fotos o borrados de recetas. Los fallos de limpieza se notifican sin presentar el guardado o borrado confirmado como fallido. No se ha añadido una tarea programada de limpieza.

Una respuesta de red perdida puede ocultar una sincronización confirmada. Por ello, después de enviar la RPC no se borran automáticamente las subidas nuevas en caso de error. Esto evita destruir fotos ya referenciadas, aunque pueda dejar archivos huérfanos si la transacción no llegó a confirmarse. Las subidas incompletas anteriores al envío de metadatos sí intentan limpiar sus archivos.

Para ejecutar las nueve pruebas SQL aisladas, instala la dependencia temporal fuera de `package.json` y del lockfile del proyecto:

```powershell
npm install --prefix .angular/sql-validation --no-save --package-lock=false @electric-sql/pglite
npm run test:photos:sql
```

Las pruebas usan las definiciones reales de las tablas y la nueva migración en PostgreSQL/WASM, con identidades y políticas de prueba. Comprueban rollback, reordenación, conflictos, permisos y la cola; no acceden a Supabase remoto ni prueban el servicio Storage real.

## Búsqueda compartida e índice de ingredientes

`search.utils.ts` centraliza la normalización de texto y la espera de búsquedas. `recipe-filters.utils.ts` reúne el flujo de controles y la clave normalizada usada en el listado. Se conserva la diferencia de presentación para términos incompletos: el listado mantiene su último criterio válido y el selector retira resultados seleccionables. El selector también evita volver a cargar resultados antiguos durante una búsqueda pendiente.

`IngredientService` reconstruye el índice solo al cambiar el catálogo. `ingredient-search.utils.ts` mantiene los nombres ya normalizados y mapas por ID y nombre; el buscador, los formularios de receta/ingrediente y el catálogo reutilizan ese índice. La exclusión de ingredientes seleccionados utiliza `Set`. `tests/search.test.cjs` verifica los casos con acentos, mayúsculas, términos incompletos, debounces, restablecimiento y selección de etiquetas sin repetir la normalización de cada nombre.

## Catálogo bajo demanda y cancelación del listado

Inyectar `IngredientService` o suscribirse a sus observables no inicia consultas. Los consumidores llaman a `ensureLoaded` cuando necesitan ingredientes; Recetas muestra el selector desde la entrada y comparte su catálogo entre búsquedas. Compra conserva la carga diferida de su panel Añadir ingredientes. El catálogo resumido incluye ID, nombre, categoría y medidas predeterminadas; se reutiliza entre filtros, páginas y formularios.

La lectura del catálogo usa lotes de hasta 200 filas con orden estable por ID y un recuento exacto en la primera petición. El offset avanza según las filas recibidas, incluso si la API limita cada respuesta a menos filas. Se publica el conjunto completo una vez terminado. Si falla una página, se conserva el catálogo anterior y se puede reintentar sin validar formularios contra datos parciales. Las cargas concurrentes comparten una promesa; una escritura durante una lectura invalida la respuesta antigua y reinicia la carga.

`ensureDetails(id)` solicita composición y cantidades solo para ese ingrediente, conserva su distinción respecto al catálogo y comparte solicitudes simultáneas. Los detalles y formularios de edición cargan esos datos antes de presentarlos como completos; los formularios conservan cantidades, selecciones y borradores. Los resultados anteriores a una actualización o borrado no pueden recuperar versiones antiguas del ingrediente.

Crear o editar un ingrediente usa la RPC de escritura e incorpora los datos confirmados al índice local, sin otra descarga del catálogo. Los fallos de una recarga independiente no convierten una escritura persistida en un error. Si había una carga en curso, se descarta su revisión antigua y se conserva el detalle guardado al publicar el catálogo completo. Una página vacía antes de alcanzar el total esperado tampoco publica un catálogo parcial.

## Mantenimiento del código

Las tarjetas y los detalles de recetas comparten la transformación de sus campos comunes. Los fondos sin foto se definen en `root.css` y las clases comunes en `styles.css`; se han retirado los estilos de controles sustituidos y de las antiguas páginas de error.

Compra reutiliza el bloqueo de scroll compartido para sus diálogos anidados.

`npm test` ejecuta todas las pruebas, incluidas las de SQL y las vistas previas. TypeScript rechaza variables y parámetros sin uso mediante `noUnusedLocals` y `noUnusedParameters`. La aplicación no carga Zone.js y ya no lo declara como dependencia directa.

`RecipeListService` crea un `AbortController` por carga. Al cambiar criterios o revisión, o al irse el último suscriptor, aborta la petición y detiene las páginas siguientes de un refresco grande. Las cancelaciones no producen avisos de error ni sustituyen el estado guardado. Una petición ya completada no se aborta. El transporte de `RecipeService.getBatch` recibe la señal tanto para búsquedas normales como por ingredientes.

`tests/ingredients.test.cjs` cubre catálogos mayores de mil elementos, límites de respuesta inferiores al lote solicitado, carga diferida, errores/reintentos, detalles selectivos, peticiones compartidas y escrituras concurrentes. Las pruebas del listado verifican las señales de cancelación, el último suscriptor y el abandono de refrescos por lotes. En Chrome con Supabase simulado se comprobaron cero lecturas de ingredientes con filtros cerrados, tres páginas para 205 ingredientes limitadas a 80 filas por respuesta, reutilización entre pantallas, cantidades al editar una elaboración y cancelación real de una consulta de recetas obsoleta. Estos cambios no requieren una migración nueva.

## Lista de la compra

`ShoppingListService` conserva el borrador al navegar y limpia su estado al cambiar de cuenta. El selector manual reutiliza el catálogo resumido y su índice normalizado; las adiciones usan `Map` por UUID y las validaciones usan `Set` para detectar duplicados.

La lista de compra se edita manualmente y se guarda en el navegador; no necesita consultas de cálculo por fechas.

Los cambios se guardan automáticamente en `localStorage`, separados por proyecto y cuenta. Si falla el guardado se conserva el borrador para reintentar. No se sincronizan listas entre dispositivos.

Guardar y recargar la lista esperan a que termine cualquier creación de ingredientes. Se impide iniciar un alta durante el guardado, y una creación confirmada no anuncia su adición si el selector ya no puede modificar la lista.

Ejecuta `npm run test:shopping` para verificar cantidades manuales, persistencia local, aislamiento entre cuentas, límites y errores de almacenamiento. Las categorías de formularios, filtros y validación local se derivan de `INGREDIENT_CATEGORIES`. Las pruebas SQL históricas solo verifican transiciones anteriores del esquema.
