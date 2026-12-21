'use strict';

const { app, request, PASSWORD, createUserAndLogin } = require('../helpers');

describe('M01 · Autenticación (RF01)', () => {
  let qa;
  beforeAll(async () => { qa = await createUserAndLogin('qa'); });

  it('credenciales válidas permiten acceso: 200 con tokens y usuario sin hash', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ correo: qa.usuario.correo, password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.accessToken).toEqual(expect.any(String));
    expect(res.body.refreshToken).toEqual(expect.any(String));
    expect(res.body.usuario).toMatchObject({ correo: qa.usuario.correo, rol: 'qa' });
    expect(res.body.usuario.passwordHash).toBeUndefined();
  });

  it('el correo no distingue mayúsculas', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ correo: qa.usuario.correo.toUpperCase(), password: PASSWORD });
    expect(res.status).toBe(200);
  });

  it('contraseña inválida se rechaza con 401', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ correo: qa.usuario.correo, password: 'incorrecta1' });
    expect(res.status).toBe(401);
    expect(res.body.error.message).toBe('Credenciales inválidas');
  });

  it('correo inexistente responde igual que contraseña errada (no revela cuentas)', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ correo: 'nadie@test.qaflow360', password: PASSWORD });
    expect(res.status).toBe(401);
    expect(res.body.error.message).toBe('Credenciales inválidas');
  });

  it('login sin datos responde 400 con los campos faltantes', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({});
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d) => d.campo).sort()).toEqual(['correo', 'password']);
  });

  it('GET /auth/me devuelve el usuario del token', async () => {
    const res = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${qa.accessToken}`);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(qa.usuario.id);
  });

  it('refresh entrega un par nuevo de tokens', async () => {
    const res = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: qa.refreshToken });
    expect(res.status).toBe(200);
    expect(res.body.accessToken).toEqual(expect.any(String));
    const me = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${res.body.accessToken}`);
    expect(me.status).toBe(200);
  });

  it('un access token no sirve como refresh token', async () => {
    const res = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: qa.accessToken });
    expect(res.status).toBe(401);
  });
});
