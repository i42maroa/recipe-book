# Migraciones de Laurel

`migrations/` contiene tres archivos activos:

| Archivo | Uso |
| --- | --- |
| [20261211010000_baseline.sql](migrations/20261211010000_baseline.sql) | Esquema actual completo para un proyecto Supabase vacío, con perfiles, usuarios únicos, publicación, interacciones y fotos privadas. Sin inventario ni listas de compra en el servidor. |
| [20261211010100_logic_fixes.sql](migrations/20261211010100_logic_fixes.sql) | Correcciones para bases ya actualizadas hasta `20261211000500_signup_usernames.sql`. Ejecutar antes de la migración de anotaciones. |
| [20261211010200_legacy_recipe_annotations.sql](migrations/20261211010200_legacy_recipe_annotations.sql) | Importa las notas antiguas como aportaciones de @marinerito, conserva originales y evita repetir la importación. |

## Base existente de este proyecto

Las migraciones anteriores hasta `20261211000500_signup_usernames.sql` ya están aplicadas según la confirmación del usuario. Si aún falta la revisión anterior, ejecuta `20261211010100_logic_fixes.sql`. Después aplica **`20261211010200_legacy_recipe_annotations.sql`**. Si la 101 ya está aplicada, ejecuta solo la 102. No ejecutes la instalación completa sobre esta base.

La actualización valida las recetas al terminar cada transacción, guarda anotaciones con bloqueo por usuario y receta, valida votos enteros y comprueba los permisos administrativos bajo bloqueo. No elimina recetas, perfiles, preferencias ni anotaciones. Las anotaciones duplicadas antiguas se conservan; los guardados nuevos de la aplicación reutilizan la anotación más reciente.

La migración 102 atribuye las anotaciones a la cuenta única @marinerito; si hay notas pendientes y ese perfil no existe, cancela toda la operación. Importa textos de hasta 20000 caracteres y permite conservarlos y editarlos completos. Un registro privado impide repetir notas que ya se importaron, incluso si luego se modifican o eliminan. La columna antigua queda como archivo para clientes anteriores; la aplicación utiliza una única lista de aportaciones y no ofrece el campo editorial antiguo.

La revisión ha preparado y probado el SQL localmente. No ha aplicado estas correcciones ni cambiado el historial remoto.

## Proyecto nuevo

Ejecuta los tres archivos activos en orden. La instalación completa contiene únicamente las definiciones finales de tablas, funciones, índices, restricciones, RLS, permisos, triggers y configuración del bucket `recipe-photos`. No concatena todos los pasos históricos ni incluye datos de usuarios, recetas, administradores o clientes OAuth. Auth, Storage y los roles de Supabase los proporciona la plataforma.

Configura después Auth, administradores y clientes OAuth según [SUPABASE.md](../SUPABASE.md) y [MCP.md](../MCP.md).

## Instalaciones antiguas incompletas

Los 31 cambios originales están en [history/](history/README.md). La instalación consolidada anterior y las actualizaciones de inventario, perfiles y usuarios se conservan, sin modificar su contenido, en [history/20261211/](history/20261211/README.md).

Aplica únicamente los cambios que falten y respeta su orden; después ejecuta `20261211010100_logic_fixes.sql`. No repitas una instalación completa ni migraciones ya aplicadas sobre una base existente.

## Supabase CLI

Mover archivos locales no modifica `supabase_migrations.schema_migrations`. En una instalación nueva se ejecutan los tres archivos activos. Para esta base existente, la vía directa es SQL Editor con la actualización indicada arriba.

Antes de utilizar `db push` contra una base existente, compara `supabase migration list --remote` con el esquema real y el archivo histórico. La nueva instalación completa debe figurar como ya representada por el esquema existente, sin ejecutar su SQL. No borres entradas ni marques una actualización como aplicada sin verificarla. Esta revisión no ejecuta reparaciones del historial remoto.

## Verificación y regeneración

`npm run test:schema` compara la instalación consolidada actual con toda la cadena anterior, incluidos permisos por columna, triggers de Auth y políticas de Storage. También prueba la instalación antigua y la retirada del inventario. `tests/current-logic-sql.test.cjs` comprueba las correcciones y la conservación de datos; `tests/current-schema.test.cjs` incluye un recorrido de alta, publicación e interacciones desde cero. `npm test` ejecuta todas las comprobaciones.

`node scripts/consolidate-schema.cjs` regenera la instalación completa usando PostgreSQL embebido y los archivos históricos. Extrae solo las definiciones finales, nunca datos de usuarios. No conecta con Supabase remoto.
