'use strict';

// Migraciones de PostgreSQL (idempotentes). Corre con el usuario administrador (DATABASE_ADMIN_URL):
//   1. crea la base de DATABASE_URL si no existe;
//   2. crea (o actualiza la contraseña de) el usuario de la API, también tomado de DATABASE_URL;
//   3. aplica en orden los archivos de db/migrations que falten (cada uno en su transacción);
//   4. da al usuario de la API acceso de lectura y escritura sobre el esquema core.
// La API nunca es dueña de las tablas: así el RLS siempre le aplica (ADR-009).
const fs = require('node:fs');
const path = require('node:path');
const { Client, escapeIdentifier, escapeLiteral } = require('pg');

const DIR = path.join(__dirname, '..', 'db', 'migrations');
const LOCK = 360360; // pg_advisory_lock: dos migraciones a la vez esperan su turno

function urls() {
  const app = process.env.DATABASE_URL;
  const admin = process.env.DATABASE_ADMIN_URL;
  if (!app || !admin) throw new Error('DATABASE_URL y DATABASE_ADMIN_URL son obligatorias para migrar');
  const destino = new URL(app);
  return {
    baseDatos: decodeURIComponent(destino.pathname.slice(1)),
    usuario: decodeURIComponent(destino.username),
    clave: decodeURIComponent(destino.password),
    admin: (db) => { const u = new URL(admin); u.pathname = `/${db}`; return u.toString(); },
  };
}

async function conectar(url) {
  const c = new Client({ connectionString: url });
  await c.connect();
  return c;
}

async function asegurarBaseYUsuario({ baseDatos, usuario, clave, admin }, log) {
  const c = await conectar(admin('postgres'));
  try {
    const db = await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [baseDatos]);
    if (!db.rowCount) {
      await c.query(`CREATE DATABASE ${escapeIdentifier(baseDatos)}`);
      log(`+ base ${baseDatos} creada`);
    }
    const rol = await c.query('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = $1', [usuario]);
    const nombre = escapeIdentifier(usuario);
    if (!rol.rowCount) {
      // Sin SUPERUSER ni BYPASSRLS: el RLS le aplica siempre.
      await c.query(`CREATE ROLE ${nombre} LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD ${escapeLiteral(clave)}`);
      log(`+ usuario ${usuario} creado`);
    } else {
      // Un ALTER ROLE que nombra SUPERUSER o BYPASSRLS exige ser superusuario aunque no cambie nada, y el
      // usuario maestro de RDS no lo es: aquí solo se actualizan LOGIN y la contraseña, y los atributos
      // se verifican.
      const { rolsuper, rolbypassrls } = rol.rows[0];
      if (rolsuper || rolbypassrls) {
        throw new Error(`El usuario ${usuario} tiene SUPERUSER o BYPASSRLS: el RLS no le aplicaría. Quítaselos antes de migrar.`);
      }
      await c.query(`ALTER ROLE ${nombre} LOGIN PASSWORD ${escapeLiteral(clave)}`);
    }
  } finally {
    await c.end();
  }
}

async function aplicarMigraciones(c, log) {
  await c.query('CREATE SCHEMA IF NOT EXISTS core');
  await c.query(`CREATE TABLE IF NOT EXISTS core.schema_migraciones (
    version text PRIMARY KEY, aplicada_en timestamptz NOT NULL DEFAULT now())`);
  const hechas = new Set((await c.query('SELECT version FROM core.schema_migraciones')).rows.map((r) => r.version));
  const archivos = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
  for (const archivo of archivos) {
    if (hechas.has(archivo)) continue;
    await c.query('BEGIN');
    try {
      await c.query(fs.readFileSync(path.join(DIR, archivo), 'utf8'));
      await c.query('INSERT INTO core.schema_migraciones (version) VALUES ($1)', [archivo]);
      await c.query('COMMIT');
      log(`+ migración ${archivo} aplicada`);
    } catch (err) {
      await c.query('ROLLBACK');
      throw new Error(`${archivo}: ${err.message}`, { cause: err });
    }
  }
  if (archivos.every((a) => hechas.has(a))) log(`= esquema al día (${archivos.length} migraciones)`);
}

async function permisos(c, usuario) {
  const u = escapeIdentifier(usuario);
  await c.query(`GRANT USAGE ON SCHEMA core TO ${u}`);
  await c.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA core TO ${u}`);
  await c.query(`REVOKE ALL ON core.schema_migraciones FROM ${u}`);
  await c.query(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA core TO ${u}`);
}

async function migrate({ log = console.log } = {}) {
  const cfg = urls();
  await asegurarBaseYUsuario(cfg, log);
  const c = await conectar(cfg.admin(cfg.baseDatos));
  try {
    await c.query('SELECT pg_advisory_lock($1)', [LOCK]);
    await aplicarMigraciones(c, log);
    await permisos(c, cfg.usuario);
  } finally {
    await c.query('SELECT pg_advisory_unlock($1)', [LOCK]).catch(() => {});
    await c.end();
  }
}

module.exports = { migrate };

if (require.main === module) {
  migrate().catch((err) => {
    console.error('Error en migraciones:', err.message);
    process.exit(1);
  });
}
