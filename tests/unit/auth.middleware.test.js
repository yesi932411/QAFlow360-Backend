'use strict';

const jwt = require('jsonwebtoken');
const config = require('../../src/config/env');
const { authenticate, authorize, ROLES } = require('../../src/middlewares/auth');

const run = (mw, req) => new Promise((resolve) => mw(req, {}, resolve));
const sign = (payload) => jwt.sign(payload, config.jwt.secret, {
  expiresIn: '1m', issuer: config.jwt.issuer, audience: config.jwt.audience,
});

describe('middleware de autenticación', () => {
  it('rechaza solicitudes sin token con 401', async () => {
    const err = await run(authenticate, { headers: {} });
    expect(err.status).toBe(401);
  });

  it('acepta un access token válido y adjunta el usuario', async () => {
    const req = { headers: { authorization: `Bearer ${sign({ sub: 'u1', rol: ROLES.QA, typ: 'access' })}` } };
    const err = await run(authenticate, req);
    expect(err).toBeUndefined();
    expect(req.user.rol).toBe('qa');
  });

  it('rechaza un refresh token usado como access token', async () => {
    const req = { headers: { authorization: `Bearer ${sign({ sub: 'u1', typ: 'refresh', tv: 0 })}` } };
    const err = await run(authenticate, req);
    expect(err.status).toBe(401);
  });

  it('rechaza tokens firmados con otro secreto', async () => {
    const forged = jwt.sign({ sub: 'u1', rol: 'admin', typ: 'access' }, 'otro-secreto', { issuer: config.jwt.issuer, audience: config.jwt.audience });
    const err = await run(authenticate, { headers: { authorization: `Bearer ${forged}` } });
    expect(err.status).toBe(401);
  });

  it('el rol QA no pasa una ruta de administrador (403)', async () => {
    const err = await run(authorize(ROLES.ADMIN), { user: { rol: ROLES.QA } });
    expect(err.status).toBe(403);
  });
});
