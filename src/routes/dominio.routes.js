'use strict';

// Rutas de M02–M06. Todas exigen sesión.
//   Globales:        /proyectos            listar (los del usuario) y crear (admin de plataforma)
//   Tenant:          /t/{slug}/...         todo lo que pertenece a un proyecto (ADR-004)
// El middleware tenant resuelve el slug y valida la membresía antes de cualquier ruta hija.
const { Router } = require('express');
const C = require('../controllers/dominio.controller');
const { authenticate, authorize } = require('../middlewares/auth');
const { tenant } = require('../middlewares/tenant');
const { dosExcel } = require('../middlewares/upload');
const { ROLES } = require('../utils/roles');

function crud(c, { create = true, update = true, remove = true } = {}) {
  const r = Router();
  r.get('/', c.list);
  if (create) r.post('/', c.create);
  r.get('/:id', c.get);
  if (update) r.patch('/:id', c.update);
  if (remove) r.delete('/:id', c.remove);
  return r;
}

// ---------- Globales ----------
const proyectos = Router();
proyectos.use(authenticate);
proyectos.get('/', C.proyectos.list);
proyectos.post('/', authorize(ROLES.ADMIN), C.proyectos.create);

// M06 Tablero del administrador de plataforma (solo cifras agregadas)
const plataforma = Router();
plataforma.use(authenticate, authorize(ROLES.ADMIN));
plataforma.get('/resumen', C.plataforma.resumen);

// ---------- Tenant: /t/{slug} ----------
// M02 Versiones + M06 Quality Gate
const versiones = crud(C.versiones);
versiones.get('/:id/quality-gate', C.versiones.qualityGate);

// M02 Historias de usuario + auditor (RF03)
const requerimientos = crud(C.requerimientos);
requerimientos.post('/:id/revision', C.requerimientos.revisar);

// M03 Evidencias
const evidencias = Router();
evidencias.get('/', C.evidencias.list);
evidencias.post('/', C.evidencias.create);
evidencias.delete('/:id', C.evidencias.remove);

// M05 Comparador Excel (multipart/form-data)
const validaciones = Router();
validaciones.post('/columnas', dosExcel, C.validaciones.columnas);
validaciones.post('/comparar', dosExcel, C.validaciones.comparar);
validaciones.get('/', C.validaciones.list);
validaciones.get('/:id', C.validaciones.get);
validaciones.delete('/:id', C.validaciones.remove);

const proyecto = Router({ mergeParams: true });
proyecto.use(authenticate, tenant);
// M02 El proyecto y sus miembros
proyecto.get('/', C.tenant.get);
proyecto.patch('/', C.tenant.update);
proyecto.delete('/', C.tenant.remove);
proyecto.get('/miembros', C.tenant.listMiembros);
proyecto.post('/miembros', C.tenant.addMiembro);
proyecto.patch('/miembros/:usuarioId', C.tenant.updateMiembro);
proyecto.delete('/miembros/:usuarioId', C.tenant.removeMiembro);
// M06 Indicadores
proyecto.get('/trazabilidad', C.tenant.trazabilidad);
proyecto.get('/resumen', C.tenant.resumen);
// M02–M05
proyecto.use('/versiones', versiones);
proyecto.use('/requerimientos', requerimientos);
proyecto.use('/casos', crud(C.casos));                                                   // M03
proyecto.use('/ejecuciones', crud(C.ejecuciones, { update: false, remove: false }));     // M03: historial inmutable
proyecto.use('/evidencias', evidencias);                                                 // M03
proyecto.use('/defectos', crud(C.defectos));                                             // M04
proyecto.use('/validaciones', validaciones);                                             // M05

module.exports = { proyectos, plataforma, proyecto };
