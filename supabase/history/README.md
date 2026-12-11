# Historial anterior a la consolidación

Estos 31 archivos conservan las migraciones originales hasta `20261204000200_recipe_tools_catalog.sql`. Son un archivo de referencia y pruebas de actualización; Supabase CLI no los ejecuta desde este directorio.

Para un proyecto nuevo utiliza los dos archivos de [../migrations/](../migrations/). Las instrucciones están en [../README.md](../README.md).

Para una instalación antigua incompleta, conserva el orden por nombre y aplica únicamente los archivos que le faltan. No repitas el historial completo sobre una base existente. Después aplica la migración activa de retirada del inventario.

Los archivos se mantienen sin cambios para comprobar la equivalencia del esquema consolidado y probar transformaciones de datos antiguos. No añadas migraciones nuevas aquí: deben ir en `supabase/migrations/`.
