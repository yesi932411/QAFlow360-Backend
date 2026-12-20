'use strict';

const jwt = require('jsonwebtoken');
const config = require('../config/env');
const AppError = require('../utils/AppError');

const ROLES = Object.freeze({ ADMIN: 'admin', QA: 'qa' });

// Verifica el JWT de acceso (cabecera Authorization: Bearer <token>).
function authenticate(req, _res, next) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) return next(AppError.unauthorized());
  try {
    req.user = jwt.verify(token, config.jwt.secret);
    return next();
  } catch {
    return next(AppError.unauthorized('Token inválido o vencido'));
  }
}

// Restringe por rol. Ej.: router.post('/usuarios', authenticate, authorize(ROLES.ADMIN), ...)
const authorize = (...roles) => (req, _res, next) => {
  if (!req.user) return next(AppError.unauthorized());
  if (!roles.includes(req.user.rol)) return next(AppError.forbidden());
  return next();
};

module.exports = { authenticate, authorize, ROLES };
