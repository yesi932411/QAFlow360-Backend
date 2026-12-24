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
| Persistencia | Amazon DynamoDB (DynamoDB Local en desarrollo) |
| Imágenes | Amazon S3 (S3Mock en desarrollo) |
| Documentos | ExcelJS (Excel y comparador) y unpdf (texto de PDF, en un worker thread) |
| Seguridad | JWT, bcryptjs, helmet, CORS restringido, rate limit |
| Despliegue | Imagen de contenedor en AWS Lambda (ECR + Lambda Web Adapter) detrás de API Gateway HTTP API |
| Pruebas | Jest, Supertest, Postman |

## Estructura

```
src/
├── config/        env.js, dynamodb.js, tables.js (tablas y GSI)
├── controllers/   capa HTTP
├── routes/        rutas bajo /api/v1
├── services/      reglas de negocio (auditor, Quality Gate, indicadores)
├── repositories/  acceso a DynamoDB
├── middlewares/   auth (JWT + roles), errores, 404
├── validators/    validación de entrada
├── utils/         AppError
├── app.js         aplicación Express
├── server.js      entrada local / contenedor
└── handler.js     entrada AWS Lambda
scripts/create-tables.js   crea tablas e índices en DynamoDB Local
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
| `npm run db:init` | Crea tablas e índices (idempotente) |
| `npm test` | Pruebas Jest + Supertest |
| `npm run test:coverage` | Pruebas con reporte de cobertura |

## API

Base `/api/v1`. Disponible hoy:

| Método | Ruta | Respuesta |
| --- | --- | --- |
| GET | `/health` | 200, servicio en línea |
| GET | `/health/ready` | 200 si DynamoDB responde, 503 si no |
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

## Tablas DynamoDB

Una tabla por entidad, clave primaria `id`, GSI por entidad padre. Nombre real = `TABLE_PREFIX` + tabla.

| Tabla | GSI |
| --- | --- |
| Usuarios | correo |
| Proyectos | responsableId |
| ProyectosSlugs | — (clave `slug`, unicidad del tenant) |
| Versiones | proyectoId |
| Requerimientos | proyectoId, versionId |
| CasosPrueba | requerimientoId |
| Ejecuciones | casoPruebaId, versionId |
| Defectos | ejecucionId |
| Validaciones | proyectoId |
| Imagenes | proyectoId (el archivo vive en S3) |
| ProyectoMiembros | usuarioId (clave `proyectoId` + `usuarioId`; `rol` = id del rol) |
| Roles | proyectoId (`_global` para los globales) |
| Permisos | — (clave `clave`, catálogo sincronizado) |

## Contenedores

El [Dockerfile](Dockerfile) tiene tres etapas sobre `node:26-alpine`, con usuario no root, `tini` como PID 1 y HEALTHCHECK a `/api/v1/health`:

| Etapa | Uso | Comando |
| --- | --- | --- |
| `development` | Desarrollo local con nodemon | `docker build --target development .` |
| `test` | Ejecuta Jest en la build (falla si falla una prueba) | `docker build --target test .` |
| `production` | Imagen para AWS Lambda (Web Adapter) y pruebas locales de producción | `docker build --target production .` |

El [compose.yaml](compose.yaml) levanta el entorno local completo. Debe levantarse antes que el del frontend, porque crea la red compartida `qaflow360-net`.

| Servicio | Puerto en el equipo | Función |
| --- | --- | --- |
| `db` | 8100 (interno 8000) | DynamoDB Local con volumen persistente `db-data` |
| `s3` | 9090 | S3Mock: imágenes de evidencias y defectos, con volumen persistente `s3-data` |
| `migrations` | — | Crea tablas e índices y el bucket, sincroniza los permisos del RBAC y corre la seed en cada `up` (idempotente) y se apaga |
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
| Pruebas | `docker compose run --rm --build test` con DynamoDB Local, igual que en local |
| Imagen de producción | construye el target `production` y prueba `/api/v1/health` |

El CI no usa secretos. El despliegue (CD) a ECR y Lambda se agrega cuando existan los recursos de AWS;
sus credenciales irán en GitHub Secrets u OIDC, nunca en el YAML.

## Arquitectura

Amplify Hosting (frontend) → API Gateway HTTP API → Lambda (imagen `production` desde ECR, con Lambda Web Adapter) → DynamoDB.

- [ADR-001](docs/architecture/ADR-001-api-gateway.md): API Gateway HTTP API frente a ALB y Nginx.
- [ADR-002](docs/architecture/ADR-002-runtime-y-framework.md): Node 26, Express 5 y CommonJS.
- [ADR-003](docs/architecture/ADR-003-lambda-imagen-contenedor.md): despliegue como imagen de contenedor con Web Adapter.
- [ADR-004](docs/architecture/ADR-004-aislamiento-por-proyecto.md): aislamiento por proyecto (multi-tenant pool, tenant = proyecto) y roles.
- [ADR-005](docs/architecture/ADR-005-reglas-de-negocio.md): auditor, flujo de defectos, comparador Excel y Quality Gate.
- [ADR-006](docs/architecture/ADR-006-rbac-permisos-sincronizados.md): RBAC por proyecto con permisos sincronizados desde los endpoints.
- [ADR-007](docs/architecture/ADR-007-imagenes-en-s3.md): imágenes de evidencias y defectos en S3, servidas por la API.
- [ADR-008](docs/architecture/ADR-008-importar-desde-documento.md): importar historias, casos y ejecuciones desde un documento con plantilla fija.

## Seguridad

- Los secretos nunca se versionan: solo `.env.example`.
- Usar únicamente datos ficticios.
