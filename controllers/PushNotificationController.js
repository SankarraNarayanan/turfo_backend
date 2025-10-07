const admin = require('firebase-admin');
const DynamoDb = require('../helper/dbQueryHelper');

// Initialize Firebase Admin SDK (do this once in your app)
if (!admin.apps.length) {
    const serviceAccount = require('../turfo-e872f-firebase-adminsdk-fbsvc-c2233c73f9.json');
    admin.initializeApp({
        credential: admin.credential.cert(serviceAccount),
        databaseURL: process.env.FIREBASE_DATABASE_URL
    });
}

class PushNotificationController {
    constructor() {
        // Bind all methods that use 'this'
        this.sendNotification = this.sendNotification.bind(this);
        this.getCustomerTokenInfo = this.getCustomerTokenInfo.bind(this);
        this.removeToken = this.removeToken.bind(this);
    }

    // Send notification to specific customer
    async sendNotification(req, res) {
        try {
            const {
                phoneNumber, title, body, data = {}, priority = 'normal'
            } = req.body;

            if (!phoneNumber || !title || !body) {
                return res.status(400).json({
                    success: false,
                    error: 'phoneNumber, title, and body are required'
                });
            }

            // Get customer's FCM token from DynamoDB
            let tokenData = await this.getCustomerTokenData(phoneNumber);
            tokenData = tokenData[0];
            if (!tokenData || !tokenData.fcmToken) {
                return res.status(404).json({
                    success: false,
                    error: 'Customer FCM token not found'
                });
            }

            const message = {
                notification: {
                    title,
                    body
                },
                data: {
                    ...data,
                    phoneNumber: phoneNumber.toString(),
                    timestamp: new Date().toISOString()
                },
                android: {
                    priority: priority,
                    notification: {
                        sound: 'default',
                        channelId: 'default',
                        icon: 'ic_notification',
                        color: '#FF0000'
                    }
                },
                apns: {
                    payload: {
                        aps: {
                            sound: 'default',
                            badge: 1,
                            alert: {
                                title,
                                body
                            }
                        }
                    }
                },
                token: tokenData.fcmToken
            };

            const response = await admin.messaging().send(message);

            // Log notification in DynamoDB for tracking
            await this.logNotification(phoneNumber, title, body, data, response);
            res.status(200).json({
                success: true,
                message: 'Notification sent successfully',
                messageId: response
            });

        } catch (error) {
            console.error('Error sending notification:', error);
            res.status(500).json({
                success: false,
                error: 'Failed to send notification'
            });
        }
    }
    async getCustomerTokenInfo(req, res) {
        try {
            const { customerId } = req.params;

            if (!customerId) {
                return res.status(400).json({
                    success: false,
                    error: 'customerId is required'
                });
            }

            const tokenData = await this.getCustomerTokenData(customerId);

            if (!tokenData) {
                return res.status(404).json({
                    success: false,
                    error: 'Customer token not found'
                });
            }
            const response = {
                customerId: tokenData.customerId,
                deviceInfo: tokenData.deviceInfo,
                subscribedTopics: tokenData.subscribedTopics || [],
                isActive: tokenData.isActive,
                createdAt: tokenData.createdAt,
                updatedAt: tokenData.updatedAt,
                tokenPreview: tokenData.fcmToken ? tokenData.fcmToken.substring(0, 20) + '...' : null
            };

            res.status(200).json({
                success: true,
                tokenInfo: response
            });

        } catch (error) {
            console.error('Error fetching customer token info:', error);
            res.status(500).json({
                success: false,
                error: 'Failed to fetch customer token info'
            });
        }
    }

    // Remove FCM token (when user logs out or uninstalls app)
    async removeToken(req, res) {
        try {
            const { customerId } = req.body;

            if (!customerId) {
                return res.status(400).json({
                    success: false,
                    error: 'customerId is required'
                });
            }

            await this.removeCustomerToken(customerId);

            res.status(200).json({
                success: true,
                message: 'FCM token removed successfully'
            });

        } catch (error) {
            console.error('Error removing FCM token:', error);
            res.status(500).json({
                success: false,
                error: 'Failed to remove FCM token'
            });
        }
    }

    // Helper Methods

    async checkCustomerExists(customerId) {
        try {
            const params = {
                TableName: process.env.CUSTOMERS_TABLE || 'customers',
                Key: { customerId }
            };

            const result = await docClient.send(new GetCommand(params));
            return !!result.Item;
        } catch (error) {
            console.error('Error checking customer existence:', error);
            return false;
        }
    }

    async getCustomerTokenData(phoneNumber) {
        try {
            const params = {
                TableName: process.env.TABLE,
                KeyConditionExpression: 'pk = :pk and sk = :sk',
                ExpressionAttributeValues: {
                    ':pk': 'USER#FCM',
                    ':sk': `USER#FCM#${phoneNumber}`
                }
            };

            const result = await DynamoDb.query(params).promise();
            return result.Items;
        } catch (error) {
            console.error('Error getting customer token data:', error);
            return null;
        }
    }

    async handleFailedTokens(responses, tokens, customerIds) {
        try {
            for (let i = 0; i < responses.length; i++) {
                const response = responses[i];
                if (!response.success && response.error) {
                    const errorCode = response.error.code;
                    if (errorCode === 'messaging/invalid-registration-token' ||
              errorCode === 'messaging/registration-token-not-registered') {
                        // Mark corresponding customer token as inactive
                        if (customerIds[i]) {
                            await this.markTokenInactive(customerIds[i]);
                        }
                    }
                }
            }
        } catch (error) {
            console.error('Error handling failed tokens:', error);
        }
    }

    async logNotification(phoneNumber, title, body, data, messageId) {
        try {
            const params = {
                TableName: process.env.TABLE,
                Item: {
                    pk: `PUSH_NOTIFICATION#${phoneNumber}`,
                    sk: `PUSH_NOTIFICATION#${phoneNumber}`,
                    notificationId: `${phoneNumber}_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`,
                    phoneNumber,
                    title,
                    body,
                    data,
                    messageId,
                    status: 'sent',
                    timestamp: new Date().toISOString(),
                    type: 'individual'
                }
            };

            await DynamoDb.put(params);
        } catch (error) {
            console.error('Error logging notification:', error);
        }
    }
}

module.exports = new PushNotificationController();
