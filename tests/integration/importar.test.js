'use strict';

const ExcelJS = require('exceljs');
const { app, request, createUserAndLogin } = require('../helpers');
const { pdfDeTexto } = require('../pdf');

const auth = (s) => ({ Authorization: `Bearer ${s.accessToken}` });

async function xlsx(filas) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Datos');
  filas.forEach((f) => ws.addRow(f));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('Importar historias, casos y ejecuciones desde un documento', () => {
  let admin; let lider; let otro; let proyecto; let v1;

  beforeAll(async () => {
    admin = await createUserAndLogin('admin');
    lider = await createUserAndLogin('qa');
    otro = await createUserAndLogin('qa');
    proyecto = (await request(app).post('/api/v1/proyectos').set(auth(admin)).send({ nombre: 'Importar', responsableId: lider.usuario.id })).body;
    const base = `/api/v1/t/${proyecto.slug}`;
    v1 = (await request(app).post(`${base}/versiones`).set(auth(lider)).send({ nombre: 'v1.0' })).body;
    const hu = (await request(app).post(`${base}/requerimientos`).set(auth(lider)).send({ titulo: 'Iniciar sesión' })).body;
    await request(app).post(`${base}/casos`).set(auth(lider)).send({
      requerimientoId: hu.id, titulo: 'Login correcto', pasos: ['Entrar'], resultadoEsperado: 'Ingresa',
    });
  });

  const importar = (tipo, contenido, nombre, sesion = lider) => request(app)
    .post(`/api/v1/t/${proyecto.slug}/importar/${tipo}`).set(auth(sesion))
    .attach('archivo', Buffer.isBuffer(contenido) ? contenido : Buffer.from(contenido, 'utf8'), nombre);

  it('lee varias historias de un Markdown, con versión, criterios, errores y duplicados', async () => {
    const md = [
      '# Historias del sprint 3',
      '',
      '## HU: Registrar defecto desde una ejecución',
      '**Prioridad:** Alta',
      'Versión: v1.0',
      'Historia: Como QA quiero registrar un defecto',
      'para no perder el hallazgo.',
      'Criterios de aceptación:',
      '- Dado un caso fallido, cuando registro el defecto,',
      '  entonces queda ligado a la ejecución',
      '- El defecto nace Abierto',
      '',
      '## HU: Iniciar sesión',
      'Prioridad: urgente',
      'Versión: v9',
      '',
      '## HU: Registrar defecto desde una ejecución',
      'Comentario suelto sin campo',
    ].join('\n');
    const res = await importar('historias', md, 'historias.md');
    expect(res.status).toBe(200);
    expect(res.body.archivo).toEqual({ nombre: 'historias.md', formato: 'texto' });
    const [a, b, c] = res.body.elementos;
    expect(res.body.elementos).toHaveLength(3);
    expect(a).toMatchObject({
      n: 1, linea: 3, errores: [], duplicado: null,
      datos: {
        titulo: 'Registrar defecto desde una ejecución', prioridad: 'alta', versionId: v1.id, version: 'v1.0',
        historia: 'Como QA quiero registrar un defecto\npara no perder el hallazgo.',
        criterios: ['Dado un caso fallido, cuando registro el defecto, entonces queda ligado a la ejecución', 'El defecto nace Abierto'],
      },
    });
    expect(b.duplicado).toBe('HU-1');
    expect(b.errores.map((e) => e.campo).sort()).toEqual(['prioridad', 'version']);
    expect(c.duplicado).toBe('el elemento 1 del archivo');
    expect(res.body.avisos).toEqual([expect.stringContaining('Línea 18')]);
  });

  it('un texto sin marcadores es una sola historia', async () => {
    const res = await importar('historias', 'Título: Exportar reporte\nHistoria: Como líder quiero exportar\nCriterios:\n1. Descarga un PDF\n2) Incluye la fecha', 'hu.txt');
    expect(res.status).toBe(200);
    expect(res.body.elementos).toEqual([expect.objectContaining({
      linea: 1, errores: [],
      datos: { titulo: 'Exportar reporte', historia: 'Como líder quiero exportar', criterios: ['Descarga un PDF', 'Incluye la fecha'] },
    })]);
  });

  it('lee el texto de un PDF', async () => {
    const pdf = pdfDeTexto(['HU: Consultar el tablero', 'Prioridad: media', 'Criterios:', '- Muestra la cobertura', '- Muestra el éxito']);
    const res = await importar('historias', pdf, 'hu.pdf');
    expect(res.status).toBe(200);
    expect(res.body.elementos[0].datos).toEqual({ titulo: 'Consultar el tablero', prioridad: 'media', criterios: ['Muestra la cobertura', 'Muestra el éxito'] });
  });

  it('lee casos de un Excel: pasos por línea con datos opcionales, y marca los incompletos', async () => {
    const buf = await xlsx([
      ['Título', 'Prioridad', 'Precondiciones', 'Pasos', 'Resultado esperado', 'Notas'],
      ['Registrar con severidad alta', 'Alta', 'Caso fallido', '1. Abrir la ejecución\n2. Pulsar Registrar defecto | severidad alta', 'Se crea DEF-n', 'x'],
      ['Login correcto', '', '', 'Entrar', 'Ingresa', ''],
      ['Sin pasos', '', '', '', '', ''],
    ]);
    const res = await importar('casos', buf, 'casos.xlsx');
    expect(res.status).toBe(200);
    const [a, b, c] = res.body.elementos;
    expect(a).toMatchObject({
      fila: 2, errores: [],
      datos: {
        titulo: 'Registrar con severidad alta', prioridad: 'alta', precondiciones: 'Caso fallido', resultadoEsperado: 'Se crea DEF-n',
        pasos: [{ accion: 'Abrir la ejecución' }, { accion: 'Pulsar Registrar defecto', datos: 'severidad alta' }],
      },
    });
    expect(b.duplicado).toBe('CP-1');
    expect(c.errores.map((e) => e.campo).sort()).toEqual(['pasos', 'resultadoEsperado']);
    expect(res.body.avisos).toEqual(['La columna "Notas" no es un campo de la plantilla y se ignoró.']);
  });

  it('lee casos de un CSV separado por punto y coma, con comillas y saltos de línea', async () => {
    const csv = '\uFEFFCaso;Pasos;Resultado esperado\n"Buscar; por nombre";"Escribir ""Ana""\nPulsar Buscar";Lista a Ana\n';
    const res = await importar('casos', csv, 'casos.csv');
    expect(res.status).toBe(200);
    expect(res.body.elementos[0].datos).toEqual({
      titulo: 'Buscar; por nombre', pasos: [{ accion: 'Escribir "Ana"' }, { accion: 'Pulsar Buscar' }], resultadoEsperado: 'Lista a Ana',
    });
  });

  it('lee una ejecución: resultado, versión, fecha dd/mm/aaaa y textos', async () => {
    const res = await importar('ejecucion', '# Ejecución de CP-2\n> Comentario de la plantilla: se ignora\nResultado: Fallida\nVersión: V1.0\nFecha: 05/12/2026\nObservaciones: No guarda\nEvidencia: Error 500\nal pulsar Guardar', 'ej.md');
    expect(res.status).toBe(200);
    expect(res.body.elementos[0]).toMatchObject({
      errores: [],
      datos: { resultado: 'fallido', versionId: v1.id, fecha: '2026-12-05', observaciones: 'No guarda', evidencia: 'Error 500\nal pulsar Guardar' },
    });
  });

  it('marca resultado y fechas inválidas o futuras', async () => {
    const res = await importar('ejecucion', 'Resultado: quizás\nFecha: 31/02/2026', 'ej.txt');
    expect(res.body.elementos[0].errores.map((e) => e.campo).sort()).toEqual(['fecha', 'resultado']);
    const futura = await importar('ejecucion', 'Resultado: aprobado\nFecha: 2999-01-01', 'ej.txt');
    expect(futura.body.elementos[0].errores).toEqual([{ campo: 'fecha', mensaje: 'La fecha de ejecución no puede ser futura' }]);
  });

  it('400 con archivos no válidos, vacíos o sin elementos', async () => {
    const casos = [
      [await importar('historias', 'hola', 'a.docx'), /Solo se aceptan/],
      [await importar('historias', 'no soy pdf', 'a.pdf'), /no corresponde/],
      [await importar('historias', '%PDF-1.4 dañado', 'a.pdf'), /No se pudo leer el PDF/],
      [await importar('historias', Buffer.from([0x48, 0x00, 0x49]), 'a.txt'), /no corresponde/],
      [await importar('historias', '# Solo un título', 'a.md'), /No se encontró ninguna historia/],
      [await importar('casos', 'HU: algo', 'a.md'), /No se encontró ningún caso/],
      [await importar('historias', Array.from({ length: 51 }, (_, i) => `HU: Historia número ${i}`).join('\n'), 'a.md'), /máximo es 50/],
    ];
    casos.forEach(([res, msg]) => {
      expect(res.status).toBe(400);
      expect(res.body.error.details[0]).toMatchObject({ campo: 'archivo', mensaje: expect.stringMatching(msg) });
    });
    const sin = await request(app).post(`/api/v1/t/${proyecto.slug}/importar/historias`).set(auth(lider));
    expect(sin.status).toBe(400);
  });

  it('pide el permiso de crear: 403 a quien no es miembro', async () => {
    const res = await importar('historias', 'HU: Algo', 'a.md', otro);
    expect(res.status).toBe(403);
  });

  it('no guarda nada: solo devuelve la vista previa', async () => {
    const antes = await request(app).get(`/api/v1/t/${proyecto.slug}/requerimientos`).set(auth(lider));
    await importar('historias', 'HU: Nueva que no se guarda', 'a.md');
    const despues = await request(app).get(`/api/v1/t/${proyecto.slug}/requerimientos`).set(auth(lider));
    expect(despues.body).toHaveLength(antes.body.length);
  });
});
