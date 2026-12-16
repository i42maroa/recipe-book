# Fotos de recetas

La aplicación guarda los archivos en Supabase Storage y sus rutas y posiciones en `public.recipe_photos`. Se permiten hasta tres fotos por receta, de 5 MB cada una.

## Configuración vigente

El bucket actual es **privado** y las fotos utilizan enlaces firmados. Para esta versión aplica las migraciones indicadas en [supabase/README.md](supabase/README.md), incluida [20261216000100_performance.sql](supabase/migrations/20261216000100_performance.sql), antes de desplegar. La nueva columna `thumbnail_storage_path` es opcional: las fotos existentes siguen usando su archivo original. Las nuevas subidas JPEG/PNG pueden generar localmente una miniatura WebP de 640 píxeles además del original optimizado de hasta 1600; no se modifican formatos animados.

Las tarjetas autorizan la miniatura y el detalle autoriza el original. Ambos archivos pertenecen a la misma receta y comparten las reglas de acceso: solo una publicación permite su lectura anónima. `sync_recipe_photos` verifica que la ruta de miniatura corresponda al original y mantiene la comprobación de concurrencia; el borrado encola ambos tamaños. La limpieza comprueba referencias de ambos antes de eliminar archivos. La caché de firmas vive solo en memoria, separada por cuenta y permisos, con margen para la caducidad de las ventanas del listado.

Si una imagen no carga porque su firma ha caducado, las tarjetas, el detalle y el visor renuevan la autorización y reintentan una vez. La renovación descarta el token rechazado de la caché y comparte peticiones simultáneas. Si el archivo falta o sigue denegado, conserva el texto alternativo sin repetir solicitudes indefinidamente. Esta recuperación se implementa en el frontend y no requiere SQL adicional.

Las secciones siguientes documentan las consultas históricas; no deben aplicarse aisladamente sobre una instalación actual ni restaurar el bucket público antiguo.

## Aplicar la consulta

En el panel de Supabase, abre **SQL Editor → New query**, pega y ejecuta el contenido de [`supabase/history/20261016000100_recipe_photos.sql`](supabase/history/20261016000100_recipe_photos.sql). La consulta crea la tabla, el bucket público `recipe-photos` y las políticas de acceso que necesita la aplicación.

Después, aplica [20261018000100_editor_access.sql](supabase/history/20261018000100_editor_access.sql) para sustituir los permisos anónimos antiguos. El orden completo está en [SUPABASE.md](SUPABASE.md). No vuelvas a aplicar la migración antigua de fotos por separado después de la de seguridad.

Para la versión actual, aplica también [20261020000300_atomic_recipe_photos.sql](supabase/history/20261020000300_atomic_recipe_photos.sql), después de las migraciones anteriores y antes de desplegar el frontend. Añade sincronización transaccional de metadatos, borrado de recetas sin eliminar antes sus archivos y una cola de limpieza privada para editores. Un fallo de Storage deja la limpieza pendiente para otra modificación de fotos o borrado de receta; no elimina fotos de una receta cuyo borrado haya fallado. Detalles y pruebas: [OPTIMIZACION.md](OPTIMIZACION.md).

## Acceso público

El bucket sirve las imágenes públicamente. Subir, sustituir o eliminar fotos requiere una sesión de Supabase Auth y pertenecer a `private.recipe_editors`. Los visitantes y las cuentas sin permiso pueden consultar todas las fotos y no ven los formularios de edición.

## Error 404 en `sync_recipe_photos`

La versión actual necesita la función de [20261020000300_atomic_recipe_photos.sql](supabase/history/20261020000300_atomic_recipe_photos.sql). Si PostgREST devuelve `PGRST202` al llamarla, la migración puede faltar en el proyecto al que apunta el frontend o su caché de esquema puede no estar actualizada.

En el proyecto correspondiente de Supabase, ejecuta el archivo completo desde **SQL Editor**. Para comprobar si ya está aplicada, consulta:

```sql
select to_regprocedure('public.sync_recipe_photos(uuid,jsonb,jsonb)');
```

Si devuelve `null`, falta la función. Si existe pero la API sigue sin encontrarla, recarga su esquema:

```sql
notify pgrst, 'reload schema';
```

Si la receta ya se creó, edita esa misma receta, selecciona de nuevo la imagen y guarda. Si el formulario sigue abierto, puedes reintentar sin cerrarlo: conserva el ID guardado y las imágenes seleccionadas. El frontend indica que la receta ya existe y explica la migración pendiente. Para un rechazo explícito `PGRST202`, limpia las subidas nuevas de ese intento, que no llegaron a asociarse. Ante un error de red ambiguo continúa conservándolas para no destruir una foto cuyo guardado pudiera haberse confirmado.
