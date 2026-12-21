'use strict';

// Datos base (idempotente):
//  1. Administrador de plataforma (ADMIN_EMAIL / ADMIN_PASSWORD).
//  2. Fuera de producción: proyecto-1 y proyecto-2, cada uno con su admin_proyecto
//     (admin@proyecto-N.qaflow360), y datos de ejemplo en proyecto-1 para probar el flujo.
// Los valores por defecto solo aplican fuera de producción. Datos ficticios.
const config = require('../src/config/env');
const repo = require('../src/repositories/usuarios.repository');
const repos = require('../src/repositories');
const service = require('../src/services/usuarios.service');
const proyectos = require('../src/services/proyectos.service');
const versiones = require('../src/services/versiones.service');
const requerimientos = require('../src/services/requerimientos.service');
const casos = require('../src/services/casos.service');
const ejecuciones = require('../src/services/ejecuciones.service');
const defectos = require('../src/services/defectos.service');
const { validate } = require('../src/utils/validate');
const { ROLES, ROLES_PROYECTO } = require('../src/utils/roles');

const DEFAULTS = { correo: 'admin@local.qaflow360', password: 'admin12345' };
const PROYECTOS_DEMO = [
  { nombre: 'proyecto-1', descripcion: 'Proyecto de prueba 1 (datos ficticios)', admin: 'admin@proyecto-1.qaflow360', nombreAdmin: 'Admin Proyecto 1', demo: true },
  { nombre: 'proyecto-2', descripcion: 'Proyecto de prueba 2 (datos ficticios)', admin: 'admin@proyecto-2.qaflow360', nombreAdmin: 'Admin Proyecto 2', demo: false },
];

async function asegurarUsuario({ nombre, correo, password, rol }, log) {
  const existente = await repo.findByCorreo(correo);
  if (existente) { log(`= usuario ${correo} ya existe`); return existente; }
  const u = await service.create({ nombre, correo, password, rol });
  log(`+ usuario ${correo} creado (rol ${rol})`);
  return u;
}

// Historias, casos, una versión y una ejecución fallida con su defecto.
async function datosDemo(actor, proyectoId, log) {
  const v = await versiones.create(actor, { proyectoId, nombre: 'v1.0', descripcion: 'Primera versión', estado: 'en_pruebas' });
  const hu1 = await requerimientos.create(actor, {
    proyectoId, versionId: v.id, prioridad: 'alta', titulo: 'Inicio de sesión',
    historia: 'Como usuario registrado quiero iniciar sesión con mi correo para acceder a mis proyectos',
    criterios: [
      'Dado un usuario activo, cuando ingresa correo y contraseña válidos, entonces accede al tablero',
      'Dado un usuario, cuando ingresa una contraseña errada, entonces ve el mensaje "Credenciales inválidas"',
    ],
  });
  await requerimientos.create(actor, {
    proyectoId, versionId: v.id, titulo: 'Reporte de defectos',
    historia: 'El sistema debe permitir reportar defectos',
    criterios: ['La pantalla debe ser rápida y fácil de usar'],
  });
  const cp1 = await casos.create(actor, {
    requerimientoId: hu1.id, titulo: 'Login con credenciales válidas', prioridad: 'alta',
    pasos: [{ accion: 'Abrir /login' }, { accion: 'Ingresar correo y contraseña', datos: 'qa@ejemplo.test / ********' }, { accion: 'Pulsar Ingresar' }],
    resultadoEsperado: 'Se muestra el tablero',
  });
  const cp2 = await casos.create(actor, {
    requerimientoId: hu1.id, titulo: 'Login con contraseña errada',
    pasos: [{ accion: 'Abrir /login' }, { accion: 'Ingresar una contraseña errada' }, { accion: 'Pulsar Ingresar' }],
    resultadoEsperado: 'Se muestra "Credenciales inválidas"',
  });
  await ejecuciones.create(actor, { casoPruebaId: cp1.id, versionId: v.id, resultado: 'aprobado', observaciones: 'Sin novedad' });
  const ej = await ejecuciones.create(actor, { casoPruebaId: cp2.id, versionId: v.id, resultado: 'fallido', observaciones: 'Muestra un error genérico', evidencia: 'Mensaje mostrado: "Error 500"' });
  await defectos.create(actor, { ejecucionId: ej.id, titulo: 'Login errado muestra error 500', descripcion: 'Debería mostrar "Credenciales inválidas"', severidad: 'alta', prioridad: 'alta' });
  log('  + datos de ejemplo: v1.0, HU-1, HU-2, CP-1, CP-2, EJ-1, EJ-2, DEF-1');
}

async function seedProyectos(admin, password, log) {
  const actor = { sub: admin.id, rol: ROLES.ADMIN, nombre: admin.nombre };
  const existentes = await repos.proyectos.listAll();
  for (const p of PROYECTOS_DEMO) {
    const adminP = await asegurarUsuario({ nombre: p.nombreAdmin, correo: p.admin, password, rol: ROLES.QA }, log);
    if (existentes.some((e) => e.nombre === p.nombre)) { log(`= proyecto ${p.nombre} ya existe`); continue; }
    const creado = await proyectos.create(actor, { nombre: p.nombre, descripcion: p.descripcion, responsableId: adminP.id });
    log(`+ proyecto ${p.nombre} creado (${ROLES_PROYECTO.ADMIN_PROYECTO}: ${p.admin})`);
    if (p.demo) await datosDemo({ sub: adminP.id, rol: ROLES.QA, nombre: adminP.nombre }, creado.id, log);
  }
}

async function seed({ log = console.log } = {}) {
  const correo = process.env.ADMIN_EMAIL || (config.isProduction ? undefined : DEFAULTS.correo);
  const password = process.env.ADMIN_PASSWORD || (config.isProduction ? undefined : DEFAULTS.password);
  if (!correo || !password) throw new Error('En producción ADMIN_EMAIL y ADMIN_PASSWORD son obligatorios');

  const data = validate({ correo, password }).email('correo', { required: true }).password('password', { required: true }).result();
  const admin = await asegurarUsuario({ nombre: 'Administrador', correo: data.correo, password: data.password, rol: ROLES.ADMIN }, log);

  await proyectos.asegurarSlugs(log); // proyectos creados antes del prefijo /t/{slug}
  await proyectos.aplicarAdminUnico(admin, log); // un solo admin de plataforma, fuera de los proyectos
  if (!config.isProduction) await seedProyectos(admin, process.env.DEMO_PASSWORD || DEFAULTS.password, log);
}

module.exports = { seed };

if (require.main === module) {
  seed().catch((err) => {
    console.error('Error en seed:', err.message);
    process.exit(1);
  });
}
