require('dotenv').config();
const { defaultProvider } = require('@aws-sdk/credential-provider-node');

let provider;
const accessKeyId = process.env.AWS_ACCESS_KEY_ID;
const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY;

if (accessKeyId && secretAccessKey) {
    provider = {
        accessKeyId: accessKeyId,
        secretAccessKey: secretAccessKey
    };
} else {
    provider = defaultProvider();
}
module.exports = provider;
