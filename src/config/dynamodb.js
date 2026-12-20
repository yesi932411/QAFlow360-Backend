'use strict';

const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient } = require('@aws-sdk/lib-dynamodb');
const config = require('./env');

const clientOptions = { region: config.dynamo.region };
if (config.dynamo.endpoint) {
  clientOptions.endpoint = config.dynamo.endpoint;
  // DynamoDB Local acepta cualquier credencial; en AWS se usan las del rol IAM de Lambda.
  clientOptions.credentials = {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID || 'local',
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || 'local',
  };
}

const rawClient = new DynamoDBClient(clientOptions);
const docClient = DynamoDBDocumentClient.from(rawClient, {
  marshallOptions: { removeUndefinedValues: true },
});

module.exports = { rawClient, docClient };
