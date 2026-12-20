'use strict';

const jwt = require('jsonwebtoken');
const config = require('../../src/config/env');
const { authenticate, authorize, ROLES } = require('../../src/middlewares/auth');

const run = (mw, req) => new Promise((resolve) => mw(req, {}, resolve));

describe('middleware de autenticación', () => {
  it('rechaza solicitudes sin token con 401', async () => {
    const err = await run(authenticate, { headers: {} });
    expect(err.status).toBe(401);
  });

  it('acepta un token válido y adjunta el usuario', async () => {
    const token = jwt.sign({ sub: 'u1', rol: ROLES.QA }, config.jwt.secret, { expiresIn: '1m' });
    const req = { headers: { authorization: `Bearer ${token}` } };
    const err = await run(authenticate, req);
    expect(err).toBeUndefined();
    expect(req.user.rol).toBe('qa');
  });

  it('el rol QA no pasa una ruta de administrador (403)', async () => {
    const err = await run(authorize(ROLES.ADMIN), { user: { rol: ROLES.QA } });
    expect(err.status).toBe(403);
  });
});
