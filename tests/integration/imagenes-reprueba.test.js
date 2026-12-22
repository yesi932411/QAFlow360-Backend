'use strict';

// Imágenes en S3 (evidencias y defectos), reprueba desde el defecto y estado
// "pendiente de reprueba" del caso.
const { app, request, createUserAndLogin } = require('../helpers');

const auth = (s) => ({ Authorization: `Bearer ${s.accessToken}` });
const api = (path) => `/api/v1${path}`;
const t = (p, path = '') => api(`/t/${p.slug}${path}`);
// PNG de 1×1 px.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

describe('Imágenes, reprueba y pendiente de reprueba', () => {
  let admin; let lider; let ajeno; let p1; let p2; let version; let caso;

  const subir = (p, s, buffer = PNG, nombre = 'captura.png') => request(app)
    .post(t(p, '/imagenes')).set(auth(s)).attach('imagen', buffer, nombre);
  const ejecutar = (resultado, extra = {}) => request(app).post(t(p1, '/ejecuciones')).set(auth(lider))
    .send({ casoPruebaId: caso.id, versionId: version.id, resultado, ...extra });
  const defectoDe = async (ejecucion, extra = {}) => (await request(app).post(t(p1, '/defectos')).set(auth(lider))
    .send({ ejecucionId: ejecucion.id, titulo: 'Falla al guardar', severidad: 'alta', prioridad: 'alta', ...extra })).body;
  const estado = (d, e) => request(app).patch(t(p1, `/defectos/${d.id}`)).set(auth(lider)).send({ estado: e });
  const casoActual = async () => (await request(app).get(t(p1, '/casos')).set(auth(lider))).body.find((c) => c.id === caso.id);

  beforeAll(async () => {
    admin = await createUserAndLogin('admin');
    lider = await createUserAndLogin('qa');
    ajeno = await createUserAndLogin('qa');
    p1 = (await request(app).post(api('/proyectos')).set(auth(admin)).send({ nombre: 'Imágenes uno', responsableId: lider.usuario.id })).body;
    p2 = (await request(app).post(api('/proyectos')).set(auth(admin)).send({ nombre: 'Imágenes dos', responsableId: ajeno.usuario.id })).body;
    version = (await request(app).post(t(p1, '/versiones')).set(auth(lider)).send({ nombre: 'v1', estado: 'en_pruebas' })).body;
    const hu = (await request(app).post(t(p1, '/requerimientos')).set(auth(lider))
      .send({ titulo: 'Guardar formulario', historia: 'Como usuario quiero guardar', criterios: ['Se guarda'] })).body;
    caso = (await request(app).post(t(p1, '/casos')).set(auth(lider))
      .send({ requerimientoId: hu.id, titulo: 'Guardar con datos válidos', pasos: [{ accion: 'Guardar' }], resultadoEsperado: 'Queda guardado' })).body;
  });

  describe('imágenes en S3', () => {
    it('sube una imagen y la sirve con su tipo solo a quien tiene acceso al proyecto', async () => {
      const res = await subir(p1, lider);
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ tipo: 'image/png', tamano: PNG.length, nombre: 'captura.png' });
      expect(res.body.clave).toBeUndefined();

      const ver = await request(app).get(t(p1, `/imagenes/${res.body.id}`)).set(auth(lider)).buffer(true);
      expect(ver.status).toBe(200);
      expect(ver.headers['content-type']).toBe('image/png');
      expect(Buffer.compare(ver.body, PNG)).toBe(0);

      // Otro proyecto: la imagen no existe para él.
      expect((await request(app).get(t(p2, `/imagenes/${res.body.id}`)).set(auth(ajeno))).status).toBe(404);
      // Quien no es miembro del proyecto no entra al tenant (403).
      expect((await request(app).get(t(p1, `/imagenes/${res.body.id}`)).set(auth(ajeno))).status).toBe(403);
    });

    it('rechaza archivos que no son imágenes aunque digan .png, y la carga vacía', async () => {
      const falsa = await subir(p1, lider, Buffer.from('no soy una imagen'), 'falsa.png');
      expect(falsa.status).toBe(400);
      expect(falsa.body.error.details[0]).toMatchObject({ campo: 'imagen', mensaje: expect.stringMatching(/PNG, JPG, GIF o WEBP/) });
      const vacia = await request(app).post(t(p1, '/imagenes')).set(auth(lider)).field('otro', 'x');
      expect(vacia.status).toBe(400);
      expect(vacia.body.error.details[0].mensaje).toBe('La imagen es obligatoria');
    });

    it('la ejecución guarda las imágenes pegadas como evidencias; borrar la evidencia borra la imagen', async () => {
      const img = (await subir(p1, lider)).body;
      const ej = await ejecutar('fallido', { evidencia: 'Error 500 al guardar', imagenes: [img.id] });
      expect(ej.status).toBe(201);
      const detalle = (await request(app).get(t(p1, `/ejecuciones/${ej.body.id}`)).set(auth(lider))).body;
      expect(detalle.evidencias.map((e) => e.tipo).sort()).toEqual(['imagen', 'texto']);
      const evImg = detalle.evidencias.find((e) => e.tipo === 'imagen');
      expect(evImg.contenido).toBe(img.id);

      // Agregar otra imagen después, como evidencia suelta.
      const otra = (await subir(p1, lider)).body;
      const ev = await request(app).post(t(p1, '/evidencias')).set(auth(lider)).send({ ejecucionId: ej.body.id, tipo: 'imagen', contenido: otra.id });
      expect(ev.status).toBe(201);
      expect((await request(app).delete(t(p1, `/evidencias/${ev.body.id}`)).set(auth(lider))).status).toBe(204);
      expect((await request(app).get(t(p1, `/imagenes/${otra.id}`)).set(auth(lider))).status).toBe(404);
    });

    it('el defecto guarda sus imágenes; una imagen de otro proyecto o un id inválido se rechaza', async () => {
      const ej = (await ejecutar('fallido')).body;
      const img = (await subir(p1, lider)).body;
      const d = await defectoDe(ej, { imagenes: [img.id] });
      expect((await request(app).get(t(p1, `/defectos/${d.id}`)).set(auth(lider))).body.imagenes).toEqual([img.id]);

      const deOtro = (await subir(p2, ajeno)).body;
      const res = await request(app).post(t(p1, '/defectos')).set(auth(lider))
        .send({ ejecucionId: ej.id, titulo: 'Con imagen ajena', severidad: 'baja', prioridad: 'baja', imagenes: [deOtro.id] });
      expect(res.status).toBe(400);
      expect(res.body.error.details).toEqual([{ campo: 'imagenes', mensaje: 'Alguna imagen no existe en este proyecto' }]);
      const malo = await request(app).post(t(p1, '/defectos')).set(auth(lider))
        .send({ ejecucionId: ej.id, titulo: 'Id inválido', severidad: 'baja', prioridad: 'baja', imagenes: ['../../etc'] });
      expect(malo.status).toBe(400);
      await request(app).delete(t(p1, `/defectos/${d.id}`)).set(auth(lider));
      const resto = (await request(app).get(t(p1, '/defectos')).set(auth(lider))).body;
      await Promise.all(resto.map((x) => request(app).delete(t(p1, `/defectos/${x.id}`)).set(auth(lider))));
    });
  });

  describe('reprueba desde el defecto y pendiente de reprueba', () => {
    let defecto;

    beforeAll(async () => {
      const ej = (await ejecutar('fallido', { observaciones: 'No guarda' })).body;
      defecto = await defectoDe(ej);
    });

    it('con el defecto abierto el caso sigue fallido y la reprueba no se permite (409)', async () => {
      expect(await casoActual()).toMatchObject({ pendienteReprueba: false, ultimaEjecucion: expect.objectContaining({ resultado: 'fallido' }) });
      const res = await request(app).post(t(p1, `/defectos/${defecto.id}/reprueba`)).set(auth(lider)).send({ resultado: 'aprobado' });
      expect(res.status).toBe(409);
      expect(res.body.error.message).toMatch(/defecto resuelto/);
    });

    it('al marcarlo resuelto el caso queda pendiente de reprueba (la ejecución fallida no cambia)', async () => {
      expect((await estado(defecto, 'resuelto')).status).toBe(200);
      const c = await casoActual();
      expect(c.pendienteReprueba).toBe(true);
      expect(c.ultimaEjecucion.resultado).toBe('fallido');
      expect((await request(app).get(t(p1, `/casos/${caso.id}`)).set(auth(lider))).body.pendienteReprueba).toBe(true);
    });

    it('reprueba fallida: registra la ejecución, reabre el defecto y el caso deja de estar pendiente', async () => {
      const res = await request(app).post(t(p1, `/defectos/${defecto.id}/reprueba`)).set(auth(lider))
        .send({ resultado: 'fallido', observaciones: 'Sigue fallando' });
      expect(res.status).toBe(201);
      expect(res.body.ejecucion).toMatchObject({ resultado: 'fallido', casoPruebaId: caso.id, versionId: version.id });
      expect(res.body.defecto.estado).toBe('abierto');
      expect(res.body.defecto.historial.at(-1).comentario).toBe(`Reabierto: la reprueba ${res.body.ejecucion.codigo} falló`);
      expect((await casoActual()).pendienteReprueba).toBe(false);
    });

    it('reprueba aprobada con imagen: cierra el defecto y el caso queda aprobado', async () => {
      await estado(defecto, 'resuelto');
      const img = (await subir(p1, lider)).body;
      const res = await request(app).post(t(p1, `/defectos/${defecto.id}/reprueba`)).set(auth(lider))
        .send({ resultado: 'aprobado', evidencia: 'Guarda bien', imagenes: [img.id] });
      expect(res.status).toBe(201);
      expect(res.body.ejecucion.defectosCerrados).toEqual([{ id: defecto.id, codigo: defecto.codigo }]);
      expect(res.body.defecto.estado).toBe('cerrado');
      expect(res.body.defecto.historial.at(-1).comentario).toMatch(/fue aprobada/);
      const detalle = (await request(app).get(t(p1, `/ejecuciones/${res.body.ejecucion.id}`)).set(auth(lider))).body;
      expect(detalle.evidencias.map((e) => e.tipo).sort()).toEqual(['imagen', 'texto']);
      expect(await casoActual()).toMatchObject({ pendienteReprueba: false, ultimaEjecucion: expect.objectContaining({ resultado: 'aprobado' }) });
    });

    it('valida el resultado de la reprueba y exige permiso de registrar ejecuciones', async () => {
      const malo = await request(app).post(t(p1, `/defectos/${defecto.id}/reprueba`)).set(auth(lider)).send({ resultado: 'bloqueado' });
      expect(malo.status).toBe(400);
      expect(malo.body.error.details[0].campo).toBe('resultado');
      expect((await request(app).post(t(p1, `/defectos/${defecto.id}/reprueba`)).set(auth(ajeno)).send({ resultado: 'aprobado' })).status).toBe(403);
    });
  });
});
