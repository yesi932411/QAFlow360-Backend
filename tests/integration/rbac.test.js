'use strict';

// RBAC por proyecto (ADR-006): catálogo sincronizado desde los endpoints, roles del sistema,
// globales y de proyecto, y tope contra la escalada de privilegios.
const { app, request, uniqueEmail, createUserAndLogin } = require('../helpers');
const repos = require('../../src/repositories');
const permisos = require('../../src/services/permisos.service');
const { QA_POR_DEFECTO } = require('../../src/utils/permisos');

const auth = (s) => ({ Authorization: `Bearer ${s.accessToken}` });
const api = (path) => `/api/v1${path}`;
const t = (p, path = '') => api(`/t/${p.slug}${path}`);

describe('RBAC · roles y permisos por proyecto', () => {
  let admin; let lider; let otroLider; let p1; let p2; let version;

  // Una cuenta nueva con un rol en p1.
  async function miembro(rol) {
    const s = await createUserAndLogin('qa');
    const res = await request(app).post(t(p1, '/miembros')).set(auth(lider)).send({ correo: s.usuario.correo, rol });
    expect(res.status).toBe(201);
    return s;
  }

  beforeAll(async () => {
    admin = await createUserAndLogin('admin');
    lider = await createUserAndLogin('qa');
    otroLider = await createUserAndLogin('qa');
    p1 = (await request(app).post(api('/proyectos')).set(auth(admin)).send({ nombre: 'RBAC uno', responsableId: lider.usuario.id })).body;
    p2 = (await request(app).post(api('/proyectos')).set(auth(admin)).send({ nombre: 'RBAC dos', responsableId: otroLider.usuario.id })).body;
    version = (await request(app).post(t(p1, '/versiones')).set(auth(lider)).send({ nombre: 'v1.0', estado: 'en_pruebas' })).body;
  });

  describe('sincronización de permisos desde los endpoints', () => {
    it('cada endpoint del tenant declara su permiso y el catálogo los agrupa por módulo', async () => {
      const { permisos: lista, sinDeclarar } = permisos.descubrir(app);
      expect(sinDeclarar).toEqual([]);
      const crear = lista.find((p) => p.clave === 'versiones:crear');
      expect(crear).toMatchObject({ modulo: 'versiones', descripcion: 'Crear versiones' });
      expect(crear.endpoints).toEqual(['POST /api/v1/t/:slug/versiones']);
      // Los permisos por defecto del QA existen todos en el catálogo.
      expect(lista.map((p) => p.clave)).toEqual(expect.arrayContaining(QA_POR_DEFECTO));

      const res = await request(app).get(api('/permisos')).set(auth(lider));
      expect(res.status).toBe(200);
      expect(res.body.find((m) => m.modulo === 'defectos').permisos.map((p) => p.clave)).toContain('defectos:cambiar_estado');
    });

    it('un permiso que ya no declara ningún endpoint se borra de la tabla y de los roles', async () => {
      await repos.permisos.put({ clave: 'fantasma:ver', modulo: 'fantasma', accion: 'ver', descripcion: 'Viejo', endpoints: [], orden: 99 });
      const rol = (await request(app).post(api('/roles')).set(auth(admin)).send({ nombre: `Con fantasma ${Date.now()}`, permisos: ['casos:ver'] })).body;
      await repos.roles.update(rol.id, { permisos: ['casos:ver', 'fantasma:ver'] });

      const resumen = await permisos.sincronizar({ app });
      expect(resumen.eliminados).toEqual(['fantasma:ver']);
      expect(resumen.nuevos).toEqual([]);
      expect(await repos.permisos.get('fantasma:ver')).toBeNull();
      expect((await repos.roles.get(rol.id)).permisos).toEqual(['casos:ver']);
      expect((await request(app).delete(api(`/roles/${rol.id}`)).set(auth(admin))).status).toBe(204);
    });

    it('volver a sincronizar sin cambios en las rutas no cambia nada', async () => {
      const resumen = await permisos.sincronizar({ app });
      expect(resumen).toMatchObject({ nuevos: [], actualizados: [], eliminados: [] });
    });
  });

  describe('roles del sistema y globales (admin de plataforma)', () => {
    it('lista admin del proyecto (todos los permisos, fijo) y QA (sus permisos por defecto)', async () => {
      const res = await request(app).get(api('/roles')).set(auth(admin));
      expect(res.status).toBe(200);
      const [adminP, qa] = res.body;
      expect(adminP).toMatchObject({ id: 'admin_proyecto', sistema: true, editable: false });
      expect(adminP.permisos).toEqual(await permisos.claves());
      expect(qa).toMatchObject({ id: 'qa', sistema: true, editable: true });
      expect(qa.permisos.sort()).toEqual([...QA_POR_DEFECTO].sort());
      expect((await request(app).get(api('/roles')).set(auth(lider))).status).toBe(403);
    });

    it('el rol admin del proyecto no se modifica ni se elimina; QA no se elimina', async () => {
      expect((await request(app).patch(api('/roles/admin_proyecto')).set(auth(admin)).send({ permisos: [] })).status).toBe(403);
      expect((await request(app).delete(api('/roles/admin_proyecto')).set(auth(admin))).status).toBe(403);
      expect((await request(app).delete(api('/roles/qa')).set(auth(admin))).status).toBe(403);
    });

    it('al editar los permisos de QA, cambia lo que puede hacer un QA (crear versiones)', async () => {
      const qa = await miembro('qa');
      expect((await request(app).post(t(p1, '/versiones')).set(auth(qa)).send({ nombre: 'v-qa' })).status).toBe(403);
      const editado = await request(app).patch(api('/roles/qa')).set(auth(admin)).send({ permisos: [...QA_POR_DEFECTO, 'versiones:crear'] });
      expect(editado.status).toBe(200);
      expect(editado.body.permisos).toContain('versiones:crear');
      expect((await request(app).post(t(p1, '/versiones')).set(auth(qa)).send({ nombre: 'v-qa' })).status).toBe(201);
      // Se restaura para las demás pruebas.
      await request(app).patch(api('/roles/qa')).set(auth(admin)).send({ permisos: QA_POR_DEFECTO });
      const proyectos = (await request(app).get(api('/proyectos')).set(auth(qa))).body;
      expect(proyectos.find((p) => p.id === p1.id).misPermisos).not.toContain('versiones:crear');
    });

    it('un permiso desconocido o un nombre repetido se rechazan', async () => {
      expect((await request(app).post(api('/roles')).set(auth(admin)).send({ nombre: 'Raro', permisos: ['casos:volar'] })).status).toBe(400);
      expect((await request(app).post(api('/roles')).set(auth(admin)).send({ nombre: 'Admin del proyecto', permisos: [] })).status).toBe(409);
    });

    it('un rol global nuevo da solo sus permisos en cualquier proyecto y no se borra en uso', async () => {
      const dev = (await request(app).post(api('/roles')).set(auth(admin)).send({
        nombre: `Desarrollador ${Date.now()}`, descripcion: 'Corrige defectos', permisos: ['casos:ver', 'defectos:ver', 'defectos:cambiar_estado', 'defectos:comentar'],
      })).body;
      expect(dev).toMatchObject({ ambito: 'global', miembros: 0 });
      const persona = await miembro(dev.id);

      const hu = (await request(app).post(t(p1, '/requerimientos')).set(auth(lider)).send({ titulo: 'Historia RBAC', versionId: version.id })).body;
      const caso = (await request(app).post(t(p1, '/casos')).set(auth(lider)).send({ requerimientoId: hu.id, titulo: 'Caso RBAC', pasos: [{ accion: 'Abrir' }], resultadoEsperado: 'Ok' })).body;
      const ej = (await request(app).post(t(p1, '/ejecuciones')).set(auth(lider)).send({ casoPruebaId: caso.id, versionId: version.id, resultado: 'fallido' })).body;
      const def = (await request(app).post(t(p1, '/defectos')).set(auth(lider)).send({ ejecucionId: ej.id, titulo: 'Falla RBAC', severidad: 'media', prioridad: 'media' })).body;

      // Puede: ver casos y defectos, cambiar el estado y comentar.
      expect((await request(app).get(t(p1, '/casos')).set(auth(persona))).status).toBe(200);
      expect((await request(app).patch(t(p1, `/defectos/${def.id}`)).set(auth(persona)).send({ estado: 'en_progreso', comentario: 'Lo tomo' })).status).toBe(200);
      expect((await request(app).patch(t(p1, `/defectos/${def.id}`)).set(auth(persona)).send({ comentario: 'Avance' })).status).toBe(200);
      // No puede: cambiar la severidad, crear historias, ver Excel ni el tablero.
      expect((await request(app).patch(t(p1, `/defectos/${def.id}`)).set(auth(persona)).send({ severidad: 'baja' })).status).toBe(403);
      expect((await request(app).post(t(p1, '/requerimientos')).set(auth(persona)).send({ titulo: 'No debería' })).status).toBe(403);
      expect((await request(app).get(t(p1, '/validaciones')).set(auth(persona))).status).toBe(403);
      expect((await request(app).get(t(p1, '/resumen')).set(auth(persona))).status).toBe(403);
      // El proyecto le informa su rol y permisos (el front arma el menú con ellos).
      const yo = (await request(app).get(t(p1)).set(auth(persona))).body;
      expect(yo).toMatchObject({ miRol: dev.id, miRolNombre: dev.nombre });
      expect(yo.misPermisos.sort()).toEqual([...dev.permisos].sort());

      expect((await request(app).delete(api(`/roles/${dev.id}`)).set(auth(admin))).status).toBe(409);
      expect((await request(app).get(api('/roles')).set(auth(admin))).body.find((r) => r.id === dev.id).miembros).toBe(1);
    });
  });

  describe('roles de un proyecto y tope', () => {
    it('el admin del proyecto crea un rol propio que solo existe en su proyecto', async () => {
      const res = await request(app).post(t(p1, '/roles')).set(auth(lider)).send({ nombre: 'Observador', permisos: ['trazabilidad:ver'] });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ ambito: 'proyecto', proyectoId: p1.id });
      const enP1 = (await request(app).get(t(p1, '/roles')).set(auth(lider))).body;
      expect(enP1.find((r) => r.id === res.body.id)).toMatchObject({ editable: true, asignable: true });
      const enP2 = (await request(app).get(t(p2, '/roles')).set(auth(otroLider))).body;
      expect(enP2.find((r) => r.id === res.body.id)).toBeUndefined();
      // No se asigna en otro proyecto ni se edita desde él.
      expect((await request(app).post(t(p2, '/miembros')).set(auth(otroLider)).send({ correo: lider.usuario.correo, rol: res.body.id })).status).toBe(400);
      expect((await request(app).patch(t(p2, `/roles/${res.body.id}`)).set(auth(otroLider)).send({ nombre: 'Robado' })).status).toBe(404);
      // Los roles del sistema y los globales no se editan desde el proyecto.
      expect((await request(app).patch(t(p1, '/roles/qa')).set(auth(lider)).send({ permisos: [] })).status).toBe(403);
      expect((await request(app).delete(t(p1, `/roles/${res.body.id}`)).set(auth(lider))).status).toBe(204);
    });

    it('quien gestiona miembros y roles por delegación no da más permisos de los que tiene', async () => {
      const coordinador = (await request(app).post(t(p1, '/roles')).set(auth(lider)).send({
        nombre: 'Coordinador', permisos: ['miembros:gestionar', 'roles:gestionar', 'casos:ver', 'defectos:ver'],
      })).body;
      const coord = await miembro(coordinador.id);

      // Dentro del tope: crea un rol y lo asigna.
      const lector = await request(app).post(t(p1, '/roles')).set(auth(coord)).send({ nombre: 'Lector de defectos', permisos: ['defectos:ver'] });
      expect(lector.status).toBe(201);
      const nuevo = await request(app).post(t(p1, '/miembros')).set(auth(coord))
        .send({ correo: uniqueEmail('lector'), rol: lector.body.id, nombre: 'Lector', password: 'clave1234' });
      expect(nuevo.status).toBe(201);

      // Fuera del tope: 403.
      expect((await request(app).post(t(p1, '/roles')).set(auth(coord)).send({ nombre: 'Borrador', permisos: ['defectos:eliminar'] })).status).toBe(403);
      expect((await request(app).post(t(p1, '/miembros')).set(auth(coord)).send({ correo: uniqueEmail('x'), rol: 'qa', nombre: 'Persona X', password: 'clave1234' })).status).toBe(403);
      expect((await request(app).post(t(p1, '/miembros')).set(auth(coord)).send({ correo: uniqueEmail('y'), rol: 'admin_proyecto', nombre: 'Persona Y', password: 'clave1234' })).status).toBe(403);
      // No toca a quien tiene más permisos que él (el líder) ni amplía su propio rol.
      expect((await request(app).patch(t(p1, `/miembros/${lider.usuario.id}`)).set(auth(coord)).send({ rol: lector.body.id })).status).toBe(403);
      expect((await request(app).delete(t(p1, `/miembros/${lider.usuario.id}`)).set(auth(coord))).status).toBe(403);
      expect((await request(app).patch(t(p1, `/roles/${coordinador.id}`)).set(auth(coord)).send({ permisos: [...coordinador.permisos, 'casos:eliminar'] })).status).toBe(403);
      // Sí cambia a quien está dentro de su tope.
      expect((await request(app).patch(t(p1, `/miembros/${nuevo.body.id}`)).set(auth(coord)).send({ rol: coordinador.id })).status).toBe(200);
    });

    it('sin miembros:gestionar ni roles:gestionar no se ven ni se tocan los roles', async () => {
      const qa = await miembro('qa');
      expect((await request(app).get(t(p1, '/roles')).set(auth(qa))).status).toBe(403);
      expect((await request(app).post(t(p1, '/roles')).set(auth(qa)).send({ nombre: 'Mío', permisos: [] })).status).toBe(403);
    });

    it('el admin de plataforma crea cuentas con un rol global y no con uno de proyecto', async () => {
      const propio = (await request(app).post(t(p1, '/roles')).set(auth(lider)).send({ nombre: 'Solo de p1', permisos: [] })).body;
      const conPropio = await request(app).post(api('/usuarios')).set(auth(admin))
        .send({ nombre: 'Cuenta', correo: uniqueEmail('c'), password: 'clave1234', rol: propio.id, proyectoId: p1.id });
      expect(conPropio.status).toBe(400);
      const conQa = await request(app).post(api('/usuarios')).set(auth(admin))
        .send({ nombre: 'Cuenta', correo: uniqueEmail('c'), password: 'clave1234', rol: 'qa', proyectoId: p1.id });
      expect(conQa.status).toBe(201);
      expect(conQa.body.proyectos[0]).toMatchObject({ rol: 'qa', rolNombre: 'QA' });
    });
  });
});
