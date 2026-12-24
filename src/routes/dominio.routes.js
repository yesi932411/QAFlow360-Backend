'use strict';

// Rutas de M02–M06. Todas exigen sesión.
//   Globales:        /proyectos            listar (los del usuario) y crear (admin de plataforma)
//   Tenant:          /t/{slug}/...         todo lo que pertenece a un proyecto (ADR-004)
// El middleware tenant resuelve el slug y valida la membresía antes de cualquier ruta hija.
// Cada ruta del tenant declara su permiso (RBAC, ADR-006): la sincronización de permisos lee
// estas declaraciones para armar el catálogo (npm run permisos:sync, también en db:migrate).
const { Router } = require('express');
const C = require('../controllers/dominio.controller');
const R = require('../controllers/roles.controller');
const { authenticate, authorize } = require('../middlewares/auth');
const { tenant } = require('../middlewares/tenant');
const { permiso } = require('../middlewares/permiso');
const { dosExcel } = require('../middlewares/upload');
const { unaImagen } = require('../middlewares/imagen');
const { unDocumento } = require('../middlewares/documento');
const { montar } = require('./montar');
const { ROLES } = require('../utils/roles');

// CRUD con el permiso de cada acción (false = sin esa acción).
function crud(c, p) {
  const r = Router();
  r.get('/', p.list, c.list);
  if (p.create) r.post('/', p.create, c.create);
  r.get('/:id', p.get || p.list, c.get);
  if (p.update) r.patch('/:id', p.update, c.update);
  if (p.remove) r.delete('/:id', p.remove, c.remove);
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

// ---------- Permisos del tenant ----------
const VER_TRAZABILIDAD = permiso('trazabilidad:ver', 'Ver la matriz, el Quality Gate y el tablero');
const GESTIONAR_MIEMBROS = permiso('miembros:gestionar', 'Agregar, quitar y cambiar el rol de miembros');
const GESTIONAR_ROLES = permiso('roles:gestionar', 'Crear, editar y eliminar los roles propios del proyecto');
const VER_CASOS = permiso('casos:ver', 'Ver casos, ejecuciones y evidencias');
const COMPARAR = permiso('validaciones:comparar', 'Comparar archivos de Excel');

// ---------- Tenant: /t/{slug} ----------
// M02 Versiones + M06 Quality Gate
const versiones = crud(C.versiones, {
  list: permiso.miembro(),
  create: permiso('versiones:crear', 'Crear versiones'),
  update: permiso('versiones:editar', 'Editar versiones'),
  remove: permiso('versiones:eliminar', 'Eliminar versiones'),
});
versiones.get('/:id/quality-gate', VER_TRAZABILIDAD, C.versiones.qualityGate);

// M02 Historias de usuario + auditor (RF03). Las leen también quienes diseñan casos.
const requerimientos = crud(C.requerimientos, {
  list: permiso.algunoDe(['historias:ver', 'Ver historias y su auditoría'], 'casos:ver'),
  create: permiso('historias:crear', 'Crear historias'),
  update: permiso('historias:editar', 'Editar historias'),
  remove: permiso('historias:eliminar', 'Eliminar historias'),
});
requerimientos.post('/:id/revision', permiso('historias:revisar', 'Marcar historias como revisadas'), C.requerimientos.revisar);

// M03 Casos (los listan también quienes asocian una validación de Excel a un caso)
const casos = crud(C.casos, {
  list: permiso.algunoDe('casos:ver', 'validaciones:comparar'),
  create: permiso('casos:crear', 'Crear casos de prueba'),
  update: permiso('casos:editar', 'Editar casos de prueba'),
  remove: permiso('casos:eliminar', 'Eliminar casos de prueba'),
});

// M03 Ejecuciones: historial inmutable
const REGISTRAR_EJECUCION = permiso('ejecuciones:registrar', 'Registrar ejecuciones (y reprueba)');
const ejecuciones = crud(C.ejecuciones, {
  list: VER_CASOS,
  create: REGISTRAR_EJECUCION,
  update: false,
  remove: false,
});

// M03 Evidencias
const evidencias = Router();
evidencias.get('/', VER_CASOS, C.evidencias.list);
evidencias.post('/', permiso('evidencias:agregar', 'Agregar evidencias a una ejecución'), C.evidencias.create);
evidencias.delete('/:id', permiso('evidencias:eliminar', 'Eliminar evidencias'), C.evidencias.remove);

// M03/M04 Imágenes (S3) de evidencias y defectos: se suben antes de guardar el registro.
const imagenes = Router();
imagenes.post('/', permiso.algunoDe('evidencias:agregar', 'defectos:crear', 'defectos:editar'), unaImagen, C.imagenes.subir);
imagenes.get('/:id', permiso.algunoDe('casos:ver', 'defectos:ver'), C.imagenes.ver);

// M04 Defectos. Al editar, el permiso depende de lo que cambia (lo decide el servicio).
const defectos = crud(C.defectos, {
  list: permiso('defectos:ver', 'Ver defectos'),
  create: permiso('defectos:crear', 'Registrar defectos'),
  update: permiso.algunoDe(
    ['defectos:editar', 'Cambiar título, descripción, severidad y prioridad'],
    ['defectos:cambiar_estado', 'Cambiar el estado de un defecto'],
    ['defectos:comentar', 'Comentar un defecto'],
  ),
  remove: permiso('defectos:eliminar', 'Eliminar defectos'),
});
// Reprueba desde un defecto resuelto: aprobada lo cierra, fallida lo reabre.
defectos.post('/:id/reprueba', REGISTRAR_EJECUCION, C.defectos.reprueba);

// Importar desde un documento (.md, .txt, .pdf, .xlsx, .csv): devuelve la vista previa, no guarda.
// Pide el mismo permiso que crear lo que se importa.
const importar = Router();
importar.post('/historias', permiso('historias:crear'), unDocumento, C.importar('historias'));
importar.post('/casos', permiso('casos:crear'), unDocumento, C.importar('casos'));
importar.post('/ejecucion', REGISTRAR_EJECUCION, unDocumento, C.importar('ejecucion'));

// M05 Comparador Excel (multipart/form-data)
const validaciones = Router();
validaciones.post('/columnas', COMPARAR, dosExcel, C.validaciones.columnas);
validaciones.post('/comparar', COMPARAR, dosExcel, C.validaciones.comparar);
validaciones.get('/', permiso('validaciones:ver', 'Ver el historial de validaciones'), C.validaciones.list);
validaciones.get('/:id', permiso('validaciones:ver'), C.validaciones.get);
validaciones.delete('/:id', permiso('validaciones:eliminar', 'Eliminar validaciones'), C.validaciones.remove);

const proyecto = Router({ mergeParams: true });
proyecto.use(authenticate, tenant);
// M02 El proyecto y sus miembros
proyecto.get('/', permiso.verProyecto(), C.tenant.get);
proyecto.patch('/', permiso('proyecto:editar', 'Editar los datos del proyecto'), C.tenant.update);
proyecto.delete('/', permiso.plataforma(), C.tenant.remove);
proyecto.get('/miembros', permiso.verProyecto(), C.tenant.listMiembros);
proyecto.post('/miembros', GESTIONAR_MIEMBROS, C.tenant.addMiembro);
proyecto.patch('/miembros/:usuarioId', GESTIONAR_MIEMBROS, C.tenant.updateMiembro);
proyecto.delete('/miembros/:usuarioId', GESTIONAR_MIEMBROS, C.tenant.removeMiembro);
// RBAC: roles del proyecto (sistema + globales + propios)
proyecto.get('/roles', permiso.algunoDe('miembros:gestionar', 'roles:gestionar'), R.proyecto.list);
proyecto.post('/roles', GESTIONAR_ROLES, R.proyecto.create);
proyecto.patch('/roles/:id', GESTIONAR_ROLES, R.proyecto.update);
proyecto.delete('/roles/:id', GESTIONAR_ROLES, R.proyecto.remove);
// M06 Indicadores
proyecto.get('/trazabilidad', VER_TRAZABILIDAD, C.tenant.trazabilidad);
proyecto.get('/resumen', VER_TRAZABILIDAD, C.tenant.resumen);
// M02–M05
montar(proyecto, '/versiones', versiones);
montar(proyecto, '/requerimientos', requerimientos);
montar(proyecto, '/casos', casos);                  // M03
montar(proyecto, '/ejecuciones', ejecuciones);      // M03
montar(proyecto, '/evidencias', evidencias);        // M03
montar(proyecto, '/imagenes', imagenes);            // M03/M04
montar(proyecto, '/defectos', defectos);            // M04
montar(proyecto, '/validaciones', validaciones);    // M05
montar(proyecto, '/importar', importar);            // M02/M03

module.exports = { proyectos, plataforma, proyecto };
