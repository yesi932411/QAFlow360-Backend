'use strict';

// Resuelve el tenant de la URL (/t/{slug}) al proyecto y valida la membresía (ADR-004).
// Deja en la petición:
//   req.tenant = { proyecto, rol }   proyecto del slug y rol del usuario en él
//   req.actor  = { ...req.user, tenantId }   el usuario acotado al proyecto: los servicios
//                responden 404 a cualquier recurso de otro proyecto.
// El resto de la petición corre con el contexto del proyecto en la base: el RLS de PostgreSQL
// solo deja ver y escribir filas de ese proyecto (ADR-009).
const repos = require('../repositories');
const { conTenant } = require('../config/db');
const { requireProyecto, VER_PROYECTO } = require('../services/access.service');
const AppError = require('../utils/AppError');
const { esSlug } = require('../utils/slug');

async function tenant(req, res, next) {
  const { slug } = req.params;
  if (!esSlug(slug)) throw AppError.notFound('Proyecto no encontrado');
  const [proyecto] = await repos.proyectos.findBy('slug', slug);
  if (!proyecto) throw AppError.notFound('Proyecto no encontrado');
  req.tenant = await requireProyecto(req.user, proyecto.id, VER_PROYECTO);
  req.actor = { ...req.user, tenantId: proyecto.id };
  conTenant(proyecto.id, next);
}

module.exports = { tenant };
