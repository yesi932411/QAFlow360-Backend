'use strict';

const { auditar } = require('../../src/services/auditor.service');

const reglas = (hu) => auditar(hu).hallazgos.map((h) => h.regla);
const buena = {
  historia: 'Como QA quiero registrar defectos para hacer seguimiento',
  criterios: ['Dado un caso fallido, cuando registro el defecto, entonces queda abierto'],
  versionId: 'v1',
  prioridad: 'alta',
};

describe('Auditor preventivo (RF03)', () => {
  it('una HU bien escrita no tiene hallazgos', () => {
    expect(auditar(buena)).toMatchObject({ estado: 'sin_hallazgos', errores: 0, advertencias: 0 });
  });
  it('sin criterios ni historia: errores AUD01 y AUD02', () => {
    expect(auditar({ ...buena, historia: '', criterios: [] })).toMatchObject({ estado: 'con_errores', errores: 2 });
  });
  it('formato, Gherkin, duplicados, ambigüedad, versión y prioridad', () => {
    const r = reglas({ historia: 'Reportar defectos', criterios: ['Debe ser rápido', 'debe ser rápido'] });
    expect(r).toEqual(expect.arrayContaining(['AUD03', 'AUD04', 'AUD05', 'AUD06', 'AUD07', 'AUD08']));
  });
  it('no confunde palabras que contienen un término ambiguo', () => {
    expect(reglas({ ...buena, criterios: ['Dado X, cuando pasa Y, entonces el campo etcétera se ve'] })).not.toContain('AUD06');
  });
});
