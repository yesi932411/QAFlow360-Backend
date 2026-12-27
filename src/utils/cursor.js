'use strict';

const AppError = require('./AppError');

// Paginación: la última clave de una página ↔ cursor opaco en base64url.
exports.encode = (key) => (key ? Buffer.from(JSON.stringify(key)).toString('base64url') : null);

exports.decode = (cursor) => {
  if (!cursor) return undefined;
  try {
    return JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw AppError.badRequest('Cursor de paginación inválido');
  }
};
