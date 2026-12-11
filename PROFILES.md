# Perfiles, permisos y publicación

Para esta base, ya actualizada hasta la 005, aplica [20261211010100_logic_fixes.sql](supabase/migrations/20261211010100_logic_fixes.sql) si falta y después [20261211010200_legacy_recipe_annotations.sql](supabase/migrations/20261211010200_legacy_recipe_annotations.sql). La instalación completa es exclusiva para proyectos vacíos. Consulta [la guía vigente](supabase/README.md). Esta tarea prepara y prueba el SQL localmente; no lo ejecuta en Supabase remoto.

El listado muestra a los administradores tres contadores: Creadas, Por probar y Hechas. Cada botón selecciona ese estado, limpia la búsqueda y los demás filtros y conserva el orden. Los miembros y visitantes no ven este bloque ni solicitan sus contadores al abrir el listado. La consulta respeta RLS y forma parte del esquema consolidado.

La edición de @usuario y el directorio administrativo forman parte del esquema consolidado. Las migraciones anteriores se conservan en el archivo histórico y no deben repetirse sobre esta base.

## Acceso

Al iniciar sesión desde `/login`, con correo o al volver de Google, la aplicación redirige automáticamente a `/recipes` una vez completado el @usuario. También lo hace si se abre `/login` con una sesión activa y el perfil completo. El acceso integrado en el consentimiento MCP continúa su autorización.

El acceso **Login** aparece al pie del navbar cuando no hay sesión. La página combina una ilustración del recetario con el formulario y permite elegir Iniciar sesión o Crear cuenta, además de continuar con Google. En móvil se apila en una columna. No incluye el enlace Ver recetas ni el mensaje para guardar favoritas.

El registro con correo pide elegir un **@usuario único** además del nombre público, correo y contraseña. Se permiten entre 3 y 40 letras, números o guiones bajos y se normaliza a minúsculas. Se comprueba su disponibilidad antes del alta; el trigger de Auth crea el perfil con ese nombre y la restricción única impide duplicados incluso si hay dos registros simultáneos. Una colisión cancela el alta completa y muestra que el usuario ya está ocupado. El esquema vigente incluye esta funcionalidad; su implementación anterior se conserva en el archivo histórico.

Las cuentas nuevas de Google eligen su @usuario al volver del proveedor, antes de la redirección a las recetas. El perfil conserva el nombre recibido de Google y usa `needs_username` hasta que se guarda un usuario válido. Una colisión mantiene el formulario abierto para elegir otro. Las cuentas existentes conservan sus nombres y no tienen que repetir este paso; la migración no marca perfiles anteriores como incompletos.

| Cuenta | Funciones |
| --- | --- |
| Visitante | Consultar recetas Hechas, ingredientes y media de puntuaciones. La interfaz oculta favoritas, pendientes y anotaciones. |
| Registrada | Además: perfil, favoritas y pendientes personales, puntuación propia, consulta y escritura de anotaciones y compra local. |
| Administradora | Además: crear y editar recetas e ingredientes, publicar, planificar, moderar aportaciones y administrar roles desde el perfil. |

Los UUID de `private.recipe_editors` son los administradores actuales. El registro no concede este permiso, aunque los metadatos de la cuenta incluyan un rol. Para el primer administrador se conserva el alta mediante SQL de [SUPABASE.md](SUPABASE.md); después se pueden gestionar roles en `/profile/users`. No se permite retirar al último administrador.

`profiles` contiene el nombre público. Se obtiene inicialmente de Google o del registro, con «Usuario» como alternativa; nunca se usa el correo como nombre público. Cada persona puede editar su nombre. Las aportaciones muestran este nombre y el texto, con edición por su autor y eliminación por su autor o un administrador. Las notas editoriales antiguas se importan como aportaciones de @marinerito. El original permanece archivado en la receta para compatibilidad; ya no se muestra en un bloque separado ni se edita en el formulario de recetas.

## Interacciones en el detalle de una receta

La estrella de la esquina superior derecha de la foto alterna entre añadir y quitar favoritas. Se muestra rellena cuando está guardada. Los controles y las marcas de favoritas y pendientes solo aparecen con una sesión iniciada, tanto en el listado como en el detalle. Las anotaciones editoriales y las de la comunidad también se ocultan a visitantes; el componente de comunidad no se monta ni solicita sus anotaciones sin sesión.

El listado muestra la estrella a la derecha solo si la receta ya es favorita y permite desmarcarla sin abrir la receta. Las tarjetas de Interacciones conservan la estrella para añadir o quitar favoritas. En la pestaña Favoritas, al desmarcarla, la receta desaparece de esa pestaña. La acción conserva el voto y la marca de pendiente y no recarga el catálogo. Las tarjetas de previsualización y los selectores de planificación mantienen su comportamiento de selección.

Junto a la estrella, un icono de reloj marca o desmarca **Pendiente de hacer** en el detalle y en Interacciones. Se resalta al estar activo. En la pestaña Pendientes sustituye al botón de quitar y la receta desaparece al desmarcarla. En el listado no aparece ese botón; las tarjetas indican **Favorita** y **Pendiente de hacer** debajo del nombre únicamente cuando esas marcas están activas. Favorita y pendiente son marcas independientes; ninguna cambia la puntuación ni el estado editorial de la receta.

El detalle muestra también la etiqueta personal **Pendiente de hacer** debajo del nombre, en la zona de texto y sin botón de cierre. Se desmarca desde el icono del reloj. Al quitar una marca que estaba guardada, desde cualquiera de las vistas, se ofrece puntuar mediante un modal: **Ahora no** mantiene la marca quitada; **Sí, puntuar** abre el selector de estrellas de esa receta. La pregunta solo aparece después de confirmar el guardado y no modifica el voto automáticamente. Se descarta al cambiar de cuenta o al volver a marcar la receta como pendiente.

Las acciones del navbar para miembros y administradores incluyen **Puntuar**, **Marcar pendiente de hacer / Quitar de pendientes** y **Añadir anotación**. Puntuar recupera el formulario de diez estrellas del encabezado, con selección acumulada, valor de 1 a 10, Guardar y Cancelar. Se carga y modifica el voto del usuario, y se actualiza la media pública sin cambiar el estado editorial.

Cada anotación se presenta en una tarjeta con el texto a la izquierda, sin fecha; a la derecha, un círculo reservado para la futura foto y el @usuario (o el nombre si no dispone de usuario). Las listas públicas y las de Interacciones no muestran botones de editar o eliminar.

El navbar muestra **Añadir anotación** si el usuario no tiene una en esa receta y **Modificar anotación** si ya existe. La consulta de la anotación propia es independiente de las páginas públicas. Los administradores pueden consultar y modificar sus anotaciones también en recetas Creadas o Por probar; los demás miembros solo acceden a recetas Hechas. El diálogo permite guardar o cancelar y, al modificar, incluye **Eliminar anotación**. El guardado usa `save_recipe_comment`, con bloqueo por usuario y receta, y reutiliza la anotación más reciente si ya existe. El diálogo mantiene el texto tras un error y se cierra al cambiar de cuenta o receta. El navbar conserva Añadir a planificación y Editar/Eliminar receta solo para administradores.

El guardado atómico de aportaciones requiere la migración 101; la importación de notas y su consulta en recetas sin publicar requieren la 102.

## Páginas del perfil

- `/profile` muestra el nombre guardado como título y el @usuario. El nombre también identifica el acceso del navbar. No contiene administración de recetas.
- `/profile/edit` contiene el formulario de nombre y @usuario. Ambos se guardan juntos. El usuario es único, tiene entre 3 y 40 letras, números o guiones bajos y se normaliza a minúsculas. Los perfiles anteriores conservan su identificador inicial `usuario_…` y las cuentas nuevas eligen el suyo al registrarse. Se puede cambiar desde esta pantalla.
- `/profile/interactions` contiene exactamente tres pestañas: Favoritas, Pendientes y Anotaciones. Permite quitar marcas y consultar anotaciones propias con un enlace a su receta. La edición y la eliminación se realizan en el modal de la receta. Las puntuaciones personales siguen disponibles en el detalle de la receta.
- `/profile/users` es exclusiva de administradores. Muestra @usuario, nombre, correo y rol, con búsqueda y páginas de 50 cuentas. Permite cambiar roles y conserva la protección del último administrador.

El navbar muestra estas subcategorías al entrar en la sección Perfil, en un bloque de acciones separado bajo la navegación principal. Reutiliza el nombre, iconos, separadores y estilos de Editar/Eliminar del detalle de recetas; no usa un submenú sangrado ni repite accesos en el contenido del perfil. Las rutas privadas llevan `noindex`. El navbar y la edición del perfil cargan solo el perfil; no descargan preferencias ni anotaciones. Los cambios de sesión descartan respuestas anteriores y renovar la misma sesión no borra el formulario.

El acceso al perfil está en la parte inferior del navbar, con el nombre guardado y el correo de la propia cuenta. **Cerrar sesión** aparece entre las acciones del perfil, junto a Editar perfil, Interacciones y Usuarios para administradores. Al cerrar sesión se vuelve al listado público de recetas.

Los correos se consultan mediante `admin_users`, una función que comprueba el rol actual antes de leer `auth.users`. No se añaden a la tabla pública `profiles`, las aportaciones ni los datos públicos. Las cuentas nuevas reciben su perfil al registrarse y aparecen en el directorio aunque aún no hayan iniciado sesión.

## Estados de las recetas

| Estado | Valor SQL/MCP | Visibilidad y requisitos |
| --- | --- | --- |
| Creada | `draft` | Solo administradores. Puede estar incompleta; necesita nombre. |
| Por probar | `testing` | Solo administradores. Ingredientes, pasos y comensales completos. |
| Hecha | `published` | Pública. Requiere además al menos una foto final. |

La publicación es una acción explícita. Subir fotos o puntuar no cambia el estado automáticamente. El guardado web conserva la receta en Por probar mientras sube las fotos y comprueba la versión antes de publicarla. Si falla la subida o hay conflicto, conserva el ID guardado para reintentar sin duplicados. No se puede quitar la última foto de una publicación nueva sin cambiar antes su estado.

Las recetas existentes con `pending=false` pasan a Hecha y las de `pending=true` a Por probar. Las Hechas anteriores se conservan, incluso si carecen de foto. La columna `pending` queda sincronizada como compatibilidad; las decisiones de publicación se basan en `status`.

El cálculo inicial de medias se ejecuta antes de instalar la validación de publicación, para conservar también las pendientes antiguas sin ingredientes, pasos o comensales. Si una ejecución anterior de este archivo falló con el error de `guard_recipe_publication`, vuelve a ejecutar el archivo completo actualizado: la migración está dentro de una transacción y no confirmó cambios. Si SQL Editor mantiene la transacción fallida abierta, ejecuta primero `ROLLBACK;`.

Favoritas y pendientes de hacer se guardan en `recipe_preferences`, con RLS por propietario. No representan estados editoriales. Cada usuario puntúa del 1 al 10 o retira su puntuación; se publica la media y el número de votos, sin mostrar votos individuales. Cambiar solo favorita o pendiente no recalcula la media.

Si existe un único administrador al migrar, las puntuaciones generales anteriores pasan a su perfil. Si hay varios, se conservan en `private.legacy_recipe_ratings` para que se atribuyan después mediante SQL al autor correcto; no se asignan a una persona arbitraria ni cuentan como votos nuevos.

## Lista de la compra

La lista se guarda automáticamente en `localStorage`, separada por proyecto y UUID del usuario. Añadir, editar cantidades, quitar y vaciar no leen ni escriben listas en Supabase. Los administradores pueden consultar su planificación para calcular ingredientes; ese cálculo sí consulta la base de datos. El catálogo de ingredientes también sigue en Supabase.

La lista pertenece a ese navegador y dispositivo. Borrar sus datos elimina la lista y no hay sincronización entre pestañas ni dispositivos. Si falla el guardado local, el borrador se mantiene en memoria con una opción de reintento. El almacenamiento de compra queda fuera de la limpieza de la caché general.

La migración elimina `shopping_lists` y `save_shopping_list`. Si se quiere conservar una lista anterior, hay que compartirla o exportarla **antes de aplicar el SQL**. No se convierte automáticamente a almacenamiento del navegador. Se puede consultar la exportación desde SQL Editor con `select owner_id, items from public.shopping_lists;` antes de migrar.

## Fotos y caché

El bucket `recipe-photos` pasa a privado. RLS permite consultar fotos de recetas publicadas y permite a los administradores consultar las de sus borradores. Angular obtiene enlaces firmados de 15 minutos, agrupando hasta 100 rutas por petición. Una receta que vuelve a ocultarse deja de admitir nuevas firmas públicas; los enlaces ya emitidos funcionan hasta su caducidad.

Los detalles y contadores usan claves de caché por proyecto y audiencia: público o UUID del administrador. Cambiar de cuenta o perder el rol limpia los datos en memoria y descarta respuestas anteriores. Las preferencias y el perfil tampoco pueden recuperarse mediante respuestas tardías de otra sesión. Las previsualizaciones de enlaces consultan solo publicaciones, usan fotos firmadas y responden sin caché compartida.

MCP 0.6.0 conserva diez herramientas. `create_recipe` usa `draft` por defecto; `update_recipe` acepta `status` con la versión exacta. Las puntuaciones y preferencias se gestionan desde el perfil web. Actualiza la definición de herramientas en los clientes después del despliegue.

## Comprobaciones

`npm test` incluye pruebas SQL de los tres tipos de cuenta, migración de estados, publicación con foto, protección de la última foto, conflictos, preferencias privadas, medias y moderación. Las pruebas de cliente cubren compra sin tráfico de persistencia, aislamiento por cuenta, fallo de almacenamiento, cargas tardías de perfil y el orden guardar/subir/publicar. `npm run lint` y `npm run build` verifican el cliente.

La migración 102 conserva las anotaciones existentes de otros usuarios y reutiliza una aportación idéntica de @marinerito si ya estaba añadida. No trunca los textos antiguos: el límite común de las aportaciones pasa a 20000 caracteres, compatible con las notas del editor anterior. Las notas vacías se omiten y repetir el SQL no restaura anotaciones importadas que después se hayan editado o eliminado.
