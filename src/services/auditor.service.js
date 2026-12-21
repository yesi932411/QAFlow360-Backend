'use strict';

// Auditor preventivo (RF03): reglas deterministas sobre una historia de usuario.
// No usa IA: cada hallazgo es reproducible y explicable (propuesta, sección 5).

// Términos subjetivos que vuelven un criterio no verificable.
const AMBIGUOS = ['rápido', 'rápida', 'fácil', 'fácilmente', 'amigable', 'intuitivo', 'intuitiva', 'adecuado', 'adecuada',
  'suficiente', 'óptimo', 'óptima', 'eficiente', 'robusto', 'etc', 'flexible', 'moderno', 'moderna', 'bonito', 'bonita'];
const AMBIGUO_RE = new RegExp(`(^|[^\\p{L}])(${AMBIGUOS.join('|')})(?=$|[^\\p{L}])`, 'iu');
const FORMATO_HISTORIA_RE = /\bcomo\b[\s\S]+\bquiero\b[\s\S]+\bpara\b/i;
const GHERKIN_RE = /\b(dado|cuando|entonces)\b/i;

const REGLAS = {
  AUD01: { nivel: 'error', campo: 'criterios', mensaje: 'La historia no tiene criterios de aceptación.' },
  AUD02: { nivel: 'error', campo: 'historia', mensaje: 'La descripción de la historia está vacía.' },
  AUD03: { nivel: 'advertencia', campo: 'historia', mensaje: 'La historia no sigue el formato "Como <rol>, quiero <acción> para <beneficio>".' },
  AUD04: { nivel: 'advertencia', campo: 'criterios', mensaje: 'El criterio no usa la estructura Dado / Cuando / Entonces.' },
  AUD05: { nivel: 'advertencia', campo: 'criterios', mensaje: 'Hay criterios de aceptación repetidos.' },
  AUD06: { nivel: 'advertencia', campo: 'criterios', mensaje: 'El criterio usa un término ambiguo que no se puede verificar.' },
  AUD07: { nivel: 'advertencia', campo: 'versionId', mensaje: 'La historia no está asignada a una versión.' },
  AUD08: { nivel: 'advertencia', campo: 'prioridad', mensaje: 'La historia no tiene prioridad.' },
};

const hallazgo = (regla, extra = {}) => ({ regla, ...REGLAS[regla], ...extra });

function auditar(hu) {
  const out = [];
  const criterios = (hu.criterios || []).map((c) => c.trim()).filter(Boolean);
  const historia = (hu.historia || '').trim();

  if (!criterios.length) out.push(hallazgo('AUD01'));
  if (!historia) out.push(hallazgo('AUD02'));
  else if (!FORMATO_HISTORIA_RE.test(historia)) out.push(hallazgo('AUD03'));

  criterios.forEach((c, i) => {
    if (!GHERKIN_RE.test(c)) out.push(hallazgo('AUD04', { indice: i, mensaje: `Criterio ${i + 1}: ${REGLAS.AUD04.mensaje}` }));
    const m = c.match(AMBIGUO_RE);
    if (m) out.push(hallazgo('AUD06', { indice: i, mensaje: `Criterio ${i + 1}: el término "${m[2]}" es ambiguo y no se puede verificar.` }));
  });
  if (new Set(criterios.map((c) => c.toLowerCase())).size !== criterios.length) out.push(hallazgo('AUD05'));
  if (!hu.versionId) out.push(hallazgo('AUD07'));
  if (!hu.prioridad) out.push(hallazgo('AUD08'));

  const errores = out.filter((h) => h.nivel === 'error').length;
  return {
    estado: errores ? 'con_errores' : (out.length ? 'con_advertencias' : 'sin_hallazgos'),
    errores,
    advertencias: out.length - errores,
    hallazgos: out,
  };
}

module.exports = { auditar, REGLAS };
