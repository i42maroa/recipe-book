# Configurar Supabase

Para instalar o actualizar, comienza por [las cinco migraciones activas](#1-aplicar-las-migraciones). La migración de rendimiento del 16 de diciembre debe aplicarse antes de desplegar el frontend actualizado.

## Herramientas necesarias de las recetas

Para activar las herramientas, aplica [20261204000100_recipe_tools.sql](supabase/history/20261204000100_recipe_tools.sql) después de las migraciones anteriores y recarga la aplicación. Esta tarea no la ha aplicado al proyecto remoto.

Aplica después [20261204000200_recipe_tools_catalog.sql](supabase/history/20261204000200_recipe_tools_catalog.sql) para limitar las opciones a **Horno, Batidora, Sartén y Olla**. Si la primera ya está aplicada, basta con esta segunda. Convierte las selecciones anteriores de olla a presión en olla y de batidora de varillas en batidora, elimina duplicados y retira las demás opciones del catálogo. El selector permanece en Preparación; las etiquetas con iconos del detalle se muestran en la cabecera junto a las demás etiquetas. Esta segunda migración tampoco se ha aplicado al proyecto remoto.

Añade `recipes.tools`, una lista opcional de valores del catálogo sin duplicados, inicialmente vacía en todas las recetas. Actualiza `save_recipe_optimized` para guardar las herramientas junto al resto de la receta, conservando RLS y los permisos de edición. Los clientes que omiten `tools`, incluidos los cambios parciales MCP, conservan las herramientas guardadas; enviar `[]` las elimina. Las cantidades, alternativas e importancia de ingredientes mantienen su guardado existente.

Mientras la columna no está disponible, los listados y las tarjetas reintentan sin ella y el editor oculta el selector. Un guardado desde caché comprueba el esquema antes de aceptar herramientas. Las pruebas SQL locales verifican migración de recetas existentes, guardado, borrado, conservación desde clientes anteriores, valores inválidos y permisos.

## Acceso

Consulta [Perfiles, permisos y publicación](PROFILES.md) para el comportamiento vigente: visitantes ven solo recetas Hechas; miembros gestionan su perfil, preferencias, votos, aportaciones y compra local; administradores editan el catálogo. El bucket de fotos es privado y se utilizan enlaces firmados. La navegación incluye acceso al registro y al perfil.

## 1. Aplicar las migraciones

Hay cinco migraciones activas. La guía completa está en [supabase/README.md](supabase/README.md).

Después de las revisiones anteriores aplica [20261216000100_performance.sql](supabase/migrations/20261216000100_performance.sql): instala `pg_trgm`, índices, RPCs filtradas y de colección, guardados diferenciales y miniaturas privadas. Es necesaria antes de desplegar el frontend. Está probada localmente y pendiente de aplicación remota. Conserva recetas y fotos existentes, sin convertirlas ni descargar archivos de usuarios.

- **Esta base existente, actualizada hasta la 005:** ejecuta [20261211010100_logic_fixes.sql](supabase/migrations/20261211010100_logic_fixes.sql) si falta y después [20261211010200_legacy_recipe_annotations.sql](supabase/migrations/20261211010200_legacy_recipe_annotations.sql). La 102 importa las notas como aportaciones de @marinerito y no repite notas ya migradas. Después ejecuta [20261214000100_remove_planning.sql](supabase/migrations/20261214000100_remove_planning.sql) para retirar las comidas y los planes antiguos.
- **Proyecto vacío:** ejecuta [20261211010000_baseline.sql](supabase/migrations/20261211010000_baseline.sql) y después las migraciones 101, 102, `20261214000100_remove_planning.sql` y `20261216000100_performance.sql` en orden. La importación no requiere que exista @marinerito mientras no haya notas antiguas pendientes.
- **Proyecto antiguo incompleto:** aplica únicamente los archivos históricos pendientes antes de la actualización vigente.

No ejecutes la instalación completa sobre tablas existentes. Las seis migraciones anteriores se conservan sin cambios en [el archivo del 11 de diciembre](supabase/history/20261211/README.md). La consolidación no modifica el esquema ni el historial remoto. Esta revisión no ha ejecutado la nueva actualización en Supabase.

Las secciones sobre migraciones históricas sirven para instalaciones antiguas incompletas; sus cambios ya están incluidos en la instalación vigente.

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

El botón **Login** abre un modal desde cualquier pantalla. Al pulsar **Continuar con Google**, el frontend guarda temporalmente la ruta de origen y Supabase devuelve al usuario a `/login`. El guard procesa la sesión antes de recuperar esa ruta y abrir el modal para completar el perfil cuando sea necesario. Al terminar el acceso, el modal se cierra en la pantalla de origen. Si no puede recuperarse el contexto, utiliza `/recipes`. No es necesario cambiar las URLs de retorno ya configuradas.

La lista de cuentas de prueba de Google y la lista de editores de la base de datos son distintas: estar en la primera permite probar OAuth; estar en la segunda permite editar.

Referencias oficiales: [Login con Google](https://supabase.com/docs/guides/auth/social-login/auth-google) y [URLs de redirección](https://supabase.com/docs/guides/auth/redirect-urls).

## 3. Crear cuentas y autorizar editores

Para Google, abre **Login** desde el navbar y localiza el usuario creado en **Authentication → Users**. Para correo y contraseña, el registro del modal pide nombre público, @usuario único, correo y contraseña. Habilita el proveedor Email y configura la confirmación de correo en Supabase; el enlace vuelve a `/login`, que abre el mismo modal. El front no incluye recuperación de contraseña.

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

Usa el UUID de la cuenta que aparece realmente al entrar. Después recarga la página para comprobar sus permisos. No necesitas añadir roles a JWT, `user_metadata` ni listas de correos al código Angular. Los administradores pueden gestionar roles desde `/profile/users`; las cuentas registradas no pueden concederse permisos.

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

Comprueba con tres sesiones reales: visitante, miembro y administrador. El visitante debe ver solo Hechas y no poder obtener borradores ni sus fotos; el miembro solo debe modificar su perfil, preferencias y aportaciones; el administrador debe editar, publicar con foto y moderar. Verifica los datos también mediante la API, no solo ocultando botones.

Comprueba desde dos cuentas el aislamiento de preferencias y compra local. No pruebes RLS como administrador de SQL Editor ni con `service_role`. Las pruebas locales se describen en [PROFILES.md](PROFILES.md).

## Lista de la compra

La lista actual vive exclusivamente en `localStorage`, con guardado automático por cuenta y navegador. Cualquier cuenta registrada puede usarla. No se guarda ni carga una lista desde Supabase.

La migración de perfiles elimina `shopping_lists` y `save_shopping_list`. Comparte o exporta las listas anteriores antes de aplicarla si quieres conservarlas. No hay conversión automática ni sincronización entre dispositivos. Consulta [PROFILES.md](PROFILES.md).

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

## Alternativas de ingredientes

Aplica [20261201000400_recipe_ingredient_alternatives.sql](supabase/history/20261201000400_recipe_ingredient_alternatives.sql) después de las migraciones anteriores y recarga la aplicación. Esta tarea no la ha aplicado al proyecto remoto.

Añade `recipe_ingredient_alternatives`, enlazada a la receta y al ingrediente original, con alternativas ordenadas, cantidades y equivalencias propias. Actualiza `save_recipe` para guardar las opciones en la misma transacción; los clientes que omiten `ingredientAlternatives` conservan las opciones existentes. Las alternativas comparten la importancia del ingrediente original, sin alterar el catálogo global.

Antes de instalarla, la lectura pública comprobada el 2 de diciembre de 2026 devolvía `PGRST200` al incluir la relación de alternativas y funcionaba al omitirla. El frontend aplica esa compatibilidad a listado, detalle, tarjetas y resúmenes; los errores de red, permisos y otras relaciones no se ocultan. Los guardados no sobrescriben alternativas que no se han podido leer. Las pruebas SQL locales verifican guardado, búsqueda, cantidades, permisos y reversión ante errores.

Una comprobación posterior confirmó la relación instalada y reprodujo `PGRST201` al consultar `recipe_ingredients(...)` sin identificar la clave foránea. La tabla de alternativas permite que PostgREST infiera otra relación entre las mismas tablas. El cliente y la lectura MCP utilizan `recipe_ingredients!recipe_ingredients_recipe_id_fkey(...)` y `ingredients!recipe_ingredients_ingredient_id_fkey(...)`; las alternativas y las consultas inversas también indican su clave. Se verificaron listado, detalle, tarjetas, filtros y recetas relacionadas con consultas reales de solo lectura después de esta corrección. No requiere otra migración.

## Importancia de los ingredientes en cada receta

Antes de publicar el formulario y detalle con grupos de importancia, aplica [20261201000300_recipe_ingredient_roles.sql](supabase/history/20261201000300_recipe_ingredient_roles.sql), después de las migraciones anteriores. No se ha aplicado al proyecto remoto desde esta tarea.

Añade `recipe_ingredients.role` con los valores `main`, `secondary` y `optional`. Su valor inicial **principal** se aplica a todas las relaciones existentes, incluidas especias y elaboraciones, conservando cantidades y equivalencias. La importancia es independiente para cada receta. El formulario permite cambiarla y el detalle muestra Principales, Secundarios y Opcionales, sin grupos vacíos y con orden alfabético dentro de cada grupo.

Actualiza `save_recipe` para aceptar `ingredientRoles` en el JSON y validar sus IDs y valores dentro de la misma transacción de guardado. Conserva los roles omitidos por clientes anteriores y por las ediciones MCP; un ingrediente nuevo sin importancia explícita se guarda como principal. Mantiene `SECURITY INVOKER`, permisos de editor y RLS. Las pruebas `recipe-ingredient-roles*.test.cjs` cubren migración, formulario, orden, persistencia, compatibilidad, cantidades, errores y permisos con PostgreSQL local.

## Cantidades de compra

Las cantidades de la compra se editan manualmente y se guardan automáticamente en el navegador. Se pueden usar gramos, mililitros o unidades con su equivalencia; no se consulta un calendario ni se escalan recetas.

## Retirada del inventario

Aplica [20261211000100_remove_inventory.sql](supabase/history/20261211/20261211000100_remove_inventory.sql) después de las migraciones anteriores y antes de desplegar esta versión. Elimina las existencias actuales y archivadas, lugares, congeladores, comprobantes de compra y sus RPC, sin guardar una copia.

La interfaz y el MCP dejan de ofrecer esta funcionalidad; actualiza también las herramientas del cliente MCP. La prueba tests/remove-inventory-sql.test.cjs ejecuta la transición con datos en PostgreSQL local. La migración no se ha aplicado al proyecto remoto desde esta tarea.

## Retirada de la planificación

Aplica [20261214000100_remove_planning.sql](supabase/migrations/20261214000100_remove_planning.sql) en la base existente. Elimina `scheduled_meals`, los planes archivados de `meal_plans` y las funciones de consulta, guardado y cálculo de compra por fechas. El borrado de esos datos es definitivo; conserva recetas, ingredientes, alternativas, perfiles e interacciones. El frontend y el MCP dejan de ofrecer estas funciones. La compra es manual y local. La migración está preparada y probada localmente, sin aplicar a Supabase remoto. Consulta [supabase/README.md](supabase/README.md).
