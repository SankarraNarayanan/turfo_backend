const Joi = require('joi');
const moment = require('moment');
const jwt = require('jsonwebtoken');

const { responseHandler } = require('../helper/ResponseHandler');
const DynamoDb = require('../helper/dbQueryHelper');
const { removeIndexesFromArray, removeIndexesFromObject } = require('../helper/helper');

const table = process.env.TABLE;

class UserController {
    createTurfOwner = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Create Turf Owner API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);
        try {
            const schema = Joi.object({
                userName: Joi.string().required(),
                email: Joi.string().email().optional().allow('', null),
                phoneNumber: Joi.string().pattern(/^\d{10}$/).required().messages({
                    'string.pattern.base': 'Phone number must be exactly 10 digits',
                    'any.required': 'Phone number is required',
                }),
            });

            const accessUserRole = res.locals.userRole;
            if (accessUserRole !== 'ADMIN') {
                return apiError('Not authorized to perform this action', 403);
            }

            const { error } = schema.validate(req.body);
            if (error) return apiError(error.details[0].message, 400);

            const {
                userName, email, phoneNumber
            } = req.body;

            const existingUser = await DynamoDb.query({
                TableName: table,
                KeyConditionExpression: 'pk = :pk',
                ExpressionAttributeValues: {
                    ':pk': `USER#${phoneNumber}`
                }
            }).promise();

            if (existingUser.Count > 0) {
                return apiError('User already exists', 400);
            }
            const createdBy = res.locals.userId;

            await DynamoDb.put({
                TableName: table,
                Item: {
                    pk: `USER#${phoneNumber}`,
                    sk: `USER#${phoneNumber}`,
                    gsipk: 'USER#TURF_OWNER',
                    gsisk: 'USER#TURF_OWNER',
                    userName,
                    email: email || null,
                    phoneNumber,
                    userId: phoneNumber,
                    userRole: 'TURF_OWNER',
                    createdBy: createdBy,
                    createdAt: moment().valueOf(),
                    statusAttribute: 'ACTIVE'
                }
            }).promise();

            return apiSuccess('User created successfully');
        } catch (error) {
            return apiError('Internal Error', 500, error);
        }
    };

    createCustomer = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Create Customer API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);
        try {
            const phoneNumber = res.locals.phoneNumber;
            const schema = Joi.object({
                customerName: Joi.string().required(),
                email: Joi.string().email().optional(),
            });

            const { error } = schema.validate(req.body);
            if (error) return apiError(error.details[0].message, 400);

            const {
                customerName, email
            } = req.body;

            const existingUser = await DynamoDb.query({
                TableName: table,
                KeyConditionExpression: 'pk = :pk',
                ExpressionAttributeValues: {
                    ':pk': `USER#${phoneNumber}`
                }
            }).promise();

            if (existingUser.Count > 0) {
                return apiError('User already exists', 400);
            }

            const accessToken = jwt.sign(
                {
                    phoneNumber,
                    userRole: 'CUSTOMER',
                    customerName
                },
                process.env.ENCRYPTION_KEY,
                { expiresIn: '365d' }
            );

            const customerRecord = {
                pk: `USER#${phoneNumber}`,
                sk: `USER#${phoneNumber}`,
                gsipk: 'USER#CUSTOMER',
                gsisk: 'USER#CUSTOMER',
                customerName,
                email,
                phoneNumber,
                userRole: 'CUSTOMER',
                createdAt: moment().valueOf(),
                statusAttribute: 'ACTIVE'
            };

            await DynamoDb.put({
                TableName: table,
                Item: customerRecord,
                ConditionExpression: 'attribute_not_exists(pk)'
            }).promise();

            return apiSuccess('User created successfully', { phoneNumber, accessToken });
        } catch (error) {
            console.log('error', error);
            return apiError('Create user failed', 500, error);
        }
    };

    getUser = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Get User API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);
        try {
            let userDetails;
            const userRole = res.locals.userRole;
            console.log('user role: ', userRole);

            if (userRole === 'ADMIN') {
                const email = res.locals.email;
                userDetails = await DynamoDb.query({
                    TableName: table,
                    IndexName: 'gsipk1-gsisk1-index',
                    KeyConditionExpression: 'gsipk1 = :gsipk1',
                    ExpressionAttributeValues: {
                        ':gsipk1': `EMAIL#${email}`,
                    },
                    ProjectionExpression: 'customerName, userRole, email, phoneNumber, statusAttribute, userName'
                }).promise();
            } else {
                const phoneNumber = res.locals.phoneNumber;
                if (!phoneNumber) return apiError('Phone Number is required', 400);

                userDetails = await DynamoDb.query({
                    TableName: table,
                    KeyConditionExpression: 'pk = :pk',
                    ExpressionAttributeValues: {
                        ':pk': `USER#${phoneNumber}`,
                    },
                    ProjectionExpression: 'customerName, userRole, email, phoneNumber, statusAttribute, userName'
                }).promise();
            }
            console.log('user details: ', userDetails);
            if (!userDetails.Items[0]) return apiError('User not found', 404);
            userDetails = userDetails.Items[0];
            if (userDetails.statusAttribute !== 'ACTIVE') return apiError('User is not active', 404);
            return apiSuccess('User fetched successfully', removeIndexesFromObject(userDetails));
        } catch (error) {
            return apiError('Get user failed', 500, error);
        }
    };

    updateUser = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Update User API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);
        try {
            const schema = Joi.object({
                email: Joi.string().email().optional(),
                phoneNumber: Joi.string()
                    .pattern(/^\d{10}$/)
                    .optional()
                    .allow(null, '')
                    .messages({
                        'string.pattern.base': 'Phone number must be exactly 10 digits',
                    }),

            });

            const { error } = schema.validate(req.body);
            if (error) return apiError(error.details[0].message, 400);

            const userId = res.locals.userId;
            const updates = req.body;

            const updateExpression = [];
            const expressionAttributeValues = {};

            Object.keys(updates).forEach((key) => {
                updateExpression.push(`${key} = :${key}`);
                expressionAttributeValues[`:${key}`] = updates[key];
            });

            await DynamoDb.update({
                TableName: table,
                Key: {
                    pk: `USER#${userId}`,
                },
                UpdateExpression: `SET ${updateExpression.join(', ')}`,
                ExpressionAttributeValues: expressionAttributeValues
            }).promise();

            return apiSuccess('User updated successfully', { userId });
        } catch (error) {
            return apiError('Update user failed', 500, error);
        }
    };

    deleteUser = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Delete User API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);
        try {
            const userId = res.locals.phoneNumber;

            if (!userId) return apiError('UserId is required', 400);

            await DynamoDb.delete({
                TableName: table,
                Key: {
                    pk: `USER#${userId}`
                }
            }).promise();

            return apiSuccess('User deleted successfully', { userId });
        } catch (error) {
            return apiError('Delete user failed', 500, error);
        }
    };

    listUsers = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['List Users API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);
        try {
            const { role } = req.query;
            let params;
            if (!role) {
                params = {
                    TableName: table,
                    IndexName: process.env.GSI_INDEX_VALUE_0,
                    KeyConditionExpression: 'begins_with(gsipk, :gsipkPrefix)',
                    ExpressionAttributeValues: {
                        ':gsipkPrefix': 'USER'
                    }
                };
            } else if ((['ADMIN', 'TURF_OWNER', 'CUSTOMER'].includes(role))) {
                params = {
                    TableName: table,
                    IndexName: process.env.GSI_INDEX_VALUE_0,
                    KeyConditionExpression: 'gsipk = :gsipk',
                    ExpressionAttributeValues: {
                        ':gsipk': `USER#${role}`
                    },
                    ProjectionExpression: 'userId, userName, email, phoneNumber, statusAttribute'
                };
            } else {
                return apiError('Invalid role', 400);
            }
            const users = await DynamoDb.query(params).promise();
            if (role === 'TURF_OWNER') {
                const userDetails = users.Items;
                userDetails.forEach(async (user) => {
                    const turfParams = {
                        TableName: table,
                        IndexName: process.env.GSI_INDEX_VALUE_1,
                        KeyConditionExpression: 'gsipk1 = :gsipk1',
                        ExpressionAttributeValues: {
                            ':gsipk1': `TURF_OWNER#${user.userId}`
                        }
                    };
                    let turfDetails = await DynamoDb.query(turfParams).promise();
                    if (turfDetails && turfDetails.Items) {
                        user.turfDetails = turfDetails.Items;
                    }
                });
            }
            return apiSuccess('Users fetched successfully', removeIndexesFromArray(users.Items));
        } catch (error) {
            return apiError('List users failed', 500, error);
        }
    };
}

module.exports = new UserController();
