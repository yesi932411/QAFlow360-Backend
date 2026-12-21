'use strict';

// Aislamiento por proyecto (multi-tenant modelo pool, ADR-004): cada operación sobre un proyecto
// o sus hijos pasa por aquí.
//   - Miembros (admin_proyecto, qa): trabajan en los proyectos a los que pertenecen.
//   - Admin de plataforma: gobierna los proyectos (datos, líder, miembros) pero no participa en
//     ellos: los módulos de calidad le responden 403.
// En las rutas /t/{slug} el actor lleva tenantId: un recurso de otro proyecto responde 404,
// aunque el usuario sea miembro de ese otro proyecto (el tenant de la URL manda).
const repos = require('../repositories');
const AppError = require('../utils/AppError');
const { ROLES, ROLES_PROYECTO } = require('../utils/roles');

// Trabajo de calidad: historias, casos, ejecuciones, defectos, validaciones, indicadores.
const TODOS = [ROLES_PROYECTO.ADMIN_PROYECTO, ROLES_PROYECTO.QA];
// Lo que dentro de un proyecto solo hace su administrador (versiones, borrados).
const SOLO_ADMIN_PROYECTO = [ROLES_PROYECTO.ADMIN_PROYECTO];
// Ver el proyecto y sus miembros.
const VER_PROYECTO = [ROLES.ADMIN, ROLES_PROYECTO.ADMIN_PROYECTO, ROLES_PROYECTO.QA];
// Gobierno del proyecto: editar sus datos, su líder y sus miembros.
const GESTION = [ROLES.ADMIN, ROLES_PROYECTO.ADMIN_PROYECTO];
// Solo el administrador de plataforma (eliminar proyectos).
const SOLO_PLATAFORMA = [ROLES.ADMIN];

async function rolEnProyecto(user, proyectoId) {
  if (user.rol === ROLES.ADMIN) return ROLES.ADMIN;
  const m = await repos.miembros.get({ proyectoId, usuarioId: user.sub });
  return m ? m.rol : null;
}

const fueraDelTenant = (user, proyectoId) => Boolean(user.tenantId) && user.tenantId !== proyectoId;

// Devuelve { proyecto, rol } o lanza 404 (no existe) / 403 (no es miembro o su rol no alcanza).
async function requireProyecto(user, proyectoId, roles = TODOS) {
  if (!proyectoId || typeof proyectoId !== 'string') throw AppError.badRequest('proyectoId es obligatorio');
  if (fueraDelTenant(user, proyectoId)) throw AppError.notFound('Proyecto no encontrado');
  const proyecto = await repos.proyectos.getOrFail(proyectoId);
  const rol = await rolEnProyecto(user, proyectoId);
  if (!rol) throw AppError.forbidden('No eres miembro de este proyecto');
  if (!roles.includes(rol)) {
    throw AppError.forbidden(rol === ROLES.ADMIN
      ? 'El administrador de plataforma gestiona los proyectos, pero no participa en su trabajo de calidad'
      : 'Tu rol en el proyecto no permite esta acción');
  }
  return { proyecto, rol };
}

// Carga un recurso hijo por id y valida el acceso a su proyecto.
async function requireRecurso(user, repo, id, roles = TODOS) {
  const item = await repo.getOrFail(id);
  if (fueraDelTenant(user, item.proyectoId)) throw AppError.notFound(repo.notFoundMessage);
  const acceso = await requireProyecto(user, item.proyectoId, roles);
  return { item, ...acceso };
}

module.exports = {
  requireProyecto, requireRecurso, rolEnProyecto,
  TODOS, SOLO_ADMIN_PROYECTO, VER_PROYECTO, GESTION, SOLO_PLATAFORMA,
};
