'use strict';

// Resuelve el tenant de la URL (/t/{slug}) al proyecto y valida la membresía (ADR-004).
// Deja en la petición:
//   req.tenant = { proyecto, rol }   proyecto del slug y rol del usuario en él
//   req.actor  = { ...req.user, tenantId }   el usuario acotado al proyecto: los servicios
//                responden 404 a cualquier recurso de otro proyecto.
const repos = require('../repositories');
const { requireProyecto, VER_PROYECTO } = require('../services/access.service');
const AppError = require('../utils/AppError');
const { esSlug } = require('../utils/slug');

async function tenant(req, res, next) {
  const { slug } = req.params;
  if (!esSlug(slug)) throw AppError.notFound('Proyecto no encontrado');
  const reserva = await repos.slugs.get(slug);
  if (!reserva) throw AppError.notFound('Proyecto no encontrado');
  req.tenant = await requireProyecto(req.user, reserva.proyectoId, VER_PROYECTO);
  req.actor = { ...req.user, tenantId: reserva.proyectoId };
  next();
}

module.exports = { tenant };
