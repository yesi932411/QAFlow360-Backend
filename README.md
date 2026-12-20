# QAFlow 360 · Backend (API REST)

> Intelligent Quality & Governance — La calidad no solo se prueba, se anticipa.

API REST del MVP QAFlow 360: autenticación por roles, proyectos, historias de usuario, casos, ejecuciones, defectos, comparación de Excel, trazabilidad y Quality Gate.
Proyecto académico, asignatura Ingeniería Web (CUN), 2026.

El frontend vive en su propio repositorio (`QAFlow360-Frontend`). La documentación del proyecto completo está aquí, en [docs/](docs/).

## Stack

| Capa | Tecnología |
| --- | --- |
| Runtime | Node.js 22 |
| Framework | Express 5 |
| Persistencia | Amazon DynamoDB (DynamoDB Local en desarrollo) |
| Seguridad | JWT, bcryptjs, helmet, CORS restringido, rate limit |
| Despliegue | AWS Lambda (`@codegenie/serverless-express`) detrás de API Gateway HTTP API |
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
2. Levantar DynamoDB Local y la API (ver sección Contenedores).
3. Crear las tablas: `npm run db:init`.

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

Formato de error: `{ "error": { "code": "NOT_FOUND", "message": "..." } }`. Contrato completo en [docs/api/openapi.yaml](docs/api/openapi.yaml).

## Tablas DynamoDB

Una tabla por entidad, clave primaria `id`, GSI por entidad padre. Nombre real = `TABLE_PREFIX` + tabla.

| Tabla | GSI |
| --- | --- |
| Usuarios | correo |
| Proyectos | responsableId |
| Versiones | proyectoId |
| Requerimientos | proyectoId, versionId |
| CasosPrueba | requerimientoId |
| Ejecuciones | casoPruebaId, versionId |
| Defectos | ejecucionId |
| Validaciones | proyectoId |

## Contenedores

Pendiente: Dockerfile y `compose.yaml`.

## Arquitectura

Amplify Hosting (frontend) → API Gateway HTTP API → Lambda (Express) → DynamoDB. Decisión y alternativas en [docs/architecture/ADR-001-api-gateway.md](docs/architecture/ADR-001-api-gateway.md).

## Seguridad

- Los secretos nunca se versionan: solo `.env.example`.
- Usar únicamente datos ficticios.
