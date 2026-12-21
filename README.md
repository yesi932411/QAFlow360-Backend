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
3. Las tablas las crea el servicio `migrations` automáticamente.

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
| GET, PATCH, DELETE | `/t/{slug}` | M02, el proyecto (tenant) |
| CRUD | `/t/{slug}/miembros`, `/versiones`, `/requerimientos` | M02 |
| CRUD | `/t/{slug}/casos`, `/ejecuciones` (sin editar ni borrar), `/evidencias` | M03 |
| CRUD | `/t/{slug}/defectos` | M04 |
| POST, GET, DELETE | `/t/{slug}/validaciones` (`/columnas`, `/comparar`) | M05 |
| GET | `/t/{slug}/trazabilidad`, `/resumen`, `/versiones/{id}/quality-gate` | M06 |

Multi-tenant por proyecto: todo lo de un proyecto vive bajo `/t/{slug}` (ver [ADR-004](docs/architecture/ADR-004-aislamiento-por-proyecto.md)).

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
| `migrations` | — | Crea tablas e índices en cada `up` (idempotente) y se apaga |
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

## Seguridad

- Los secretos nunca se versionan: solo `.env.example`.
- Usar únicamente datos ficticios.
