# Migraciones de Laurel

`migrations/` contiene seis archivos activos:

| Archivo | Uso |
| --- | --- |
| [20261211010000_baseline.sql](migrations/20261211010000_baseline.sql) | Esquema actual completo para un proyecto Supabase vacío, con perfiles, usuarios únicos, publicación, interacciones y fotos privadas. Sin inventario, planificación ni listas de compra en el servidor. |
| [20261211010100_logic_fixes.sql](migrations/20261211010100_logic_fixes.sql) | Correcciones para bases ya actualizadas hasta `20261211000500_signup_usernames.sql`. Ejecutar antes de la migración de anotaciones. |
| [20261211010200_legacy_recipe_annotations.sql](migrations/20261211010200_legacy_recipe_annotations.sql) | Importa las notas antiguas como aportaciones de @marinerito, conserva originales y evita repetir la importación. |
| [20261214000100_remove_planning.sql](migrations/20261214000100_remove_planning.sql) | Elimina comidas fechadas, planes archivados y sus RPCs. Conserva recetas, ingredientes, alternativas, perfiles e interacciones. |
| [20261216000100_performance.sql](migrations/20261216000100_performance.sql) | Optimiza consultas, índices y guardados; añade colecciones paginadas y miniaturas privadas. Aplicar antes de desplegar este frontend. |
| [20261222000100_recipe_step_details.sql](migrations/20261222000100_recipe_step_details.sql) | Añade título y minutos opcionales a cada paso. Conserva las descripciones existentes y ofrece guardado atómico de pasos y metadatos. Aplicar después de rendimiento y antes de usar el nuevo editor de preparación. |

## Base existente de este proyecto

Las migraciones anteriores hasta `20261211000500_signup_usernames.sql` ya están aplicadas según la confirmación del usuario. Si aún faltan las revisiones anteriores, ejecuta `20261211010100_logic_fixes.sql` y `20261211010200_legacy_recipe_annotations.sql`, en ese orden. Después aplica **`20261214000100_remove_planning.sql`** si falta, la optimización del 16 de diciembre y los detalles de pasos del 22 de diciembre. No repitas actualizaciones ya aplicadas ni ejecutes la instalación completa sobre esta base.

Después de las actualizaciones anteriores, aplica `20261216000100_performance.sql` antes de desplegar. Requiere `pg_trgm` (la migración la instala si falta), conserva los archivos existentes y añade `recipe_photos.thumbnail_storage_path`, las RPCs de colección y búsqueda filtrada. Las miniaturas se generan solo para nuevas subidas compatibles. Las actualizaciones están preparadas y probadas localmente; no se ha conectado al servidor remoto.

La retirada elimina definitivamente los datos de `scheduled_meals` y `meal_plans`, sus validadores y funciones de consulta, guardado y cálculo de compra por fechas. El frontend deja de ofrecer estas pantallas y el MCP queda limitado a recetas e ingredientes. La lista de compra manual continúa en el navegador.

La actualización valida las recetas al terminar cada transacción, guarda anotaciones con bloqueo por usuario y receta, valida votos enteros y comprueba los permisos administrativos bajo bloqueo. No elimina recetas, perfiles, preferencias ni anotaciones. Las anotaciones duplicadas antiguas se conservan; los guardados nuevos de la aplicación reutilizan la anotación más reciente.

La migración 102 atribuye las anotaciones a la cuenta única @marinerito; si hay notas pendientes y ese perfil no existe, cancela toda la operación. Importa textos de hasta 20000 caracteres y permite conservarlos y editarlos completos. Un registro privado impide repetir notas que ya se importaron, incluso si luego se modifican o eliminan. La columna antigua queda como archivo para clientes anteriores; la aplicación utiliza una única lista de aportaciones y no ofrece el campo editorial antiguo.

La revisión ha preparado y probado el SQL localmente. No ha aplicado estas correcciones ni cambiado el historial remoto.

## Proyecto nuevo

Ejecuta los seis archivos activos en orden. La instalación consolidada del día 11 excluye los objetos retirados; la migración del día 16 añade las optimizaciones y las miniaturas. Los archivos contienen definiciones de tablas, funciones, índices, restricciones, RLS, permisos, triggers y configuración del bucket `recipe-photos`; no incluyen datos privados. Auth, Storage y los roles de Supabase los proporciona la plataforma.

Configura después Auth, administradores y clientes OAuth según [SUPABASE.md](../SUPABASE.md) y [MCP.md](../MCP.md).

## Instalaciones antiguas incompletas

Los 31 cambios originales están en [history/](history/README.md). La instalación consolidada anterior y las actualizaciones de inventario, perfiles y usuarios se conservan, sin modificar su contenido, en [history/20261211/](history/20261211/README.md).

Aplica únicamente los cambios que falten y respeta su orden; después ejecuta `20261211010100_logic_fixes.sql`. No repitas una instalación completa ni migraciones ya aplicadas sobre una base existente.

## Supabase CLI

Mover archivos locales no modifica `supabase_migrations.schema_migrations`. En una instalación nueva se ejecutan los seis archivos activos. Para esta base existente, la vía directa es SQL Editor con las actualizaciones indicadas arriba.

Antes de utilizar `db push` contra una base existente, compara `supabase migration list --remote` con el esquema real y el archivo histórico. La nueva instalación completa debe figurar como ya representada por el esquema existente, sin ejecutar su SQL. No borres entradas ni marques una actualización como aplicada sin verificarla. Esta revisión no ejecuta reparaciones del historial remoto.

## Verificación y regeneración

`npm run test:schema` compara la instalación consolidada actual con toda la cadena anterior, incluidos permisos por columna, triggers de Auth y políticas de Storage. También prueba la instalación antigua y la retirada del inventario. `tests/remove-planning-sql.test.cjs` prueba la eliminación con datos, la conservación de las demás tablas y la repetición de la migración. `tests/current-logic-sql.test.cjs` comprueba las correcciones y la conservación de datos; `tests/current-schema.test.cjs` incluye un recorrido de alta, publicación e interacciones desde cero. `npm test` ejecuta todas las comprobaciones.

`node scripts/consolidate-schema.cjs` regenera la instalación completa usando PostgreSQL embebido y los archivos históricos. Extrae solo las definiciones finales, nunca datos de usuarios. No conecta con Supabase remoto.

La consolidación reproduce el esquema base del día 11, sin incorporar la migración incremental de rendimiento: debe aplicarse después. `tests/performance-sql.test.cjs` instala esa migración sobre la base consolidada con PostgreSQL/PGlite y `pg_trgm` reales, verifica su repetición, las escrituras diferenciales, filtros, RLS, colecciones y el ciclo de vida de miniaturas. `npm run benchmark:performance` compara la búsqueda antigua y la nueva con datos sintéticos, sin acceder a Supabase.
