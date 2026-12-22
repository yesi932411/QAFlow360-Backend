'use strict';

const { app, request, uniqueEmail, createUserAndLogin } = require('../helpers');

const auth = (s) => ({ Authorization: `Bearer ${s.accessToken}` });
const api = (path) => `/api/v1${path}`;
// Rutas del tenant: /api/v1/t/{slug}/...
const t = (p, path = '') => api(`/t/${p.slug}${path}`);

describe('M02–M06 · flujo completo con aislamiento por proyecto', () => {
  let admin; let adminP1; let qaP1; let ajeno; let p1; let p2; let version; let hu; let caso; let ejFallida; let defecto;

  beforeAll(async () => {
    admin = await createUserAndLogin('admin');
    adminP1 = await createUserAndLogin('qa');
    qaP1 = await createUserAndLogin('qa');
    ajeno = await createUserAndLogin('qa');
    p1 = (await request(app).post(api('/proyectos')).set(auth(admin)).send({ nombre: 'Proyecto uno', responsableId: adminP1.usuario.id })).body;
    p2 = (await request(app).post(api('/proyectos')).set(auth(admin)).send({ nombre: 'Proyecto dos', responsableId: ajeno.usuario.id })).body;
  });

  describe('M02 · proyectos y miembros', () => {
    it('solo el admin de plataforma crea proyectos (403 para qa)', async () => {
      const res = await request(app).post(api('/proyectos')).set(auth(qaP1)).send({ nombre: 'No permitido' });
      expect(res.status).toBe(403);
      expect(p1).toMatchObject({ nombre: 'Proyecto uno' });
    });

    it('el admin del proyecto agrega un miembro existente y crea una cuenta nueva', async () => {
      const existente = await request(app).post(t(p1, `/miembros`)).set(auth(adminP1))
        .send({ correo: qaP1.usuario.correo, rol: 'qa' });
      expect(existente.status).toBe(201);
      expect(existente.body.cuentaCreada).toBe(false);

      const correo = uniqueEmail('nuevo');
      const sinDatos = await request(app).post(t(p1, `/miembros`)).set(auth(adminP1)).send({ correo, rol: 'qa' });
      expect(sinDatos.status).toBe(400);
      const nueva = await request(app).post(t(p1, `/miembros`)).set(auth(adminP1))
        .send({ correo, rol: 'qa', nombre: 'Nuevo QA', password: 'clave1234' });
      expect(nueva.status).toBe(201);
      expect(nueva.body).toMatchObject({ cuentaCreada: true, rol: 'qa', rolProyecto: 'qa' });
    });

    it('un qa no administra miembros (403) y el último admin no se puede quitar (409)', async () => {
      const res = await request(app).post(t(p1, `/miembros`)).set(auth(qaP1)).send({ correo: ajeno.usuario.correo, rol: 'qa' });
      expect(res.status).toBe(403);
      const quitar = await request(app).delete(t(p1, `/miembros/${adminP1.usuario.id}`)).set(auth(adminP1));
      expect(quitar.status).toBe(409);
    });

    it('cada usuario lista solo sus proyectos; el admin de plataforma ve todos', async () => {
      const mios = await request(app).get(api('/proyectos')).set(auth(qaP1));
      expect(mios.body.map((p) => p.id)).toEqual([p1.id]);
      const todos = await request(app).get(api('/proyectos')).set(auth(admin));
      expect(todos.body.map((p) => p.id)).toEqual(expect.arrayContaining([p1.id, p2.id]));
    });

    it('aislamiento: un usuario de otro proyecto recibe 403 en recursos de proyecto-1', async () => {
      expect((await request(app).get(t(p1, ``)).set(auth(ajeno))).status).toBe(403);
      expect((await request(app).get(t(p1, `/requerimientos`)).set(auth(ajeno))).status).toBe(403);
      expect((await request(app).get(t(p1, `/defectos`)).set(auth(ajeno))).status).toBe(403);
    });

    it('solo el admin del proyecto crea versiones', async () => {
      const qa = await request(app).post(t(p1, '/versiones')).set(auth(qaP1)).send({ nombre: 'v1' });
      expect(qa.status).toBe(403);
      const res = await request(app).post(t(p1, '/versiones')).set(auth(adminP1)).send({ nombre: 'v1' });
      expect(res.status).toBe(201);
      expect(res.body.estado).toBe('planificada');
      version = res.body;
    });
  });

  describe('M02 · historias de usuario y auditor (RF03)', () => {
    it('crea una HU con código legible y la audita', async () => {
      const res = await request(app).post(t(p1, '/requerimientos')).set(auth(qaP1)).send({
        proyectoId: p1.id, titulo: 'Inicio de sesión', versionId: version.id, prioridad: 'alta',
        historia: 'Como usuario quiero iniciar sesión para ver mis proyectos',
        criterios: ['Dado un usuario activo, cuando inicia sesión, entonces ve el tablero'],
      });
      expect(res.status).toBe(201);
      expect(res.body.codigo).toBe('HU-1');
      expect(res.body.auditoria).toMatchObject({ estado: 'sin_hallazgos', revisada: false });
      hu = res.body;
    });

    it('al editar, null quita la prioridad de una HU y la fecha objetivo de una versión', async () => {
      const h = (await request(app).post(t(p1, '/requerimientos')).set(auth(qaP1)).send({ titulo: 'Con prioridad', prioridad: 'baja' })).body;
      const sinPrio = await request(app).patch(t(p1, `/requerimientos/${h.id}`)).set(auth(qaP1)).send({ prioridad: null });
      expect(sinPrio.status).toBe(200);
      expect(sinPrio.body).not.toHaveProperty('prioridad');
      expect(sinPrio.body.auditoria.hallazgos.map((x) => x.regla)).toContain('AUD08');
      const v = (await request(app).post(t(p1, '/versiones')).set(auth(adminP1)).send({ nombre: 'v-fecha', fechaObjetivo: '2026-12-28' })).body;
      const sinFecha = await request(app).patch(t(p1, `/versiones/${v.id}`)).set(auth(adminP1)).send({ fechaObjetivo: null });
      expect(sinFecha.status).toBe(200);
      expect(sinFecha.body).not.toHaveProperty('fechaObjetivo');
      const vNull = await request(app).post(t(p1, '/versiones')).set(auth(adminP1)).send({ nombre: 'v-null', fechaObjetivo: null });
      expect(vNull.status).toBe(201);
      expect((await request(app).patch(t(p1, `/requerimientos/${h.id}`)).set(auth(qaP1)).send({ prioridad: 'urgente' })).status).toBe(400);
      // Deja el proyecto como estaba: las pruebas siguientes cuentan sus historias y versiones.
      expect((await request(app).delete(t(p1, `/requerimientos/${h.id}`)).set(auth(adminP1))).status).toBe(204);
      for (const id of [v.id, vNull.body.id]) expect((await request(app).delete(t(p1, `/versiones/${id}`)).set(auth(adminP1))).status).toBe(204);
    });

    it('una HU sin criterios ni historia tiene errores del auditor', async () => {
      const res = await request(app).post(t(p1, '/requerimientos')).set(auth(qaP1)).send({ titulo: 'Vacía' });
      expect(res.status).toBe(201);
      expect(res.body.auditoria.estado).toBe('con_errores');
      expect(res.body.auditoria.hallazgos.map((h) => h.regla)).toEqual(expect.arrayContaining(['AUD01', 'AUD02', 'AUD07', 'AUD08']));
    });

    it('revisar marca la auditoría y editar el contenido la reinicia', async () => {
      const rev = await request(app).post(t(p1, `/requerimientos/${hu.id}/revision`)).set(auth(qaP1)).send({ comentario: 'OK' });
      expect(rev.body.auditoria.revisada).toBe(true);
      const edit = await request(app).patch(t(p1, `/requerimientos/${hu.id}`)).set(auth(qaP1)).send({ titulo: 'Inicio de sesión seguro' });
      expect(edit.body.auditoria.revisada).toBe(false);
    });

    it('400 si la versión es de otro proyecto', async () => {
      const v2 = (await request(app).post(t(p2, '/versiones')).set(auth(ajeno)).send({ proyectoId: p2.id, nombre: 'otra' })).body;
      const res = await request(app).post(t(p1, '/requerimientos')).set(auth(qaP1)).send({ titulo: 'Cruce', versionId: v2.id });
      expect(res.status).toBe(400);
    });
  });

  describe('M03 · casos, ejecuciones y evidencias (RF04)', () => {
    it('400 si el caso no tiene pasos o resultado esperado', async () => {
      const res = await request(app).post(t(p1, '/casos')).set(auth(qaP1)).send({ requerimientoId: hu.id, titulo: 'Sin pasos' });
      expect(res.status).toBe(400);
    });

    it('crea un caso asociado a la HU', async () => {
      const res = await request(app).post(t(p1, '/casos')).set(auth(qaP1)).send({
        requerimientoId: hu.id, titulo: 'Login válido', pasos: [{ accion: 'Abrir /login' }, { accion: 'Ingresar' }], resultadoEsperado: 'Ve el tablero',
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ codigo: 'CP-1', proyectoId: p1.id, prioridad: 'media' });
      caso = res.body;
    });

    it('registra una ejecución fallida con evidencia textual', async () => {
      const res = await request(app).post(t(p1, '/ejecuciones')).set(auth(qaP1))
        .send({ casoPruebaId: caso.id, versionId: version.id, resultado: 'fallido', evidencia: 'Error 500 en pantalla' });
      expect(res.status).toBe(201);
      ejFallida = res.body;
      const det = await request(app).get(t(p1, `/ejecuciones/${ejFallida.id}`)).set(auth(qaP1));
      expect(det.body.evidencias).toHaveLength(1);
      const enlace = await request(app).post(t(p1, '/evidencias')).set(auth(qaP1)).send({ ejecucionId: ejFallida.id, tipo: 'enlace', contenido: 'no-es-url' });
      expect(enlace.status).toBe(400);
    });

    it('las ejecuciones no se editan ni se borran', async () => {
      expect((await request(app).delete(t(p1, `/ejecuciones/${ejFallida.id}`)).set(auth(adminP1))).status).toBe(404);
    });
  });

  describe('M04 · defectos (RF05)', () => {
    it('crea un defecto desde la ejecución fallida', async () => {
      const res = await request(app).post(t(p1, '/defectos')).set(auth(qaP1))
        .send({ ejecucionId: ejFallida.id, titulo: 'Login devuelve 500', severidad: 'critica', prioridad: 'alta' });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ codigo: 'DEF-1', estado: 'abierto', casoPruebaId: caso.id, versionId: version.id });
      defecto = res.body;
    });

    it('rechaza transiciones no permitidas con 409', async () => {
      const res = await request(app).patch(t(p1, `/defectos/${defecto.id}`)).set(auth(qaP1)).send({ estado: 'cerrado' });
      expect(res.status).toBe(409);
      expect(res.body.error.details.permitidos).toEqual(expect.arrayContaining(['en_progreso', 'resuelto']));
    });

    it('Quality Gate bloqueado por defecto crítico abierto (RF08)', async () => {
      const res = await request(app).get(t(p1, `/versiones/${version.id}/quality-gate`)).set(auth(qaP1));
      expect(res.status).toBe(200);
      expect(res.body.qualityGate.decision).toBe('bloqueada');
    });

    it('resuelto + reprueba aprobada cierra el defecto automáticamente', async () => {
      const res = await request(app).patch(t(p1, `/defectos/${defecto.id}`)).set(auth(qaP1)).send({ estado: 'resuelto', comentario: 'Corregido' });
      expect(res.body.estado).toBe('resuelto');
      const re = await request(app).post(t(p1, '/ejecuciones')).set(auth(qaP1)).send({ casoPruebaId: caso.id, versionId: version.id, resultado: 'aprobado' });
      expect(re.body.defectosCerrados).toEqual([{ id: defecto.id, codigo: 'DEF-1' }]);
      const d = await request(app).get(t(p1, `/defectos/${defecto.id}`)).set(auth(qaP1));
      expect(d.body.estado).toBe('cerrado');
      expect(d.body.historial.map((h) => h.a)).toEqual(['abierto', 'resuelto', 'cerrado']);
    });

    it('no se registran defectos sobre ejecuciones aprobadas', async () => {
      const ejs = await request(app).get(t(p1, `/ejecuciones?casoPruebaId=${caso.id}`)).set(auth(qaP1));
      const aprobada = ejs.body.find((e) => e.resultado === 'aprobado');
      const res = await request(app).post(t(p1, '/defectos')).set(auth(qaP1)).send({ ejecucionId: aprobada.id, titulo: 'No aplica', severidad: 'baja', prioridad: 'baja' });
      expect(res.status).toBe(400);
    });
  });

  describe('M06 · trazabilidad e indicadores (RF07, RF08)', () => {
    it('la matriz enlaza HU → caso → última ejecución y marca HU sin casos', async () => {
      const res = await request(app).get(t(p1, `/trazabilidad`)).set(auth(qaP1));
      expect(res.status).toBe(200);
      const fila = res.body.filas.find((f) => f.id === hu.id);
      expect(fila.casos[0].ultimaEjecucion.resultado).toBe('aprobado');
      expect(res.body.filas.find((f) => f.id !== hu.id).sinCasos).toBe(true);
    });

    it('con todo aprobado y sin defectos abiertos la versión es candidata', async () => {
      const res = await request(app).get(t(p1, `/versiones/${version.id}/quality-gate`)).set(auth(qaP1));
      expect(res.body.indicadores).toEqual({ cobertura: 100, avance: 100, exito: 100 });
      expect(res.body.qualityGate.decision).toBe('candidata');
    });

    it('el resumen del proyecto entrega totales y tendencia', async () => {
      const res = await request(app).get(t(p1, `/resumen`)).set(auth(qaP1));
      expect(res.body.totales).toMatchObject({ historias: 2, casos: 1, ejecuciones: 2, defectos: 1, defectosAbiertos: 0 });
      expect(res.body.tendencia).toHaveLength(14);
    });
  });

  describe('multi-tenant · rutas /t/{slug} (ADR-004)', () => {
    it('el slug se deriva del nombre, es único y no cambia al renombrar', async () => {
      expect(p1.slug).toMatch(/^proyecto-uno(-\d+)?$/);
      const nombre = `Tenant ${Date.now()} Ñandú`;
      const a = (await request(app).post(api('/proyectos')).set(auth(admin)).send({ nombre })).body;
      const b = (await request(app).post(api('/proyectos')).set(auth(admin)).send({ nombre })).body;
      expect(a.slug).toMatch(/^tenant-\d+-nandu$/);
      expect(b.slug).toBe(`${a.slug}-2`);
      expect((await request(app).patch(t(a)).set(auth(admin)).send({ slug: 'cambiado' })).status).toBe(400);
      const ren = await request(app).patch(t(a)).set(auth(admin)).send({ nombre: 'Otro nombre' });
      expect(ren.status).toBe(200);
      expect(ren.body).toMatchObject({ nombre: 'Otro nombre', slug: a.slug });
      expect((await request(app).delete(t(b)).set(auth(admin))).status).toBe(204);
      expect((await request(app).get(t(b)).set(auth(admin))).status).toBe(404);
    });

    it('404 si el slug no existe o no tiene formato válido; 401 sin sesión', async () => {
      expect((await request(app).get(api('/t/no-existe-xyz/casos')).set(auth(admin))).status).toBe(404);
      expect((await request(app).get(api('/t/Mal_Slug/casos')).set(auth(admin))).status).toBe(404);
      expect((await request(app).get(t(p1, '/casos'))).status).toBe(401);
    });

    it('un recurso de otro proyecto responde 404 bajo un tenant ajeno', async () => {
      // ajeno es admin de p2: con todos los permisos allí, los recursos de p1 no existen para él.
      expect((await request(app).get(t(p2, `/casos/${caso.id}`)).set(auth(ajeno))).status).toBe(404);
      expect((await request(app).patch(t(p2, `/defectos/${defecto.id}`)).set(auth(ajeno)).send({ comentario: 'x' })).status).toBe(404);
      expect((await request(app).get(t(p2, `/casos?requerimientoId=${hu.id}`)).set(auth(ajeno))).status).toBe(404);
      // El admin de plataforma no entra a los módulos de calidad: 403 en la ruta, exista o no el recurso.
      expect((await request(app).get(t(p2, `/casos/${caso.id}`)).set(auth(admin))).status).toBe(403);
      expect((await request(app).get(t(p2, '/casos/no-existe')).set(auth(admin))).status).toBe(403);
      expect((await request(app).get(t(p1, `/casos/${caso.id}`)).set(auth(qaP1))).status).toBe(200);
    });

    it('un proyectoId en el cuerpo no saca la escritura del tenant de la URL', async () => {
      const res = await request(app).post(t(p1, '/requerimientos')).set(auth(qaP1)).send({ proyectoId: p2.id, titulo: 'Intento de cruce' });
      expect(res.status).toBe(201);
      expect(res.body.proyectoId).toBe(p1.id);
      await request(app).delete(t(p1, `/requerimientos/${res.body.id}`)).set(auth(adminP1));
    });

    it('las rutas sin tenant ya no existen', async () => {
      expect((await request(app).get(api('/casos')).set(auth(admin))).status).toBe(404);
      expect((await request(app).get(api(`/proyectos/${p1.id}`)).set(auth(admin))).status).toBe(404);
    });
  });

  describe('admin de plataforma: gobierna los proyectos, no participa en ellos', () => {
    it('no entra a los módulos de calidad (403)', async () => {
      expect((await request(app).get(t(p1, '/casos')).set(auth(admin))).status).toBe(403);
      expect((await request(app).get(t(p1, '/requerimientos')).set(auth(admin))).status).toBe(403);
      expect((await request(app).get(t(p1, '/resumen')).set(auth(admin))).status).toBe(403);
      expect((await request(app).get(t(p1, '/trazabilidad')).set(auth(admin))).status).toBe(403);
      expect((await request(app).post(t(p1, '/versiones')).set(auth(admin)).send({ nombre: 'v9' })).status).toBe(403);
      const res = await request(app).post(t(p1, '/requerimientos')).set(auth(admin)).send({ titulo: 'No permitido' });
      expect(res.status).toBe(403);
      expect(res.body.error.message).toMatch(/administrador de plataforma/);
    });

    it('ve y edita el proyecto y gestiona sus miembros', async () => {
      expect((await request(app).get(t(p1)).set(auth(admin))).body).toMatchObject({ id: p1.id, miRol: 'admin' });
      expect((await request(app).patch(t(p1)).set(auth(admin)).send({ descripcion: 'Editada por la plataforma' })).status).toBe(200);
      expect((await request(app).get(t(p1, '/miembros')).set(auth(admin))).status).toBe(200);
      const nuevo = await request(app).post(t(p1, '/miembros')).set(auth(admin))
        .send({ correo: uniqueEmail('plat'), rol: 'qa', nombre: 'QA de plataforma', password: 'clave1234' });
      expect(nuevo.status).toBe(201);
      expect((await request(app).delete(t(p1, `/miembros/${nuevo.body.id}`)).set(auth(admin))).status).toBe(204);
    });

    it('no puede ser líder ni miembro de un proyecto (400)', async () => {
      const lider = await request(app).post(api('/proyectos')).set(auth(admin)).send({ nombre: 'Con admin líder', responsableId: admin.usuario.id });
      expect(lider.status).toBe(400);
      expect(lider.body.error.details[0].campo).toBe('responsableId');
      const miembro = await request(app).post(t(p1, '/miembros')).set(auth(adminP1)).send({ correo: admin.usuario.correo, rol: 'qa' });
      expect(miembro.status).toBe(400);
      expect(miembro.body.error.details[0].campo).toBe('correo');
    });

    it('el tablero de plataforma entrega cifras agregadas, solo al admin', async () => {
      const res = await request(app).get(api('/plataforma/resumen')).set(auth(admin));
      expect(res.status).toBe(200);
      expect(res.body.totales.proyectos).toBeGreaterThanOrEqual(2);
      expect(res.body.proyectosPorDecision).toEqual(expect.objectContaining({ candidata: expect.any(Number), sin_version: expect.any(Number) }));
      expect(res.body.tendencia).toHaveLength(14);
      expect((await request(app).get(api('/plataforma/resumen')).set(auth(adminP1))).status).toBe(403);
    });
  });

  describe('borrados protegidos (409) y permisos de borrado', () => {
    it('API04/API10 · no se elimina un proyecto, versión, HU o caso con registros asociados', async () => {
      expect((await request(app).delete(t(p1, ``)).set(auth(admin))).status).toBe(409);
      expect((await request(app).delete(t(p1, `/versiones/${version.id}`)).set(auth(adminP1))).status).toBe(409);
      expect((await request(app).delete(t(p1, `/requerimientos/${hu.id}`)).set(auth(adminP1))).status).toBe(409);
      expect((await request(app).delete(t(p1, `/casos/${caso.id}`)).set(auth(adminP1))).status).toBe(409);
    });

    it('un qa no elimina (403); el admin del proyecto sí elimina un caso sin ejecuciones (204)', async () => {
      const nuevo = (await request(app).post(t(p1, '/casos')).set(auth(qaP1)).send({
        requerimientoId: hu.id, titulo: 'Temporal', pasos: [{ accion: 'x' }], resultadoEsperado: 'y',
      })).body;
      expect((await request(app).delete(t(p1, `/casos/${nuevo.id}`)).set(auth(qaP1))).status).toBe(403);
      expect((await request(app).delete(t(p1, `/casos/${nuevo.id}`)).set(auth(adminP1))).status).toBe(204);
      expect((await request(app).get(t(p1, `/casos/${nuevo.id}`)).set(auth(adminP1))).status).toBe(404);
    });
  });
});
