'use strict';

const { GetCommand, ScanCommand, TransactWriteCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');
const { docClient } = require('../config/dynamodb');
const { tableName } = require('../config/tables');
const AppError = require('../utils/AppError');
const cursor = require('../utils/cursor');

const T = () => tableName('usuarios');
const TC = () => tableName('correos');

exports.findById = async (id) => {
  const { Item } = await docClient.send(new GetCommand({ TableName: T(), Key: { id }, ConsistentRead: true }));
  return Item || null;
};

// Lectura consistente por la tabla de correos (un GSI sería eventualmente consistente).
exports.findByCorreo = async (correo) => {
  const { Item } = await docClient.send(new GetCommand({ TableName: TC(), Key: { correo }, ConsistentRead: true }));
  return Item ? exports.findById(Item.usuarioId) : null;
};

// Usuario + reserva de correo en una transacción: si el correo ya existe, no se escribe nada (409).
exports.create = async (usuario) => {
  try {
    await docClient.send(new TransactWriteCommand({
      TransactItems: [
        {
          Put: {
            TableName: TC(),
            Item: { correo: usuario.correo, usuarioId: usuario.id },
            ConditionExpression: 'attribute_not_exists(correo)',
          },
        },
        {
          Put: {
            TableName: T(),
            Item: usuario,
            ConditionExpression: 'attribute_not_exists(id)',
          },
        },
      ],
    }));
    return usuario;
  } catch (err) {
    if (err.name === 'TransactionCanceledException') throw AppError.conflict('Ya existe un usuario con ese correo');
    throw err;
  }
};

// La tabla de usuarios es pequeña (una organización de demostración): Scan paginado.
// Con q (búsqueda por nombre o correo) se recorre toda la tabla y se devuelven las primeras
// coincidencias sin cursor: un Scan con filtro y Limit devolvería páginas vacías o incompletas.
exports.list = async ({ limit, cursor: next, q }) => {
  if (q) {
    const todos = [];
    let ExclusiveStartKey;
    do {
      const res = await docClient.send(new ScanCommand({ TableName: T(), ExclusiveStartKey }));
      todos.push(...(res.Items || []));
      ExclusiveStartKey = res.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    const items = todos
      .filter((u) => `${u.nombre} ${u.correo}`.toLowerCase().includes(q))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    return { items: items.slice(0, limit), nextCursor: null };
  }
  const res = await docClient.send(new ScanCommand({
    TableName: T(),
    Limit: limit,
    ExclusiveStartKey: cursor.decode(next),
  }));
  return { items: res.Items || [], nextCursor: cursor.encode(res.LastEvaluatedKey) };
};

exports.update = async (id, fields) => {
  const names = {};
  const values = {};
  const sets = Object.entries(fields).map(([k, v], i) => {
    names[`#f${i}`] = k;
    values[`:v${i}`] = v;
    return `#f${i} = :v${i}`;
  });
  try {
    const { Attributes } = await docClient.send(new UpdateCommand({
      TableName: T(),
      Key: { id },
      UpdateExpression: `SET ${sets.join(', ')}`,
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
      ConditionExpression: 'attribute_exists(id)',
      ReturnValues: 'ALL_NEW',
    }));
    return Attributes;
  } catch (err) {
    if (err.name === 'ConditionalCheckFailedException') throw AppError.notFound('Usuario no encontrado');
    throw err;
  }
};
