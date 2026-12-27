'use strict';

// Conexión a PostgreSQL con el contexto multi-tenant del RLS (ADR-009).
// Cada consulta corre en una transacción corta que primero fija el contexto:
//   - dentro de /t/{slug}: app.proyecto_id = id del proyecto → Postgres solo deja ver y escribir
//     filas de ese proyecto, aunque al código le falte un filtro;
//   - fuera de un tenant (login, cuentas, plataforma, scripts): app.sistema = on, y la
//     autorización queda a cargo de la API (access.service.js).
// El contexto viaja con AsyncLocalStorage: middlewares/tenant.js lo fija con conTenant().
const { AsyncLocalStorage } = require('node:async_hooks');
const { Pool } = require('pg');
const config = require('./env');

// allowExitOnIdle: los scripts y las pruebas terminan sin cerrar el pool a mano.
const pool = new Pool({ connectionString: config.db.url, max: config.db.poolMax, allowExitOnIdle: true });

const contexto = new AsyncLocalStorage();

// Ejecuta fn (y todo lo asíncrono que lance) acotado a un proyecto.
const conTenant = (proyectoId, fn) => contexto.run({ proyectoId }, fn);

async function query(text, params) {
  const ctx = contexto.getStore();
  const client = await pool.connect();
  try {
    // set_config(..., true) vale solo para esta transacción: la conexión vuelve limpia al pool.
    await client.query(ctx?.proyectoId
      ? `BEGIN; SELECT set_config('app.proyecto_id', ${client.escapeLiteral(ctx.proyectoId)}, true)`
      : "BEGIN; SELECT set_config('app.sistema', 'on', true)");
    const res = await client.query(text, params);
    await client.query('COMMIT');
    return res;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// Código de error de Postgres para una clave única repetida.
const UNIQUE_VIOLATION = '23505';

module.exports = { pool, query, conTenant, contexto, UNIQUE_VIOLATION };
