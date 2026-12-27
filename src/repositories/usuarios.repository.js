'use strict';

// Cuentas de usuario. El correo es único por restricción de la base (usuarios_correo_key).
const { UNIQUE_VIOLATION } = require('../config/db');
const { createRepository } = require('./base.repository');
const AppError = require('../utils/AppError');
const cursor = require('../utils/cursor');

const base = createRepository('usuarios', { notFoundMessage: 'Usuario no encontrado' });

exports.findById = (id) => base.get(id);

exports.findByCorreo = async (correo) => (await base.findBy('correo', correo))[0] || null;

exports.create = async (usuario) => {
  try {
    return await base.put(usuario, { ifNotExists: true });
  } catch (err) {
    if (err.code === UNIQUE_VIOLATION && err.constraint === 'usuarios_correo_key') {
      throw AppError.conflict('Ya existe un usuario con ese correo');
    }
    throw err;
  }
};

// Paginación por clave (creadoEn, id): el cursor es el último de la página anterior.
// Con q (búsqueda por nombre o correo) se busca en toda la tabla y se devuelven las primeras
// coincidencias, sin cursor.
exports.list = async ({ limit, cursor: next, q }) => {
  if (q) {
    const items = (await base.findWhere("strpos(lower(nombre || ' ' || correo), $1) > 0", [q]))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    return { items: items.slice(0, limit), nextCursor: null };
  }
  const desde = cursor.decode(next);
  if (desde && (typeof desde.creadoEn !== 'string' || typeof desde.id !== 'string' || Number.isNaN(Date.parse(desde.creadoEn)))) {
    throw AppError.badRequest('Cursor de paginación inválido');
  }
  const filas = await base.findWhere(
    desde ? '(creado_en, id) > ($2::timestamptz, $3)' : '',
    desde ? [limit + 1, desde.creadoEn, desde.id] : [limit + 1],
    ' ORDER BY creado_en, id LIMIT $1',
  );
  const items = filas.slice(0, limit);
  const ultimo = items[items.length - 1];
  return {
    items,
    nextCursor: filas.length > limit ? cursor.encode({ creadoEn: ultimo.creadoEn, id: ultimo.id }) : null,
  };
};

exports.update = (id, fields) => base.update(id, fields);
