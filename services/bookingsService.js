const DynamoDb = require('../helper/dbQueryHelper');
async function fetchCustomerBookings(customerId) {
    try {
        const bookingsParams = {
            TableName: process.env.BOOKING_TABLE,
            IndexName: process.env.GSI_INDEX_VALUE_0,
            KeyConditionExpression: 'gsipk = :gsipk',
            ExpressionAttributeValues: {
                ':gsipk': `CUSTOMER#${customerId}`
            },
            Select: 'COUNT'
        };
        const result = await DynamoDb.query(bookingsParams).promise();
        return result.Count || 0;
    } catch (error) {
        throw new Error(`Error fetching bookings for customer ${customerId}: ${error.message}`);
    }
}
async function getGoldenHoursByTurfIdService(turfId) {
    try {
        // Construct the primary key
        const primaryKey = `GOLDEN_HRS#${turfId}`;

        // DynamoDB query parameters
        const params = {
            TableName: process.env.TABLE,
            KeyConditionExpression: 'pk = :pk',
            ExpressionAttributeValues: {
                ':pk': primaryKey
            }
        };
        console.log('Fetching record with pk:', primaryKey);

        // Execute the query
        const result = await DynamoDb.query(params).promise();
        console.log(result);
        // Check if record exists
        if (result.Count === 0) {
            return [];
        }

        // Return the record
        return result.Items;
    } catch (error) {
        throw new Error(`Error fetching Golden Hrs of the turf ${turfId}: ${error.message}`);
    }
}
module.exports = {
    fetchCustomerBookings,
    getGoldenHoursByTurfIdService
};
