# ADR-004 · Aislamiento por proyecto (multi-tenant modelo *pool*, tenant = proyecto)

- **Estado:** aceptado (persistencia actualizada por [ADR-009](ADR-009-postgresql-con-rls.md): PostgreSQL con RLS)
- **Fecha:** 2026-12-20

## Contexto

QAFlow 360 lo usan varios equipos, cada uno con sus propios proyectos. Un QA de un proyecto no
debe ver ni modificar historias, casos, defectos ni validaciones de otro proyecto. La propuesta
exige costo $0, así que no se justifica una base de datos o una cuenta de AWS por equipo.

## Decisión

Multi-tenant en modelo **pool**: todos los proyectos comparten las mismas tablas DynamoDB y el
**proyecto es el tenant**.

- Cada registro hijo guarda `proyectoId` (versiones, historias, casos, ejecuciones, evidencias,
  defectos, validaciones) y tiene un índice `proyectoId-index` para consultarlo sin `Scan`.
- La pertenencia vive en `ProyectoMiembros` (clave `proyectoId` + `usuarioId`, índice por usuario).
- **Roles globales:** `admin` (administrador de plataforma) y `qa` (cualquier otra cuenta).
- **Roles por proyecto:** `admin_proyecto` y `qa`. Desde [ADR-006](ADR-006-rbac-permisos-sincronizados.md) son roles del sistema dentro de un RBAC con roles configurables.
- **Un solo administrador de plataforma** (el de la seed, `ADMIN_EMAIL`). Por la API no se crean
  más ni se cambia el rol global: `POST /usuarios` recibe el tipo de cuenta dentro de un proyecto
  (`admin_proyecto`, que exige `proyectoId`, o `qa`, con proyecto opcional) y crea la cuenta con
  rol global `qa`.
- **El admin de plataforma gobierna, no participa:** crea, edita y elimina proyectos, asigna su
  líder y sus miembros y administra cuentas, pero no puede ser líder ni miembro de un proyecto
  (400) y los módulos de calidad le responden 403. Su tablero (`GET /plataforma/resumen`) solo
  muestra cifras agregadas de todos los proyectos.

| Acción | admin (plataforma) | admin_proyecto | qa (miembro) | no miembro |
|---|---|---|---|---|
| Crear y eliminar proyectos (sin hijos) | ✅ | ❌ | ❌ | ❌ |
| Ver y editar el proyecto, asignar líder, gestionar miembros | ✅ | ✅ | ver | ❌ (403) |
| Ser líder o miembro de un proyecto | ❌ (400) | ✅ | ✅ | — |
| Gestionar versiones | ❌ (403) | ✅ | ❌ | ❌ |
| Crear y editar HU, casos, ejecuciones, evidencias, defectos, validaciones; ver indicadores | ❌ (403) | ✅ | ✅ | ❌ (403) |
| Eliminar HU, casos, evidencias, defectos, validaciones | ❌ (403) | ✅ | ❌ | ❌ |
| Administrar cuentas (`/usuarios`) y ver el tablero de plataforma | ✅ | ❌ | ❌ | ❌ |

- **Un solo punto de control:** `src/services/access.service.js` (`requireProyecto`,
  `requireRecurso`). Todo servicio de M02–M06 lo llama antes de leer o escribir; un recurso hijo se
  carga y se valida contra el proyecto que tiene guardado, no contra lo que envía el cliente.
- **Respuestas:** 404 si el recurso no existe, 403 si existe pero el usuario no es miembro o su rol
  no alcanza.
- Las referencias cruzadas se validan: una HU no puede apuntar a una versión de otro proyecto
  (400) y un defecto hereda el proyecto de su ejecución.
- El proyecto conserva al menos un `admin_proyecto` (409 al quitar o degradar al último).

### El tenant en la URL: `/t/{slug}`

Todo lo que pertenece a un proyecto se sirve bajo `/api/v1/t/{slug}/...`; en el frontend, bajo
`/t/{slug}/...`. Solo quedan globales `/auth`, `/usuarios` y `GET|POST /proyectos`
(listar los proyectos del usuario y crear uno).

| Ruta | Qué expone |
|---|---|
| `GET\|PATCH\|DELETE /t/{slug}` | el proyecto |
| `/t/{slug}/miembros` | miembros y sus roles |
| `/t/{slug}/versiones`, `/requerimientos`, `/casos`, `/ejecuciones`, `/evidencias`, `/defectos`, `/validaciones` | M02–M05 |
| `/t/{slug}/trazabilidad`, `/t/{slug}/resumen`, `/t/{slug}/versiones/{id}/quality-gate` | M06 |

- **Slug:** se deriva del nombre al crear el proyecto (minúsculas, sin tildes, a-z, 0-9 y guiones,
  máx. 50: "Portal de Pagos" → `portal-de-pagos`). Si ya existe se agrega sufijo (`-2`, `-3`...).
  **No cambia** aunque se renombre el proyecto, para que los enlaces no se rompan; enviar `slug`
  al editar responde 400.
- **Unicidad:** tabla `ProyectosSlugs` (clave `slug` → `proyectoId`), escrita en la misma
  transacción que el proyecto, igual que `UsuariosCorreos`. Se lee con lectura consistente. Al
  eliminar el proyecto se libera el slug.
- **Middleware `tenant`** (`src/middlewares/tenant.js`): resuelve el slug (404 si no existe o su
  formato no es válido), valida la membresía con `requireProyecto` (403) y deja `req.tenant` y
  `req.actor`.
- **El tenant de la URL manda:** `req.actor` lleva `tenantId`; `requireProyecto`/`requireRecurso`
  responden **404** a cualquier recurso de otro proyecto, aunque el usuario sea miembro de ese otro
  proyecto o sea admin de plataforma. Un `proyectoId` en el cuerpo o la query se ignora: lo pone el
  controlador desde el tenant.
- La migración (`aplicarAdminUnico`, idempotente) pasa a `qa` cualquier otra cuenta con rol global
  `admin`, retira al admin de plataforma de los proyectos donde figuraba y reasigna su liderazgo a
  un `admin_proyecto` del proyecto.
- Al iniciar sesión, quien pertenece a varios proyectos elige a cuál entrar (`/elegir`); con uno
  solo entra directo; el admin de plataforma va a su tablero.
- Los proyectos creados antes de esta decisión reciben su slug en la migración (`scripts/seed.js`,
  `asegurarSlugs`, idempotente).

## Consecuencias

- ➕ La URL dice en qué proyecto se trabaja: un enlace compartido abre el proyecto correcto, y una
  petición no puede leer ni escribir fuera del tenant que nombra.
- ➕ Costo $0 y un solo despliegue; el aislamiento lo prueban las pruebas de integración (403 entre
  proyectos en `tests/integration/dominio.test.js` y `validaciones.test.js`).
- ➕ Escala a "empresa → proyectos" agregando un nivel de tenant arriba sin cambiar las tablas hijas.
- ➖ El aislamiento depende del código: una consulta que olvide `requireProyecto` filtraría datos.
  Mitigación: el acceso está centralizado y cada módulo tiene pruebas de 403.
- ➖ Un proyecto muy grande comparte capacidad con los demás (aceptable con PAY_PER_REQUEST).
