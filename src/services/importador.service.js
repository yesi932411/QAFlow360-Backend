'use strict';

// Importación desde un documento (Markdown, texto, PDF, Excel o CSV) con plantilla fija.
// Solo LEE: devuelve lo encontrado como vista previa (datos, errores, avisos y posibles
// duplicados). Guardar lo hace después el cliente con los endpoints de siempre, así se
// aplican las mismas validaciones, permisos y el auditor de historias.
const ExcelJS = require('exceljs');
const repos = require('../repositories');
const V = require('../validators/dominio.validator');
const { requireProyecto } = require('./access.service');
const AppError = require('../utils/AppError');
const pdf = require('../utils/pdf');
const { PRIORIDADES, RESULTADOS } = require('../utils/catalogos');

const MAX_ELEMENTOS = 50;
const ID_FICTICIO = '00000000-0000-4000-8000-000000000000';

// ---------- Plantilla ----------
// Las claves se comparan sin tildes, sin mayúsculas y sin marcas de Markdown.
const normalizar = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

const PLANTILLAS = {
  historias: {
    una: 'una historia',
    ninguna: 'ninguna historia',
    permiso: 'historias:crear',
    marcadores: ['hu', 'historia de usuario'],
    campos: {
      titulo: ['titulo'],
      historia: ['historia', 'descripcion'],
      prioridad: ['prioridad'],
      version: ['version'],
      criterios: ['criterios', 'criterios de aceptacion', 'criterio'],
    },
    listas: ['criterios'],
  },
  casos: {
    una: 'un caso',
    ninguna: 'ningún caso',
    permiso: 'casos:crear',
    marcadores: ['caso', 'caso de prueba', 'escenario'],
    campos: {
      titulo: ['titulo'],
      prioridad: ['prioridad'],
      precondiciones: ['precondiciones', 'precondicion'],
      pasos: ['pasos', 'paso'],
      resultadoEsperado: ['resultado esperado'],
    },
    listas: ['pasos'],
  },
  ejecucion: {
    una: 'una ejecución',
    ninguna: 'ninguna ejecución',
    permiso: 'ejecuciones:registrar',
    marcadores: ['ejecucion'],
    campos: {
      resultado: ['resultado'],
      version: ['version'],
      fecha: ['fecha'],
      observaciones: ['observaciones', 'observacion'],
      evidencia: ['evidencia'],
    },
    listas: [],
  },
};

function claveDe(plantilla, texto) {
  const k = normalizar(texto);
  if (plantilla.marcadores.includes(k)) return { marcador: true };
  const campo = Object.keys(plantilla.campos).find((c) => plantilla.campos[c].includes(k));
  return campo ? { campo } : null;
}

const VINETA = /^\s*(?:[-*•+]|\d+[.)])\s+/;

// ---------- Lectura de texto (Markdown, TXT, PDF) ----------
// "## HU: título" abre un elemento; "Clave: valor" llena un campo; las listas van con viñetas
// o números. Sin ningún marcador, todo el documento es un solo elemento. Las líneas que empiezan
// con ">" son comentarios, y los títulos de Markdown que no son un campo se ignoran.
function leerTexto(texto, plantilla) {
  const lineas = texto.replace(/^\uFEFF/, '').split(/\r?\n/);
  const avisos = [];
  const elementos = [];
  let actual = null;
  let campo = null;

  const limpiar = (l) => l.replace(/^\s*#+\s*/, '').replace(/\*\*|__/g, '').trimEnd();
  const claveDeLinea = (original) => {
    const limpia = limpiar(original);
    const par = /^\s*([^:]{1,40}):\s*(.*)$/.exec(limpia);
    const clave = par ? claveDe(plantilla, par[1]) : (/^\s*#/.test(original) ? claveDe(plantilla, limpia) : null);
    return { limpia, valor: par ? par[2].trim() : '', clave };
  };
  const conMarcador = lineas.some((l) => claveDeLinea(l).clave?.marcador);
  const nuevo = (linea) => { actual = { linea, valores: {} }; elementos.push(actual); campo = null; };
  if (!conMarcador) nuevo(1);

  lineas.forEach((original, i) => {
    const n = i + 1;
    if (/^\s*>/.test(original)) return;
    const { limpia, valor, clave } = claveDeLinea(original);
    if (!clave && /^\s*#/.test(original)) return;

    if (clave?.marcador) {
      nuevo(n);
      if (valor) actual.valores.titulo = valor;
      return;
    }
    if (clave?.campo) {
      if (!actual) { avisos.push(`Línea ${n}: "${limpia.trim()}" está fuera de ${plantilla.una} y se ignoró.`); return; }
      campo = clave.campo;
      if (plantilla.listas.includes(campo)) {
        actual.valores[campo] = actual.valores[campo] || [];
        if (valor) actual.valores[campo].push(valor.replace(VINETA, ''));
      } else {
        actual.valores[campo] = valor;
      }
      return;
    }
    if (!limpia.trim()) {
      if (campo && !plantilla.listas.includes(campo) && actual.valores[campo]) actual.valores[campo] += '\n';
      return;
    }
    if (!actual) return; // texto antes del primer elemento (título del documento, introducción)
    if (!campo) {
      avisos.push(`Línea ${n}: "${limpia.trim().slice(0, 60)}" no pertenece a ningún campo y se ignoró.`);
      return;
    }
    if (plantilla.listas.includes(campo)) {
      const lista = actual.valores[campo];
      if (VINETA.test(limpia) || !lista.length) lista.push(limpia.replace(VINETA, '').trim());
      else lista[lista.length - 1] += ` ${limpia.trim()}`; // línea partida (común al copiar de un PDF)
    } else {
      actual.valores[campo] = actual.valores[campo] ? `${actual.valores[campo]}\n${limpia.trim()}` : limpia.trim();
    }
  });

  elementos.forEach((e) => Object.keys(e.valores).forEach((k) => {
    if (typeof e.valores[k] === 'string') e.valores[k] = e.valores[k].replace(/\n{3,}/g, '\n\n').trim();
  }));
  return { elementos: elementos.filter((e) => Object.keys(e.valores).length), avisos };
}

// ---------- Lectura de tablas (Excel, CSV) ----------
// Fila 1 = encabezados con los nombres de los campos; cada fila siguiente es un elemento. En las
// listas (criterios, pasos), cada línea de la celda es un elemento.
function leerTabla(filas, plantilla) {
  const avisos = [];
  if (!filas.length) return { elementos: [], avisos };
  const columnas = filas[0].map((h) => {
    const clave = claveDe(plantilla, h);
    if (clave?.marcador) return 'titulo';
    if (!clave && String(h ?? '').trim()) avisos.push(`La columna "${String(h).trim()}" no es un campo de la plantilla y se ignoró.`);
    return clave?.campo || null;
  });
  if (!columnas.some(Boolean)) {
    throw AppError.badRequest('Datos inválidos', [{ campo: 'archivo', mensaje: 'La fila 1 debe tener los encabezados de la plantilla' }]);
  }
  const elementos = [];
  filas.slice(1).forEach((fila, i) => {
    const valores = {};
    columnas.forEach((campo, c) => {
      const v = String(fila[c] ?? '').trim();
      if (!campo || !v) return;
      valores[campo] = plantilla.listas.includes(campo)
        ? v.split(/\r?\n/).map((x) => x.replace(VINETA, '').trim()).filter(Boolean)
        : v.replace(/\r\n/g, '\n');
    });
    if (Object.keys(valores).length) elementos.push({ fila: i + 2, valores });
  });
  return { elementos, avisos };
}

function celda(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map((r) => r.text).join('');
    if ('result' in v) return celda(v.result);
    if (v.text !== undefined) return celda(v.text);
    return '';
  }
  return String(v);
}

// CSV (RFC 4180) con separador , o ; (el que más aparezca en la primera línea).
function csv(texto) {
  const primera = texto.split(/\r?\n/, 1)[0];
  const sep = (primera.match(/;/g) || []).length > (primera.match(/,/g) || []).length ? ';' : ',';
  const filas = [];
  let fila = [];
  let valor = '';
  let comillas = false;
  for (let i = 0; i < texto.length; i += 1) {
    const ch = texto[i];
    if (comillas) {
      if (ch === '"' && texto[i + 1] === '"') { valor += '"'; i += 1; } else if (ch === '"') comillas = false; else valor += ch;
    } else if (ch === '"') comillas = true;
    else if (ch === sep) { fila.push(valor); valor = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && texto[i + 1] === '\n') i += 1;
      fila.push(valor); filas.push(fila); fila = []; valor = '';
    } else valor += ch;
  }
  if (valor || fila.length) { fila.push(valor); filas.push(fila); }
  return filas.filter((f) => f.some((v) => v.trim()));
}

// UTF-8; si no lo es (Bloc de notas en ANSI), Windows-1252/Latin-1.
function decodificar(buffer) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return buffer.toString('latin1');
  }
}

const ilegible = (mensaje) => AppError.badRequest('Datos inválidos', [{ campo: 'archivo', mensaje }]);

async function textoDePdf(buffer) {
  const texto = await pdf.textoDePdf(buffer);
  if (texto === null) throw ilegible('No se pudo leer el PDF');
  if (!texto.trim()) throw ilegible('El PDF no tiene texto (¿es un documento escaneado?)');
  return texto;
}

async function filasDeXlsx(buffer) {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer);
  } catch {
    throw ilegible('No se pudo leer el archivo Excel');
  }
  const ws = wb.worksheets[0];
  const filas = [];
  ws?.eachRow({ includeEmpty: false }, (row) => {
    const valores = [];
    row.eachCell({ includeEmpty: true }, (c, col) => { valores[col - 1] = celda(c.value); });
    filas.push(Array.from(valores, (v) => v ?? ''));
  });
  return filas;
}

async function leer(doc, plantilla) {
  if (doc.formato === 'xlsx') return leerTabla(await filasDeXlsx(doc.buffer), plantilla);
  if (doc.formato === 'csv') return leerTabla(csv(decodificar(doc.buffer).replace(/^\uFEFF/, '')), plantilla);
  const texto = doc.formato === 'pdf' ? await textoDePdf(doc.buffer) : decodificar(doc.buffer);
  return leerTexto(texto, plantilla);
}

// ---------- De valores leídos a datos de la API ----------
const sinTildes = (s) => normalizar(s).replace(/\s/g, '');
const RESULTADO = {
  aprobado: 'aprobado', aprobada: 'aprobado', paso: 'aprobado', ok: 'aprobado',
  fallido: 'fallido', fallida: 'fallido', fallo: 'fallido',
  bloqueado: 'bloqueado', bloqueada: 'bloqueado',
};

function prioridad(valor, errores) {
  if (valor === undefined) return undefined;
  const p = sinTildes(valor);
  if (PRIORIDADES.includes(p)) return p;
  errores.push({ campo: 'prioridad', mensaje: `"${valor}" no es una prioridad (usa alta, media o baja)` });
  return undefined;
}

function version(valor, versiones, errores) {
  if (valor === undefined) return {};
  const nombre = valor.replace(/^versi[oó]n\s+/i, '').trim();
  const v = versiones.find((x) => normalizar(x.nombre) === normalizar(nombre));
  if (!v) errores.push({ campo: 'version', mensaje: `La versión "${nombre}" no existe en el proyecto` });
  return v ? { versionId: v.id, version: v.nombre } : {};
}

// dd/mm/aaaa o aaaa-mm-dd → aaaa-mm-dd
function fecha(valor, errores) {
  if (valor === undefined) return undefined;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(valor);
  let iso = m && `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  if (!iso) {
    m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(valor);
    iso = m && `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  const d = iso && new Date(`${iso}T00:00:00Z`);
  if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) {
    errores.push({ campo: 'fecha', mensaje: `"${valor}" no es una fecha (usa aaaa-mm-dd o dd/mm/aaaa)` });
    return undefined;
  }
  if (iso > new Date().toISOString().slice(0, 10)) {
    errores.push({ campo: 'fecha', mensaje: 'La fecha de ejecución no puede ser futura' });
    return undefined;
  }
  return iso;
}

// Valida con las mismas reglas de la API (ids reales los pone el formulario).
function validarCon(fn, datos, errores) {
  try {
    fn(datos);
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    (e.details || []).filter((d) => !errores.some((x) => x.campo === d.campo)).forEach((d) => errores.push(d));
  }
}

const quitarVacios = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== ''));

const CONVERTIR = {
  historias(v, versiones) {
    const errores = [];
    const datos = quitarVacios({
      titulo: v.titulo,
      historia: v.historia,
      criterios: v.criterios,
      prioridad: prioridad(v.prioridad, errores),
      ...version(v.version, versiones, errores),
    });
    validarCon(V.requerimiento.create, { proyectoId: ID_FICTICIO, ...quitarVacios({ ...datos, version: undefined }) }, errores);
    return { datos, errores };
  },
  casos(v) {
    const errores = [];
    const pasos = v.pasos && v.pasos.map((p) => {
      const [accion, ...resto] = p.split(' | ');
      const datos = resto.join(' | ').replace(/^datos:\s*/i, '').trim();
      return { accion: accion.trim(), ...(datos ? { datos } : {}) };
    });
    const datos = quitarVacios({
      titulo: v.titulo,
      prioridad: prioridad(v.prioridad, errores),
      precondiciones: v.precondiciones,
      pasos,
      resultadoEsperado: v.resultadoEsperado,
    });
    validarCon(V.caso.create, { requerimientoId: ID_FICTICIO, ...datos }, errores);
    return { datos, errores };
  },
  ejecucion(v, versiones) {
    const errores = [];
    let resultado;
    if (v.resultado !== undefined) {
      resultado = RESULTADO[sinTildes(v.resultado)];
      if (!resultado) errores.push({ campo: 'resultado', mensaje: `"${v.resultado}" no es un resultado (usa ${RESULTADOS.join(', ')})` });
    }
    const datos = quitarVacios({
      resultado,
      ...version(v.version, versiones, errores),
      fecha: fecha(v.fecha, errores),
      observaciones: v.observaciones,
      evidencia: v.evidencia,
    });
    // Versión y resultado pueden faltar: los completa el formulario.
    validarCon(V.ejecucion.create, {
      casoPruebaId: ID_FICTICIO, versionId: ID_FICTICIO, resultado: 'aprobado', ...quitarVacios({ ...datos, version: undefined }),
    }, errores);
    return { datos, errores };
  },
};

// Títulos que ya existen en el proyecto o que se repiten dentro del archivo.
async function marcarDuplicados(tipo, proyectoId, elementos) {
  if (tipo === 'ejecucion') return;
  const repo = tipo === 'historias' ? repos.requerimientos : repos.casos;
  const existentes = new Map((await repo.findBy('proyectoId', proyectoId)).map((x) => [normalizar(x.titulo), x.codigo]));
  const vistos = new Map();
  elementos.forEach((e, i) => {
    const t = normalizar(e.datos.titulo);
    if (!t) return;
    if (existentes.has(t)) e.duplicado = existentes.get(t);
    else if (vistos.has(t)) e.duplicado = `el elemento ${vistos.get(t) + 1} del archivo`;
    else vistos.set(t, i);
  });
}

exports.leer = async (user, proyectoId, tipo, doc) => {
  const plantilla = PLANTILLAS[tipo];
  await requireProyecto(user, proyectoId, plantilla.permiso);
  const { elementos: leidos, avisos } = await leer(doc, plantilla);
  if (!leidos.length) {
    throw AppError.badRequest('Datos inválidos', [{
      campo: 'archivo',
      mensaje: `No se encontró ${plantilla.ninguna} en el archivo. Revisa que siga la plantilla.`,
    }]);
  }
  if (leidos.length > MAX_ELEMENTOS) {
    throw AppError.badRequest('Datos inválidos', [{ campo: 'archivo', mensaje: `El archivo trae ${leidos.length} elementos; el máximo es ${MAX_ELEMENTOS}` }]);
  }
  const versiones = await repos.versiones.findBy('proyectoId', proyectoId);
  const elementos = leidos.map((e, i) => ({
    n: i + 1,
    ...(e.linea ? { linea: e.linea } : { fila: e.fila }),
    ...CONVERTIR[tipo](e.valores, versiones),
    duplicado: null,
  }));
  await marcarDuplicados(tipo, proyectoId, elementos);
  return { archivo: { nombre: doc.nombre, formato: doc.formato }, tipo, elementos, avisos };
};

exports.TIPOS = Object.keys(PLANTILLAS);
exports.MAX_ELEMENTOS = MAX_ELEMENTOS;
exports._internos = { leerTexto, leerTabla, csv, PLANTILLAS };
