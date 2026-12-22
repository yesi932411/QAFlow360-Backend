'use strict';

// M06: trazabilidad, indicadores y Quality Gate (RF07, RF08). Todo se calcula al vuelo.
const repos = require('../repositories');
const { requireProyecto, requireRecurso } = require('./access.service');
const { ultimasPorCaso } = require('./casos.service');
const { RESULTADOS_FINALIZADOS, ESTADOS_DEFECTO_ABIERTOS } = require('../utils/catalogos');

const UMBRALES = { cobertura: 90, avance: 100, exito: 95 };
const numero = (x) => Number(String(x.codigo).split('-')[1]);
const porc = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : null); // null = N/A (denominador 0)
const abierto = (d) => ESTADOS_DEFECTO_ABIERTOS.includes(d.estado);
const contar = (items, campo, valores) => Object.fromEntries(valores.map((v) => [v, items.filter((i) => i[campo] === v).length]));

async function datosProyecto(proyectoId) {
  const [hus, casos, ejecuciones, defectos] = await Promise.all([
    repos.requerimientos.findBy('proyectoId', proyectoId),
    repos.casos.findBy('proyectoId', proyectoId),
    repos.ejecuciones.findBy('proyectoId', proyectoId),
    repos.defectos.findBy('proyectoId', proyectoId),
  ]);
  return { hus, casos, ejecuciones, defectos };
}

// Indicadores de una versión con los datos ya cargados.
function calcular(version, { hus, casos, ejecuciones, defectos }) {
  const husAlcance = hus.filter((h) => h.versionId === version.id);
  const idsHu = new Set(husAlcance.map((h) => h.id));
  const casosAlcance = casos.filter((c) => idsHu.has(c.requerimientoId));
  const ejecVersion = ejecuciones.filter((e) => e.versionId === version.id);
  const ultimas = ultimasPorCaso(ejecVersion);
  const ultimasAlcance = casosAlcance.map((c) => ultimas[c.id]).filter(Boolean);
  const finalizadas = ultimasAlcance.filter((e) => RESULTADOS_FINALIZADOS.includes(e.resultado));
  const aprobadas = finalizadas.filter((e) => e.resultado === 'aprobado');
  const husConCasos = husAlcance.filter((h) => casosAlcance.some((c) => c.requerimientoId === h.id));
  const defVersion = defectos.filter((d) => d.versionId === version.id);
  const abiertos = defVersion.filter(abierto);

  const indicadores = {
    cobertura: porc(husConCasos.length, husAlcance.length),
    avance: porc(finalizadas.length, casosAlcance.length),
    exito: porc(aprobadas.length, finalizadas.length),
  };
  const conteos = {
    historias: husAlcance.length,
    historiasSinCasos: husAlcance.length - husConCasos.length,
    casos: casosAlcance.length,
    casosSinEjecutar: casosAlcance.length - ultimasAlcance.length,
    ejecuciones: ejecVersion.length,
    resultados: contar(ultimasAlcance, 'resultado', ['aprobado', 'fallido', 'bloqueado']),
    defectosAbiertos: abiertos.length,
    defectosAbiertosPorSeveridad: contar(abiertos, 'severidad', ['critica', 'alta', 'media', 'baja']),
    defectosPorEstado: contar(defVersion, 'estado', ['abierto', 'en_progreso', 'resuelto', 'cerrado', 'rechazado']),
  };

  // Reglas de decisión (ADR-005). La herramienta recomienda; la decisión final es humana.
  const motivos = [];
  let decision;
  if (!husAlcance.length || !ejecVersion.length) {
    decision = 'pendiente';
    if (!husAlcance.length) motivos.push('La versión no tiene historias de usuario en alcance.');
    if (!ejecVersion.length) motivos.push('La versión no tiene ejecuciones registradas.');
  } else {
    const criticos = conteos.defectosAbiertosPorSeveridad.critica;
    const altos = conteos.defectosAbiertosPorSeveridad.alta;
    if (criticos) motivos.push(`Hay ${criticos} defecto(s) crítico(s) abierto(s).`);
    if (altos) motivos.push(`Hay ${altos} defecto(s) de severidad alta abierto(s).`);
    [['cobertura', 'Cobertura'], ['avance', 'Avance de ejecución'], ['exito', 'Tasa de éxito']].forEach(([k, nombre]) => {
      if (indicadores[k] === null) motivos.push(`${nombre}: N/A (sin datos).`);
      else if (indicadores[k] < UMBRALES[k]) motivos.push(`${nombre} ${indicadores[k]} % por debajo del umbral de ${UMBRALES[k]} %.`);
    });
    if (criticos) decision = 'bloqueada';
    else if (motivos.length) decision = 'requiere_revision';
    else decision = 'candidata';
  }
  if (decision === 'candidata') motivos.push('Cumple todos los umbrales y no tiene defectos críticos ni altos abiertos.');

  return {
    version: { id: version.id, nombre: version.nombre, estado: version.estado },
    indicadores,
    umbrales: UMBRALES,
    conteos,
    qualityGate: { decision, motivos, nota: 'Recomendación automática: la decisión final de liberar es humana.' },
  };
}

exports.qualityGate = async (user, versionId) => {
  const { item: version } = await requireRecurso(user, repos.versiones, versionId, 'trazabilidad:ver');
  return { calculadoEn: new Date().toISOString(), ...calcular(version, await datosProyecto(version.proyectoId)) };
};

// RF07: HU → casos → última ejecución → defectos. Señala historias sin casos.
exports.trazabilidad = async (user, proyectoId, versionId) => {
  await requireProyecto(user, proyectoId, 'trazabilidad:ver');
  const { hus, casos, ejecuciones, defectos } = await datosProyecto(proyectoId);
  const ultimas = ultimasPorCaso(ejecuciones, versionId);
  const filas = hus
    .filter((h) => !versionId || h.versionId === versionId)
    .sort((a, b) => numero(a) - numero(b))
    .map((h) => {
      const suyos = casos.filter((c) => c.requerimientoId === h.id).sort((a, b) => numero(a) - numero(b)).map((c) => {
        const ult = ultimas[c.id] || null;
        const defs = defectos.filter((d) => d.casoPruebaId === c.id && (!versionId || d.versionId === versionId));
        return {
          id: c.id,
          codigo: c.codigo,
          titulo: c.titulo,
          ultimaEjecucion: ult && { id: ult.id, codigo: ult.codigo, resultado: ult.resultado, fecha: ult.fecha },
          defectos: defs.map((d) => ({ id: d.id, codigo: d.codigo, titulo: d.titulo, severidad: d.severidad, estado: d.estado })),
        };
      });
      return {
        id: h.id, codigo: h.codigo, titulo: h.titulo, prioridad: h.prioridad || null, versionId: h.versionId || null,
        sinCasos: !suyos.length,
        casos: suyos,
      };
    });
  return {
    filas,
    totales: {
      historias: filas.length,
      historiasSinCasos: filas.filter((f) => f.sinCasos).length,
      casos: filas.reduce((n, f) => n + f.casos.length, 0),
      casosSinEjecutar: filas.reduce((n, f) => n + f.casos.filter((c) => !c.ultimaEjecucion).length, 0),
    },
  };
};

// Ejecuciones de los últimos 14 días, por resultado.
function tendencia14(ejecuciones) {
  const dias = [...Array(14)].map((_, i) => new Date(Date.now() - (13 - i) * 86400000).toISOString().slice(0, 10));
  return dias.map((dia) => ({
    dia,
    ...contar(ejecuciones.filter((e) => e.fecha.slice(0, 10) === dia), 'resultado', ['aprobado', 'fallido', 'bloqueado']),
  }));
}

// Versión que representa al proyecto: la que está en pruebas o, si no hay, la más reciente.
const versionActual = (versiones) => versiones.find((v) => v.estado === 'en_pruebas')
  || [...versiones].sort((a, b) => b.creadoEn.localeCompare(a.creadoEn))[0];

// Tablero del administrador de plataforma: solo cifras agregadas de todos los proyectos, sin el
// detalle de ninguno (no participa en su trabajo de calidad). Tablas pequeñas: lectura completa.
exports.plataforma = async () => {
  const [proyectos, versiones, hus, casos, ejecuciones, defectos, miembros, validaciones] = await Promise.all([
    repos.proyectos.listAll(), repos.versiones.listAll(), repos.requerimientos.listAll(), repos.casos.listAll(),
    repos.ejecuciones.listAll(), repos.defectos.listAll(), repos.miembros.listAll(), repos.validaciones.listAll(),
  ]);
  const de = (lista, id) => lista.filter((x) => x.proyectoId === id);
  const decisiones = { candidata: 0, requiere_revision: 0, bloqueada: 0, pendiente: 0, sin_version: 0 };
  for (const p of proyectos) {
    const v = versionActual(de(versiones, p.id));
    if (!v) { decisiones.sin_version += 1; continue; }
    const datos = { hus: de(hus, p.id), casos: de(casos, p.id), ejecuciones: de(ejecuciones, p.id), defectos: de(defectos, p.id) };
    decisiones[calcular(v, datos).qualityGate.decision] += 1;
  }
  const conAdmin = new Set(miembros.filter((m) => m.rol === 'admin_proyecto').map((m) => m.proyectoId));
  const finalizadas = ejecuciones.filter((e) => RESULTADOS_FINALIZADOS.includes(e.resultado));
  const conCasos = new Set(casos.map((c) => c.requerimientoId));

  return {
    calculadoEn: new Date().toISOString(),
    totales: {
      proyectos: proyectos.length,
      proyectosSinAdmin: proyectos.filter((p) => !conAdmin.has(p.id)).length,
      usuariosAsignados: new Set(miembros.map((m) => m.usuarioId)).size,
      versiones: versiones.length,
      historias: hus.length,
      casos: casos.length,
      ejecuciones: ejecuciones.length,
      defectos: defectos.length,
      defectosAbiertos: defectos.filter(abierto).length,
      validaciones: validaciones.length,
    },
    porcentajes: {
      // HU con al menos un caso / todas las HU
      cobertura: porc(hus.filter((h) => conCasos.has(h.id)).length, hus.length),
      // ejecuciones aprobadas / ejecuciones finalizadas
      exito: porc(finalizadas.filter((e) => e.resultado === 'aprobado').length, finalizadas.length),
      // proyectos cuya versión actual es candidata / proyectos con versión
      proyectosCandidatos: porc(decisiones.candidata, proyectos.length - decisiones.sin_version),
    },
    proyectosPorDecision: decisiones,
    ejecucionesPorResultado: contar(ejecuciones, 'resultado', ['aprobado', 'fallido', 'bloqueado']),
    defectosAbiertosPorSeveridad: contar(defectos.filter(abierto), 'severidad', ['critica', 'alta', 'media', 'baja']),
    tendencia: tendencia14(ejecuciones),
  };
};

// Tablero del proyecto: totales, distribución y Quality Gate por versión.
exports.resumen = async (user, proyectoId) => {
  const { proyecto } = await requireProyecto(user, proyectoId, 'trazabilidad:ver');
  const [datos, versiones, validaciones] = await Promise.all([
    datosProyecto(proyectoId),
    repos.versiones.findBy('proyectoId', proyectoId),
    repos.validaciones.findBy('proyectoId', proyectoId),
  ]);
  const { hus, casos, ejecuciones, defectos } = datos;

  const tendencia = tendencia14(ejecuciones);

  const ultimasValidaciones = validaciones.sort((a, b) => numero(b) - numero(a)).slice(0, 5)
    .map((v) => ({ id: v.id, codigo: v.codigo, resultado: v.resultado, resumen: v.resumen, creadoEn: v.creadoEn }));

  return {
    proyecto: { id: proyecto.id, nombre: proyecto.nombre },
    totales: {
      historias: hus.length,
      historiasSinCasos: hus.filter((h) => !casos.some((c) => c.requerimientoId === h.id)).length,
      casos: casos.length,
      ejecuciones: ejecuciones.length,
      defectos: defectos.length,
      defectosAbiertos: defectos.filter(abierto).length,
      validaciones: validaciones.length,
      versiones: versiones.length,
    },
    ejecucionesPorResultado: contar(ejecuciones, 'resultado', ['aprobado', 'fallido', 'bloqueado']),
    defectosPorEstado: contar(defectos, 'estado', ['abierto', 'en_progreso', 'resuelto', 'cerrado', 'rechazado']),
    defectosAbiertosPorSeveridad: contar(defectos.filter(abierto), 'severidad', ['critica', 'alta', 'media', 'baja']),
    tendencia,
    versiones: versiones.sort((a, b) => a.creadoEn.localeCompare(b.creadoEn)).map((v) => calcular(v, datos)),
    ultimasValidaciones,
  };
};

exports.calcular = calcular;
exports.UMBRALES = UMBRALES;
