# ADR-008 · Importar historias, casos y ejecuciones desde un documento

- **Estado:** aceptado
- **Fecha:** 2026-12-22

## Contexto

Escribir historias de usuario y casos de prueba uno por uno en los formularios es lento cuando ya
existen en un documento (requisitos en Word o PDF, una hoja de Excel, notas en Markdown). Se pidió
poder cargar un archivo desde los mismos formularios de creación (historia, caso y ejecución) para
que el sistema extraiga la información.

## Decisión

1. **Plantilla fija, sin IA.** El documento sigue un formato definido y lo lee el propio sistema:
   sin servicios externos, sin costo por uso, sin enviar el contenido a terceros y con el mismo
   resultado cada vez. Formatos: Markdown, texto, PDF (con texto, no escaneado), Excel y CSV.
   - Texto (MD, TXT, PDF): `## HU: título` o `## Caso: título` abre un elemento; `Campo: valor`
     llena un campo (los valores pueden ocupar varias líneas); los criterios y los pasos van en
     lista. Sin marcadores, el documento entero es un solo elemento. Las líneas con `>` son
     comentarios. Las claves se comparan sin tildes ni mayúsculas.
   - Tablas (XLSX, CSV con `,` o `;`): fila 1 con los nombres de los campos y una fila por elemento;
     en criterios y pasos, una línea de la celda por elemento.
   - Los datos de un paso van después de ` | ` (`Escribir el correo | ana@ejemplo.com`).
2. **El servidor solo lee.** `POST /t/{slug}/importar/{historias|casos|ejecucion}` (multipart,
   campo `archivo`, máximo 2 MB y 50 elementos) devuelve la vista previa: los datos de cada
   elemento, sus errores (con las mismas reglas de la API), los avisos (líneas o columnas que no
   se entendieron) y los posibles duplicados (mismo título que algo del proyecto o del archivo).
   No guarda nada; el archivo tampoco se guarda.
3. **Se guarda con los endpoints de siempre.** El cliente crea cada elemento confirmado con
   `POST /requerimientos`, `/casos` o `/ejecuciones`, así aplican las mismas validaciones, los
   permisos y el auditor de historias. Leer un archivo pide el mismo permiso que crear lo que trae.
4. **En el formulario.** Un archivo con un elemento llena los campos y la persona revisa y guarda;
   con varios, se abre una vista previa para marcar cuáles importar (los duplicados y los que
   tienen errores empiezan sin marcar). La historia de los casos se elige en el formulario; la
   ejecución se carga solo de a una, en el caso abierto.
5. **PDF con unpdf en un worker thread.** unpdf (MIT, sin dependencias, distribución de pdf.js
   para servidores) es solo ESM; se ejecuta en un hilo aparte con límite de 256 MB y 15 s, de modo
   que un PDF dañado o malicioso no bloquea la API.

## Consecuencias

- Un documento escrito libremente (sin la plantilla) no se interpreta: se informa qué línea o
  columna no se entendió. Las plantillas se descargan desde el mismo formulario.
- La importación de varios elementos no es atómica: si uno falla al guardarse, los demás quedan
  creados y la vista previa muestra cuál falló y por qué.
- Un PDF escaneado (solo imagen) no tiene texto; se rechaza con un mensaje claro (no hay OCR).
- Si más adelante se quiere aceptar texto libre, se puede agregar un lector con IA que produzca la
  misma vista previa, sin cambiar el guardado.
