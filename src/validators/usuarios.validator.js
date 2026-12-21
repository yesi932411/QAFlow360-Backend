'use strict';

const { validate } = require('../utils/validate');
const { ROLES } = require('../utils/roles');
const AppError = require('../utils/AppError');

exports.create = (body) => validate(body)
  .only(['nombre', 'correo', 'password', 'rol'])
  .string('nombre', { required: true, min: 2, max: 100 })
  .email('correo', { required: true })
  .password('password', { required: true })
  .oneOf('rol', Object.values(ROLES), { required: true })
  .result();

// El correo no se modifica: identifica la cuenta y su unicidad.
exports.update = (body) => {
  const data = validate(body)
    .only(['nombre', 'password', 'rol', 'activo'])
    .string('nombre', { min: 2, max: 100 })
    .password('password')
    .oneOf('rol', Object.values(ROLES))
    .boolean('activo')
    .result();
  if (!Object.keys(data).length) throw AppError.badRequest('No hay campos para actualizar');
  return data;
};

exports.list = (query) => {
  const limit = query.limit === undefined ? 20 : Number(query.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw AppError.badRequest('Datos inválidos', [{ campo: 'limit', mensaje: 'Debe ser un entero entre 1 y 100' }]);
  }
  return { limit, cursor: typeof query.cursor === 'string' ? query.cursor : undefined };
};
