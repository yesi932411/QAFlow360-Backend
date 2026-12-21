'use strict';

const ExcelJS = require('exceljs');
const { app, request, createUserAndLogin } = require('../helpers');

const auth = (s) => ({ Authorization: `Bearer ${s.accessToken}` });

async function xlsx(filas) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Datos');
  filas.forEach((f) => ws.addRow(f));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('M05 · comparador de Excel (RF06)', () => {
  let admin; let qa; let otro; let proyecto; let a; let b;

  beforeAll(async () => {
    admin = await createUserAndLogin('admin');
    qa = await createUserAndLogin('qa');
    otro = await createUserAndLogin('qa');
    proyecto = (await request(app).post('/api/v1/proyectos').set(auth(admin)).send({ nombre: 'Datos', responsableId: qa.usuario.id })).body;
    a = await xlsx([['id', 'nombre', 'saldo', 'soloA'], [1, 'Ana', 100, 'x'], [2, 'Luis', 200, 'x'], [3, 'Eva', 300, 'x'], [3, 'Eva bis', 300, 'x']]);
    b = await xlsx([['id', 'nombre', 'saldo'], [1, 'Ana', 100], [2, 'Luis', 250], [4, 'Juan', 400]]);
  });

  const enviar = (ruta, campos, archivos, sesion = qa) => {
    const r = request(app).post(`/api/v1/t/${proyecto.slug}/validaciones/${ruta}`).set(auth(sesion));
    Object.entries(campos).forEach(([k, v]) => r.field(k, v));
    archivos.forEach(([campo, buf, nombre]) => r.attach(campo, buf, nombre));
    return r;
  };

  it('lee las columnas de ambos archivos', async () => {
    const res = await enviar('columnas', {}, [['archivoA', a, 'a.xlsx'], ['archivoB', b, 'b.xlsx']]);
    expect(res.status).toBe(200);
    expect(res.body.comunes).toEqual(['id', 'nombre', 'saldo']);
    expect(res.body.archivoA.filas).toBe(4);
  });

  it('detecta duplicados, faltantes y diferencias, y guarda el resumen', async () => {
    const res = await enviar('comparar', { clave: 'id' }, [['archivoA', a, 'a.xlsx'], ['archivoB', b, 'b.xlsx']]);
    expect(res.status).toBe(201);
    expect(res.body.codigo).toBe('VAL-1');
    expect(res.body.resultado).toBe('con_diferencias');
    expect(res.body.resumen).toMatchObject({ coincidencias: 2, identicos: 1, registrosConDiferencias: 1, duplicadosA: 1, faltantesEnB: 1, faltantesEnA: 1 });
    expect(res.body.detalle.diferencias).toEqual([expect.objectContaining({ clave: '2', columna: 'saldo', valorA: '200', valorB: '250' })]);
    expect(res.body.columnas.soloEnA).toEqual(['soloA']);

    const hist = await request(app).get(`/api/v1/t/${proyecto.slug}/validaciones`).set(auth(qa));
    expect(hist.body).toHaveLength(1);
    expect(hist.body[0].detalle).toBeUndefined();
  });

  it('dos archivos iguales dan "iguales"', async () => {
    const res = await enviar('comparar', { clave: 'id' }, [['archivoA', b, 'a.xlsx'], ['archivoB', b, 'b.xlsx']]);
    expect(res.body.resultado).toBe('iguales');
  });

  it('400 si falta un archivo, si no es .xlsx o si la clave no existe', async () => {
    expect((await enviar('comparar', { clave: 'id' }, [['archivoA', a, 'a.xlsx']])).status).toBe(400);
    expect((await enviar('columnas', {}, [['archivoA', a, 'a.xlsx'], ['archivoB', Buffer.from('hola'), 'b.csv']])).status).toBe(400);
    expect((await enviar('columnas', {}, [['archivoA', a, 'a.xlsx'], ['archivoB', Buffer.from('hola'), 'b.xlsx']])).status).toBe(400);
    expect((await enviar('comparar', { clave: 'nope' }, [['archivoA', a, 'a.xlsx'], ['archivoB', b, 'b.xlsx']])).status).toBe(400);
  });

  it('aislamiento: otro usuario no compara en este proyecto (403)', async () => {
    const res = await enviar('comparar', { clave: 'id' }, [['archivoA', a, 'a.xlsx'], ['archivoB', b, 'b.xlsx']], otro);
    expect(res.status).toBe(403);
  });
});
