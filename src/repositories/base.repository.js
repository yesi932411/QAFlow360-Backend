'use strict';

const {
  BatchGetCommand, DeleteCommand, GetCommand, PutCommand, QueryCommand, ScanCommand, UpdateCommand,
} = require('@aws-sdk/lib-dynamodb');
const { docClient } = require('../config/dynamodb');
const { definitions, tableName, indexName } = require('../config/tables');
const AppError = require('../utils/AppError');

// Repositorio genérico por tabla. Las consultas usan índices (Query), nunca Scan, salvo listAll.
function createRepository(key, { notFoundMessage = 'Recurso no encontrado' } = {}) {
  const def = definitions[key];
  const pk = def.key || 'id';
  const T = () => tableName(key);
  const keyOf = (k) => (typeof k === 'object' ? k : { [pk]: k });

  async function queryPages(params) {
    const items = [];
    let ExclusiveStartKey;
    do {
      const res = await docClient.send(new QueryCommand({ ...params, ExclusiveStartKey }));
      items.push(...(res.Items || []));
      ExclusiveStartKey = res.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return items;
  }

  return {
    notFoundMessage,

    async get(k) {
      const { Item } = await docClient.send(new GetCommand({ TableName: T(), Key: keyOf(k), ConsistentRead: true }));
      return Item || null;
    },

    async getOrFail(k) {
      const item = await this.get(k);
      if (!item) throw AppError.notFound(notFoundMessage);
      return item;
    },

    async put(item, { ifNotExists = false } = {}) {
      await docClient.send(new PutCommand({
        TableName: T(),
        Item: item,
        ...(ifNotExists ? { ConditionExpression: `attribute_not_exists(${pk})` } : {}),
      }));
      return item;
    },

    async update(k, fields) {
      // null = quitar el atributo (REMOVE): un atributo clave de un GSI no puede guardarse como null.
      const names = {};
      const values = {};
      const sets = [];
      const removes = [];
      Object.entries(fields).filter(([, v]) => v !== undefined).forEach(([f, v], i) => {
        names[`#f${i}`] = f;
        if (v === null) {
          removes.push(`#f${i}`);
        } else {
          values[`:v${i}`] = v;
          sets.push(`#f${i} = :v${i}`);
        }
      });
      names['#pk'] = pk;
      const expression = [sets.length && `SET ${sets.join(', ')}`, removes.length && `REMOVE ${removes.join(', ')}`]
        .filter(Boolean).join(' ');
      try {
        const { Attributes } = await docClient.send(new UpdateCommand({
          TableName: T(),
          Key: keyOf(k),
          UpdateExpression: expression,
          ExpressionAttributeNames: names,
          ...(Object.keys(values).length ? { ExpressionAttributeValues: values } : {}),
          ConditionExpression: 'attribute_exists(#pk)',
          ReturnValues: 'ALL_NEW',
        }));
        return Attributes;
      } catch (err) {
        if (err.name === 'ConditionalCheckFailedException') throw AppError.notFound(notFoundMessage);
        throw err;
      }
    },

    async remove(k) {
      await docClient.send(new DeleteCommand({ TableName: T(), Key: keyOf(k) }));
    },

    // Todos los registros de un índice (p. ej. todos los casos de un proyecto).
    async findBy(attr, value) {
      return queryPages({
        TableName: T(),
        IndexName: indexName(attr),
        KeyConditionExpression: '#a = :v',
        ExpressionAttributeNames: { '#a': attr },
        ExpressionAttributeValues: { ':v': value },
      });
    },

    // ¿Existe al menos un registro con ese valor? (protección de borrado, 409)
    async existsBy(attr, value) {
      const res = await docClient.send(new QueryCommand({
        TableName: T(),
        IndexName: indexName(attr),
        KeyConditionExpression: '#a = :v',
        ExpressionAttributeNames: { '#a': attr },
        ExpressionAttributeValues: { ':v': value },
        Limit: 1,
      }));
      return (res.Items || []).length > 0;
    },

    // Tablas con clave compuesta: todos los ítems de una partición.
    async findByPartition(value) {
      return queryPages({
        TableName: T(),
        KeyConditionExpression: '#pk = :v',
        ExpressionAttributeNames: { '#pk': pk },
        ExpressionAttributeValues: { ':v': value },
      });
    },

    async batchGet(ids) {
      const unique = [...new Set(ids.filter(Boolean))];
      const out = [];
      for (let i = 0; i < unique.length; i += 100) {
        let request = { [T()]: { Keys: unique.slice(i, i + 100).map((id) => ({ [pk]: id })) } };
        while (request && Object.keys(request).length) {
          const res = await docClient.send(new BatchGetCommand({ RequestItems: request }));
          out.push(...(res.Responses?.[T()] || []));
          request = res.UnprocessedKeys;
        }
      }
      return out;
    },

    // Solo para tablas pequeñas (proyectos, para el administrador de plataforma).
    async listAll() {
      const items = [];
      let ExclusiveStartKey;
      do {
        const res = await docClient.send(new ScanCommand({ TableName: T(), ExclusiveStartKey }));
        items.push(...(res.Items || []));
        ExclusiveStartKey = res.LastEvaluatedKey;
      } while (ExclusiveStartKey);
      return items;
    },
  };
}

module.exports = { createRepository };
