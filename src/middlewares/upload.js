'use strict';

// Carga de los dos Excel del comparador (M05). Se leen en memoria y no se guardan.
const multer = require('multer');
const AppError = require('../utils/AppError');

const MAX_BYTES = 2 * 1024 * 1024;
const CAMPOS = [{ name: 'archivoA', maxCount: 1 }, { name: 'archivoB', maxCount: 1 }];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BYTES, files: 2, fields: 10 },
  fileFilter: (req, file, cb) => {
    if (!/\.xlsx$/i.test(file.originalname)) {
      return cb(AppError.badRequest('Datos inválidos', [{ campo: file.fieldname, mensaje: 'Solo se aceptan archivos .xlsx' }]));
    }
    return cb(null, true);
  },
}).fields(CAMPOS);

const MENSAJES = {
  LIMIT_FILE_SIZE: 'Cada archivo puede pesar máximo 2 MB',
  LIMIT_FILE_COUNT: 'Solo se aceptan dos archivos',
  LIMIT_UNEXPECTED_FILE: 'Los archivos deben enviarse en los campos archivoA y archivoB',
};

// Exige ambos archivos y verifica la firma ZIP (un .xlsx es un ZIP), no solo la extensión.
exports.dosExcel = (req, res, next) => {
  upload(req, res, (err) => {
    if (err) {
      if (err instanceof multer.MulterError) {
        return next(AppError.badRequest('Datos inválidos', [{ campo: err.field || 'archivo', mensaje: MENSAJES[err.code] || err.message }]));
      }
      return next(err);
    }
    const faltan = CAMPOS.filter(({ name }) => !req.files?.[name]?.[0]).map(({ name }) => ({ campo: name, mensaje: 'Archivo obligatorio' }));
    if (faltan.length) return next(AppError.badRequest('Datos inválidos', faltan));
    const malos = CAMPOS.filter(({ name }) => req.files[name][0].buffer.subarray(0, 4).toString('hex') !== '504b0304')
      .map(({ name }) => ({ campo: name, mensaje: 'El archivo no es un Excel .xlsx válido' }));
    if (malos.length) return next(AppError.badRequest('Datos inválidos', malos));
    return next();
  });
};
