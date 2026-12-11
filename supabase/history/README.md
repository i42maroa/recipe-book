# Historial de migraciones

Estos 31 archivos conservan las migraciones originales hasta `20261204000200_recipe_tools_catalog.sql`. Son un archivo de referencia y pruebas de actualización; Supabase CLI no los ejecuta desde este directorio.

La carpeta [20261211/](20261211/README.md) conserva además la instalación consolidada anterior y cinco actualizaciones de inventario, perfiles y usuarios. Sus seis archivos se han archivado sin modificar su contenido.

Para un proyecto nuevo utiliza los tres archivos actuales de [../migrations/](../migrations/). Las instrucciones están en [../README.md](../README.md).

Para una instalación antigua incompleta, conserva el orden por nombre y aplica únicamente los archivos que le faltan. No repitas el historial completo ni la instalación consolidada sobre una base existente. Las actualizaciones posteriores de perfiles y usuarios están en `20261211/`; una vez al día, aplica `20261211010100_logic_fixes.sql` y `20261211010200_legacy_recipe_annotations.sql` en orden.

Los archivos se mantienen sin cambios para comprobar la equivalencia del esquema consolidado y probar transformaciones de datos antiguos. No añadas migraciones nuevas aquí: deben ir en `supabase/migrations/`.
