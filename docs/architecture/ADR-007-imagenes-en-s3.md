# ADR-007 · Imágenes de evidencias y defectos en S3

- **Estado:** aceptado
- **Fecha:** 2026-12-21

## Contexto

Al documentar un caso fallido, el QA necesita pegar capturas de pantalla en la evidencia de la
ejecución y en el registro del defecto. Hasta ahora las evidencias eran solo texto o enlaces, así
que había que subir la captura a otro sitio y pegar el link.

DynamoDB no sirve para guardar las imágenes: cada registro admite como máximo 400 KB.

## Decisión

- **Los archivos van a un bucket S3 privado** (`S3_BUCKET`). La tabla `Imagenes` guarda solo los
  metadatos: proyecto, clave en S3, tipo, tamaño, nombre y autor.
- **Primero se sube la imagen y después se guarda el registro.** `POST /t/{slug}/imagenes`
  (multipart, campo `imagen`) devuelve un `id`. Ese `id` se envía después en:
  - `imagenes: [...]` de una ejecución, que crea una evidencia de tipo `imagen` por cada una;
  - `imagenes: [...]` de un defecto, que se guarda en el defecto;
  - una evidencia suelta `{ tipo: 'imagen', contenido: id }`.

  Antes de aceptar un `id`, el servicio comprueba que la imagen exista en el mismo proyecto.
- **Las imágenes se sirven a través de la API**: `GET /t/{slug}/imagenes/{id}`, con sesión y permiso
  (`casos:ver` o `defectos:ver`). El bucket nunca queda público y no hace falta configurar CORS en S3.
  El frontend las pide como blob con el token y las muestra con un `URL.createObjectURL`.
- **Validación:**
  - El tipo se toma de la firma del archivo (PNG, JPG, GIF o WEBP), no de la extensión.
  - Cada imagen pesa máximo 4 MB (`IMAGEN_MAX_BYTES`). Así, en base64, queda por debajo del
    límite de 6 MB de respuesta de Lambda.
  - Se admiten hasta 10 imágenes por registro.
- **Permisos:** no se agregan permisos nuevos.
  - Suben imágenes quienes registran evidencias o defectos (`evidencias:agregar`, `defectos:crear`
    o `defectos:editar`).
  - Al eliminar una evidencia de imagen se borra también el archivo.
- **Local:** S3Mock (`adobe/s3mock:5.2.3`) con el volumen `s3-data`. `npm run storage:init`, que
  también corre en `db:migrate`, crea el bucket si no existe.
  - Primero se probó LocalStack. Su versión gratuita no conserva los datos al reiniciar el
    contenedor, aun con `PERSISTENCE=1`, porque la persistencia es de pago.
  - Con LocalStack, las evidencias habrían quedado apuntando a imágenes inexistentes tras cada
    reinicio de Docker.
- **AWS:** se usa el mismo código y solo cambia la configuración.
  - No se define `S3_ENDPOINT` y `S3_BUCKET` apunta al bucket real.
  - El bucket es privado, con cifrado SSE-S3 y *Block Public Access*.
  - El rol de Lambda tiene `s3:PutObject`, `s3:GetObject` y `s3:DeleteObject` solo sobre ese bucket.
  - El handler declara `image/*` como contenido binario para API Gateway.

## Consecuencias

- Las imágenes que se suben y no se usan (porque se cancela el formulario) quedan huérfanas en el
  bucket. Se pueden limpiar con una regla de ciclo de vida o con un proceso que borre las que no
  están referenciadas.
- Servir por la API suma un salto frente a una URL firmada de S3. A cambio, el permiso se revisa en
  cada lectura y el bucket nunca se expone. Si el volumen crece, se puede cambiar a URLs firmadas
  de corta duración sin tocar el modelo de datos.
