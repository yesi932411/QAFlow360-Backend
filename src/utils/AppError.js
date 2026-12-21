'use strict';

class AppError extends Error {
  constructor(status, message, code, details) {
    super(message);
    this.status = status;
    this.code = code || 'ERROR';
    this.details = details;
  }

  static badRequest(msg = 'Solicitud inválida', details) { return new AppError(400, msg, 'BAD_REQUEST', details); }
  static unauthorized(msg = 'No autenticado') { return new AppError(401, msg, 'UNAUTHORIZED'); }
  static forbidden(msg = 'Sin permiso') { return new AppError(403, msg, 'FORBIDDEN'); }
  static notFound(msg = 'Recurso no encontrado') { return new AppError(404, msg, 'NOT_FOUND'); }
  static conflict(msg = 'Conflicto con registros relacionados', details) { return new AppError(409, msg, 'CONFLICT', details); }
}

module.exports = AppError;
