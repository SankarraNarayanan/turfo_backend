const moment = require('moment');
const Joi = require('joi');
const { v4: uuidv4 } = require('uuid');
const { responseHandler } = require('../helper/ResponseHandler');
const DynamoDb = require('../helper/dbQueryHelper');
const { removeIndexesFromArray, removeIndexesFromObject } = require('../helper/helper');

const table = process.env.TABLE;

class TurfController {
    createTurf = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Create Turf API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);
        try {
            const { userRole } = res.locals;

            if (userRole === 'CUSTOMER') {
                return apiError('Not authorized to perform this action', 403);
            }

            const schema = Joi.object({
                turfName: Joi.string().required(),
                bookingStartTime: Joi.number().required(),
                bookingEndTime: Joi.number().required(),
                isAdvancePaymentAllowed: Joi.boolean().required(),
                advancePrice: Joi.number().when('isAdvancePaymentAllowed', { is: true, then: Joi.required(), otherwise: Joi.forbidden() }),
                isFullPaymentAllowed: Joi.boolean().required(),
                basePrice: Joi.number().when('isFullPaymentAllowed', { is: true, then: Joi.required(), otherwise: Joi.forbidden() }),
                maxPlayerCount: Joi.number().required(),
                turfCapacity: Joi.string().required(),
                quality: Joi.string().required(),
                turfType: Joi.string().required(),
                fieldSize: Joi.string().required(),
                sports: Joi.string().required(),
                facilities: Joi.string().required(),
                turfLocation: Joi.string().required(),
                turfMapUrl: Joi.string().uri().required(),
                turfDescription: Joi.string().required(),
                turfOwnerId: userRole === 'ADMIN' ? Joi.string().required() : Joi.forbidden()
            });

            const { error } = schema.validate(req.body);
            if (error) return apiError(error.details[0].message, 400);

            const {
                turfName, bookingStartTime, bookingEndTime, isAdvancePaymentAllowed, advancePrice, isFullPaymentAllowed, basePrice, turfMapUrl,
                turfCapacity, quality, turfType, fieldSize, sports, facilities, turfLocation, turfDescription, maxPlayerCount
            } = req.body;

            const turfId = uuidv4();
            const turfOwnerId = userRole === 'ADMIN' ? req.body.turfOwnerId : res.locals.phoneNumber;

            const existingTurf = await DynamoDb.query({
                TableName: table,
                KeyConditionExpression: 'pk = :pk',
                ExpressionAttributeValues: {
                    ':pk': `TURF#${turfId}`
                }
            }).promise();

            if (existingTurf.Items[0]) return apiError('Turf already exists', 400);
            await DynamoDb.put({
                TableName: table,
                Item: {
                    pk: `TURF#${turfId}`,
                    sk: `TURF#${turfId}`,
                    gsipk: 'TURF',
                    gsisk: 'TURF',
                    gsipk1: `TURF_OWNER#${turfOwnerId}`,
                    gsisk1: `TURF_OWNER#${turfOwnerId}`,
                    turfId,
                    turfName,
                    bookingStartTime,
                    bookingEndTime,
                    maxPlayerCount,
                    isAdvancePaymentAllowed,
                    advancePrice: isAdvancePaymentAllowed ? advancePrice : 0,
                    isFullPaymentAllowed,
                    basePrice: isFullPaymentAllowed ? basePrice : 0,
                    turfCapacity,
                    quality,
                    turfType,
                    fieldSize,
                    sports,
                    facilities,
                    turfLocation,
                    turfDescription,
                    turfOwnerId,
                    turfMapUrl,
                    statusAttribute: 'ACTIVE',
                    createdAt: moment().valueOf(),
                    updatedAt: moment().valueOf()
                }
            }).promise();

            return apiSuccess('Turf created successfully', { turfId });
        } catch (error) {
            return apiError('Create turf failed', 500, error);
        }
    };

    getTurf = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Get Turf API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);
        try {
            const { turfId } = req.params;

            if (!turfId) return apiError('TurfId is required', 400);

            const turf = await DynamoDb.query({
                TableName: table,
                KeyConditionExpression: 'pk = :pk',
                ExpressionAttributeValues: {
                    ':pk': `TURF#${turfId}`
                }
            }).promise();

            if (!turf.Items[0]) return apiError('Turf not found', 404);

            return apiSuccess('Turf fetched successfully', removeIndexesFromObject(turf.Items[0]));
        } catch (error) {
            return apiError('Get turf failed', 500, error);
        }
    };

    listAllTurfs = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Get Turf API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);

        try {
            const turfList = await DynamoDb.query({
                TableName: table,
                IndexName: process.env.GSI_INDEX_VALUE_0,
                KeyConditionExpression: 'gsipk = :gsipk',
                ExpressionAttributeValues: {
                    ':gsipk': 'TURF'
                }
            }).promise();

            if (turfList.Items.length === 0) {
                return apiSuccess('Turf fetched successfully', []);
            }

            const uniqueTurfOwnerIds = [...new Set(turfList.Items.map((turf) => turf.turfOwnerId))];
            const turfOwners = {};
            const ownerPromises = uniqueTurfOwnerIds.map(async (ownerId) => {
                try {
                    const turfOwner = await DynamoDb.get({
                        TableName: table,
                        Key: {
                            pk: `USER#${ownerId}`,
                            sk: `USER#${ownerId}`
                        }
                    }).promise();

                    turfOwners[ownerId] = turfOwner.Item || null;
                } catch (ownerError) {
                    console.error(`Error fetching owner ${ownerId}:`, ownerError);
                    turfOwners[ownerId] = null;
                }
            });

            await Promise.all(ownerPromises);
            const turfListWithOwnerDetails = turfList.Items.map((turf) => ({
                ...turf,
                turfOwner: removeIndexesFromObject(turfOwners[turf.turfOwnerId])
            }));

            return apiSuccess('Turf fetched successfully', removeIndexesFromArray(turfListWithOwnerDetails));
        } catch (error) {
            return apiError('Get turf failed', 500, error);
        }
    };

    getTurfsByTurfOwner = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Get Turf by urf owner API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);
        try {
            const { phoneNumber, userRole } = res.locals;
            if (userRole !== 'TURF_OWNER') {
                return apiError('Not authorized to perform this action', 403);
            }

            const turf = await DynamoDb.query({
                TableName: table,
                IndexName: process.env.GSI_INDEX_VALUE_1,
                KeyConditionExpression: 'gsipk1 = :gsipk1',
                ExpressionAttributeValues: {
                    ':gsipk1': `TURF_OWNER#${phoneNumber}`
                }
            }).promise();

            return apiSuccess('Turf fetched successfully', removeIndexesFromArray(turf.Items));
        } catch (error) {
            return apiError('Get turf failed', 500, error);
        }
    };

    updateTurf = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Update Turf API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);

        const { userRole } = res.locals;
        if (userRole === 'CUSTOMER') {
            return apiError('Not authorized to perform this action', 403);
        }
        try {
            const schema = Joi.object({
                turfId: Joi.string().guid({ version: ['uuidv4'] }).required(),
                turfName: Joi.string().optional(),
                turfImages: Joi.array().optional().items(Joi.string()),
                bookingStartTime: Joi.number().optional(),
                bookingEndTime: Joi.number().optional(),
                basePrice: Joi.number().optional(),
                maxPlayerCount: Joi.number().optional(),
                turfCapacity: Joi.string().optional(),
                quality: Joi.string().optional(),
                turfType: Joi.string().optional(),
                fieldSize: Joi.string().optional(),
                sports: Joi.string().optional(),
                facilities: Joi.string().optional(),
                turfLocation: Joi.string().optional(),
                turfDescription: Joi.string().optional(),
                statusAttribute: Joi.string().valid('ACTIVE', 'INACTIVE')
            });

            const { error } = schema.validate(req.body);
            if (error) return apiError(error.details[0].message, 400);

            const { turfId } = req.body;
            const updates = req.body;

            const updateExpression = [];
            const expressionAttributeValues = {};

            Object.keys(updates).forEach((key) => {
                updateExpression.push(`${key} = :${key}`);
                expressionAttributeValues[`:${key}`] = updates[key];
            });

            updateExpression.push('updatedAt = :updatedAt');
            expressionAttributeValues[':updatedAt'] = moment().valueOf();

            await DynamoDb.update({
                TableName: table,
                Key: {
                    pk: `TURF#${turfId}`,
                    sk: `TURF#${turfId}`
                },
                UpdateExpression: `SET ${updateExpression.join(', ')}`,
                ExpressionAttributeValues: expressionAttributeValues
            }).promise();

            return apiSuccess('Turf updated successfully', { turfId });
        } catch (error) {
            return apiError('Update turf failed', 500, error);
        }
    };
}

module.exports = new TurfController();
