# ADR-009 · PostgreSQL como base de core-api, con multi-tenant por RLS

- **Estado:** aceptado
- **Fecha:** 2026-12-23
- **Reemplaza:** la persistencia en DynamoDB (ADR-004 conserva el modelo multi-tenant *pool*; cambia dónde se guarda)

## Contexto

Se va a agregar una capa de métricas y reportes con Cube Core y un servicio de analítica en Python
(FastAPI). Cube solo trabaja sobre bases SQL. Con DynamoDB habría que mantener una copia de los datos
en una base SQL y sincronizarla. Además, las consultas del tablero (`/resumen`, `/plataforma/resumen`,
el Quality Gate) cargan todas las filas de un proyecto y las cruzan en memoria, algo que en SQL es un
`JOIN` y un `GROUP BY`.

La arquitectura pasa a microservicios aislados:

| Servicio | Lenguaje | Responsabilidad |
| --- | --- | --- |
| **core-api** (este repositorio) | Node.js (Express) | Cuentas, RBAC, proyectos y el dominio QA (M01–M06) |
| **analytics** (siguiente fase) | Python (FastAPI) | Métricas guardadas, campos personalizados, reportes PDF |
| **cube** | Cube Core | Capa semántica: medidas y dimensiones sobre los datos de core |

## Decisión

1. **PostgreSQL reemplaza a DynamoDB.** Un servidor, una base (`qaflow`) y **un esquema por servicio**:
   `core` es de core-api, y `analytics` será del servicio de analítica. Cada servicio solo escribe en
   su esquema.
2. **Multi-tenant pool, igual que en ADR-004:** el proyecto es el tenant y toda tabla hija lleva
   `proyecto_id`. No se usa un esquema por tenant: los usuarios son miembros de varios proyectos, el
   tablero de plataforma agrega todos los proyectos y las migraciones se aplicarían N veces.
3. **Row Level Security (RLS) como segunda barrera.** Además de los controles de la API
   (`access.service.js`), cada tabla con `proyecto_id` tiene una política:

   ```sql
   USING      (core.es_sistema() OR proyecto_id = core.tenant_actual())
   WITH CHECK (core.es_sistema() OR proyecto_id = core.tenant_actual())
   ```

   - En `/t/{slug}`, `middlewares/tenant.js` fija el proyecto (`conTenant`) y `config/db.js` abre cada
     consulta con `set_config('app.proyecto_id', …, true)`. Aunque a una consulta le falte el filtro,
     Postgres no devuelve ni deja escribir filas de otro proyecto.
   - Fuera de un tenant (login, cuentas, plataforma, scripts), la consulta corre con
     `app.sistema = on` y la autorización la hace la API, como antes.
   - Sin ninguno de los dos, las tablas con RLS no devuelven filas: el valor por defecto es seguro.
   - `proyectos` filtra por `id`. `roles` deja ver además los globales (`_global`) y el rol QA
     editado (`_sistema`). `usuarios` y `permisos` son globales y no tienen RLS.
4. **La API no es dueña de las tablas.** `scripts/migrate.js` corre con el superusuario
   (`DATABASE_ADMIN_URL`): crea la base, el esquema y el usuario de la API (`qaflow_core`, sin
   `SUPERUSER` ni `BYPASSRLS`) y le da `SELECT/INSERT/UPDATE/DELETE`. La API se conecta con
   `DATABASE_URL`. Así el RLS siempre le aplica.
5. **Mismo contrato HTTP.** `base.repository.js` conserva la interfaz que usaban los servicios
   (`get`, `put`, `update`, `findBy`...). Traduce camelCase ↔ snake_case y guarda en `jsonb` lo
   anidado (pasos, criterios, historial). Los `NULL` no se devuelven, como un atributo ausente en
   DynamoDB, y las fechas salen en ISO 8601.
6. **Integridad en la base:** llaves foráneas entre entidades, `CHECK` en los catálogos (estados,
   severidades, resultados), unicidad de `correo`, `slug` y `(proyecto_id, codigo)`. Las tablas
   auxiliares `UsuariosCorreos` y `ProyectosSlugs` desaparecen: ahora son restricciones `UNIQUE`.
7. **Migraciones versionadas** en `db/migrations/NNN_*.sql`, aplicadas en orden y una sola vez
   (tabla `core.schema_migraciones`, con `pg_advisory_lock` para que dos procesos no migren a la vez).

## Consecuencias

- Cube y analytics leen `core` con SQL, sin sincronizar datos. Cube tendrá su propio usuario de
  solo lectura y aplicará el filtro por proyecto con `queryRewrite`.
- **El costo deja de ser $0 en AWS.** PostgreSQL necesita un servidor (RDS u otro) y Cube también.
  Por ahora todo corre en local con Docker Compose. Si core-api sigue en Lambda, hará falta RDS Proxy
  para no agotar las conexiones.
- Cada consulta abre una transacción corta para fijar el contexto (3 viajes a la base). Es poco para
  este volumen. Si hiciera falta, el contexto se puede fijar una vez por petición con una conexión
  dedicada.
- El RLS protege contra errores de la aplicación (un filtro olvidado), no contra alguien que controle
  el proceso de la API: ese usuario de base puede fijar `app.sistema`. Las credenciales de la base
  siguen siendo secretas.
- Las pruebas corren contra una base propia (`qaflow_test`) y `tests/integration/rls.test.js` verifica
  el aislamiento directamente en Postgres.
