/*
 * Trinom Digital Pvt Ltd ("COMPANY") CONFIDENTIAL                             *
 * Copyright (c) 2025 Trinom Digital Pvt Ltd, All rights reserved              *
 *                                                                             *
 * NOTICE:  All information contained herein is, and remains the property      *
 * of COMPANY. The intellectual and technical concepts contained herein are    *
 * proprietary to COMPANY and may be covered by Indian and Foreign Patents,    *
 * patents in process, and are protected by trade secret or copyright law.     *
 * Dissemination of this information or reproduction of this material is       *
 * strictly forbidden unless prior written permission is obtained from         *
 * COMPANY. Access to the source code contained herein is hereby forbidden     *
 * to anyone except current COMPANY employees, managers or contractors who     *
 * have executed Confidentiality and Non-disclosure agreements explicitly      *
 * covering such access.                                                       *
 *                                                                             *
 * The copyright notice above does not evidence any actual or intended         *
 * publication or disclosure of this source code, which includes               *
 * information that is confidential and/or proprietary, and is a trade secret, *
 * of COMPANY. ANY REPRODUCTION, MODIFICATION, DISTRIBUTION, PUBLIC            *
 * PERFORMANCE, OR PUBLIC DISPLAY OF OR THROUGH USE OF THIS SOURCE CODE        *
 * WITHOUT THE EXPRESS WRITTEN CONSENT OF COMPANY IS STRICTLY PROHIBITED,      *
 * AND IN VIOLATION OF APPLICABLE LAWS AND INTERNATIONAL TREATIES. THE         *
 * RECEIPT OR POSSESSION OF THIS SOURCE CODE AND/OR RELATED INFORMATION DOES   *
 * NOT CONVEY OR IMPLY ANY RIGHTS TO REPRODUCE, DISCLOSE OR DISTRIBUTE ITS     *
 * CONTENTS, OR TO MANUFACTURE, USE, OR SELL ANYTHING THAT IT MAY DESCRIBE,    *
 * IN WHOLE OR IN PART.                                                        *
 *                                                                             *
 * File: /controllers/OtpController.js                                         *
 * Project: turfo_backend                                                      *
 * Created Date: Tuesday, July 22nd 2025, 9:11:22 pm                           *
 * Author: Vishnu <vishnu@codestax.ai>                                         *
 * -----                                                                       *
 * Last Modified:                                                              *
 * Modified By:                                                                *
 * -----                                                                       *
 * Any app that can be written in JavaScript,                                  *
 *     will eventually be written in JavaScript !!                             *
 * -----                                                                       *
 * HISTORY:                                                                    *
 * Date         By  Comments                                                   *
 * --------------------------------------------------------------------------- *
 */

const moment = require('moment');
const Joi = require('joi');
const jwt = require('jsonwebtoken');
const axios = require('axios').default;
const { responseHandler } = require('../helper/ResponseHandler');
const DynamoDb = require('../helper/dbQueryHelper');

const validatePhoneNumber = (phoneNumber) => {
    const cleanNumber = phoneNumber.replace(/[\s\-()]/g, '');

    const patterns = {
        withPlusCode: /^\+91[6-9]\d{9}$/,
        withCode: /^91[6-9]\d{9}$/,
        withoutCode: /^[6-9]\d{9}$/
    };

    let isValid = false;
    let formattedNumber = '';
    let errorMessage = '';

    if (!cleanNumber) {
        errorMessage = 'Phone number is required';
    } else if (patterns.withPlusCode.test(cleanNumber)) {
        isValid = true;
        formattedNumber = cleanNumber;
    } else if (patterns.withCode.test(cleanNumber)) {
        isValid = true;
        formattedNumber = '+' + cleanNumber;
    } else if (patterns.withoutCode.test(cleanNumber)) {
        isValid = true;
        formattedNumber = '+91' + cleanNumber;
    } else {
        errorMessage = 'Invalid Indian phone number format';

        if (cleanNumber.length < 10) {
            errorMessage = 'Phone number must be at least 10 digits';
        } else if (cleanNumber.length > 13) {
            errorMessage = 'Phone number is too long';
        } else if (!/^(\+91|91)?[6-9]/.test(cleanNumber)) {
            errorMessage = 'Phone numbers must start with 6, 7, 8, or 9';
        }
    }

    return {
        isValid,
        formattedNumber: isValid ? formattedNumber : '',
        originalNumber: phoneNumber,
        cleanNumber,
        errorMessage
    };
};

const indianPhoneSchema = {
    phoneNumber: Joi.string()
        .custom((value, helpers) => {
            const validation = validatePhoneNumber(value);
            if (!validation.isValid) {
                return helpers.error('any.invalid', { message: validation.errorMessage });
            }
            return validation.formattedNumber;
        })
        .required()
        .messages({
            'any.invalid': '{#message}',
            'string.empty': 'Phone number is required'
        })
};

const table = process.env.TABLE;
class OtpController {
    sendOtp = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Send OTP API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);

        try {
            const schema = Joi.object({
                phoneNumber: indianPhoneSchema.phoneNumber
            });

            const { error, value } = schema.validate(req.body);
            if (error) return apiError(error.details[0].message, 400);

            const { phoneNumber } = req.body;
            const isTVC = req.query.isTVC;
            if (isTVC) {
                const existingUser = await DynamoDb.query({
                    TableName: table,
                    KeyConditionExpression: 'pk = :pk',
                    ExpressionAttributeValues: {
                        ':pk': `USER#${value.phoneNumber}`,
                    }
                }).promise();
                console.log('[INFO] existing user details', existingUser);
                if (existingUser.Count == 0) {
                    return apiError('User Does Not Exisits', 404);
                }
                let userRole = existingUser.Items[0].userRole;
                if (userRole !== 'TURF_OWNER') {
                    return apiError('Turf Customer cannot login with TVC', 400);
                }
            }
            const options = {
                method: 'POST',
                url: `${process.env.MSG91_API_URL}/otp`,
                params: {
                    otp_expiry: '15',
                    template_id: process.env.MSG91_TEMPLATE_ID,
                    mobile: value.phoneNumber,
                    authkey: process.env.MSG91_AUTH_KEY,
                    realTimeResponse: '1'
                },
                headers: { 'Content-Type': 'application/JSON', 'content-type': 'application/json' }
            };

            const { data } = await axios.request(options);

            console.log('[INFO] OTP sent details', data);

            return apiSuccess('OTP sent successfully', { phoneNumber });
        } catch (error) {
            return apiError('Error sending OTP', 500, error);
        }
    };

    verifyOtp = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Verify OTP API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);

        try {
            const schema = Joi.object({
                phoneNumber: indianPhoneSchema.phoneNumber,
                otp: Joi.string().required(),
                fcmToken: Joi.string().optional(),
                deviceInfo: Joi.object({
                    platform: Joi.string().optional(),
                    version: Joi.string().optional(),
                    deviceId: Joi.string().optional(),
                    appVersion: Joi.string().optional()
                }).optional()
            });
            const { error, value } = schema.validate(req.body);
            if (error) return apiError(error.details[0].message, 400);

            const {
                phoneNumber, otp, fcmToken, deviceInfo = {}
            } = value;

            const options = {
                method: 'GET',
                url: `${process.env.MSG91_API_URL}/otp/verify`,
                params: { otp, mobile: phoneNumber },
                headers: { authkey: process.env.MSG91_AUTH_KEY }
            };

            const { data } = await axios.request(options);

            const otpValid = data.type === 'success';

            if (!otpValid) {
                return apiError('Invalid or expired OTP', 400);
            }

            const existingUser = await DynamoDb.query({
                TableName: table,
                KeyConditionExpression: 'pk = :pk',
                ExpressionAttributeValues: {
                    ':pk': `USER#${phoneNumber}`
                }
            }).promise();

            const [userDetails] = existingUser.Items;
            console.log('[INFO] user details', userDetails);
            // Storing the FCM token if provided
            if (fcmToken && deviceInfo) {
                const tokenData = {
                    pk: 'USER#FCM',
                    sk: `USER#FCM#${phoneNumber}`,
                    gsipk: 'USER#TURF_OWNER',
                    gsisk: 'USER#TURF_OWNER#FCM',
                    fcmToken,
                    deviceInfo: {
                        platform: deviceInfo.platform || 'unknown',
                        version: deviceInfo.version || 'unknown',
                        deviceId: deviceInfo.deviceId || 'unknown',
                        appVersion: deviceInfo.appVersion || 'unknown'
                    },
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString(),
                    isActive: true,
                    ttl: Math.floor(Date.now() / 1000) + (90 * 24 * 60 * 60)
                };

                const params = {
                    TableName: process.env.TABLE,
                    Item: tokenData
                };

                let updateFcm = await DynamoDb.put(params).promise();
                if (updateFcm.$metadata.httpStatusCode !== 200) {
                    throw new Error('Failed to register FCM token');
                }
            }
            let token = jwt.sign(
                { phoneNumber, tokenType: 'temp' },
                process.env.ENCRYPTION_KEY,
                {
                    expiresIn: '24h',
                    issuer: 'Turfo'
                }
            );
            if (existingUser.Count > 0) {
                token = jwt.sign(
                    {
                        phoneNumber,
                        userRole: userDetails.userRole,
                        customerName: userDetails.customerName
                    },
                    process.env.ENCRYPTION_KEY,
                    {
                        expiresIn: '365d',
                        issuer: 'Turfo'
                    }
                );
            }

            const response = {
                phoneNumber,
                token,
                isExistingUser: existingUser.Count > 0
            };

            return apiSuccess('OTP verified successfully', response);
        } catch (error) {
            return apiError('Error verifying OTP', 500, error);
        }
    };

}

module.exports = new OtpController();
