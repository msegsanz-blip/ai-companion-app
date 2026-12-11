-- 0020 · Storage: solo el servidor escribe en el bucket `media`.
--
-- Hasta ahora (0002) cada usuario podía subir y borrar archivos en su carpeta `media/<user_id>/...` con su propia
-- sesión y la clave pública. Eso permitía sustituir el retrato de una pareja (ruta predecible) por cualquier imagen
-- sin pasar por la generación firmada, la moderación ni el control de edad, y después usarlo como referencia de fotos
-- y vídeos. Todas las subidas legítimas ya se hacen desde el servidor, que ahora usa la clave de servicio (que no
-- depende de estas políticas). Los borrados ya se hacían con la clave de servicio.
--
-- Se conserva la lectura de los propios archivos ("media: read own"): el servidor firma URLs y descarga con la sesión
-- del usuario. No se borra ni se mueve ningún archivo ni dato.

drop policy if exists "media: insert own" on storage.objects;
drop policy if exists "media: delete own" on storage.objects;
-- Nunca existió una política de actualización (sobrescritura); se asegura que tampoco la haya.
drop policy if exists "media: update own" on storage.objects;
