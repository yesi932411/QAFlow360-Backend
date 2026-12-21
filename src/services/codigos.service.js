'use strict';

// Códigos legibles por proyecto (HU-1, CP-1, EJ-1, DEF-1, VAL-1): contador atómico en el proyecto.
const { UpdateCommand } = require('@aws-sdk/lib-dynamodb');
const { docClient } = require('../config/dynamodb');
const { tableName } = require('../config/tables');

const PREFIJOS = { hu: 'HU', cp: 'CP', ej: 'EJ', def: 'DEF', val: 'VAL' };
const CONTADORES_INICIALES = Object.fromEntries(Object.keys(PREFIJOS).map((k) => [k, 0]));

async function siguiente(proyectoId, tipo) {
  const { Attributes } = await docClient.send(new UpdateCommand({
    TableName: tableName('proyectos'),
    Key: { id: proyectoId },
    UpdateExpression: 'ADD contadores.#t :uno',
    ExpressionAttributeNames: { '#t': tipo },
    ExpressionAttributeValues: { ':uno': 1 },
    ReturnValues: 'UPDATED_NEW',
  }));
  return `${PREFIJOS[tipo]}-${Attributes.contadores[tipo]}`;
}

module.exports = { siguiente, CONTADORES_INICIALES };
