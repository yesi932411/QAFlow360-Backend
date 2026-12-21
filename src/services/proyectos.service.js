'use strict';

const crypto = require('node:crypto');
const { TransactWriteCommand } = require('@aws-sdk/lib-dynamodb');
const { docClient } = require('../config/dynamodb');
const { tableName } = require('../config/tables');
const repos = require('../repositories');
const usuariosRepo = require('../repositories/usuarios.repository');
const usuariosService = require('./usuarios.service');
const { requireProyecto, SOLO_ADMIN_PROYECTO } = require('./access.service');
const { CONTADORES_INICIALES } = require('./codigos.service');
const AppError = require('../utils/AppError');
const { ROLES, ROLES_PROYECTO } = require('../utils/roles');
const { slugify } = require('../utils/slug');

const now = () => new Date().toISOString();
const publico = (p, rol) => {
  const { contadores, ...rest } = p;
  return { ...rest, ...(rol ? { miRol: rol } : {}) };
};

async function asegurarAdminProyecto(proyectoId, usuarioId, actor) {
  const u = await usuariosRepo.findById(usuarioId);
  if (!u || !u.activo) throw AppError.badRequest('Datos inválidos', [{ campo: 'responsableId', mensaje: 'El usuario no existe o está inactivo' }]);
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
    lista = (await repos.proyectos.listAll()).map((p) => publico(p, ROLES.ADMIN));
  } else {
    const membresias = await repos.miembros.findBy('usuarioId', user.sub);
    const rolPor = Object.fromEntries(membresias.map((m) => [m.proyectoId, m.rol]));
    lista = (await repos.proyectos.batchGet(Object.keys(rolPor))).map((p) => publico(p, rolPor[p.id]));
  }
  return lista.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
};

exports.get = async (user, id) => {
  const { proyecto, rol } = await requireProyecto(user, id);
  return publico(proyecto, rol);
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
  return publico(proyecto, ROLES.ADMIN);
};

exports.update = async (user, id, data) => {
  const { rol } = await requireProyecto(user, id, SOLO_ADMIN_PROYECTO);
  if (data.responsableId) await asegurarAdminProyecto(id, data.responsableId, user);
  const actualizado = await repos.proyectos.update(id, { ...data, actualizadoEn: now() });
  return publico(actualizado, rol);
};

// RF02 / API04 / API10: solo se elimina un proyecto sin versiones ni historias (si no, 409).
exports.remove = async (user, id) => {
  const { proyecto } = await requireProyecto(user, id);
  if (user.rol !== ROLES.ADMIN) throw AppError.forbidden('Solo el administrador de plataforma elimina proyectos');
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
  await requireProyecto(user, proyectoId);
  const miembros = await repos.miembros.findByPartition(proyectoId);
  const usuarios = Object.fromEntries((await Promise.all(miembros.map((m) => usuariosRepo.findById(m.usuarioId))))
    .filter(Boolean).map((u) => [u.id, usuariosService.toPublic(u)]));
  return miembros
    .filter((m) => usuarios[m.usuarioId])
    .map((m) => ({ ...usuarios[m.usuarioId], rolProyecto: m.rol, agregadoEn: m.agregadoEn }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
};

// El admin del proyecto agrega una cuenta existente o crea una nueva (rol global qa) para su proyecto.
exports.addMiembro = async (user, proyectoId, data) => {
  await requireProyecto(user, proyectoId, SOLO_ADMIN_PROYECTO);
  let usuario = await usuariosRepo.findByCorreo(data.correo);
  let creado = false;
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
  return { ...usuariosService.toPublic(usuario), rolProyecto: m.rol, agregadoEn: m.agregadoEn, cuentaCreada: creado };
};

async function protegerUltimoAdmin(proyectoId, usuarioId) {
  const miembros = await repos.miembros.findByPartition(proyectoId);
  const admins = miembros.filter((m) => m.rol === ROLES_PROYECTO.ADMIN_PROYECTO);
  if (admins.length === 1 && admins[0].usuarioId === usuarioId) {
    throw AppError.conflict('El proyecto debe conservar al menos un administrador');
  }
}

exports.updateMiembro = async (user, proyectoId, usuarioId, { rol }) => {
  await requireProyecto(user, proyectoId, SOLO_ADMIN_PROYECTO);
  const actual = await repos.miembros.getOrFail({ proyectoId, usuarioId });
  if (actual.rol === ROLES_PROYECTO.ADMIN_PROYECTO && rol !== actual.rol) await protegerUltimoAdmin(proyectoId, usuarioId);
  const m = await repos.miembros.update({ proyectoId, usuarioId }, { rol });
  return { usuarioId, rolProyecto: m.rol };
};

exports.removeMiembro = async (user, proyectoId, usuarioId) => {
  await requireProyecto(user, proyectoId, SOLO_ADMIN_PROYECTO);
  const actual = await repos.miembros.getOrFail({ proyectoId, usuarioId });
  if (actual.rol === ROLES_PROYECTO.ADMIN_PROYECTO) await protegerUltimoAdmin(proyectoId, usuarioId);
  await repos.miembros.remove({ proyectoId, usuarioId });
};
