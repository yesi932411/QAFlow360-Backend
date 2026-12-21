'use strict';

// Migraciones de esquema (idempotentes): crea las tablas que faltan y agrega los índices (GSI)
// que falten en tablas existentes. En AWS se ejecuta una vez por entorno.
const {
  CreateTableCommand,
  DescribeTableCommand,
  ListTablesCommand,
  UpdateTableCommand,
  waitUntilTableExists,
} = require('@aws-sdk/client-dynamodb');
const { rawClient } = require('../src/config/dynamodb');
const { definitions, tableName, indexName } = require('../src/config/tables');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function listAllTables() {
  const names = [];
  let ExclusiveStartTableName;
  do {
    const res = await rawClient.send(new ListTablesCommand({ ExclusiveStartTableName }));
    names.push(...(res.TableNames || []));
    ExclusiveStartTableName = res.LastEvaluatedTableName;
  } while (ExclusiveStartTableName);
  return names;
}

const gsi = (attr) => ({
  IndexName: indexName(attr),
  KeySchema: [{ AttributeName: attr, KeyType: 'HASH' }],
  Projection: { ProjectionType: 'ALL' },
});

async function waitIndexesActive(name) {
  for (let i = 0; i < 60; i += 1) {
    const { Table } = await rawClient.send(new DescribeTableCommand({ TableName: name }));
    const pending = (Table.GlobalSecondaryIndexes || []).some((g) => g.IndexStatus !== 'ACTIVE');
    if (!pending) return;
    await sleep(500);
  }
  throw new Error(`Los índices de ${name} no quedaron activos a tiempo`);
}

async function createTable(key, log) {
  const name = tableName(key);
  const { key: pk = 'id', sortKey, indexes } = definitions[key];
  const attrs = new Set([pk, ...(sortKey ? [sortKey] : []), ...indexes]);
  await rawClient.send(new CreateTableCommand({
    TableName: name,
    BillingMode: 'PAY_PER_REQUEST',
    KeySchema: [
      { AttributeName: pk, KeyType: 'HASH' },
      ...(sortKey ? [{ AttributeName: sortKey, KeyType: 'RANGE' }] : []),
    ],
    AttributeDefinitions: [...attrs].map((a) => ({ AttributeName: a, AttributeType: 'S' })),
    ...(indexes.length ? { GlobalSecondaryIndexes: indexes.map(gsi) } : {}),
  }));
  await waitUntilTableExists({ client: rawClient, maxWaitTime: 30 }, { TableName: name });
  log(`+ ${name} creada${indexes.length ? ` (GSI: ${indexes.join(', ')})` : ''}`);
}

// DynamoDB permite crear un solo GSI por UpdateTable: se agregan de a uno.
async function addMissingIndexes(key, log) {
  const name = tableName(key);
  const { Table } = await rawClient.send(new DescribeTableCommand({ TableName: name }));
  const existing = new Set((Table.GlobalSecondaryIndexes || []).map((g) => g.IndexName));
  const missing = definitions[key].indexes.filter((attr) => !existing.has(indexName(attr)));
  if (!missing.length) {
    log(`= ${name} ya existe`);
    return;
  }
  for (const attr of missing) {
    await rawClient.send(new UpdateTableCommand({
      TableName: name,
      AttributeDefinitions: [{ AttributeName: attr, AttributeType: 'S' }],
      GlobalSecondaryIndexUpdates: [{ Create: gsi(attr) }],
    }));
    await waitIndexesActive(name);
    log(`~ ${name}: índice ${indexName(attr)} agregado`);
  }
}

async function ensureTables({ log = console.log } = {}) {
  const existing = await listAllTables();
  for (const key of Object.keys(definitions)) {
    if (existing.includes(tableName(key))) await addMissingIndexes(key, log);
    else await createTable(key, log);
  }
}

module.exports = { ensureTables };

if (require.main === module) {
  ensureTables().catch((err) => {
    console.error('Error en migraciones:', err.message);
    process.exit(1);
  });
}
