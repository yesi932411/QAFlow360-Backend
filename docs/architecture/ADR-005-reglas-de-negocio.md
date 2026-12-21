# ADR-005 · Reglas de negocio de M02–M06

- **Estado:** aceptado
- **Fecha:** 2026-12-20

La propuesta deja abiertas varias reglas. Estas son las decisiones; los catálogos viven en
`src/utils/catalogos.js` (backend) y `src/services/catalogos.js` (frontend).

## Catálogos

- **Severidad:** critica, alta, media, baja. **Prioridad:** alta, media, baja.
- **Estados de versión:** planificada, en_pruebas, liberada.
- **Resultados de ejecución:** aprobado, fallido, bloqueado. *Finalizada* = aprobado o fallido.
- **Códigos legibles por proyecto:** HU-n, CP-n, EJ-n, DEF-n, VAL-n (contador atómico en el proyecto).

## Historias de usuario y auditor preventivo (RF03)

Reglas deterministas (sin IA), en `src/services/auditor.service.js`:

| Regla | Nivel | Qué revisa |
|---|---|---|
| AUD01 | error | No tiene criterios de aceptación |
| AUD02 | error | La historia está vacía |
| AUD03 | advertencia | No sigue "Como … quiero … para …" |
| AUD04 | advertencia | Un criterio no usa Dado / Cuando / Entonces |
| AUD05 | advertencia | Criterios repetidos |
| AUD06 | advertencia | Término ambiguo (rápido, fácil, amigable, adecuado, intuitivo, etc.) |
| AUD07 | advertencia | Sin versión asignada |
| AUD08 | advertencia | Sin prioridad |

El auditor **no bloquea** el guardado: informa. El QA marca la revisión
(`POST /requerimientos/{id}/revision`); editar título, historia, criterios, versión o prioridad
reinicia la revisión.

## Ejecuciones y evidencias (RF04)

- Cada ejecución es un registro nuevo e **inmutable** (no hay PATCH ni DELETE): la reprueba es otra
  ejecución y el historial se conserva.
- La evidencia es texto o enlace (URL http/https), en la tabla `Evidencias`. Los archivos binarios
  quedan fuera del MVP.
- Si una ejecución sale **aprobada**, los defectos del caso en estado `resuelto` pasan a `cerrado`
  automáticamente, con el motivo en su historial.

## Defectos (RF05)

- Solo se registran sobre ejecuciones fallidas o bloqueadas (400 sobre una aprobada). Heredan
  proyecto, caso, historia y versión de la ejecución.
- Flujo de estados (409 con la lista de permitidos si la transición no vale):

```
abierto     → en_progreso, resuelto, rechazado
en_progreso → abierto, resuelto, rechazado
resuelto    → cerrado, abierto
cerrado     → abierto
rechazado   → abierto
```

- *Abierto* para el Quality Gate = abierto, en_progreso o resuelto (aún no verificado).

## Comparador de Excel (RF06)

- Dos archivos `.xlsx` (firma ZIP verificada), máximo 2 MB y 5000 filas cada uno; primera hoja,
  encabezados en la fila 1, sin encabezados repetidos.
- Compara por una columna clave común: duplicados en A y en B, faltantes en cada lado, filas sin
  clave y diferencias celda a celda en las columnas comunes (fórmulas por su valor, fechas ISO).
- Se guarda el resumen y hasta 500 elementos de detalle por lista; **los archivos no se guardan**.

## Indicadores y Quality Gate (RF07, RF08)

- **Alcance de una versión:** las HU con ese `versionId` y sus casos.
- **Cobertura** = HU con al menos un caso / HU en alcance. **Avance** = casos cuya última
  ejecución en la versión está finalizada / casos en alcance. **Éxito** = aprobados / finalizados.
  Denominador 0 → N/A.
- **Decisión:**
  1. `pendiente` si no hay HU en alcance o no hay ejecuciones en la versión.
  2. `bloqueada` si hay un defecto **crítico** abierto en la versión.
  3. `requiere_revision` si cobertura < 90 %, avance < 100 %, éxito < 95 %, algún indicador es
     N/A, o hay un defecto **alto** abierto.
  4. `candidata` en otro caso.
- La respuesta incluye los motivos y la nota "la decisión final de liberar es humana".

## Borrados protegidos

409 si el registro tiene hijos: proyecto con versiones o HU, versión con HU o ejecuciones, HU con
casos, caso con ejecuciones. Las ejecuciones nunca se borran.
