'use strict';

// Imágenes de evidencias y defectos: el archivo en S3, los metadatos en la tabla Imagenes.
// Se sirven a través de la API (con sesión y permisos), así el bucket nunca es público.
const crypto = require('node:crypto');
const { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } = require('@aws-sdk/client-s3');
const repos = require('../repositories');
const { s3, bucket } = require('../config/s3');
const { requireProyecto, requireRecurso } = require('./access.service');
const AppError = require('../utils/AppError');

// Quien registra evidencias o defectos puede subir imágenes; quien ve casos o defectos, verlas.
const SUBIR = ['evidencias:agregar', 'defectos:crear', 'defectos:editar'];
const VER = ['casos:ver', 'defectos:ver'];
const publico = ({ id, tipo, tamano, nombre, creadoEn }) => ({ id, tipo, tamano, nombre, creadoEn });

exports.subir = async (user, proyectoId, { buffer, tipo, ext, nombre }) => {
  await requireProyecto(user, proyectoId, SUBIR);
  const id = crypto.randomUUID();
  const clave = `proyectos/${proyectoId}/${id}.${ext}`;
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: clave, Body: buffer, ContentType: tipo }));
  return publico(await repos.imagenes.put({
    id,
    proyectoId,
    clave,
    tipo,
    tamano: buffer.length,
    nombre: String(nombre).slice(0, 150),
    creadoPor: { id: user.sub, nombre: user.nombre },
    creadoEn: new Date().toISOString(),
  }));
};

exports.obtener = async (user, id) => {
  const { item } = await requireRecurso(user, repos.imagenes, id, VER);
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: item.clave }));
    return { tipo: item.tipo, bytes: Buffer.from(await res.Body.transformToByteArray()) };
  } catch (err) {
    if (err.name === 'NoSuchKey' || err.$metadata?.httpStatusCode === 404) throw AppError.notFound('La imagen ya no está disponible');
    throw err;
  }
};

// Las imágenes que llegan en una evidencia o un defecto deben existir y ser del mismo proyecto.
exports.asegurar = async (ids = [], proyectoId) => {
  const unicos = [...new Set(ids)];
  if (!unicos.length) return [];
  const encontradas = await Promise.all(unicos.map((id) => repos.imagenes.get(id)));
  if (encontradas.some((img) => !img || img.proyectoId !== proyectoId)) {
    throw AppError.badRequest('Datos inválidos', [{ campo: 'imagenes', mensaje: 'Alguna imagen no existe en este proyecto' }]);
  }
  return unicos;
};

// Borra el archivo y su registro (al eliminar una evidencia de imagen).
exports.eliminar = async (id) => {
  const item = await repos.imagenes.get(id);
  if (!item) return;
  await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: item.clave }));
  await repos.imagenes.remove(id);
};
