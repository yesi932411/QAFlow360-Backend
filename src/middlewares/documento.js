'use strict';

// Carga de un documento para importar historias, casos o una ejecución (campo "archivo",
// multipart/form-data). Se lee en memoria y no se guarda. El formato se decide por la extensión
// y se confirma con la firma del archivo (PDF y XLSX) o con su contenido (texto sin bytes nulos).
const multer = require('multer');
const AppError = require('../utils/AppError');

const MAX_BYTES = 2 * 1024 * 1024;
const FORMATOS = {
  md: 'texto', markdown: 'texto', txt: 'texto', csv: 'csv', pdf: 'pdf', xlsx: 'xlsx',
};
const ACEPTADOS = 'Markdown (.md), texto (.txt), PDF (.pdf), Excel (.xlsx) o CSV (.csv)';

const invalido = (mensaje) => AppError.badRequest('Datos inválidos', [{ campo: 'archivo', mensaje }]);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1, fields: 5 } }).single('archivo');

const extension = (nombre) => (/\.([a-z0-9]+)$/i.exec(nombre || '')?.[1] || '').toLowerCase();

const firmaValida = {
  pdf: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-',
  xlsx: (b) => b.subarray(0, 4).toString('hex') === '504b0304',
  // Un archivo de texto no trae bytes nulos (descarta binarios renombrados a .txt).
  texto: (b) => !b.includes(0),
  csv: (b) => !b.includes(0),
};

exports.unDocumento = (req, res, next) => {
  upload(req, res, (err) => {
    if (err) {
      if (err instanceof multer.MulterError) {
        return next(invalido(err.code === 'LIMIT_FILE_SIZE' ? 'El archivo puede pesar máximo 2 MB' : 'Envía un solo archivo en el campo "archivo"'));
      }
      return next(err);
    }
    const f = req.file;
    if (!f || !f.size) return next(invalido('El archivo es obligatorio'));
    const formato = FORMATOS[extension(f.originalname)];
    if (!formato) return next(invalido(`Solo se aceptan archivos ${ACEPTADOS}`));
    if (!firmaValida[formato](f.buffer)) return next(invalido('El contenido del archivo no corresponde a su extensión'));
    req.documento = { buffer: f.buffer, nombre: f.originalname, formato };
    return next();
  });
};

exports.MAX_BYTES = MAX_BYTES;
