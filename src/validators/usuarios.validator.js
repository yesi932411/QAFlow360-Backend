'use strict';

const { validate } = require('../utils/validate');
const AppError = require('../utils/AppError');

// Solo existe un administrador de plataforma (el de la seed): por la API no se crean más.
// rol = rol dentro de su proyecto: admin_proyecto (exige proyectoId), qa o un rol global (ADR-006).
exports.create = (body) => validate(body)
  .only(['nombre', 'correo', 'password', 'rol', 'proyectoId'])
  .string('nombre', { required: true, min: 2, max: 100 })
  .email('correo', { required: true })
  .password('password', { required: true })
  .rolId('rol', { required: true })
  .id('proyectoId')
  .result();

// El correo no se modifica: identifica la cuenta y su unicidad. El rol global tampoco: el de
// plataforma es único y los roles de proyecto se cambian en los Miembros de cada proyecto.
exports.update = (body) => {
  const data = validate(body)
    .only(['nombre', 'password', 'activo'])
    .string('nombre', { min: 2, max: 100 })
    .password('password')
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
  const q = typeof query.q === 'string' ? query.q.trim().toLowerCase() : '';
  if (q.length > 100) throw AppError.badRequest('Datos inválidos', [{ campo: 'q', mensaje: 'Máximo 100 caracteres' }]);
  return { limit, cursor: typeof query.cursor === 'string' ? query.cursor : undefined, ...(q ? { q } : {}) };
};
