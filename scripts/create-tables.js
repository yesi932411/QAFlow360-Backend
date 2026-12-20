'use strict';

// Crea las tablas e índices en DynamoDB Local (idempotente). En AWS las tablas se crean con IaC o consola.
const { CreateTableCommand, ListTablesCommand, waitUntilTableExists } = require('@aws-sdk/client-dynamodb');
const { rawClient } = require('../src/config/dynamodb');
const { definitions, tableName, indexName } = require('../src/config/tables');

async function main() {
  const { TableNames: existing = [] } = await rawClient.send(new ListTablesCommand({}));

  for (const key of Object.keys(definitions)) {
    const name = tableName(key);
    if (existing.includes(name)) {
      console.log(`= ${name} ya existe`);
      continue;
    }
    const { indexes } = definitions[key];
    await rawClient.send(new CreateTableCommand({
      TableName: name,
      BillingMode: 'PAY_PER_REQUEST',
      KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }],
      AttributeDefinitions: [
        { AttributeName: 'id', AttributeType: 'S' },
        ...indexes.map((attr) => ({ AttributeName: attr, AttributeType: 'S' })),
      ],
      GlobalSecondaryIndexes: indexes.map((attr) => ({
        IndexName: indexName(attr),
        KeySchema: [{ AttributeName: attr, KeyType: 'HASH' }],
        Projection: { ProjectionType: 'ALL' },
      })),
    }));
    await waitUntilTableExists({ client: rawClient, maxWaitTime: 30 }, { TableName: name });
    console.log(`+ ${name} creada (GSI: ${indexes.join(', ')})`);
  }
}

main().catch((err) => {
  console.error('Error creando tablas:', err.message);
  process.exit(1);
});
