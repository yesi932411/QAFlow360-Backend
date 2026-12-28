# ADR-010 · Staging on-premise con imágenes de ECR y CD con GitHub Actions

- **Estado:** aceptado
- **Fecha:** 2026-12-27
- **Relacionado:** ADR-003 (imagen de contenedor), ADR-007 (imágenes en S3), ADR-009 (PostgreSQL)

## Contexto

Hace falta un ambiente de staging en un servidor Ubuntu propio (on-premise), además de producción en
AWS, y que los despliegues salgan de GitHub Actions. Las condiciones:

- El servidor está en una red interna y se sirve por HTTP, sin dominio ni TLS.
- Con ADR-009 la base pasó a PostgreSQL. DynamoDB Local no sirve fuera de desarrollo.
- Las capturas de evidencias y defectos necesitan un almacenamiento de objetos. La API usa el SDK de S3.
- El repositorio del Backend es público.

## Decisión

1. **Una sola imagen por servicio para todos los ambientes.** Se construye en GitHub Actions para
   `linux/amd64` y se publica en Amazon ECR con etiquetas inmutables. Las dos imágenes viven en un solo
   repositorio (`qaflow`), con las etiquetas `backend-sha-<commit>` y `frontend-sha-<commit>`.
   - La API usa el target `production` del Backend. Corre igual en Lambda y en el servidor; el Lambda
     Web Adapter no interviene fuera de Lambda.
   - El frontend usa el target `production` nuevo: Nginx sin privilegios sirve el build y reenvía
     `/api`, así que hay un solo origen y no hace falta CORS.
   - En AWS, Amplify publica ese mismo build estático.
2. **Staging = Docker Compose en el servidor** ([deploy/onprem](../../deploy/onprem/README.md)):
   - Servicios: PostgreSQL 18, SeaweedFS, migraciones, API y Nginx. Solo Nginx publica un puerto, en la
     IP interna (`HTTP_BIND`), porque Docker se salta `ufw`.
   - `desplegar.sh` inicia sesión en ECR con un usuario IAM de solo lectura, levanta las etiquetas pedidas
     y espera a que la API y el sitio respondan. Si fallan, vuelve a la última versión sana.
3. **Almacenamiento de capturas: SeaweedFS** (Apache 2.0) con su API S3. El código no cambia: se usa
   el mismo `S3_ENDPOINT` que con S3Mock en desarrollo.
   - La API entra con un usuario limitado a su bucket: puede leer, escribir y listar, pero no crear otros
     buckets. El bucket lo crea `s3-init`.
   - Se descartó **MinIO**: la edición comunitaria dejó de publicar imágenes en octubre de 2025 y está en
     modo mantenimiento desde diciembre de 2025, sin garantía de parches de seguridad.
4. **CD en GitHub Actions** (`cd.yml`, llamado por `ci.yml` solo si todo pasó):
   - `develop` → staging. El runner self-hosted del servidor corre `desplegar.sh`. Está apagado por
     defecto (`ONPREM_RUNNER`), por el riesgo de un runner self-hosted en un repo público.
   - `main` → producción, con aprobación (environment `produccion`): migraciones como tarea de ECS
     Fargate dentro de la VPC, nueva imagen en Lambda y Amplify.
   - Autenticación por OIDC con dos roles: uno solo publica en ECR y otro solo despliega desde el
     environment `produccion`. No hay llaves de AWS en GitHub.
   - Si falta una variable, el paso se salta con un aviso. El CI funciona sin AWS.
5. **Respaldos** con `respaldar.sh`: un `pg_dump` de la base y una copia del volumen de SeaweedFS,
   con rotación y restauración probadas.

## Consecuencias

- Lo que se prueba en staging es exactamente la imagen que llega a producción, y volver atrás es
  desplegar una etiqueta anterior.
- El servidor necesita salida a internet hacia ECR. Sin internet, `deploy/publicar.sh tar` y
  `desplegar.sh --local` llevan las imágenes por `scp`.
- Staging corre con HTTP: solo debe ser accesible en la red interna. Antes de abrirlo a otra red hay
  que poner TLS delante (por ejemplo, un proxy con certificado).
- La llave de ECR del servidor es de larga duración. Solo lee dos repositorios, pero hay que rotarla.
- El CI prueba la imagen de producción con migraciones reales contra PostgreSQL. Así se detectó que
  la imagen no incluía `db/migrations`.
- Cube Core sigue solo en desarrollo hasta la fase de analítica.
