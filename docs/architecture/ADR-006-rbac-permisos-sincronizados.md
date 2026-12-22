# ADR-006 · RBAC por proyecto con permisos sincronizados desde los endpoints

- **Estado:** aceptado
- **Fecha:** 2026-12-21
- **Reemplaza en parte a:** [ADR-004](ADR-004-aislamiento-por-proyecto.md) (los roles fijos `admin_proyecto` y `qa`)

## Contexto

Hasta ahora cada proyecto tenía dos roles fijos en el código: `admin_proyecto` (todo) y `qa` (el
trabajo de calidad, sin versiones ni borrados). Los equipos necesitan dar accesos distintos, por
ejemplo un desarrollador que solo cambia el estado de los defectos o un observador que solo ve el
tablero, y poder ampliar un rol cuando haga falta (por ejemplo, que el QA cree versiones).

Un catálogo de permisos escrito a mano se desincroniza de la API cuando se agregan endpoints.

## Decisión

**RBAC por proyecto:** cada miembro tiene un rol en el proyecto y cada rol, un conjunto de
permisos `modulo:accion` (por ejemplo, `casos:crear`, `defectos:cambiar_estado` o `roles:gestionar`).

### Permisos sincronizados desde los endpoints

- Cada ruta de `/t/{slug}` **declara su permiso** con el middleware `permiso(...)`
  ([middlewares/permiso.js](../../src/middlewares/permiso.js)):
  `permiso('casos:crear', 'Crear casos de prueba')`, `permiso.algunoDe(...)`, `permiso.miembro()`,
  `permiso.verProyecto()` o `permiso.plataforma()`. El middleware exige el permiso con el rol del
  usuario y los servicios lo vuelven a validar (defensa en profundidad).
- La **sincronización** ([services/permisos.service.js](../../src/services/permisos.service.js),
  `npm run permisos:sync`) recorre las rutas de Express y arma el catálogo: clave, módulo,
  descripción y endpoints que lo exigen. Lo guarda en la tabla `Permisos`.
- Corre en `npm run db:migrate`, es decir, **cada vez que se levanta Docker** (servicio
  `migrations`) y en cada despliegue. Es idempotente: sin cambios en las rutas, no cambia nada.
- **Permiso nuevo** (endpoint nuevo): solo lo recibe el admin del proyecto (que siempre tiene todos).
  A QA y a los demás roles se les asigna a mano.
- **Permiso que desaparece:** se borra de la tabla y de todos los roles que lo tenían, y queda en el log.
- Un endpoint del tenant sin permiso declarado aparece como aviso en la sincronización, y una prueba
  de integración falla si existe alguno.

### Roles

| Rol | Tipo | Quién lo administra | Permisos |
| --- | --- | --- | --- |
| Admin del proyecto (`admin_proyecto`) | Sistema, **fijo** | Nadie: no se edita ni se borra | Todos los del catálogo, incluidos los nuevos |
| QA (`qa`) | Sistema | Solo el admin de plataforma (sus permisos) | Por defecto, los de antes del RBAC |
| Globales | Creados | El admin de plataforma (`/roles`) | Los que se marquen; se asignan en cualquier proyecto |
| De proyecto | Creados | Quien tenga `roles:gestionar` en el proyecto | Los que se marquen; solo existen en ese proyecto |

- El **admin de plataforma** sigue igual (ADR-004): no es miembro de ningún proyecto, gestiona sus
  datos, miembros y roles, y los módulos de calidad le responden 403.
- `ProyectoMiembros.rol` guarda el id del rol (`admin_proyecto`, `qa` o el UUID de un rol creado):
  los miembros existentes no necesitan migración.
- Un rol en uso no se elimina (409).

### Tope: sin escalada de privilegios

Se puede delegar la gestión (`miembros:gestionar`, `roles:gestionar`), pero con tope:

- Nadie crea ni edita un rol con permisos que él mismo no tiene.
- Nadie asigna un rol con permisos que él no tiene. El rol admin del proyecto solo lo asigna un
  admin del proyecto o el admin de plataforma.
- Nadie modifica ni quita a un miembro cuyo rol tiene permisos que él no tiene (por ejemplo, al líder).

## Consecuencias

- El front recibe `miRol`, `miRolNombre` y `misPermisos` con cada proyecto y arma el menú, las
  pestañas y los botones con ellos. El backend sigue siendo la única fuente de verdad (403).
- Agregar un endpoint al tenant obliga a declarar su permiso. La sincronización lo publica sin tocar
  código del front: el editor de roles lee el catálogo desde `GET /permisos`.
- Cada solicitud del tenant lee el rol del miembro (una lectura más); el catálogo se cachea 60 s.
- La ruta del tenant responde 403 al admin de plataforma en los módulos de calidad antes de buscar
  el recurso, así que la respuesta no revela si un recurso de otro proyecto existe.
