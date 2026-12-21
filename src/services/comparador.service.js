'use strict';

// Comparador de Excel (RF06): lógica pura, sin base de datos, para poder probarla aislada.
const ExcelJS = require('exceljs');
const AppError = require('../utils/AppError');

const MAX_FILAS = 5000;
const MAX_DETALLE = 500;

// Convierte cualquier valor de celda de ExcelJS a texto comparable.
function texto(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map((r) => r.text).join('').trim();
    if ('result' in v) return texto(v.result);          // fórmula: se compara el valor calculado
    if (v.text !== undefined) return texto(v.text);     // hipervínculo
    if (v.error) return String(v.error);
    return JSON.stringify(v);
  }
  return String(v).trim();
}

// Lee la primera hoja: fila 1 = encabezados, el resto = datos.
async function leer(buffer, campo) {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer);
  } catch {
    throw AppError.badRequest('Datos inválidos', [{ campo, mensaje: 'No se pudo leer el archivo Excel' }]);
  }
  const ws = wb.worksheets[0];
  if (!ws || ws.rowCount < 1) throw AppError.badRequest('Datos inválidos', [{ campo, mensaje: 'La primera hoja está vacía' }]);

  const columnas = [];
  ws.getRow(1).eachCell({ includeEmpty: false }, (cell, col) => {
    const nombre = texto(cell.value);
    if (nombre) columnas.push({ nombre, col });
  });
  if (!columnas.length) throw AppError.badRequest('Datos inválidos', [{ campo, mensaje: 'La fila 1 debe tener los encabezados' }]);
  const nombres = columnas.map((c) => c.nombre);
  const repetidas = nombres.filter((n, i) => nombres.indexOf(n) !== i);
  if (repetidas.length) {
    throw AppError.badRequest('Datos inválidos', [{ campo, mensaje: `Encabezados repetidos: ${[...new Set(repetidas)].join(', ')}` }]);
  }

  const filas = [];
  ws.eachRow({ includeEmpty: false }, (row, n) => {
    if (n === 1) return;
    const valores = {};
    columnas.forEach(({ nombre, col }) => { valores[nombre] = texto(row.getCell(col).value); });
    if (Object.values(valores).some((v) => v !== '')) filas.push({ fila: n, valores });
  });
  if (filas.length > MAX_FILAS) {
    throw AppError.badRequest('Datos inválidos', [{ campo, mensaje: `El archivo supera el máximo de ${MAX_FILAS} filas` }]);
  }
  return { hoja: ws.name, columnas: nombres, filas };
}

function agrupar(filas, clave) {
  const mapa = new Map();
  const sinClave = [];
  filas.forEach((f) => {
    const k = f.valores[clave];
    if (!k) { sinClave.push(f.fila); return; }
    if (!mapa.has(k)) mapa.set(k, []);
    mapa.get(k).push(f);
  });
  return { mapa, sinClave };
}

const recortar = (lista) => lista.slice(0, MAX_DETALLE);
// Un ítem de DynamoDB pesa máximo 400 KB: los valores guardados en el detalle se acortan.
const corto = (v) => (v.length > 200 ? `${v.slice(0, 200)}…` : v);

function comparar(a, b, clave) {
  const errores = [];
  if (!a.columnas.includes(clave)) errores.push({ campo: 'clave', mensaje: `La columna "${clave}" no existe en el archivo A` });
  if (!b.columnas.includes(clave)) errores.push({ campo: 'clave', mensaje: `La columna "${clave}" no existe en el archivo B` });
  if (errores.length) throw AppError.badRequest('Datos inválidos', errores);

  const comunes = a.columnas.filter((c) => b.columnas.includes(c) && c !== clave);
  const ga = agrupar(a.filas, clave);
  const gb = agrupar(b.filas, clave);

  const duplicados = (g) => [...g.mapa].filter(([, fs]) => fs.length > 1).map(([k, fs]) => ({ clave: corto(k), filas: fs.map((f) => f.fila) }));
  const duplicadosA = duplicados(ga);
  const duplicadosB = duplicados(gb);
  const faltantesEnB = [...ga.mapa].filter(([k]) => !gb.mapa.has(k)).map(([k, fs]) => ({ clave: corto(k), fila: fs[0].fila }));
  const faltantesEnA = [...gb.mapa].filter(([k]) => !ga.mapa.has(k)).map(([k, fs]) => ({ clave: corto(k), fila: fs[0].fila }));

  // Diferencias celda a celda entre la primera aparición de cada clave en ambos archivos.
  const diferencias = [];
  let coincidencias = 0;
  let registrosConDiferencias = 0;
  ga.mapa.forEach((fsA, k) => {
    const fsB = gb.mapa.get(k);
    if (!fsB) return;
    coincidencias += 1;
    const [fa] = fsA;
    const [fb] = fsB;
    const difs = comunes.filter((c) => fa.valores[c] !== fb.valores[c])
      .map((c) => ({ clave: corto(k), columna: c, valorA: corto(fa.valores[c]), valorB: corto(fb.valores[c]), filaA: fa.fila, filaB: fb.fila }));
    if (difs.length) registrosConDiferencias += 1;
    diferencias.push(...difs);
  });

  const resumen = {
    filasA: a.filas.length,
    filasB: b.filas.length,
    coincidencias,
    identicos: coincidencias - registrosConDiferencias,
    registrosConDiferencias,
    celdasDiferentes: diferencias.length,
    duplicadosA: duplicadosA.length,
    duplicadosB: duplicadosB.length,
    faltantesEnA: faltantesEnA.length,
    faltantesEnB: faltantesEnB.length,
    sinClaveA: ga.sinClave.length,
    sinClaveB: gb.sinClave.length,
  };
  const hallazgos = resumen.registrosConDiferencias + resumen.duplicadosA + resumen.duplicadosB
    + resumen.faltantesEnA + resumen.faltantesEnB + resumen.sinClaveA + resumen.sinClaveB;

  const detalle = { duplicadosA, duplicadosB, faltantesEnA, faltantesEnB, diferencias, sinClaveA: ga.sinClave, sinClaveB: gb.sinClave };
  return {
    resultado: hallazgos ? 'con_diferencias' : 'iguales',
    resumen,
    columnas: {
      clave,
      comparadas: comunes,
      soloEnA: a.columnas.filter((c) => !b.columnas.includes(c)),
      soloEnB: b.columnas.filter((c) => !a.columnas.includes(c)),
    },
    detalle: Object.fromEntries(Object.entries(detalle).map(([k, v]) => [k, recortar(v)])),
    detalleTruncado: Object.values(detalle).some((v) => v.length > MAX_DETALLE),
  };
}

module.exports = { leer, comparar, texto, MAX_FILAS, MAX_DETALLE };
