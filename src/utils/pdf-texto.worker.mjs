// Extrae el texto de un PDF en un hilo aparte (ver utils/pdf.js): un PDF dañado o malicioso no
// bloquea la API, y el hilo tiene límite de memoria y de tiempo.
import { parentPort, workerData } from 'node:worker_threads';
import { extractText, getDocumentProxy } from 'unpdf';

try {
  const pdf = await getDocumentProxy(new Uint8Array(workerData));
  const { text } = await extractText(pdf, { mergePages: true });
  parentPort.postMessage({ ok: true, text });
} catch {
  parentPort.postMessage({ ok: false });
}
