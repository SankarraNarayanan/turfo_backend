const moment = require('moment');
const { responseHandler } = require('../helper/ResponseHandler');
const DynamoDb = require('../helper/dbQueryHelper');

const table = process.env.TABLE;

class CommonController {
    getHomePageEnhanced = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Get Home Page API Enhanced', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);

        try {
            const customerId = res.locals.phoneNumber;
            const { limit = 10 } = req.query;

            const [customerResult, promotedTurfsResult] = await Promise.all([
                DynamoDb.get({
                    TableName: table,
                    Key: { pk: `USER#${customerId}`, sk: `USER#${customerId}` },
                    ProjectionExpression: 'phoneNumber, customerName'
                }).promise(),

                DynamoDb.query({
                    TableName: table,
                    IndexName: process.env.GSI_INDEX_VALUE_0,
                    KeyConditionExpression: 'gsipk = :gsipk',
                    ExpressionAttributeValues: {
                        ':gsipk': 'TURF',
                    },
                    ScanIndexForward: false,
                    ProjectionExpression: 'sports, turfType, turfImages, fieldSize, bookingEndTime, turfId, turfCapacity, turfLocation, facilities, basePrice, createdAt, statusAttribute, maxPlayerCount, quality, bookingStartTime, turfName, updatedAt, turfOwnerId, turfDescription',
                    Limit: parseInt(limit, 10) * 2
                }).promise()
            ]);

            const customer = customerResult.Item;
            const customerName = customer ?
                (customer.customerName?.trim() ||
                    'Guest User') : 'Guest User';

            const promotedTurfs = promotedTurfsResult.Items || [];

            return apiSuccess('Home page data fetched', {
                customerName,
                promotedTurfs,
            });

        } catch (error) {
            return apiError('Get home page data failed', 500, error);
        }
    };
}

module.exports = new CommonController();
