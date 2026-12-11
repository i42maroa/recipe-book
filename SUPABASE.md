# Configurar Supabase

Para instalar o actualizar, comienza por [las dos migraciones activas](#1-aplicar-las-migraciones). El esquema consolidado ya incluye las funcionalidades descritas a continuación.

## Herramientas necesarias de las recetas

Para activar las herramientas, aplica [20261204000100_recipe_tools.sql](supabase/history/20261204000100_recipe_tools.sql) después de las migraciones anteriores y recarga la aplicación. Esta tarea no la ha aplicado al proyecto remoto.

Aplica después [20261204000200_recipe_tools_catalog.sql](supabase/history/20261204000200_recipe_tools_catalog.sql) para limitar las opciones a **Horno, Batidora, Sartén y Olla**. Si la primera ya está aplicada, basta con esta segunda. Convierte las selecciones anteriores de olla a presión en olla y de batidora de varillas en batidora, elimina duplicados y retira las demás opciones del catálogo. El selector permanece en Preparación; las etiquetas con iconos del detalle se muestran en la cabecera junto a las demás etiquetas. Esta segunda migración tampoco se ha aplicado al proyecto remoto.

Añade `recipes.tools`, una lista opcional de valores del catálogo sin duplicados, inicialmente vacía en todas las recetas. Actualiza `save_recipe_optimized` para guardar las herramientas junto al resto de la receta, conservando RLS y los permisos de edición. Los clientes que omiten `tools`, incluidos los cambios parciales MCP, conservan las herramientas guardadas; enviar `[]` las elimina. Las cantidades, alternativas e importancia de ingredientes mantienen su guardado existente.

Mientras la columna no está disponible, los listados y las tarjetas reintentan sin ella y el editor oculta el selector. Un guardado desde caché comprueba el esquema antes de aceptar herramientas. Las pruebas SQL locales verifican migración de recetas existentes, guardado, borrado, conservación desde clientes anteriores, valores inválidos y permisos.

## Acceso

Las recetas, ingredientes, relaciones, pasos y fotos son públicos para consultar. Crear, modificar o eliminar exige una sesión de Supabase Auth y pertenecer a `private.recipe_editors`. Todos los editores gestionan el mismo recetario.

La página `/login` permite entrar con Google o correo y contraseña, comprobar permisos y cerrar sesión. No hay enlaces ni botones hacia `/login` en el resto de la aplicación: escribe el path en el navegador. La protección está en las políticas de la base de datos y Storage.

## 1. Aplicar las migraciones

Hay dos migraciones activas. La guía completa está en [supabase/README.md](supabase/README.md).

- **Proyecto nuevo:** ejecuta [20261211000000_baseline.sql](supabase/migrations/20261211000000_baseline.sql) y después [20261211000100_remove_inventory.sql](supabase/migrations/20261211000100_remove_inventory.sql). La primera instala el esquema final, sus permisos, RLS y el bucket de fotos, sin crear inventario. La segunda mantiene el mismo resultado.
- **Proyecto existente actualizado hasta las herramientas de recetas:** ejecuta únicamente la retirada del inventario si sigue pendiente. Conserva recetas, ingredientes, fotos, usuarios y planes. Si ya está aplicada, no hace falta ejecutar SQL por esta consolidación.
- **Proyecto antiguo incompleto:** aplica solo los cambios que falten desde [supabase/history/](supabase/history/README.md), en orden, antes de retirar el inventario.

No ejecutes la instalación inicial sobre una base con tablas existentes. No añade usuarios al grupo de editores ni configura clientes OAuth; esos pasos se realizan después.

Si utilizas Supabase CLI, revisa y reconcilia su historial antes del siguiente despliegue, según [la guía de migraciones](supabase/README.md#historial-de-supabase-cli). Esta tarea no ha modificado el proyecto remoto.

Las secciones por funcionalidad que siguen describen la evolución anterior. Sus archivos enlazados en `history/` sirven para actualizar instalaciones antiguas, no son pasos adicionales para una instalación nueva.

## 2. Configurar Google

### En Google Cloud

1. Selecciona o crea un proyecto en [Google Cloud Console](https://console.cloud.google.com/).
2. En **Google Auth Platform**, configura el consentimiento OAuth: nombre de aplicación, correo de soporte y audiencia. Si está en modo de pruebas con audiencia externa, añade las cuentas que vayan a entrar a **Test users**.
3. En **Clients**, crea un cliente OAuth de tipo **Web application**.
4. En **Authorized JavaScript origins**, añade el origen de tu web (por ejemplo `https://tu-dominio.es`) y, para desarrollo, `http://localhost:4200`. Sin path.
5. En **Authorized redirect URIs**, pega la **Callback URL** que muestra Supabase al configurar Google. Habitualmente es `https://<project-ref>.supabase.co/auth/v1/callback`. Usa el valor exacto del panel; si hay un dominio de Auth personalizado será diferente. Esta URL corresponde a Supabase, no a `/login`.
6. Guarda el **Client ID** y el **Client Secret** para el paso siguiente.

### En Supabase

1. En **Authentication → Sign In / Providers → Google** (la etiqueta puede variar según el panel), activa Google y pega el **Client ID** y el **Client Secret** de Google Cloud. Guarda los cambios. El secreto solo se configura en Supabase, nunca en Angular.
2. En **Authentication → URL Configuration**, configura **Site URL** con la URL pública de tu web.
3. En **Redirect URLs**, añade las URLs exactas de vuelta al front: `http://localhost:4200/login` y `https://tu-dominio.es/login`. Añade otras solo si realmente usas esos entornos. El front utiliza el origen actual más `/login` como `redirectTo`.
4. Si la cuenta de Google todavía no existe en Supabase Auth, permite el alta de usuarios para que el primer login OAuth cree su cuenta. No se concede acceso de edición automáticamente. Si has desactivado los nuevos registros, la cuenta debe existir previamente y poder vincularse al proveedor; comprueba esa configuración antes de probar.

Al pulsar **Continuar con Google** se abre el acceso de Google y, tras completar el flujo, Supabase devuelve al usuario a `/login` y el front consulta sus permisos. Una cuenta que acaba de entrar puede ver las recetas sin estar autorizada para cambiarlas.

La lista de cuentas de prueba de Google y la lista de editores de la base de datos son distintas: estar en la primera permite probar OAuth; estar en la segunda permite editar.

Referencias oficiales: [Login con Google](https://supabase.com/docs/guides/auth/social-login/auth-google) y [URLs de redirección](https://supabase.com/docs/guides/auth/redirect-urls).

## 3. Crear cuentas y autorizar editores

Para Google, entra una primera vez desde `/login` y localiza el usuario creado en **Authentication → Users**. Para correo y contraseña, puedes crear la cuenta desde **Authentication → Users → Add user**, con correo confirmado y contraseña, y habilitar el proveedor Email. El front no tiene formulario de registro ni de recuperación de contraseña.

Desde SQL Editor, busca el UUID del usuario:

```sql
select id, email, created_at
from auth.users
order by created_at desc;
```

Añade ese UUID al grupo (sustituye el valor del ejemplo):

```sql
insert into private.recipe_editors (user_id)
values ('00000000-0000-0000-0000-000000000000'::uuid)
on conflict (user_id) do nothing;
```

Usa el UUID de la cuenta que aparece realmente al entrar. Después pulsa **Comprobar permisos** en `/login` o recarga la página. No necesitas añadir roles a JWT, `user_metadata` ni listas de correos al código Angular. Ni los usuarios autorizados pueden gestionar miembros desde la API pública.

Para ver los miembros:

```sql
select e.user_id, u.email, e.created_at
from private.recipe_editors e
join auth.users u on u.id = e.user_id
order by u.email;
```

Para revocar acceso:

```sql
delete from private.recipe_editors
where user_id = '00000000-0000-0000-0000-000000000000'::uuid;
```

La siguiente escritura en BD queda denegada aunque el usuario mantenga una sesión válida. El front consulta permisos antes de cada operación de escritura y al restaurar/cambiar la sesión. Las acciones pueden seguir visibles hasta la siguiente comprobación; RLS ya impide escribir.

## 4. Configurar Angular y alojamiento

La sesión se persiste mediante `CacheService`, con `sessionCacheTtlMs` configurable en los entornos (30 días desde el último guardado o renovación). Se restaura al abrir la web y al volver del segundo plano, recuperar el foco o la conexión. Los permisos se vuelven a consultar; no se guardan como autorización local. Detalles y limitaciones por dominio o navegador: [CACHE.md](CACHE.md).

Los enlaces de compartir usan `publicSiteUrl` de los dos archivos de entorno, configurado como `https://recipe-book-neon-two.vercel.app`. Se construyen con el ID de la receta y ese dominio público, incluso al navegar desde otra URL de despliegue o desde localhost. Si cambia el dominio público, actualiza ese valor y vuelve a desplegar. El dominio público debe permitir acceso anónimo en Vercel; las URLs de preview pueden mantener su protección.

Pon **Project URL** y la clave **publishable** (o `anon` legacy) en `supabaseUrl` y `supabaseAnonKey` de `src/environments/environment.ts` y `src/environments/environment.production.ts`. Son claves públicas; nunca uses `secret` ni `service_role` en el navegador. No hacen falta variables nuevas para Google.

El alojamiento debe servir `index.html` para las rutas Angular, incluido `/login`, para poder abrirlas directamente y recibir el retorno de OAuth. Configura la reescritura SPA si el alojamiento no la incluye.

Ejecuta `npm install` si faltan dependencias y `npm start`. La CLI instalada requiere Node.js 22.22.3+, 24.15.0+ o 26+ en las ramas compatibles que indica al arrancar.

## 5. Comprobar el resultado

| Caso | Consulta de recetas y fotos | Crear, editar, puntuar, borrar o subir fotos |
| --- | --- | --- |
| Sin sesión | Permitida | Denegado |
| Con sesión, fuera del grupo | Permitida | Denegado |
| Con sesión y dentro del grupo | Permitida | Permitido |

Comprueba que abrir `/login` directamente funciona y que no existe ningún enlace hacia esa ruta. Prueba Google con una cuenta permitida por el consentimiento OAuth. Autoriza su UUID en SQL y comprueba la edición. Retira el UUID y comprueba que la siguiente escritura falla. Prueba también las RPC `save_recipe` y `save_ingredient`, relaciones de receta y operaciones de Storage; no basta con comprobar que los botones están ocultos.

Una actualización o borrado rechazado por RLS puede afectar cero filas sin devolver error. Confirma que no cambió el dato. Las inserciones no autorizadas deben fallar. No compruebes RLS con el rol administrador de SQL Editor ni con `service_role`: tienen privilegios elevados. Usa peticiones de navegador con la clave pública y las sesiones de cada caso.

Al añadir tablas, vistas, RPC o buckets, configura sus permisos expresamente. La migración cubre las tablas listadas que existan al ejecutarla; no aplica políticas automáticamente a futuras tablas.

## Comidas privadas por fecha

Aplica [20261020000100_daily_meals.sql](supabase/history/20261020000100_daily_meals.sql) después de las migraciones anteriores y antes de desplegar esta versión. Crea `scheduled_meals` y la RPC `save_scheduled_day(date,jsonb)`, sin entidad de plan ni favoritos.

Cada registro pertenece a un usuario, fecha y desayuno/comida/cena. La clave primaria impide más de un registro por hueco; las validaciones impiden más de cinco recetas o repetir una receta en el mismo hueco. Los comensales deben ser enteros entre 1 y 100. Lecturas y escrituras requieren `owner_id = auth.uid()` y pertenencia al grupo de editores. No hay acceso anónimo.

La RPC guarda un día de forma atómica y conserva las demás fechas. Recibe solo fecha y comidas: el propietario se obtiene de la sesión del servidor. Una lista vacía elimina las comidas de ese día. El bloqueo transaccional por usuario/fecha serializa guardados del mismo día; entre dos pestañas prevalece el último guardado completo.

La migración bloquea las escrituras antiguas mientras transfiere los datos. Para cada propietario y fecha elige el registro anterior actualizado más recientemente, incluidos los huecos vacíos, mantiene comensales y preparación y quita duplicados del mismo hueco. Los favoritos no se convierten en comidas fechadas. `meal_plans` se conserva como archivo, pero se revocan sus permisos de navegador. No se borran los datos antiguos ni se necesitan claves nuevas.

Comprueba con sesiones reales de dos editores que puedan consultar y guardar sus propias comidas, sin acceder a las del otro. Verifica que anónimos y cuentas sin permiso no puedan leer o escribir, que la RPC no permita elegir otro propietario, que guardar un día no cambie el siguiente, que quitar la última receta lo vacíe y que se rechacen duplicados, seis recetas por hueco y modos no válidos. Comprueba también que la antigua API `meal_plans` ya no permita lecturas desde el navegador. Usa la clave pública y las sesiones correspondientes: SQL Editor como administrador omite RLS.

## Lista de la compra

Antes de desplegar la página **Compra**, ejecuta [20261020000400_shopping_lists.sql](supabase/history/20261020000400_shopping_lists.sql) en **SQL Editor → New query**, después de las anteriores. Si ya están aplicadas, solo necesitas esta nueva migración. No se ha ejecutado contra Supabase remoto desde el repositorio.

Crea `shopping_lists`, con una fila privada por usuario, y las RPC `save_shopping_list(jsonb,bigint)` y `shopping_ingredients_from_plan(date,date)`. Ambas requieren sesión y permiso de editor y usan `SECURITY INVOKER`; no reciben un propietario arbitrario. RLS impide consultar o modificar listas ajenas. El guardado valida los elementos y compara la versión esperada para evitar reemplazar cambios de otra pestaña o dispositivo.

El cálculo usa únicamente las comidas guardadas del usuario entre ambas fechas incluidas. Cuenta ingredientes directos por aparición de receta, sin calcular cantidades ni expandir elaboraciones. La lista guardada conserva una instantánea de nombres y categorías. Compartir envía texto desde el navegador, sin hacer pública la tabla.

Las diez pruebas SQL locales validan las migraciones reales de compra y categorías en PostgreSQL/WASM con identidades de prueba. Tras aplicarlas, comprueba con dos sesiones reales que cada editor conserva su propia lista y que anónimos o usuarios sin permiso no pueden acceder. Si falta la migración inicial de compra, la página mostrará el archivo que debe aplicarse.

## Añadir una receta a Planificación desde su detalle

Antes de publicar esta acción, ejecuta [20261026000300_add_scheduled_recipe.sql](supabase/history/20261026000300_add_scheduled_recipe.sql) en un proyecto con las migraciones anteriores aplicadas. No se ha ejecutado contra Supabase remoto desde este cambio. No necesita nuevas tablas ni modifica las comidas existentes al instalarse.

La RPC `add_scheduled_recipe(date,text,integer,uuid,text)` recibe fecha, comida, comensales, receta y modo de preparación. Usa `SECURITY INVOKER`, las políticas existentes de `scheduled_meals` y el mismo bloqueo por propietario/fecha de `save_scheduled_day`. El propietario se obtiene de `auth.uid()`; exige pertenecer al grupo de editores y comprueba que la receta exista.

Si la comida está vacía, la crea. Si existe, conserva sus comensales, recetas y preparaciones y añade únicamente la nueva receta. Comprueba el máximo de cinco recetas y los duplicados sin distinguir mayúsculas del UUID. Si una petición se repite después de haberse aplicado, devuelve la comida existente sin duplicar ni cambiar la preparación. Si los comensales de una comida existente difieren de los mostrados al confirmar, devuelve un conflicto para actualizar la vista previa. La respuesta indica si se añadió la receta e incluye el hueco guardado, no el día entero.

`npm run test:planner:sql` ejecuta nueve pruebas de las migraciones reales en PostgreSQL/WASM local. Comprueba conservación de otras recetas, comidas y fechas, reintentos, límites, validación, conflictos y aislamiento entre usuarios. No confirma los permisos ni el estado del proyecto remoto.

## Categorías Líquidos y Frutos secos

Ejecuta [20261021000100_ingredient_categories.sql](supabase/history/20261021000100_ingredient_categories.sql) en **SQL Editor → New query**, después de las anteriores y antes de publicar este frontend. En una instalación ya actualizada solo necesitas esta nueva migración. No se ha aplicado al proyecto remoto desde el repositorio.

Permite los valores internos `Liquidos` y `FrutosSecos` en `ingredients.category` y en las listas de compra guardadas. Las etiquetas visibles son **Líquidos** y **Frutos secos**. Actualiza `ingredients_category_check` y `valid_shopping_items(jsonb)` dentro de una transacción; conserva los ingredientes, las listas existentes, RLS y la ejecución restringida de la validación. Puede ejecutarse de nuevo. No basta con ampliar únicamente el CHECK de ingredientes: también debe actualizarse la función para poder guardar las categorías nuevas en Compra.

## Medidas de ingredientes y equivalencias

Antes de publicar el frontend con las medidas configurables, aplica [20261027000200_ingredient_measures.sql](supabase/history/20261027000200_ingredient_measures.sql), después de todas las anteriores. Se ha validado en PostgreSQL/WASM local; no se ha aplicado a Supabase remoto desde esta tarea.

Añade `ingredients.base_unit` (`g` o `ml`, obligatorio) y `unit_quantity` (contenido positivo de una unidad, opcional). Los ingredientes actuales reciben `g`, salvo la categoría `Liquidos`, que recibe `ml`; no se modifican cantidades existentes ni se inventan equivalencias. Estas se completan manualmente mediante la edición del ingrediente. Las especias requieren base `g` y admiten cucharadas de 5 g; sus cantidades pueden ser fraccionarias.

Añade `amount_base_unit` y `amount_unit_quantity` a `recipe_ingredients` e `ingredient_components` para conservar la equivalencia usada al guardar unidades. Actualiza el guardado de recetas y sustituye la firma de ingredientes por `save_ingredient(uuid,text,text,jsonb,text,numeric)`; la firma anterior deja de estar disponible para el navegador. Los vasos y cantidades históricas incompatibles se conservan y pueden reducirse editarse. Las pestañas con la versión anterior deben recargarse tras publicar el frontend.

`npm run test:measures` comprueba la migración real, la configuración obligatoria, instantáneas, cucharadas, conservación de cantidades anteriores, validaciones y permisos.

### Query opcional para completar las equivalencias del catálogo actual

[20261027_ingredient_unit_equivalences.sql](supabase/queries/20261027_ingredient_unit_equivalences.sql) contiene una única sentencia preparada a partir de los 127 ingredientes consultados en Supabase el 27/10/2026. Propone equivalencias para 43 ingredientes y devuelve los registros actualizados con la definición de cada unidad. Los pesos son estimaciones netas listas para usar; Ajo significa un diente y Nueces una nuez pelada completa. Los yogures y bolas de queso utilizan formatos de referencia de 125 g. Leche pasa a ml con un envase de referencia de 1000 ml y Nata para cocinar a ml con uno de 200 ml; no convierte cantidades históricas.

La query identifica cada ingrediente por UUID, nombre exacto y medida base anterior, y solo completa `unit_quantity` cuando está vacío. Conserva equivalencias configuradas, incluida Dorada a 250 g. No modifica recetas, componentes ni lotes. Es específica de este catálogo y queda fuera de las migraciones automáticas. Se comprobó con PostgreSQL/WASM local, incluida la repetición sin sobrescribir datos. No se ha ejecutado en Supabase remoto.

## Anotaciones de ingredientes

Antes de publicar el formulario y detalle con anotaciones, aplica [20261201000200_ingredient_annotations.sql](supabase/history/20261201000200_ingredient_annotations.sql), después de las migraciones anteriores. No se ha aplicado al proyecto remoto desde esta tarea.

Añade `ingredients.annotations` y la firma `save_ingredient(uuid,text,text,jsonb,text,numeric,text)`, cuyo último argumento es `p_annotations`. Guarda las anotaciones y los datos del ingrediente en una sola transacción, reutilizando la validación de medidas, componentes y permisos existente. Mantiene la firma de seis argumentos para clientes anteriores y MCP: esas llamadas conservan las anotaciones. Enviar texto vacío permite borrarlas. Las anotaciones se consultan con el detalle, sin ampliar el catálogo de búsqueda; se muestran como texto y conservan los saltos de línea.

Las recetas relacionadas incorporan `meal_types` en la misma consulta de nombre y cantidades; mostrar el tipo de plato no requiere otra migración. La prueba `tests/ingredient-annotations-sql.test.cjs` comprueba persistencia, borrado, compatibilidad, reversión ante errores y permisos con PostgreSQL local.

## Alternativas de ingredientes y elección en planificación

Aplica [20261201000400_recipe_ingredient_alternatives.sql](supabase/history/20261201000400_recipe_ingredient_alternatives.sql) después de las migraciones anteriores y recarga la aplicación. Esta tarea no la ha aplicado al proyecto remoto.

Añade `recipe_ingredient_alternatives`, enlazada a la receta y al ingrediente original, con alternativas ordenadas, cantidades y equivalencias propias. Actualiza `save_recipe` para guardar las opciones en la misma transacción; los clientes que omiten `ingredientAlternatives` conservan las opciones existentes. Las alternativas comparten la importancia del ingrediente original, sin alterar el catálogo global.

Amplía las comidas planificadas con `ingredientChoices`: el ID y la cantidad de la opción elegida quedan guardados en la comida. La RPC de adición rápida admite un sexto argumento opcional mediante una firma nueva; la firma anterior sigue disponible. El guardado del día valida las elecciones y conserva las ya guardadas aunque después se edite la receta. `shopping_plan_amounts` utiliza únicamente el original o la opción elegida, con el factor de comensales correspondiente. Las búsquedas de recetas consideran también los ingredientes alternativos. Mantiene RLS, permisos de edición y los límites de cinco recetas por comida.

Antes de instalarla, la lectura pública comprobada el 2 de diciembre de 2026 devolvía `PGRST200` al incluir la relación de alternativas y funcionaba al omitirla. El frontend aplica esa compatibilidad a listado, detalle, tarjetas y resúmenes; los errores de red, permisos y otras relaciones no se ocultan. Los guardados no sobrescriben alternativas que no se han podido leer. Las pruebas SQL locales verifican guardado, búsqueda, elección, cantidades de compra, privacidad, permisos y reversión ante errores.

Una comprobación posterior confirmó la relación instalada y reprodujo `PGRST201` al consultar `recipe_ingredients(...)` sin identificar la clave foránea. La tabla de alternativas permite que PostgREST infiera otra relación entre las mismas tablas. El cliente y la lectura MCP utilizan `recipe_ingredients!recipe_ingredients_recipe_id_fkey(...)` y `ingredients!recipe_ingredients_ingredient_id_fkey(...)`; las alternativas y las consultas inversas también indican su clave. Se verificaron listado, detalle, tarjetas, filtros y recetas relacionadas con consultas reales de solo lectura después de esta corrección. No requiere otra migración.

## Importancia de los ingredientes en cada receta

Antes de publicar el formulario y detalle con grupos de importancia, aplica [20261201000300_recipe_ingredient_roles.sql](supabase/history/20261201000300_recipe_ingredient_roles.sql), después de las migraciones anteriores. No se ha aplicado al proyecto remoto desde esta tarea.

Añade `recipe_ingredients.role` con los valores `main`, `secondary` y `optional`. Su valor inicial **principal** se aplica a todas las relaciones existentes, incluidas especias y elaboraciones, conservando cantidades y equivalencias. La importancia es independiente para cada receta. El formulario permite cambiarla y el detalle muestra Principales, Secundarios y Opcionales, sin grupos vacíos y con orden alfabético dentro de cada grupo.

Actualiza `save_recipe` para aceptar `ingredientRoles` en el JSON y validar sus IDs y valores dentro de la misma transacción de guardado. Conserva los roles omitidos por clientes anteriores y por las ediciones MCP; un ingrediente nuevo sin importancia explícita se guarda como principal. Mantiene `SECURITY INVOKER`, permisos de editor y RLS. Las pruebas `recipe-ingredient-roles*.test.cjs` cubren migración, formulario, orden, persistencia, compatibilidad, cantidades, errores y permisos con PostgreSQL local.

## Cantidades de compra

La generación de compra ajusta cantidades a los comensales y al modo de preparación, usa la alternativa elegida y agrupa medidas compatibles. Cada aparición sin cantidad indicada aporta una unidad sin escalar ese valor por comensales. La lista se guarda con control de versión y RLS.

## Retirada del inventario

Aplica [20261211000100_remove_inventory.sql](supabase/migrations/20261211000100_remove_inventory.sql) después de las migraciones anteriores y antes de desplegar esta versión. Elimina las existencias actuales y archivadas, lugares, congeladores, comprobantes de compra y sus RPC, sin guardar una copia. Retira los vínculos de los planes conservando sus recetas, orden, comensales, modos y alternativas. La generación de compra incluye todos los platos y los planes rechazan nuevos campos de inventario.

La interfaz y el MCP dejan de ofrecer esta funcionalidad; actualiza también las herramientas del cliente MCP. La prueba tests/remove-inventory-sql.test.cjs ejecuta la transición con datos en PostgreSQL local. La migración no se ha aplicado al proyecto remoto desde esta tarea.
