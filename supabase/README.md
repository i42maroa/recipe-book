# Migraciones de Laurel

El directorio `migrations/` contiene dos migraciones activas:

| Archivo | Uso |
| --- | --- |
| [20261211000000_baseline.sql](migrations/20261211000000_baseline.sql) | Instalación completa en un proyecto Supabase vacío, con el esquema actual y sin inventario. |
| [20261211000100_remove_inventory.sql](migrations/20261211000100_remove_inventory.sql) | Actualización de una instalación anterior para eliminar todo el inventario y conservar sus recetas planificadas. También funciona después de la instalación inicial. |

La instalación consolidada incluye tablas, RPC, permisos, RLS, índices, triggers y la configuración del bucket `recipe-photos`. No contiene recetas, usuarios, miembros editores ni clientes OAuth. Auth y Storage los proporciona Supabase. Los editores y clientes OAuth se configuran después según [SUPABASE.md](../SUPABASE.md) y [MCP.md](../MCP.md).

## Proyecto nuevo

Ejecuta los dos archivos de `migrations/` en orden. Desde SQL Editor puedes abrir y ejecutar cada archivo; una instalación nueva ya contiene el esquema sin inventario y la segunda migración conserva ese resultado. Las migraciones posteriores se añadirán aquí con una fecha nueva.

## Proyecto existente con datos

No ejecutes la instalación inicial sobre tablas existentes. Si la base ya tiene todos los cambios anteriores, aplica únicamente `20261211000100_remove_inventory.sql`. Si ya la aplicaste, esta consolidación no exige ejecutar más SQL sobre los datos.

Si faltan cambios anteriores, las migraciones originales están en [history/](history/README.md). Aplica solo las pendientes y respeta su orden. La instalación inicial no sustituye una actualización desde un esquema incompleto.

## Historial de Supabase CLI

Mover los archivos locales no modifica `supabase_migrations.schema_migrations` del proyecto remoto. Si utilizas CLI, comprueba el historial y el esquema antes del siguiente despliegue. Una base existente con el esquema consolidado debe registrar la nueva instalación inicial como aplicada, sin ejecutar su SQL, y retirar del historial las versiones antiguas que ya están representadas por ella. Conserva el estado aplicado de la eliminación de inventario si ya se ejecutó.

Usa `supabase migration list --remote` para revisar las versiones y `supabase migration repair` para reconciliar exclusivamente las entradas verificadas. No marques como aplicada la eliminación del inventario mientras siga pendiente. Esta tarea no ha reparado el historial remoto ni aplicado SQL a Supabase. Referencia: [gestión y reparación de migraciones de Supabase](https://supabase.com/docs/reference/cli/supabase-migration-repair).

## Verificación local

`npm run test:schema` compara la instalación consolidada con el resultado del historial original y comprueba la actualización con datos. Verifica columnas, valores por defecto, restricciones, funciones, índices, triggers, políticas RLS, permisos y configuración de Storage. También crea una receta y calcula su compra en una instalación vacía. Usa PostgreSQL embebido; no conecta con la base remota.
