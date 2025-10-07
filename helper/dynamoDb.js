const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient } = require('@aws-sdk/lib-dynamodb');
const defaultProvider = require('./defaultProvider');
require('dotenv').config();

try {
    const client = new DynamoDBClient({
        region: process.env.REGION,
        credentials: defaultProvider
    });
    const ddbDocClient = DynamoDBDocumentClient.from(client);
    console.log('[INFO] connected To DynamoDB');
    module.exports = ddbDocClient;
} catch (error) {
    console.error('[ERROR] in connecting To DynamoDB', error);
}
