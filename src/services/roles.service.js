'use strict';

// RBAC por proyecto (ADR-006). Un rol es { id, nombre, descripcion, permisos[] }.
//   admin_proyecto  del sistema y fijo: todos los permisos. No se edita ni se borra.
//   qa              del sistema: sus permisos los edita solo el admin de plataforma.
//   globales        los crea el admin de plataforma; se pueden asignar en cualquier proyecto.
//   de proyecto     los crea quien tenga roles:gestionar en ese proyecto; solo existen allí.
// Tope (sin escalada de privilegios): nadie crea, edita ni asigna un rol con permisos que él mismo
// no tiene, ni modifica a un miembro cuyo rol tiene permisos que él no tiene.
const crypto = require('node:crypto');
const repos = require('../repositories');
const AppError = require('../utils/AppError');
const { ROLES, ROLES_PROYECTO } = require('../utils/roles');
const { QA_POR_DEFECTO } = require('../utils/permisos');
const permisos = require('./permisos.service');

const GLOBAL = '_global';
// La fila con los permisos editados del rol QA (no se lista como rol global).
const SISTEMA = '_sistema';
const now = () => new Date().toISOString();

const ADMIN_PROYECTO = Object.freeze({
  id: ROLES_PROYECTO.ADMIN_PROYECTO,
  nombre: 'Admin del proyecto',
  descripcion: 'Líder del proyecto: todos los permisos. Rol del sistema, no se puede modificar.',
  sistema: true,
  editable: false,
  ambito: 'global',
});
// Siempre todos los permisos del catálogo (también los nuevos que traiga la sincronización).
const adminProyecto = async () => ({ ...ADMIN_PROYECTO, permisos: await permisos.claves() });

async function rolQa() {
  const [guardado, vigentes] = await Promise.all([repos.roles.get(ROLES_PROYECTO.QA), permisos.claves()]);
  return {
    id: ROLES_PROYECTO.QA,
    nombre: 'QA',
    descripcion: 'Analista de calidad: diseña y ejecuta pruebas y reporta defectos. Rol del sistema.',
    permisos: (guardado?.permisos || QA_POR_DEFECTO).filter((p) => vigentes.includes(p)),
    sistema: true,
    editable: true,
    ambito: 'global',
    ...(guardado?.actualizadoEn ? { actualizadoEn: guardado.actualizadoEn } : {}),
  };
}

const publico = (r) => ({
  id: r.id,
  nombre: r.nombre,
  descripcion: r.descripcion || '',
  permisos: r.permisos || [],
  sistema: false,
  editable: true,
  ambito: r.proyectoId === GLOBAL ? 'global' : 'proyecto',
  ...(r.proyectoId !== GLOBAL ? { proyectoId: r.proyectoId } : {}),
  creadoEn: r.creadoEn,
  actualizadoEn: r.actualizadoEn,
});

// Rol con sus permisos, o null si no existe o no vale en ese proyecto.
async function resolver(rolId, proyectoId) {
  if (!rolId) return null;
  if (rolId === ADMIN_PROYECTO.id) return adminProyecto();
  if (rolId === ROLES_PROYECTO.QA) return rolQa();
  const r = await repos.roles.get(rolId);
  if (!r || (r.proyectoId !== GLOBAL && r.proyectoId !== proyectoId)) return null;
  return publico(r);
}
exports.resolver = resolver;

// Nombres de varios roles a la vez (tablas de miembros y de usuarios).
exports.nombres = async (ids) => {
  const unicos = [...new Set(ids.filter(Boolean))];
  const otros = unicos.filter((id) => id !== ADMIN_PROYECTO.id && id !== ROLES_PROYECTO.QA);
  const filas = await repos.roles.batchGet(otros);
  return {
    [ADMIN_PROYECTO.id]: ADMIN_PROYECTO.nombre,
    [ROLES_PROYECTO.QA]: 'QA',
    ...Object.fromEntries(filas.map((r) => [r.id, r.nombre])),
  };
};

// ---------- Tope ----------
// El tope es lo que tiene quien actúa en el proyecto; el admin de plataforma no tiene límite.
const esLider = (acceso) => acceso.rol === ROLES.ADMIN || acceso.rol === ADMIN_PROYECTO.id;
const fueraDelTope = (lista, acceso) => (acceso.rol === ROLES.ADMIN ? [] : lista.filter((p) => !acceso.permisos.includes(p)));
const dentroDelTope = (lista, acceso) => fueraDelTope(lista, acceso).length === 0;

// ¿Puede asignar este rol? El de admin del proyecto solo lo asigna un líder.
exports.asignable = (acceso, rol) => (rol.id === ADMIN_PROYECTO.id ? esLider(acceso) : dentroDelTope(rol.permisos || [], acceso));

function exigirTope(acceso, lista) {
  const fuera = fueraDelTope(lista, acceso);
  if (fuera.length) throw AppError.forbidden(`No puedes otorgar permisos que tú no tienes: ${fuera.join(', ')}`);
}
exports.exigirTope = exigirTope;

// ---------- Validación ----------
async function validarPermisos(lista) {
  const vigentes = await permisos.claves();
  const desconocidos = lista.filter((p) => !vigentes.includes(p));
  if (desconocidos.length) {
    throw AppError.badRequest('Datos inválidos', [{ campo: 'permisos', mensaje: `Permisos desconocidos: ${desconocidos.join(', ')}` }]);
  }
  return [...new Set(lista)];
}

async function nombreLibre(nombre, proyectoId, excepto) {
  const clave = nombre.trim().toLowerCase();
  const usados = [ADMIN_PROYECTO.nombre, 'QA'];
  const filas = [...await repos.roles.findBy('proyectoId', GLOBAL), ...(proyectoId ? await repos.roles.findBy('proyectoId', proyectoId) : [])];
  usados.push(...filas.filter((r) => r.id !== excepto).map((r) => r.nombre));
  if (usados.some((n) => n.toLowerCase() === clave)) throw AppError.conflict(`Ya existe un rol llamado "${nombre}"`);
}

// Miembros que tienen el rol (en un proyecto, o en todos para un rol global).
async function enUso(rol) {
  const miembros = rol.ambito === 'proyecto' ? await repos.miembros.findByPartition(rol.proyectoId) : await repos.miembros.listAll();
  return miembros.filter((m) => m.rol === rol.id).length;
}

function conUso(roles, miembros) {
  const cuenta = {};
  miembros.forEach((m) => { cuenta[m.rol] = (cuenta[m.rol] || 0) + 1; });
  return roles.map((r) => ({ ...r, miembros: cuenta[r.id] || 0 }));
}

const ordenar = (lista) => lista.sort((a, b) => Number(b.sistema) - Number(a.sistema) || a.nombre.localeCompare(b.nombre, 'es'));

// ---------- Roles globales (admin de plataforma) ----------
exports.listGlobales = async () => {
  const globales = (await repos.roles.findBy('proyectoId', GLOBAL)).map(publico);
  return conUso(ordenar([await adminProyecto(), await rolQa(), ...globales]), await repos.miembros.listAll());
};

exports.crearGlobal = (data) => crear(data, GLOBAL);

exports.actualizarGlobal = async (id, data) => {
  if (id === ADMIN_PROYECTO.id) throw AppError.forbidden('El rol Admin del proyecto es del sistema y no se puede modificar');
  if (id === ROLES_PROYECTO.QA) {
    if (data.nombre !== undefined || data.descripcion !== undefined) {
      throw AppError.badRequest('Datos inválidos', [{ campo: 'nombre', mensaje: 'Del rol QA solo se editan los permisos' }]);
    }
    if (data.permisos) {
      await repos.roles.put({ id: ROLES_PROYECTO.QA, proyectoId: SISTEMA, permisos: await validarPermisos(data.permisos), actualizadoEn: now() });
    }
    return rolQa();
  }
  const actual = await repos.roles.getOrFail(id);
  if (actual.proyectoId !== GLOBAL) throw AppError.notFound('Rol no encontrado');
  return actualizar(actual, data);
};

exports.eliminarGlobal = async (id) => {
  if (id === ADMIN_PROYECTO.id || id === ROLES_PROYECTO.QA) throw AppError.forbidden('Los roles del sistema no se pueden eliminar');
  const actual = await repos.roles.getOrFail(id);
  if (actual.proyectoId !== GLOBAL) throw AppError.notFound('Rol no encontrado');
  await eliminar(actual);
};

// ---------- Roles de un proyecto ----------
// Los que se pueden usar en el proyecto (sistema + globales + propios), con "asignable" según el tope.
exports.listDeProyecto = async (acceso, proyectoId) => {
  const [globales, propios] = await Promise.all([repos.roles.findBy('proyectoId', GLOBAL), repos.roles.findBy('proyectoId', proyectoId)]);
  const lista = ordenar([await adminProyecto(), await rolQa(), ...globales.map(publico), ...propios.map(publico)]);
  const conMiembros = conUso(lista, await repos.miembros.findByPartition(proyectoId));
  return conMiembros.map((r) => ({
    ...r,
    // En el proyecto solo se editan sus roles propios; los globales y el QA, desde la plataforma.
    editable: r.ambito === 'proyecto' && dentroDelTope(r.permisos, acceso),
    asignable: exports.asignable(acceso, r),
  }));
};

exports.crearEnProyecto = (acceso, proyectoId, data) => {
  exigirTope(acceso, data.permisos);
  return crear(data, proyectoId);
};

async function delProyecto(id, proyectoId) {
  const actual = await repos.roles.get(id);
  if (actual?.proyectoId === proyectoId) return actual;
  if (id === ADMIN_PROYECTO.id || id === ROLES_PROYECTO.QA || actual?.proyectoId === GLOBAL) {
    throw AppError.forbidden('Este rol no es propio del proyecto: los roles del sistema y los globales se administran desde la plataforma');
  }
  throw AppError.notFound('Rol no encontrado');
}

exports.actualizarEnProyecto = async (acceso, proyectoId, id, data) => {
  const actual = await delProyecto(id, proyectoId);
  exigirTope(acceso, actual.permisos || []);
  if (data.permisos) exigirTope(acceso, data.permisos);
  return actualizar(actual, data);
};

exports.eliminarEnProyecto = async (acceso, proyectoId, id) => {
  const actual = await delProyecto(id, proyectoId);
  exigirTope(acceso, actual.permisos || []);
  await eliminar(actual);
};

// ---------- Comunes ----------
async function crear({ nombre, descripcion, permisos: lista }, proyectoId) {
  await nombreLibre(nombre, proyectoId === GLOBAL ? null : proyectoId);
  const t = now();
  const rol = { id: crypto.randomUUID(), proyectoId, nombre: nombre.trim(), descripcion: descripcion || '', permisos: await validarPermisos(lista), creadoEn: t, actualizadoEn: t };
  await repos.roles.put(rol, { ifNotExists: true });
  return { ...publico(rol), miembros: 0 };
}

async function actualizar(actual, { nombre, descripcion, permisos: lista }) {
  if (nombre !== undefined) await nombreLibre(nombre, actual.proyectoId === GLOBAL ? null : actual.proyectoId, actual.id);
  const r = await repos.roles.update(actual.id, {
    ...(nombre !== undefined ? { nombre: nombre.trim() } : {}),
    ...(descripcion !== undefined ? { descripcion } : {}),
    ...(lista ? { permisos: await validarPermisos(lista) } : {}),
    actualizadoEn: now(),
  });
  return publico(r);
}

async function eliminar(actual) {
  const rol = publico(actual);
  const n = await enUso(rol);
  if (n) throw AppError.conflict(`El rol "${rol.nombre}" está asignado a ${n} miembro(s): cámbiales el rol antes de eliminarlo`);
  await repos.roles.remove(actual.id);
}

exports.GLOBAL = GLOBAL;
exports.ADMIN_PROYECTO = ADMIN_PROYECTO;
