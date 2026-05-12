Clean It – Capacitación Operativa V10

Contenido actualizado con:
- Método Clean It 360 basado en el protocolo operativo interno.
- Productos reales por sector según listado de materiales e insumos Clean It.
- Kits para trabajar sin carro portaimplementos.
- Área por área: hall, palier, ascensor, escaleras, oficinas, baños y cocinas.
- Gestión de residuos y tachos.
- Atención a proveedores, correspondencia, uniforme, presencia profesional y EPP.

Config Supabase ya reemplazada:
- url: https://rnigdcczquvqwnuzdpxl.supabase.co
- resetRedirectUrl: https://sebastian-ed.github.io/capacitacioncleanit/
- storageKey: cleanit_capacitacion_auth_v10

Instalación recomendada:
1. Subir todos los archivos a GitHub Pages reemplazando los anteriores.
2. En Supabase nuevo, ejecutar primero: supabase/schema.sql
3. Luego ejecutar: supabase/refresh_manual_capacitacion_metodo_productos_v10.sql
4. Abrir la app con Ctrl+F5 o incógnito.
5. Crear el primer usuario desde la app. El primer usuario queda como super_admin si el schema se ejecutó antes.

Nota:
La app lee Supabase primero. Si existen secciones en la base, el contenido de js/manual-seed.js no pisa la base automáticamente. Por eso se incluye el SQL de refresh.
