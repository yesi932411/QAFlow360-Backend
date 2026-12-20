'use strict';

const { DescribeTableCommand } = require('@aws-sdk/client-dynamodb');
const { rawClient } = require('../config/dynamodb');
const { tableName } = require('../config/tables');

exports.liveness = (_req, res) => {
  res.json({ status: 'ok', service: 'qaflow360-api', time: new Date().toISOString() });
};

// Comprueba que la base de datos responde. Usa DescribeTable (permiso acotado) en lugar de ListTables.
exports.readiness = async (_req, res) => {
  try {
    await rawClient.send(new DescribeTableCommand({ TableName: tableName('usuarios') }));
    res.json({ status: 'ok', database: 'up' });
  } catch (err) {
    res.status(503).json({ status: 'degraded', database: 'down', reason: err.name });
  }
};
