'use strict';

const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const config = require('../config/env');
const repo = require('../repositories/usuarios.repository');
const AppError = require('../utils/AppError');

// Vista pública: nunca se devuelven el hash ni la versión de tokens.
const toPublic = (u) => u && ({
  id: u.id,
  nombre: u.nombre,
  correo: u.correo,
  rol: u.rol,
  activo: u.activo,
  creadoEn: u.creadoEn,
  actualizadoEn: u.actualizadoEn,
});

exports.toPublic = toPublic;

exports.create = async ({ nombre, correo, password, rol }) => {
  const now = new Date().toISOString();
  const usuario = await repo.create({
    id: crypto.randomUUID(),
    nombre,
    correo,
    passwordHash: await bcrypt.hash(password, config.security.bcryptRounds),
    rol,
    activo: true,
    // Se incrementa al cambiar contraseña o desactivar: invalida los refresh tokens emitidos.
    tokenVersion: 0,
    creadoEn: now,
    actualizadoEn: now,
  });
  return toPublic(usuario);
};

exports.list = async (params) => {
  const { items, nextCursor } = await repo.list(params);
  return { items: items.map(toPublic), nextCursor };
};

exports.update = async (id, data, actor) => {
  const actual = await repo.findById(id);
  if (!actual) throw AppError.notFound('Usuario no encontrado');

  // Un administrador no puede quitarse a sí mismo el rol ni desactivarse (evita quedar sin admin).
  if (actor.sub === id && (data.rol && data.rol !== actual.rol || data.activo === false)) {
    throw AppError.conflict('No puedes cambiar tu propio rol ni desactivar tu propia cuenta');
  }

  const fields = { actualizadoEn: new Date().toISOString() };
  if (data.nombre !== undefined) fields.nombre = data.nombre;
  if (data.rol !== undefined) fields.rol = data.rol;
  if (data.activo !== undefined) fields.activo = data.activo;
  if (data.password !== undefined) fields.passwordHash = await bcrypt.hash(data.password, config.security.bcryptRounds);
  if (data.password !== undefined || data.activo === false) fields.tokenVersion = (actual.tokenVersion || 0) + 1;

  return toPublic(await repo.update(id, fields));
};
