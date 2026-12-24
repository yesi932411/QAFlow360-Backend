'use strict';

// Texto de un PDF con unpdf (solo ESM), leído en un worker thread con límite de tiempo y memoria.
const path = require('node:path');
const { Worker } = require('node:worker_threads');

const WORKER = path.join(__dirname, 'pdf-texto.worker.mjs');
const LIMITE_MS = 15000;

// Resuelve el texto, o null si el PDF no se pudo leer o tardó demasiado.
function textoDePdf(buffer) {
  return new Promise((resolve) => {
    const worker = new Worker(WORKER, { workerData: buffer, resourceLimits: { maxOldGenerationSizeMb: 256 } });
    let listo = false;
    const fin = (texto) => {
      if (listo) return;
      listo = true;
      clearTimeout(reloj);
      worker.terminate();
      resolve(texto);
    };
    const reloj = setTimeout(() => fin(null), LIMITE_MS);
    worker.once('message', (m) => fin(m.ok ? m.text : null));
    worker.once('error', () => fin(null));
    worker.once('exit', () => fin(null));
  });
}

module.exports = { textoDePdf };
