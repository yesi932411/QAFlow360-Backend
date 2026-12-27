'use strict';

// RLS (ADR-009): PostgreSQL aísla los proyectos por su cuenta, aunque la consulta no filtre.
const crypto = require('node:crypto');
const { pool, query, conTenant } = require('../../src/config/db');
const repos = require('../../src/repositories');

const t = new Date().toISOString();
const nuevoProyecto = () => {
  const id = crypto.randomUUID();
  return { id, nombre: `rls-${id.slice(0, 8)}`, slug: `rls-${id}`, contadores: {}, creadoEn: t, actualizadoEn: t };
};
const nuevaVersion = (proyectoId) => ({
  id: crypto.randomUUID(), proyectoId, nombre: 'v1', estado: 'planificada', creadoEn: t, actualizadoEn: t,
});

describe('Row Level Security por proyecto', () => {
  let p1;
  let p2;
  let v2;

  beforeAll(async () => {
    [p1, p2] = [nuevoProyecto(), nuevoProyecto()];
    await repos.proyectos.put(p1);
    await repos.proyectos.put(p2);
    await repos.versiones.put(nuevaVersion(p1.id));
    v2 = await repos.versiones.put(nuevaVersion(p2.id));
  });

  it('dentro de un tenant, una consulta sin filtro solo devuelve filas de ese proyecto', async () => {
    const { rows } = await conTenant(p1.id, () => query('SELECT DISTINCT proyecto_id FROM core.versiones'));
    expect(rows.map((r) => r.proyecto_id)).toEqual([p1.id]);
  });

  it('un registro de otro proyecto no se ve, no se edita y no se borra', async () => {
    await conTenant(p1.id, async () => {
      expect(await repos.versiones.get(v2.id)).toBeNull();
      await expect(repos.versiones.update(v2.id, { nombre: 'cambiado' })).rejects.toMatchObject({ status: 404 });
      await repos.versiones.remove(v2.id);
    });
    expect((await repos.versiones.get(v2.id)).nombre).toBe('v1');
  });

  it('no deja escribir filas de otro proyecto (WITH CHECK)', async () => {
    await expect(conTenant(p1.id, () => repos.versiones.put(nuevaVersion(p2.id))))
      .rejects.toMatchObject({ code: '42501' });
  });

  it('solo ve su propio proyecto en la tabla de proyectos', async () => {
    const { rows } = await conTenant(p1.id, () => query('SELECT id FROM core.proyectos'));
    expect(rows.map((r) => r.id)).toEqual([p1.id]);
  });

  it('sin contexto (ni tenant ni sistema) la base no devuelve filas', async () => {
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM core.versiones');
    expect(rows[0].n).toBe(0);
  });

  it('las peticiones a /t/{slug} llegan a la base con el contexto de su proyecto', async () => {
    const { app, request, createUserAndLogin } = require('../helpers');
    const auth = (s) => ({ Authorization: `Bearer ${s.accessToken}` });
    const admin = await createUserAndLogin('admin');
    const lider = await createUserAndLogin('qa');
    const p = (await request(app).post('/api/v1/proyectos').set(auth(admin)).send({ nombre: 'RLS por HTTP', responsableId: lider.usuario.id })).body;

    const { contexto } = require('../../src/config/db');
    const vistos = [];
    const original = contexto.getStore.bind(contexto);
    const espia = jest.spyOn(contexto, 'getStore').mockImplementation(() => { const s = original(); vistos.push(s); return s; });
    try {
      const res = await request(app).post(`/api/v1/t/${p.slug}/versiones`).set(auth(lider)).send({ nombre: 'v-rls' });
      expect(res.status).toBe(201);
    } finally {
      espia.mockRestore();
    }
    // Primero se resuelve el slug (sistema); el resto de la petición corre dentro del proyecto.
    expect(vistos.some((s) => s?.proyectoId === p.id)).toBe(true);
    expect(vistos.filter((s) => s?.proyectoId).every((s) => s.proyectoId === p.id)).toBe(true);
  });

  it('el usuario de la API no puede saltarse el RLS', async () => {
    const { rows } = await pool.query('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user');
    expect(rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
  });
});
