'use strict';

const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const config = require('../config/env');
const repo = require('../repositories/usuarios.repository');
const AppError = require('../utils/AppError');
const { toPublic } = require('./usuarios.service');

const signOpts = (expiresIn) => ({ expiresIn, issuer: config.jwt.issuer, audience: config.jwt.audience });

// Hash fijo para comparar cuando el correo no existe: iguala el tiempo de respuesta
// y evita revelar qué correos están registrados.
const DUMMY_HASH = bcrypt.hashSync('qaflow360-dummy-password-1', 4);

const issueTokens = (u) => ({
  accessToken: jwt.sign(
    { sub: u.id, rol: u.rol, nombre: u.nombre, correo: u.correo, typ: 'access' },
    config.jwt.secret,
    signOpts(config.jwt.expiresIn),
  ),
  refreshToken: jwt.sign(
    { sub: u.id, typ: 'refresh', tv: u.tokenVersion || 0 },
    config.jwt.secret,
    signOpts(config.jwt.refreshExpiresIn),
  ),
  tokenType: 'Bearer',
  expiresIn: config.jwt.expiresIn,
});

exports.login = async ({ correo, password }) => {
  const usuario = await repo.findByCorreo(correo);
  const ok = await bcrypt.compare(password, usuario ? usuario.passwordHash : DUMMY_HASH);
  // Mismo mensaje para correo inexistente, contraseña errada o cuenta inactiva.
  if (!usuario || !ok || !usuario.activo) throw AppError.unauthorized('Credenciales inválidas');
  return { ...issueTokens(usuario), usuario: toPublic(usuario) };
};

// Rotación: cada refresh entrega un par nuevo. Un refresh token deja de servir si la
// cuenta se desactiva o cambia la contraseña (tokenVersion).
exports.refresh = async ({ refreshToken }) => {
  let payload;
  try {
    payload = jwt.verify(refreshToken, config.jwt.secret, { issuer: config.jwt.issuer, audience: config.jwt.audience });
  } catch {
    throw AppError.unauthorized('Refresh token inválido o vencido');
  }
  if (payload.typ !== 'refresh') throw AppError.unauthorized('Refresh token inválido o vencido');
  const usuario = await repo.findById(payload.sub);
  if (!usuario || !usuario.activo || (usuario.tokenVersion || 0) !== payload.tv) {
    throw AppError.unauthorized('Refresh token inválido o vencido');
  }
  return { ...issueTokens(usuario), usuario: toPublic(usuario) };
};

exports.me = async (userId) => {
  const usuario = await repo.findById(userId);
  if (!usuario || !usuario.activo) throw AppError.unauthorized();
  return toPublic(usuario);
};
