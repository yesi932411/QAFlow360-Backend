'use strict';

const { query } = require('../config/db');

exports.liveness = (_req, res) => {
  res.json({ status: 'ok', service: 'qaflow360-api', time: new Date().toISOString() });
};

// Comprueba que la base de datos responde.
exports.readiness = async (_req, res) => {
  try {
    await query('SELECT 1');
    res.json({ status: 'ok', database: 'up' });
  } catch (err) {
    res.status(503).json({ status: 'degraded', database: 'down', reason: err.code || err.name });
  }
};
