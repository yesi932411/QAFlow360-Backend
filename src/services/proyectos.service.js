'use strict';

const crypto = require('node:crypto');
const { TransactWriteCommand } = require('@aws-sdk/lib-dynamodb');
const { docClient } = require('../config/dynamodb');
const { tableName } = require('../config/tables');
const repos = require('../repositories');
const usuariosRepo = require('../repositories/usuarios.repository');
const usuariosService = require('./usuarios.service');
const { requireProyecto, permisosEn, VER_PROYECTO, ELIMINAR_PROYECTO } = require('./access.service');
const roles = require('./roles.service');
const { CONTADORES_INICIALES } = require('./codigos.service');
const AppError = require('../utils/AppError');
const { ROLES, ROLES_PROYECTO } = require('../utils/roles');
const { slugify } = require('../utils/slug');

const now = () => new Date().toISOString();
// acceso = { rol, rolNombre, permisos } del usuario en el proyecto (el front arma el menú con ellos).
const publico = (p, acceso) => {
  const { contadores, ...rest } = p;
  return acceso ? { ...rest, miRol: acceso.rol, miRolNombre: acceso.rolNombre, misPermisos: acceso.permisos } : rest;
};

// El administrador de plataforma gobierna los proyectos pero no participa en ellos:
// no puede ser su líder ni su miembro.
const NO_PARTICIPA = 'El administrador de plataforma no puede ser líder ni miembro de un proyecto';

async function asegurarAdminProyecto(proyectoId, usuarioId, actor) {
  const u = await usuariosRepo.findById(usuarioId);
  if (!u || !u.activo) throw AppError.badRequest('Datos inválidos', [{ campo: 'responsableId', mensaje: 'El usuario no existe o está inactivo' }]);
  if (u.rol === ROLES.ADMIN) throw AppError.badRequest('Datos inválidos', [{ campo: 'responsableId', mensaje: NO_PARTICIPA }]);
  await repos.miembros.put({ proyectoId, usuarioId, rol: ROLES_PROYECTO.ADMIN_PROYECTO, agregadoPor: actor.sub, agregadoEn: now() });
}

// ---------- Slug (tenant en la URL) ----------
// Se deriva del nombre al crear y no cambia después (los enlaces nunca se rompen). Si ya existe,
// se prueba con sufijo: proyecto-1, proyecto-1-2, proyecto-1-3...
// La reserva del slug y la escritura del proyecto van en una sola transacción.
const MAX_INTENTOS = 50;

async function conSlugUnico(nombre, proyectoId, escrituraProyecto) {
  const base = slugify(nombre);
  for (let n = 1; n <= MAX_INTENTOS; n += 1) {
    const slug = n === 1 ? base : `${base}-${n}`;
    try {
      await docClient.send(new TransactWriteCommand({
        TransactItems: [
          { Put: { TableName: tableName('slugs'), Item: { slug, proyectoId }, ConditionExpression: 'attribute_not_exists(slug)' } },
          escrituraProyecto(slug),
        ],
      }));
      return slug;
    } catch (err) {
      const razones = err.CancellationReasons || [];
      if (err.name === 'TransactionCanceledException' && razones[0]?.Code === 'ConditionalCheckFailed') continue;
      throw err;
    }
  }
  throw AppError.conflict('No fue posible generar un identificador único para el proyecto');
}

// Migración: asigna slug a los proyectos creados antes de que existiera (idempotente).
exports.asegurarSlugs = async (log = () => {}) => {
  const sinSlug = (await repos.proyectos.listAll()).filter((p) => !p.slug)
    .sort((a, b) => a.creadoEn.localeCompare(b.creadoEn));
  for (const p of sinSlug) {
    const slug = await conSlugUnico(p.nombre, p.id, (s) => ({
      Update: {
        TableName: tableName('proyectos'),
        Key: { id: p.id },
        UpdateExpression: 'SET slug = :s',
        ConditionExpression: 'attribute_exists(id) AND attribute_not_exists(slug)',
        ExpressionAttributeValues: { ':s': s },
      },
    }));
    log(`+ slug ${slug} asignado a ${p.nombre}`);
  }
};

// ---------- Proyectos ----------
exports.list = async (user) => {
  let lista;
  if (user.rol === ROLES.ADMIN) {
    const acceso = await permisosEn(user, null);
    lista = (await repos.proyectos.listAll()).map((p) => publico(p, acceso));
  } else {
    const membresias = await repos.miembros.findBy('usuarioId', user.sub);
    const proyectos = await repos.proyectos.batchGet(membresias.map((m) => m.proyectoId));
    lista = await Promise.all(proyectos.map(async (p) => publico(p, await permisosEn(user, p.id))));
  }
  return lista.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
};

exports.get = async (user, id) => {
  const { proyecto, ...acceso } = await requireProyecto(user, id, VER_PROYECTO);
  return publico(proyecto, acceso);
};

// Solo el admin de plataforma crea proyectos (ruta protegida por rol global).
exports.create = async (user, data) => {
  const t = now();
  const proyecto = {
    id: crypto.randomUUID(),
    nombre: data.nombre,
    descripcion: data.descripcion || '',
    ...(data.responsableId ? { responsableId: data.responsableId } : {}),
    contadores: { ...CONTADORES_INICIALES },
    creadoPor: user.sub,
    creadoEn: t,
    actualizadoEn: t,
  };
  if (data.responsableId) await asegurarAdminProyecto(proyecto.id, data.responsableId, user);
  proyecto.slug = await conSlugUnico(proyecto.nombre, proyecto.id, (slug) => ({
    Put: { TableName: tableName('proyectos'), Item: { ...proyecto, slug }, ConditionExpression: 'attribute_not_exists(id)' },
  }));
  return publico(proyecto, await permisosEn(user, proyecto.id));
};

exports.update = async (user, id, data) => {
  const { proyecto, ...acceso } = await requireProyecto(user, id, 'proyecto:editar');
  // Cambiar el líder es asignar el rol admin del proyecto: solo un líder (o el de plataforma).
  if (data.responsableId && data.responsableId !== proyecto.responsableId) {
    if (!roles.asignable(acceso, roles.ADMIN_PROYECTO)) throw AppError.forbidden('Solo un admin del proyecto puede cambiar su líder');
    await asegurarAdminProyecto(id, data.responsableId, user);
  }
  const actualizado = await repos.proyectos.update(id, { ...data, actualizadoEn: now() });
  return publico(actualizado, acceso);
};

// RF02 / API04 / API10: solo se elimina un proyecto sin versiones ni historias (si no, 409).
exports.remove = async (user, id) => {
  const { proyecto } = await requireProyecto(user, id, ELIMINAR_PROYECTO);
  const [conVersiones, conHistorias] = await Promise.all([
    repos.versiones.existsBy('proyectoId', id),
    repos.requerimientos.existsBy('proyectoId', id),
  ]);
  if (conVersiones || conHistorias) throw AppError.conflict('El proyecto tiene versiones o historias de usuario asociadas');
  const miembros = await repos.miembros.findByPartition(id);
  await Promise.all(miembros.map((m) => repos.miembros.remove({ proyectoId: id, usuarioId: m.usuarioId })));
  await repos.proyectos.remove(id);
  if (proyecto.slug) await repos.slugs.remove(proyecto.slug);
};

// ---------- Miembros ----------
exports.listMiembros = async (user, proyectoId) => {
  await requireProyecto(user, proyectoId, VER_PROYECTO);
  const miembros = await repos.miembros.findByPartition(proyectoId);
  const nombres = await roles.nombres(miembros.map((m) => m.rol));
  const usuarios = Object.fromEntries((await Promise.all(miembros.map((m) => usuariosRepo.findById(m.usuarioId))))
    .filter(Boolean).map((u) => [u.id, usuariosService.toPublic(u)]));
  return miembros
    .filter((m) => usuarios[m.usuarioId])
    .map((m) => ({ ...usuarios[m.usuarioId], rolProyecto: m.rol, rolNombre: nombres[m.rol] || m.rol, agregadoEn: m.agregadoEn }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
};

// Rol que se va a asignar: debe existir en el proyecto y estar dentro del tope de quien asigna.
async function rolAsignable(acceso, proyectoId, rolId) {
  const rol = await roles.resolver(rolId, proyectoId);
  if (!rol) throw AppError.badRequest('Datos inválidos', [{ campo: 'rol', mensaje: 'El rol no existe en este proyecto' }]);
  if (!roles.asignable(acceso, rol)) throw AppError.forbidden(`No puedes asignar el rol "${rol.nombre}": tiene permisos que tú no tienes`);
  return rol;
}

// Un miembro cuyo rol tiene permisos que quien actúa no tiene, no se modifica ni se quita.
async function exigirSobreMiembro(acceso, proyectoId, actual) {
  const rol = await roles.resolver(actual.rol, proyectoId);
  if (rol && !roles.asignable(acceso, rol)) {
    throw AppError.forbidden(`No puedes modificar a un miembro con el rol "${rol.nombre}": tiene permisos que tú no tienes`);
  }
}

// Quien tenga miembros:gestionar agrega una cuenta existente o crea una nueva (rol global qa)
// para el proyecto, con un rol dentro de su tope.
exports.addMiembro = async (user, proyectoId, data) => {
  const acceso = await requireProyecto(user, proyectoId, 'miembros:gestionar');
  const rol = await rolAsignable(acceso, proyectoId, data.rol);
  let usuario = await usuariosRepo.findByCorreo(data.correo);
  let creado = false;
  if (usuario?.rol === ROLES.ADMIN) throw AppError.badRequest('Datos inválidos', [{ campo: 'correo', mensaje: NO_PARTICIPA }]);
  if (!usuario) {
    if (!data.nombre || !data.password) {
      throw AppError.badRequest('La cuenta no existe: indica nombre y contraseña para crearla', [
        ...(!data.nombre ? [{ campo: 'nombre', mensaje: 'Es obligatorio para crear la cuenta' }] : []),
        ...(!data.password ? [{ campo: 'password', mensaje: 'Es obligatoria para crear la cuenta' }] : []),
      ]);
    }
    usuario = await usuariosService.create({ nombre: data.nombre, correo: data.correo, password: data.password, rol: ROLES.QA });
    creado = true;
  }
  if (await repos.miembros.get({ proyectoId, usuarioId: usuario.id })) throw AppError.conflict('El usuario ya es miembro del proyecto');
  const m = { proyectoId, usuarioId: usuario.id, rol: data.rol, agregadoPor: user.sub, agregadoEn: now() };
  await repos.miembros.put(m);
  return { ...usuariosService.toPublic(usuario), rolProyecto: m.rol, rolNombre: rol.nombre, agregadoEn: m.agregadoEn, cuentaCreada: creado };
};

async function protegerUltimoAdmin(proyectoId, usuarioId) {
  const miembros = await repos.miembros.findByPartition(proyectoId);
  const admins = miembros.filter((m) => m.rol === ROLES_PROYECTO.ADMIN_PROYECTO);
  if (admins.length === 1 && admins[0].usuarioId === usuarioId) {
    throw AppError.conflict('El proyecto debe conservar al menos un administrador');
  }
}

exports.updateMiembro = async (user, proyectoId, usuarioId, { rol }) => {
  const acceso = await requireProyecto(user, proyectoId, 'miembros:gestionar');
  const actual = await repos.miembros.getOrFail({ proyectoId, usuarioId });
  await exigirSobreMiembro(acceso, proyectoId, actual);
  const nuevo = await rolAsignable(acceso, proyectoId, rol);
  if (actual.rol === ROLES_PROYECTO.ADMIN_PROYECTO && rol !== actual.rol) await protegerUltimoAdmin(proyectoId, usuarioId);
  const m = await repos.miembros.update({ proyectoId, usuarioId }, { rol });
  return { usuarioId, rolProyecto: m.rol, rolNombre: nuevo.nombre };
};

exports.removeMiembro = async (user, proyectoId, usuarioId) => {
  const acceso = await requireProyecto(user, proyectoId, 'miembros:gestionar');
  const actual = await repos.miembros.getOrFail({ proyectoId, usuarioId });
  await exigirSobreMiembro(acceso, proyectoId, actual);
  if (actual.rol === ROLES_PROYECTO.ADMIN_PROYECTO) await protegerUltimoAdmin(proyectoId, usuarioId);
  await repos.miembros.remove({ proyectoId, usuarioId });
};

// ---------- Cuentas (M01, admin de plataforma) ----------
// Toda cuenta nueva tiene rol global qa: solo existe un administrador de plataforma (el de la seed).
// "Administrador de proyecto" es un rol dentro de un proyecto, así que exige el proyecto;
// una cuenta QA puede crearse sin proyecto y asignarse después en Miembros.
exports.crearCuenta = async (actor, { nombre, correo, password, rol, proyectoId }) => {
  if (rol === ROLES_PROYECTO.ADMIN_PROYECTO && !proyectoId) {
    throw AppError.badRequest('Datos inválidos', [{ campo: 'proyectoId', mensaje: 'Un administrador de proyecto necesita su proyecto' }]);
  }
  const proyecto = proyectoId ? await repos.proyectos.get(proyectoId) : null;
  if (proyectoId && !proyecto) throw AppError.badRequest('Datos inválidos', [{ campo: 'proyectoId', mensaje: 'El proyecto no existe' }]);
  // Al crear la cuenta solo se usan roles que valen en todos los proyectos (sistema o globales).
  const info = await roles.resolver(rol, null);
  if (!info) throw AppError.badRequest('Datos inválidos', [{ campo: 'rol', mensaje: 'El rol no existe' }]);
  const usuario = await usuariosService.create({ nombre, correo, password, rol: ROLES.QA });
  if (!proyecto) return { ...usuario, proyectos: [] };
  await repos.miembros.put({ proyectoId, usuarioId: usuario.id, rol, agregadoPor: actor.sub, agregadoEn: now() });
  return { ...usuario, proyectos: [{ id: proyecto.id, slug: proyecto.slug, nombre: proyecto.nombre, rol, rolNombre: info.nombre }] };
};

// Proyectos de cada cuenta (para la tabla de Usuarios).
exports.proyectosDe = async (usuarioIds) => {
  const membresias = (await Promise.all(usuarioIds.map((id) => repos.miembros.findBy('usuarioId', id)))).flat();
  const proyectos = Object.fromEntries((await repos.proyectos.batchGet(membresias.map((m) => m.proyectoId))).map((p) => [p.id, p]));
  const nombres = await roles.nombres(membresias.map((m) => m.rol));
  const por = Object.fromEntries(usuarioIds.map((id) => [id, []]));
  membresias.filter((m) => proyectos[m.proyectoId]).forEach((m) => {
    const p = proyectos[m.proyectoId];
    por[m.usuarioId].push({ id: p.id, slug: p.slug, nombre: p.nombre, rol: m.rol, rolNombre: nombres[m.rol] || m.rol });
  });
  Object.values(por).forEach((l) => l.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')));
  return por;
};

// ---------- Migración: un solo administrador de plataforma, que no participa en proyectos ----------
// Idempotente. 1) Cualquier otra cuenta con rol global admin pasa a qa (conserva sus proyectos).
// 2) El admin de plataforma sale de los proyectos donde figuraba; si era su líder, el liderazgo
//    pasa a un admin_proyecto del proyecto (o queda sin líder, con aviso).
exports.aplicarAdminUnico = async (admin, log = () => {}) => {
  const usuarios = [];
  let cursorUsuarios;
  do {
    const { items, nextCursor } = await usuariosRepo.list({ limit: 100, cursor: cursorUsuarios });
    usuarios.push(...items);
    cursorUsuarios = nextCursor;
  } while (cursorUsuarios);
  for (const u of usuarios.filter((x) => x.rol === ROLES.ADMIN && x.id !== admin.id)) {
    await usuariosRepo.update(u.id, { rol: ROLES.QA, tokenVersion: (u.tokenVersion || 0) + 1, actualizadoEn: now() });
    log(`~ ${u.correo}: rol global admin → qa (solo hay un administrador de plataforma)`);
  }

  for (const m of await repos.miembros.findBy('usuarioId', admin.id)) {
    await repos.miembros.remove({ proyectoId: m.proyectoId, usuarioId: admin.id });
    log(`~ admin de plataforma retirado de los miembros de ${m.proyectoId}`);
  }
  for (const p of (await repos.proyectos.listAll()).filter((x) => x.responsableId === admin.id)) {
    const nuevo = (await repos.miembros.findByPartition(p.id)).find((m) => m.rol === ROLES_PROYECTO.ADMIN_PROYECTO);
    await repos.proyectos.update(p.id, { responsableId: nuevo ? nuevo.usuarioId : null, actualizadoEn: now() });
    log(nuevo
      ? `~ ${p.nombre}: líder reasignado a un admin del proyecto`
      : `! ${p.nombre}: sin admin de proyecto; asígnalo desde Proyectos`);
  }
};
