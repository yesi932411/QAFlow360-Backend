'use strict';

const service = require('../services/usuarios.service');
const validator = require('../validators/usuarios.validator');

exports.list = async (req, res) => {
  res.json(await service.list(validator.list(req.query)));
};

exports.create = async (req, res) => {
  res.status(201).json(await service.create(validator.create(req.body)));
};

exports.update = async (req, res) => {
  res.json(await service.update(req.params.id, validator.update(req.body), req.user));
};
