'use strict';

const jwt = require('jsonwebtoken');
const config = require('../config/env');
const AppError = require('../utils/AppError');
const { ROLES } = require('../utils/roles');

// Verifica el access token (cabecera Authorization: Bearer <token>) y deja el usuario en req.user.
function authenticate(req, _res, next) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) return next(AppError.unauthorized());
  try {
    const payload = jwt.verify(token, config.jwt.secret, { issuer: config.jwt.issuer, audience: config.jwt.audience });
    // Un refresh token no sirve como access token.
    if (payload.typ !== 'access') return next(AppError.unauthorized('Token inválido o vencido'));
    req.user = payload;
    return next();
  } catch {
    return next(AppError.unauthorized('Token inválido o vencido'));
  }
}

// Restringe por rol global. Ej.: router.post('/usuarios', authenticate, authorize(ROLES.ADMIN), ...)
const authorize = (...roles) => (req, _res, next) => {
  if (!req.user) return next(AppError.unauthorized());
  if (!roles.includes(req.user.rol)) return next(AppError.forbidden());
  return next();
};

module.exports = { authenticate, authorize, ROLES };
