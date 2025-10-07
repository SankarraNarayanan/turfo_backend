const moment = require('moment');
const Joi = require('joi');
const { v4: uuidv4 } = require('uuid');
const { responseHandler } = require('../helper/ResponseHandler');
const DynamoDb = require('../helper/dbQueryHelper');
const table = process.env.TABLE;
const getCreateNotificationSchema = () => Joi.object({
    title: Joi.string().required().min(1).max(200)
        .messages({
            'string.empty': 'Title is required',
            'string.min': 'Title must not be empty',
            'string.max': 'Title must not exceed 200 characters'
        }),
    content: Joi.string().required().min(1).max(1000)
        .messages({
            'string.empty': 'Content is required',
            'string.min': 'Content must not be empty',
            'string.max': 'Content must not exceed 1000 characters'
        }),
    imageUrl: Joi.string().uri().optional().allow('', null)
        .messages({
            'string.uri': 'Image URL must be a valid URL'
        }),
    notificationType: Joi.string().valid('IN_APP')
});
const generateNotificationId = () => `NOTIF-${moment().format('YYMMDD-HHmmss')}-${uuidv4().split('-')[0]}`;

const buildNotificationItem = (data) => {
    const notificationId = generateNotificationId();
    let createdAt = moment().valueOf();
    const createdAtISO = moment().toISOString();
    createdAt = createdAt.toString();
    return {
        pk: notificationId,
        sk: notificationId,
        gsipk: 'NOTIFICATION',
        gsisk: createdAt,
        notificationId,
        title: data.title,
        content: data.content,
        imageUrl: data.imageUrl || null,
        notificationType: data.notificationType,
        createdAt,
        createdAtISO,
        isActive: true,
    };
};

class NotificationController {
    async createNotification(req, res) {
        const [API_NAME, API_ENTRY_TIME] = ['Create Notification API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);

        try {
            // Validate request body
            const schema = getCreateNotificationSchema();
            const { error } = schema.validate(req.body);
            if (error) return apiError(error.details[0].message, 400);

            // Build notification item
            const notificationItem = buildNotificationItem(req.body);

            // Store notification in DynamoDB
            const putParams = {
                TableName: table,
                Item: notificationItem,
                ConditionExpression: 'attribute_not_exists(pk)'
            };

            const result = await DynamoDb.put(putParams).promise();
            if (result.$metadata.httpStatusCode !== 200) {
                throw new Error('Failed to create notification');
            }

            // Prepare response data
            const responseData = {
                notificationId: notificationItem.notificationId,
                title: notificationItem.title,
                content: notificationItem.content,
                imageUrl: notificationItem.imageUrl,
                notificationType: notificationItem.notificationType,
                createdAt: notificationItem.createdAtISO,
                isActive: notificationItem.isActive
            };

            return apiSuccess('Notification created successfully', responseData);

        } catch (error) {
            console.error('Error creating notification:', error);
            return apiError('Error creating notification', 500, error);
        }
    }

    async getNotifications(req, res) {
        const [API_NAME, API_ENTRY_TIME] = ['Get Notifications API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);

        try {
            // Get query parameters for pagination
            const { page = 1, limit = 20 } = req.query;
            const pageNum = parseInt(page, 10);
            const limitNum = parseInt(limit, 10);

            // Validate pagination parameters
            if (pageNum < 1 || limitNum < 1 || limitNum > 100) {
                return apiError('Invalid pagination parameters. Page must be >= 1 and limit must be between 1-100', 400);
            }

            // Query all notifications
            const queryParams = {
                TableName: table,
                IndexName: process.env.GSI_INDEX_VALUE_0, // Assuming this is your GSI
                KeyConditionExpression: 'gsipk = :gsipk',
                ExpressionAttributeValues: {
                    ':gsipk': 'NOTIFICATION'
                },
                FilterExpression: 'isActive = :isActive',
                // ExpressionAttributeValues: {
                //     ':gsipk': 'NOTIFICATION',
                //     ':isActive': true
                // },
                ScanIndexForward: false
            };

            const result = await DynamoDb.query(queryParams).promise();
            const allNotifications = result.Items || [];

            // Apply pagination
            const startIndex = (pageNum - 1) * limitNum;
            const endIndex = startIndex + limitNum;
            const paginatedNotifications = allNotifications.slice(startIndex, endIndex);

            // Format response
            const formattedNotifications = paginatedNotifications.map((notification) => ({
                notificationId: notification.notificationId,
                title: notification.title,
                content: notification.content,
                imageUrl: notification.imageUrl,
                notificationType: notification.notificationType,
                createdAt: notification.createdAt,
                createdAtISO: notification.createdAtISO,
                isActive: notification.isActive
            }));

            // Calculate pagination info
            const totalNotifications = allNotifications.length;
            const totalPages = Math.ceil(totalNotifications / limitNum);
            const hasMore = pageNum < totalPages;

            const responseData = {
                notifications: formattedNotifications,
                pagination: {
                    currentPage: pageNum,
                    totalPages,
                    limit: limitNum,
                    totalNotifications,
                    hasMore
                }
            };

            return apiSuccess('Notifications retrieved successfully', responseData);

        } catch (error) {
            console.error('Error fetching notifications:', error);
            return apiError('Error fetching notifications', 500, error);
        }
    }

    async getNotificationById(req, res) {
        const [API_NAME, API_ENTRY_TIME] = ['Get Notification By ID API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);

        try {
            const { notificationId } = req.params;

            // Validate notification ID
            if (!notificationId) {
                return apiError('Notification ID is required', 400);
            }

            // Get notification from DynamoDB
            const getParams = {
                TableName: table,
                Key: {
                    pk: notificationId,
                    sk: notificationId
                }
            };

            const result = await DynamoDb.get(getParams).promise();
            if (!result.Item) {
                return apiError('Notification not found', 404);
            }

            const notification = result.Item;

            // Check if notification is active
            if (!notification.isActive) {
                return apiError('Notification is not active', 404);
            }

            // Format response
            const responseData = {
                notificationId: notification.notificationId,
                title: notification.title,
                content: notification.content,
                imageUrl: notification.imageUrl,
                notificationType: notification.notificationType,
                createdAt: notification.createdAt,
                createdAtISO: notification.createdAtISO,
                isActive: notification.isActive
            };

            return apiSuccess('Notification retrieved successfully', responseData);

        } catch (error) {
            console.error('Error fetching notification:', error);
            return apiError('Error fetching notification', 500, error);
        }
    }
}

// Export the class
module.exports = new NotificationController();
