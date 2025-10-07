const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const {
    DynamoDBDocumentClient, QueryCommand, UpdateCommand, PutCommand,
    TransactWriteCommand, GetCommand, BatchGetCommand, BatchWriteCommand, DeleteCommand
} = require('@aws-sdk/lib-dynamodb');
// const defaultProvider = require('./defaultProvider');
const client = new DynamoDBClient({
    region: process.env.REGION,
    // credentials: defaultProvider
});
const docClient = DynamoDBDocumentClient.from(client, {
    marshallOptions: {
        removeUndefinedValues: true
    }
});

function createCommand(command, callback) {
    if (!callback) {
        return {
            promise: function () {
                return docClient.send(command);
            }
        };
    }
    return docClient.send(command, callback);
}
let dbExport = (function () {
    let query = function (params, callback) {
        const command = new QueryCommand(params);
        return createCommand(command, callback);
    };
    let update = function (params, callback) {
        const command = new UpdateCommand(params);
        return createCommand(command, callback);
    };
    let put = function (params, callback) {
        const command = new PutCommand(params);
        return createCommand(command, callback);
    };
    let transactWrite = function (params, callback) {
        const command = new TransactWriteCommand(params);
        return createCommand(command, callback);
    };
    let get = function (params, callback) {
        const command = new GetCommand(params);
        return createCommand(command, callback);
    };
    let batchGet = function (params, callback) {
        const command = new BatchGetCommand(params);
        return createCommand(command, callback);
    };
    let batchWrite = function (params, callback) {
        const command = new BatchWriteCommand(params);
        return createCommand(command, callback);
    };
    let deleteItem = function (params, callback) {
        const command = new DeleteCommand(params);
        return createCommand(command, callback);
    };
    return {
        query: query,
        put: put,
        update: update,
        transactWrite: transactWrite,
        get: get,
        batchGet: batchGet,
        batchWrite: batchWrite,
        delete: deleteItem
    };
}());

module.exports = dbExport;
