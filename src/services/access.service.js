'use strict';

// Aislamiento por proyecto (multi-tenant modelo pool, ADR-004) + RBAC por proyecto (ADR-006):
// cada operación sobre un proyecto o sus hijos pasa por aquí.
//   - Miembros: su rol en el proyecto define sus permisos "modulo:accion" (utils/permisos.js).
//   - Admin de plataforma: gobierna los proyectos (datos, miembros, roles) pero no participa en
//     ellos: los módulos de calidad le responden 403.
// En las rutas /t/{slug} el actor lleva tenantId: un recurso de otro proyecto responde 404,
// aunque el usuario sea miembro de ese otro proyecto (el tenant de la URL manda).
const repos = require('../repositories');
const AppError = require('../utils/AppError');
const { ROLES } = require('../utils/roles');
const { PLATAFORMA, VER_PROYECTO, ELIMINAR_PROYECTO } = require('../utils/permisos');
const roles = require('./roles.service');

const NO_PARTICIPA = 'El administrador de plataforma gestiona los proyectos, pero no participa en su trabajo de calidad';
const SIN_PERMISO = 'Tu rol en el proyecto no permite esta acción';

async function rolEnProyecto(user, proyectoId) {
  if (user.rol === ROLES.ADMIN) return ROLES.ADMIN;
  const m = await repos.miembros.get({ proyectoId, usuarioId: user.sub });
  return m ? m.rol : null;
}

// Rol y permisos de un usuario en un proyecto: { rol, rolNombre, permisos[] } o null si no es miembro.
async function permisosEn(user, proyectoId) {
  const rol = await rolEnProyecto(user, proyectoId);
  if (!rol) return null;
  if (rol === ROLES.ADMIN) return { rol, rolNombre: 'Administrador de plataforma', permisos: PLATAFORMA };
  const info = await roles.resolver(rol, proyectoId);
  // Un rol que ya no existe no da permisos (solo ver el proyecto).
  return { rol, rolNombre: info?.nombre || rol, permisos: info?.permisos || [] };
}

const fueraDelTenant = (user, proyectoId) => Boolean(user.tenantId) && user.tenantId !== proyectoId;

// permiso: undefined = cualquier miembro (no el admin de plataforma); un permiso; o una lista
// (basta uno). VER_PROYECTO incluye al admin de plataforma.
function cumple(acceso, permiso) {
  if (permiso === undefined) {
    if (acceso.rol === ROLES.ADMIN) throw AppError.forbidden(NO_PARTICIPA);
    return;
  }
  const lista = Array.isArray(permiso) ? permiso : [permiso];
  if (acceso.rol !== ROLES.ADMIN && lista.includes(VER_PROYECTO)) return;
  if (lista.some((p) => acceso.permisos.includes(p))) return;
  throw AppError.forbidden(acceso.rol === ROLES.ADMIN ? NO_PARTICIPA : SIN_PERMISO);
}

// Devuelve { proyecto, rol, rolNombre, permisos } o lanza 404 (no existe) / 403 (no es miembro o
// su rol no tiene el permiso).
async function requireProyecto(user, proyectoId, permiso) {
  if (!proyectoId || typeof proyectoId !== 'string') throw AppError.badRequest('proyectoId es obligatorio');
  if (fueraDelTenant(user, proyectoId)) throw AppError.notFound('Proyecto no encontrado');
  const proyecto = await repos.proyectos.getOrFail(proyectoId);
  const acceso = await permisosEn(user, proyectoId);
  if (!acceso) throw AppError.forbidden('No eres miembro de este proyecto');
  cumple(acceso, permiso);
  return { proyecto, ...acceso };
}

// Carga un recurso hijo por id y valida el acceso a su proyecto.
async function requireRecurso(user, repo, id, permiso) {
  const item = await repo.getOrFail(id);
  if (fueraDelTenant(user, item.proyectoId)) throw AppError.notFound(repo.notFoundMessage);
  const acceso = await requireProyecto(user, item.proyectoId, permiso);
  return { item, ...acceso };
}

// Un permiso más sobre un acceso ya validado (p. ej. según los campos que cambian).
const exigir = (acceso, permiso) => cumple(acceso, permiso);

module.exports = {
  requireProyecto, requireRecurso, rolEnProyecto, permisosEn, exigir, cumple, VER_PROYECTO, ELIMINAR_PROYECTO,
};
