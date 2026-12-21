'use strict';

const service = require('../services/usuarios.service');
const proyectos = require('../services/proyectos.service');
const validator = require('../validators/usuarios.validator');

// Cada cuenta viene con los proyectos a los que pertenece y su rol en cada uno.
exports.list = async (req, res) => {
  const pagina = await service.list(validator.list(req.query));
  const por = await proyectos.proyectosDe(pagina.items.map((u) => u.id));
  res.json({ ...pagina, items: pagina.items.map((u) => ({ ...u, proyectos: por[u.id] || [] })) });
};

exports.create = async (req, res) => {
  res.status(201).json(await proyectos.crearCuenta(req.user, validator.create(req.body)));
};

exports.update = async (req, res) => {
  res.json(await service.update(req.params.id, validator.update(req.body)));
};
