# Archivo de la consolidación del 11 de diciembre de 2026

Estos seis archivos conservan su contenido original:

1. `20261211000000_baseline.sql`: instalación consolidada anterior, sin inventario pero anterior a perfiles.
2. `20261211000100_remove_inventory.sql`: retirada incremental del inventario.
3. `20261211000200_profiles_publication.sql`: perfiles, roles, preferencias, anotaciones, estados editoriales y compra local.
4. `20261211000300_recipe_status_stats.sql`: contadores por estado.
5. `20261211000400_profile_usernames_users.sql`: usuarios únicos y directorio administrativo.
6. `20261211000500_signup_usernames.sql`: elección de @usuario con correo y Google.

Son referencia para bases incompletas y pruebas de actualización; Supabase CLI no los ejecuta desde esta carpeta. No ejecutes la instalación anterior ni repitas las actualizaciones sobre una base que ya las tenga.

Para una base vacía utiliza la instalación completa vigente de [../../migrations/](../../migrations/). Si ya aplicaste estos seis archivos, solo necesitas la actualización `20261211010100_logic_fixes.sql`. Sigue [la guía vigente](../../README.md).
