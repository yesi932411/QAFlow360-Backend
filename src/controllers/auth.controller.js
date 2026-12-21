'use strict';

const service = require('../services/auth.service');
const validator = require('../validators/auth.validator');

exports.login = async (req, res) => {
  res.json(await service.login(validator.login(req.body)));
};

exports.refresh = async (req, res) => {
  res.json(await service.refresh(validator.refresh(req.body)));
};

exports.me = async (req, res) => {
  res.json(await service.me(req.user.sub));
};
