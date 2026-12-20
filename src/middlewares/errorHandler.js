'use strict';

const config = require('../config/env');

// Express 5 envía aquí también los errores de handlers async.
// eslint-disable-next-line no-unused-vars
module.exports = (err, req, res, _next) => {
  const status = err.status || err.statusCode || 500;
  if (status >= 500) {
    // Se registra el error sin cuerpo ni cabeceras para no filtrar secretos ni tokens.
    console.error(JSON.stringify({ level: 'error', method: req.method, path: req.path, message: err.message, stack: config.isProduction ? undefined : err.stack }));
  }
  res.status(status).json({
    error: {
      code: err.code || (status >= 500 ? 'INTERNAL_ERROR' : 'ERROR'),
      message: status >= 500 && config.isProduction ? 'Error interno del servidor' : err.message,
      ...(err.details ? { details: err.details } : {}),
    },
  });
};
