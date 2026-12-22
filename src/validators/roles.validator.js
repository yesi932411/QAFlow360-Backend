'use strict';

// Roles del RBAC (ADR-006). Los permisos se validan contra el catálogo en el servicio.
const { validate } = require('../utils/validate');
const AppError = require('../utils/AppError');

const campos = (v, required) => v
  .only(['nombre', 'descripcion', 'permisos'])
  .string('nombre', { required, min: 3, max: 50 })
  .string('descripcion', { max: 200 })
  .stringArray('permisos', { required, maxItems: 60, maxLength: 60 });

exports.create = (b) => campos(validate(b), true).result();

exports.update = (b) => {
  const data = campos(validate(b), false).result();
  if (!Object.keys(data).length) throw AppError.badRequest('No hay campos para actualizar');
  return data;
};
