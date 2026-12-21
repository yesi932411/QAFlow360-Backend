'use strict';

const { app, request, PASSWORD, uniqueEmail, createUserAndLogin } = require('../helpers');

const nuevo = (overrides = {}) => ({ nombre: 'Ana QA', correo: uniqueEmail('ana'), password: 'clave1234', rol: 'qa', ...overrides });

describe('M01 · Administración de usuarios', () => {
  let admin;
  let qa;
  const auth = (s) => ({ Authorization: `Bearer ${s.accessToken}` });

  let proyecto;

  beforeAll(async () => {
    admin = await createUserAndLogin('admin');
    qa = await createUserAndLogin('qa');
    proyecto = (await request(app).post('/api/v1/proyectos').set(auth(admin)).send({ nombre: 'Cuentas' })).body;
  });

  it('API07 · GET /usuarios sin token responde 401', async () => {
    const res = await request(app).get('/api/v1/usuarios');
    expect(res.status).toBe(401);
  });

  it('API08 · el rol QA no administra usuarios: 403 (RF01)', async () => {
    const list = await request(app).get('/api/v1/usuarios').set(auth(qa));
    const create = await request(app).post('/api/v1/usuarios').set(auth(qa)).send(nuevo());
    expect(list.status).toBe(403);
    expect(create.status).toBe(403);
  });

  it('el admin crea un usuario: 201, sin hash, y ese usuario puede iniciar sesión', async () => {
    const body = nuevo();
    const res = await request(app).post('/api/v1/usuarios').set(auth(admin)).send(body);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ correo: body.correo, rol: 'qa', activo: true });
    expect(res.body.passwordHash).toBeUndefined();

    const login = await request(app).post('/api/v1/auth/login').send({ correo: body.correo, password: body.password });
    expect(login.status).toBe(200);
  });

  it('correo duplicado responde 409', async () => {
    const body = nuevo();
    await request(app).post('/api/v1/usuarios').set(auth(admin)).send(body);
    const res = await request(app).post('/api/v1/usuarios').set(auth(admin)).send({ ...body, correo: body.correo.toUpperCase() });
    expect(res.status).toBe(409);
  });

  it('datos inválidos responden 400 (contraseña sin número, rol inexistente)', async () => {
    const res = await request(app).post('/api/v1/usuarios').set(auth(admin)).send(nuevo({ password: 'sinnumeros', rol: 'jefe' }));
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d) => d.campo).sort()).toEqual(['password', 'rol']);
  });

  it('PATCH desactiva la cuenta: ya no inicia sesión y su refresh token deja de servir', async () => {
    const victima = await createUserAndLogin('qa');
    const res = await request(app).patch(`/api/v1/usuarios/${victima.usuario.id}`).set(auth(admin)).send({ activo: false });
    expect(res.status).toBe(200);
    expect(res.body.activo).toBe(false);

    const login = await request(app).post('/api/v1/auth/login').send({ correo: victima.usuario.correo, password: PASSWORD });
    const refresh = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: victima.refreshToken });
    expect(login.status).toBe(401);
    expect(refresh.status).toBe(401);
  });

  it('PATCH cambia la contraseña e invalida el refresh token anterior', async () => {
    const u = await createUserAndLogin('qa');
    await request(app).patch(`/api/v1/usuarios/${u.usuario.id}`).set(auth(admin)).send({ password: 'nueva12345' }).expect(200);
    const refresh = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: u.refreshToken });
    const login = await request(app).post('/api/v1/auth/login').send({ correo: u.usuario.correo, password: 'nueva12345' });
    expect(refresh.status).toBe(401);
    expect(login.status).toBe(200);
  });

  it('solo hay un admin de plataforma: no se crean admins ni se cambia el rol global (400)', async () => {
    const crear = await request(app).post('/api/v1/usuarios').set(auth(admin)).send(nuevo({ rol: 'admin' }));
    expect(crear.status).toBe(400);
    const cambiar = await request(app).patch(`/api/v1/usuarios/${qa.usuario.id}`).set(auth(admin)).send({ rol: 'admin' });
    expect(cambiar.status).toBe(400);
  });

  it('un administrador de proyecto se crea con su proyecto (rol global qa)', async () => {
    const sin = await request(app).post('/api/v1/usuarios').set(auth(admin)).send(nuevo({ rol: 'admin_proyecto' }));
    expect(sin.status).toBe(400);
    expect(sin.body.error.details[0].campo).toBe('proyectoId');

    const body = nuevo({ rol: 'admin_proyecto', proyectoId: proyecto.id });
    const res = await request(app).post('/api/v1/usuarios').set(auth(admin)).send(body);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ rol: 'qa', proyectos: [{ id: proyecto.id, slug: proyecto.slug, rol: 'admin_proyecto' }] });

    const login = (await request(app).post('/api/v1/auth/login').send({ correo: body.correo, password: body.password })).body;
    const mios = await request(app).get('/api/v1/proyectos').set(auth(login));
    expect(mios.body).toEqual([expect.objectContaining({ id: proyecto.id, miRol: 'admin_proyecto' })]);
  });

  it('una cuenta QA puede crearse sin proyecto', async () => {
    const res = await request(app).post('/api/v1/usuarios').set(auth(admin)).send(nuevo());
    expect(res.status).toBe(201);
    expect(res.body.proyectos).toEqual([]);
  });

  it('el listado trae los proyectos de cada cuenta', async () => {
    const res = await request(app).get('/api/v1/usuarios?limit=100').set(auth(admin));
    expect(res.body.items.every((u) => Array.isArray(u.proyectos))).toBe(true);
  });

  it('el admin de plataforma no se puede desactivar: 409', async () => {
    const res = await request(app).patch(`/api/v1/usuarios/${admin.usuario.id}`).set(auth(admin)).send({ activo: false });
    expect(res.status).toBe(409);
  });

  it('API06 · PATCH a un usuario inexistente responde 404', async () => {
    const res = await request(app).patch('/api/v1/usuarios/no-existe').set(auth(admin)).send({ nombre: 'Nadie' });
    expect(res.status).toBe(404);
  });

  it('GET /usuarios pagina con cursor', async () => {
    await request(app).post('/api/v1/usuarios').set(auth(admin)).send(nuevo());
    const page1 = await request(app).get('/api/v1/usuarios?limit=1').set(auth(admin));
    expect(page1.status).toBe(200);
    expect(page1.body.items).toHaveLength(1);
    expect(page1.body.nextCursor).toEqual(expect.any(String));
    const page2 = await request(app).get(`/api/v1/usuarios?limit=1&cursor=${page1.body.nextCursor}`).set(auth(admin));
    expect(page2.status).toBe(200);
    expect(page2.body.items[0].id).not.toBe(page1.body.items[0].id);
  });

  it('GET /usuarios?q= busca por nombre o correo en toda la tabla, no solo en la primera página', async () => {
    const marca = `zeta${Date.now()}`;
    const buscada = (await request(app).post('/api/v1/usuarios').set(auth(admin)).send(nuevo({ nombre: `Persona ${marca}` }))).body;
    const porNombre = await request(app).get(`/api/v1/usuarios?limit=1&q=${marca.toUpperCase()}`).set(auth(admin));
    expect(porNombre.status).toBe(200);
    expect(porNombre.body.items.map((u) => u.id)).toEqual([buscada.id]);
    expect(porNombre.body.nextCursor).toBeNull();
    expect(porNombre.body.items[0]).toHaveProperty('proyectos');
    const porCorreo = await request(app).get(`/api/v1/usuarios?q=${encodeURIComponent(buscada.correo)}`).set(auth(admin));
    expect(porCorreo.body.items.map((u) => u.id)).toEqual([buscada.id]);
    const nada = await request(app).get('/api/v1/usuarios?q=no-existe-nadie-asi').set(auth(admin));
    expect(nada.body.items).toEqual([]);
  });
});
