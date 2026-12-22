'use strict';

// Carga de una imagen (campo "imagen", multipart/form-data) para evidencias y defectos.
// El tipo se toma de la firma del archivo, no de la extensión ni del Content-Type del cliente.
const multer = require('multer');
const AppError = require('../utils/AppError');
const config = require('../config/env');

const MAX = config.limits.imagenBytes;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX, files: 1, fields: 5 } }).single('imagen');

const FIRMAS = [
  { tipo: 'image/png', ext: 'png', es: (b) => b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' },
  { tipo: 'image/jpeg', ext: 'jpg', es: (b) => b.subarray(0, 3).toString('hex') === 'ffd8ff' },
  { tipo: 'image/gif', ext: 'gif', es: (b) => b.subarray(0, 4).toString('ascii') === 'GIF8' },
  { tipo: 'image/webp', ext: 'webp', es: (b) => b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP' },
];

const invalida = (mensaje) => AppError.badRequest('Datos inválidos', [{ campo: 'imagen', mensaje }]);

exports.tipoDe = (buffer) => FIRMAS.find((f) => f.es(buffer)) || null;

exports.unaImagen = (req, res, next) => {
  upload(req, res, (err) => {
    if (err) {
      if (err instanceof multer.MulterError) {
        const mb = Math.round(MAX / 1024 / 1024);
        return next(invalida(err.code === 'LIMIT_FILE_SIZE' ? `La imagen puede pesar máximo ${mb} MB` : 'Envía una sola imagen en el campo "imagen"'));
      }
      return next(err);
    }
    if (!req.file) return next(invalida('La imagen es obligatoria'));
    const firma = exports.tipoDe(req.file.buffer);
    if (!firma) return next(invalida('Solo se aceptan imágenes PNG, JPG, GIF o WEBP'));
    req.imagen = { buffer: req.file.buffer, tipo: firma.tipo, ext: firma.ext, nombre: req.file.originalname || `imagen.${firma.ext}` };
    return next();
  });
};
