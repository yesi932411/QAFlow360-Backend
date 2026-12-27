# QAFlow 360 · Backend (API REST)

> Intelligent Quality & Governance — La calidad no solo se prueba, se anticipa.

API REST del MVP QAFlow 360: autenticación por roles, proyectos, historias de usuario, casos, ejecuciones, defectos, comparación de Excel, trazabilidad y Quality Gate.
Proyecto académico, asignatura Ingeniería Web (CUN), 2026.

El frontend vive en su propio repositorio (`QAFlow360-Frontend`). La documentación del proyecto completo está aquí, en [docs/](docs/).

## Stack

| Capa | Tecnología |
| --- | --- |
| Runtime | Node.js 26 LTS (Lambda `nodejs26.x`) |
| Framework | Express 5 |
| Persistencia | PostgreSQL 18 (esquema `core`, multi-tenant con Row Level Security) |
| Imágenes | Amazon S3 (S3Mock en desarrollo, SeaweedFS en el servidor on-premise) |
| Documentos | ExcelJS (Excel y comparador) y unpdf (texto de PDF, en un worker thread) |
| Seguridad | JWT, bcryptjs, helmet, CORS restringido, rate limit |
| Despliegue | Imagen en ECR: AWS Lambda (Web Adapter) detrás de API Gateway en producción; Docker Compose en el servidor on-premise de staging |
| Pruebas | Jest, Supertest, Postman |

## Estructura

```
src/
├── config/        env.js, db.js (pool + contexto del RLS), tables.js (tablas y columnas)
├── controllers/   capa HTTP
├── routes/        rutas bajo /api/v1
├── services/      reglas de negocio (auditor, Quality Gate, indicadores)
├── repositories/  acceso a PostgreSQL
├── middlewares/   auth (JWT + roles), errores, 404
├── validators/    validación de entrada
├── utils/         AppError
├── app.js         aplicación Express
├── server.js      entrada local / contenedor
└── handler.js     entrada AWS Lambda
db/migrations/             esquema SQL versionado (tablas, llaves, índices y políticas RLS)
scripts/migrate.js         crea la base y el usuario de la API y aplica las migraciones
scripts/create-bucket.js   crea el bucket de imágenes en S3Mock (en AWS solo lo verifica)
tests/
├── unit/          Jest
├── integration/   Jest + Supertest
└── postman/       colección y entornos Postman
docs/
├── architecture/  ADR y diagramas
├── api/           openapi.yaml
└── evidences/     evidencias de pruebas y despliegue
```

## Puesta en marcha

1. Copiar `.env.example` a `.env` y definir `JWT_SECRET`.
2. Levantar el entorno con `docker compose up --build` (ver sección Contenedores).
3. Las tablas y el catálogo de permisos los crea el servicio `migrations` automáticamente.

| Script | Uso |
| --- | --- |
| `npm run dev` | API con recarga automática (nodemon) |
| `npm start` | API sin recarga |
| `npm run db:init` | Aplica las migraciones de PostgreSQL (idempotente) |
| `npm test` | Pruebas Jest + Supertest |
| `npm run test:coverage` | Pruebas con reporte de cobertura |

## API

Base `/api/v1`. Disponible hoy:

| Método | Ruta | Respuesta |
| --- | --- | --- |
| GET | `/health` | 200, servicio en línea |
| GET | `/health/ready` | 200 si PostgreSQL responde, 503 si no |
| POST | `/auth/login`, `/auth/refresh` · GET `/auth/me` | M01 sesión (JWT) |
| GET, POST, PATCH | `/usuarios` | M01, solo admin de plataforma |
| GET, POST | `/proyectos` | M02, listar los proyectos del usuario y crear (admin) |
| GET | `/plataforma/resumen` | M06, tablero del admin de plataforma: cifras agregadas |
| GET | `/permisos` | RBAC: catálogo de permisos (sincronizado desde los endpoints) |
| CRUD | `/roles` | RBAC: roles del sistema y globales, solo admin de plataforma |
| CRUD | `/t/{slug}/roles` | RBAC: roles del proyecto (sistema + globales + propios), con tope |
| GET, PATCH, DELETE | `/t/{slug}` | M02, el proyecto (tenant) |
| CRUD | `/t/{slug}/miembros`, `/versiones`, `/requerimientos` | M02 |
| CRUD | `/t/{slug}/casos`, `/ejecuciones` (sin editar ni borrar), `/evidencias` (texto, enlace o imagen) | M03 |
| POST, GET | `/t/{slug}/imagenes`, `/imagenes/{id}` | M03/M04: subir una captura (multipart, campo `imagen`) y verla, en S3 |
| CRUD | `/t/{slug}/defectos` | M04 |
| POST | `/t/{slug}/defectos/{id}/reprueba` | M04: reprueba de un defecto resuelto (aprobada lo cierra, fallida lo reabre) |
| POST | `/t/{slug}/importar/historias`, `/casos`, `/ejecucion` | M02/M03: lee un documento (multipart, campo `archivo`) y devuelve la vista previa; no guarda |
| POST, GET, DELETE | `/t/{slug}/validaciones` (`/columnas`, `/comparar`) | M05 |
| GET | `/t/{slug}/trazabilidad`, `/resumen`, `/versiones/{id}/quality-gate` | M06 |

Multi-tenant por proyecto: todo lo de un proyecto vive bajo `/t/{slug}` (ver [ADR-004](docs/architecture/ADR-004-aislamiento-por-proyecto.md)).

### Roles y permisos (RBAC)

Cada miembro tiene un rol en el proyecto y cada rol, permisos `modulo:accion` (ver
[ADR-006](docs/architecture/ADR-006-rbac-permisos-sincronizados.md)). Los permisos **no se escriben a
mano**: cada ruta de `/t/{slug}` los declara con `permiso(...)` y la sincronización los lee y los
guarda en la tabla `Permisos`:

```bash
docker compose exec web npm run permisos:sync   # a mano; también corre en db:migrate (al levantar Docker)
```

Un permiso nuevo solo lo tiene el admin del proyecto hasta que se asigne a otros roles; uno que ya no
declara ningún endpoint se borra también de los roles. El admin del proyecto es fijo (todos los
permisos); los permisos de QA los edita el admin de plataforma; los roles nuevos pueden ser globales o
de un proyecto, y nadie otorga permisos que él mismo no tiene.

### Imágenes, reprueba y "pendiente de reprueba"

- Las capturas se suben primero a `POST /t/{slug}/imagenes` y luego se envían sus `id` en
  `imagenes: [...]` de una ejecución, de un defecto o de una reprueba. El archivo va a S3 y la tabla
  `Imagenes` guarda los metadatos. Solo se aceptan PNG, JPG, GIF o WEBP (por firma), de máximo 4 MB
  ([ADR-007](docs/architecture/ADR-007-imagenes-en-s3.md)).
- Un caso cuya última ejecución falló y cuyos defectos ya están resueltos llega con
  `pendienteReprueba: true`. La ejecución fallida no cambia: es historial.
- `POST /t/{slug}/defectos/{id}/reprueba` registra la reprueba de un defecto resuelto, con el
  permiso `ejecuciones:registrar`. Aprobada, el defecto se cierra solo; fallida, se reabre con una
  nota en el historial.

### Importar desde un documento

Los formularios de historia, caso y ejecución aceptan un archivo .md, .txt, .pdf, .xlsx o .csv con
plantilla fija (las plantillas están en el Frontend, en `public/plantillas`). `POST /t/{slug}/importar/{tipo}`
solo lee el archivo: devuelve los datos de cada elemento con sus errores, los avisos y los posibles
duplicados, y el cliente guarda lo que se confirma con los endpoints de siempre. Pide el mismo permiso
que crear lo que se importa; máximo 2 MB y 50 elementos
([ADR-008](docs/architecture/ADR-008-importar-desde-documento.md)).

Formato de error: `{ "error": { "code": "NOT_FOUND", "message": "..." } }`. Contrato completo en [docs/api/openapi.yaml](docs/api/openapi.yaml).

## Base de datos (PostgreSQL)

Esquema `core`, una tabla por entidad, columnas en snake_case (la API responde en camelCase). Lo anidado
(pasos, criterios, historial de defectos) va en `jsonb`. Migraciones en [db/migrations](db/migrations).

| Tabla | Relación y restricciones | RLS |
| --- | --- | --- |
| `usuarios` | `correo` único | — (cuentas globales) |
| `proyectos` | `slug` único (tenant en la URL) | por `id` |
| `proyecto_miembros` | clave (`proyecto_id`, `usuario_id`); `rol` = id del rol | sí |
| `versiones` | → proyecto | sí |
| `requerimientos` | → proyecto, versión; `codigo` único por proyecto | sí |
| `casos_prueba` | → historia | sí |
| `ejecuciones` | → caso, versión | sí |
| `evidencias` | → ejecución | sí |
| `defectos` | → ejecución, caso | sí |
| `validaciones` | → caso (opcional) | sí |
| `imagenes` | → proyecto (el archivo vive en S3) | sí |
| `roles` | `proyecto_id` = `_global`, `_sistema` o el proyecto | sí (+ globales) |
| `permisos` | clave `clave`, catálogo sincronizado | — |

**Aislamiento:** en las rutas `/t/{slug}` cada consulta corre con el proyecto fijado en la base, y las
políticas RLS solo dejan ver y escribir filas de ese proyecto. La API entra con el usuario `qaflow_core`,
que no es dueño de las tablas ni puede saltarse el RLS
([ADR-009](docs/architecture/ADR-009-postgresql-con-rls.md)).

## Contenedores

El [Dockerfile](Dockerfile) tiene tres etapas sobre `node:26-alpine`, con usuario no root, `tini` como PID 1 y HEALTHCHECK a `/api/v1/health`:

| Etapa | Uso | Comando |
| --- | --- | --- |
| `development` | Desarrollo local con nodemon | `docker build --target development .` |
| `test` | Ejecuta Jest en la build (falla si falla una prueba) | `docker build --target test .` |
| `production` | Imagen de ECR para AWS Lambda (Web Adapter) y el servidor on-premise; incluye las migraciones | `docker build --target production .` |

El [compose.yaml](compose.yaml) levanta el entorno local completo. Debe levantarse antes que el del frontend, porque crea la red compartida `qaflow360-net`.

| Servicio | Puerto en el equipo | Función |
| --- | --- | --- |
| `db` | 5433 (interno 5432) | PostgreSQL 18 con volumen persistente `pg-data`; base `qaflow` (pruebas: `qaflow_test`) |
| `s3` | 9090 | S3Mock: imágenes de evidencias y defectos, con volumen persistente `s3-data` |
| `migrations` | — | Aplica las migraciones SQL, crea el bucket, sincroniza los permisos del RBAC y corre la seed en cada `up` (idempotente) y se apaga |
| `web` | 8000 | API con nodemon; alias `api` en `qaflow360-net` |
| `test` | — | Pruebas bajo demanda |
| `gateway` | 8080 | Nginx: `/api` a la API y `/` al frontend (alias `frontend`) |

```bash
docker compose up --build        # db → migrations → web → gateway
docker compose run --rm test     # pruebas Jest + Supertest
docker compose down              # apaga y conserva los datos
docker compose down -v           # apaga y borra los datos de db
```

Los destinos del gateway se configuran con `API_UPSTREAM` y `FRONTEND_UPSTREAM` ([nginx/templates/default.conf.template](nginx/templates/default.conf.template)). Si cambias `package.json`, reconstruye con `docker compose up --build -V`.


## Calidad de código y CI

ESLint 10 (flat config, [eslint.config.js](eslint.config.js)): reglas recomendadas para Node/CommonJS y
Jest, más `eqeqeq`, `no-var`, `prefer-const`, `require-await`, `no-shadow` y sin variables sin usar.

```bash
docker compose exec web npm run lint        # revisar
docker compose exec web npm run lint:fix    # corregir lo automático
```

[.github/workflows/ci.yml](.github/workflows/ci.yml) corre en cada push y pull request a `develop` y
`main`:

| Job | Qué hace |
| --- | --- |
| Lint y auditoría | `npm run lint` y `npm audit --omit=dev --audit-level=high` |
| Pruebas | `docker compose run --rm --build test` con PostgreSQL, igual que en local |
| Imagen de producción | construye el target `production`, corre con ella las migraciones contra un PostgreSQL nuevo y prueba `/api/v1/health/ready` |
| Despliegue (CD) | solo en push a `develop` o `main`: llama a [cd.yml](.github/workflows/cd.yml) |

El CI no usa secretos.

## Despliegue

| Rama | Ambiente | Dónde |
| --- | --- | --- |
| `develop` | staging | Servidor Ubuntu on-premise: Docker Compose con PostgreSQL, SeaweedFS, API y Nginx ([deploy/onprem](deploy/onprem/README.md)) |
| `main` | produccion | AWS: Lambda + RDS + S3, y Amplify para el frontend, con aprobación manual |

El CD construye la imagen `linux/amd64` y la publica en Amazon ECR como `sha-<commit>`, con OIDC y sin
llaves en GitHub. Después la despliega en el ambiente de la rama. Qué crear en AWS y qué variables
configurar en GitHub: [deploy/README.md](deploy/README.md). Sin CD, `./deploy/publicar.sh ecr` publica
desde tu PC ([ADR-010](docs/architecture/ADR-010-despliegue-on-premise-y-cd.md)).

## Arquitectura

Amplify Hosting (frontend) → API Gateway HTTP API → Lambda (imagen `production` desde ECR, con Lambda Web Adapter) → PostgreSQL. El despliegue de PostgreSQL y Cube en AWS está pendiente ([ADR-009](docs/architecture/ADR-009-postgresql-con-rls.md)).

- [ADR-001](docs/architecture/ADR-001-api-gateway.md): API Gateway HTTP API frente a ALB y Nginx.
- [ADR-002](docs/architecture/ADR-002-runtime-y-framework.md): Node 26, Express 5 y CommonJS.
- [ADR-003](docs/architecture/ADR-003-lambda-imagen-contenedor.md): despliegue como imagen de contenedor con Web Adapter.
- [ADR-004](docs/architecture/ADR-004-aislamiento-por-proyecto.md): aislamiento por proyecto (multi-tenant pool, tenant = proyecto) y roles.
- [ADR-005](docs/architecture/ADR-005-reglas-de-negocio.md): auditor, flujo de defectos, comparador Excel y Quality Gate.
- [ADR-006](docs/architecture/ADR-006-rbac-permisos-sincronizados.md): RBAC por proyecto con permisos sincronizados desde los endpoints.
- [ADR-007](docs/architecture/ADR-007-imagenes-en-s3.md): imágenes de evidencias y defectos en S3, servidas por la API.
- [ADR-008](docs/architecture/ADR-008-importar-desde-documento.md): importar historias, casos y ejecuciones desde un documento con plantilla fija.
- [ADR-009](docs/architecture/ADR-009-postgresql-con-rls.md): PostgreSQL en lugar de DynamoDB, multi-tenant con Row Level Security y microservicios.
- [ADR-010](docs/architecture/ADR-010-despliegue-on-premise-y-cd.md): staging on-premise con imágenes de ECR, SeaweedFS y CD con GitHub Actions.

## Seguridad

- Los secretos nunca se versionan: solo `.env.example`.
- Usar únicamente datos ficticios.
