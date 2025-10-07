const { OAuth2Client } = require('google-auth-library');
const moment = require('moment');
const Joi = require('joi');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');

const { responseHandler } = require('../helper/ResponseHandler');
const DynamoDb = require('../helper/dbQueryHelper');
const otpService = require('../services/otpService');

const table = process.env.TABLE;
const rateLimitTable = process.env.RATE_LIMIT_TABLE || table; // Use same table or dedicated one

const requiredEnvVars = [
    'TABLE',
    'GSI_INDEX_VALUE_1',
    'ENCRYPTION_KEY',
    'GOOGLE_CLIENT_ID',
    'ENCRYPTION_KEY',
    'ENCRYPTION_IV'
];

requiredEnvVars.forEach((varName) => {
    if (!process.env[varName]) {
        throw new Error(`Required environment variable ${varName} is missing`);
    }
});

class AuthController {
    #maxLoginAttempts = 5;
    #lockoutTime = 15 * 60 * 1000;
    #rateLimitTTL = 24 * 60 * 60;

    #decrypt = (encryptedText) => {
        try {
            const iv = Buffer.from(process.env.ENCRYPTION_IV, 'hex');
            const encryptedTextBuffer = Buffer.from(encryptedText, 'base64');

            const decipher = crypto.createDecipheriv(
                'aes-256-cbc',
                Buffer.from(process.env.ENCRYPTION_KEY, 'hex'),
                iv
            );

            let decrypted = decipher.update(encryptedTextBuffer);
            decrypted = Buffer.concat([decrypted, decipher.final()]);

            return decrypted.toString('utf8');
        } catch (error) {
            console.error('Decryption error:', error);
            throw new Error('Failed to decrypt data');
        }
    };

    #checkRateLimit = async (identifier) => {
        const now = Date.now();
        const nowInSeconds = Math.floor(now / 1000);

        try {
            const result = await DynamoDb.get({
                TableName: rateLimitTable,
                Key: {
                    pk: `RATELIMIT#${identifier}`,
                    sk: 'DETAILS'
                }
            }).promise();

            let attempts = result.Item || {
                count: 0,
                lastAttempt: 0,
                lockedUntil: 0
            };

            if (attempts.lockedUntil > 0 && now > attempts.lockedUntil) {
                attempts.count = 0;
                attempts.lockedUntil = 0;
            }

            if (attempts.lockedUntil > 0 && now < attempts.lockedUntil) {
                const remainingTime = Math.ceil((attempts.lockedUntil - now) / 1000 / 60);
                return {
                    allowed: false,
                    message: `Too many login attempts. Please try again in ${remainingTime} minutes.`
                };
            }

            attempts.count += 1;
            attempts.lastAttempt = now;

            const ttl = nowInSeconds + this.#rateLimitTTL;

            if (attempts.count >= this.#maxLoginAttempts) {
                attempts.lockedUntil = now + this.#lockoutTime;

                await DynamoDb.put({
                    TableName: rateLimitTable,
                    Item: {
                        pk: `RATELIMIT#${identifier}`,
                        sk: 'DETAILS',
                        ...attempts,
                        ttl
                    }
                }).promise();

                return {
                    allowed: false,
                    message: 'Too many login attempts. Account locked for 15 minutes.'
                };
            }

            await DynamoDb.put({
                TableName: rateLimitTable,
                Item: {
                    pk: `RATELIMIT#${identifier}`,
                    sk: 'DETAILS',
                    ...attempts,
                    ttl
                }
            }).promise();

            return { allowed: true };
        } catch (error) {
            console.error('Rate limit check error:', error);
            return { allowed: true };
        }
    };

    #resetRateLimit = async (identifier) => {
        try {
            await DynamoDb.delete({
                TableName: rateLimitTable,
                Key: {
                    pk: `RATELIMIT#${identifier}`,
                    sk: 'DETAILS'
                }
            }).promise();
        } catch (error) {
            console.error('Reset rate limit error:', error);
        }
    };

    #generateTokens = (userData) => {
        const accessToken = jwt.sign(
            userData,
            process.env.ENCRYPTION_KEY,
            { expiresIn: '365d' }
        );

        const refreshToken = jwt.sign(
            { ...userData, tokenType: 'refresh' },
            process.env.ENCRYPTION_KEY,
            { expiresIn: '7d' }
        );

        return { accessToken, refreshToken };
    };

    adminLogin = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Admin Login API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);

        try {
            const schema = Joi.object({
                key: Joi.string().required()
            });

            const { error } = schema.validate(req.body);
            if (error) return apiError(error.details[0].message, 400);

            const { key } = req.body;

            const clientIp = req.ip || req.connection.remoteAddress;

            try {

                const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
                const ticket = await client.verifyIdToken({
                    idToken: key,
                    audience: process.env.GOOGLE_CLIENT_ID
                });

                const payload = ticket.getPayload();
                const isAuthenticated = payload.email_verified;

                if (!isAuthenticated) {
                    return apiError('Authentication failed', 401);
                }

                const userResult = await DynamoDb.query({
                    TableName: table,
                    IndexName: process.env.GSI_INDEX_VALUE_1,
                    KeyConditionExpression: 'gsipk1 = :gsipk1',
                    ExpressionAttributeValues: {
                        ':gsipk1': `EMAIL#${payload.email}`
                    }
                }).promise();

                if (!userResult.Items || userResult.Items.length === 0) {
                    return apiError('Invalid credentials', 401);
                }

                const user = userResult.Items[0];

                const { accessToken, refreshToken } = this.#generateTokens({
                    userId: user.userId,
                    email: user.email,
                    userRole: user.userRole,
                });

                await this.#resetRateLimit(`admin_${clientIp}`);

                console.info(`Admin login successful: ${user.email} at ${moment().format()}`);

                return apiSuccess('Admin login successful', {
                    userId: user.userId,
                    userRole: user.userRole,
                    email: user.email,
                    accessToken,
                    refreshToken
                });
            } catch (authError) {
                console.error('Authentication error:', authError);
                return apiError('Invalid credentials', 401);
            }
        } catch (error) {
            console.error('Admin login error:', error);
            return apiError('Authentication failed', 500);
        }
    };

    userLogin = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Customer Login API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);

        try {
            const schema = Joi.object({
                phoneNumber: Joi.string()
                    .pattern(/^\d{10}$/)
                    .required()
                    .messages({
                        'string.pattern.base': 'Phone number must be exactly 10 digits',
                        'any.required': 'Phone number is required',
                    }),
                otp: Joi.string()
                    .pattern(/^\d{6}$/)
                    .required()
                    .messages({
                        'string.pattern.base': 'OTP must be exactly 6 digits',
                        'any.required': 'OTP is required',
                    })
            });

            const { error } = schema.validate(req.body);
            if (error) return apiError(error.details[0].message, 400);

            const { phoneNumber, otp } = req.body;

            const rateLimitCheck = await this.#checkRateLimit(`user_${phoneNumber}`);
            if (!rateLimitCheck.allowed) {
                return apiError(rateLimitCheck.message, 429);
            }

            const isOtpValid = await otpService.verifyOtp(phoneNumber, otp);
            if (!isOtpValid) {
                console.warn(`Failed OTP verification attempt for phone: ${phoneNumber}`);
                return apiError('Invalid OTP', 401);
            }

            const userResult = await DynamoDb.query({
                TableName: table,
                KeyConditionExpression: 'pk = :pk',
                ExpressionAttributeValues: {
                    ':pk': `PHONE#${phoneNumber}`
                }
            }).promise();

            await this.#resetRateLimit(`user_${phoneNumber}`);

            if (!userResult.Items || userResult.Items.length === 0) {
                return res.status(404).json({
                    message: 'Customer not found',
                });
            } else {
                const user = userResult.Items[0];

                const { accessToken, refreshToken } = this.#generateTokens({
                    phoneNumber: user.phoneNumber,
                    userRole: user.userRole,
                });

                console.info(`User login successful: ${phoneNumber} at ${moment().format()}`);

                return apiSuccess('Login successful', {
                    userRole: user.userRole,
                    phoneNumber: user.phoneNumber,
                    accessToken,
                    refreshToken
                });
            }
        } catch (error) {
            console.error('User login error:', error);
            return apiError('Authentication failed', 500);
        }
    };

    refreshToken = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Token Refresh API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);

        try {
            const schema = Joi.object({
                refreshToken: Joi.string().required()
            });

            const { error } = schema.validate(req.body);
            if (error) return apiError(error.details[0].message, 400);

            const { refreshToken } = req.body;

            try {
                const decoded = jwt.verify(refreshToken, process.env.ENCRYPTION_KEY);

                if (decoded.tokenType !== 'refresh') {
                    return apiError('Invalid token type', 401);
                }

                const { tokenType, ...userData } = decoded;

                const tokens = this.#generateTokens(userData);

                return apiSuccess('Token refresh successful', tokens);
            } catch (tokenError) {
                return apiError('Invalid refresh token', 401);
            }
        } catch (error) {
            console.error('Token refresh error:', error);
            return apiError('Token refresh failed', 500);
        }
    };

    validateToken = (req, res, next) => {
        const [API_NAME, API_ENTRY_TIME] = ['Token Validation', moment()];
        const [, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);

        try {
            const authHeader = req.headers.authorization;
            if (!authHeader || !authHeader.startsWith('Bearer ')) {
                return apiError('No token provided', 401);
            }

            const token = authHeader.split(' ')[1];

            try {
                const decoded = jwt.verify(token, process.env.ENCRYPTION_KEY);

                if (decoded.tokenType === 'refresh' || decoded.tokenType === 'temp') {
                    return apiError('Invalid token type', 401);
                }

                req.user = decoded;
                res.locals.userRole = decoded.userRole;
                res.locals.phoneNumber = decoded.phoneNumber;
                res.locals.email = decoded.email;

                const expiryTime = decoded.exp * 1000;
                const timeUntilExpiry = expiryTime - Date.now();
                const expiryThreshold = 15 * 60 * 1000;

                if (timeUntilExpiry > 0 && timeUntilExpiry < expiryThreshold) {
                    res.locals.tokenNearExpiry = true;
                }

                next();
            } catch (tokenError) {
                return apiError('Invalid token', 401);
            }
        } catch (error) {
            console.error('Token validation error:', error);
            return apiError('Token validation failed', 500);
        }
    };

    validateTempToken = (req, res, next) => {
        const [API_NAME, API_ENTRY_TIME] = ['Temporary Token Validation', moment()];
        const [, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);

        try {
            const authHeader = req.headers.authorization;

            if (!authHeader || !authHeader.startsWith('Bearer ')) {
                return apiError('No token provided', 401);
            }

            const token = authHeader.split(' ')[1];

            try {
                const decoded = jwt.verify(token, process.env.ENCRYPTION_KEY);

                if (decoded.tokenType !== 'temp') {
                    return apiError('Invalid token type', 401);
                }

                res.locals.phoneNumber = decoded.phoneNumber;

                next();
            } catch (tokenError) {
                return apiError('Invalid token', 401);
            }
        } catch (error) {
            console.error('Token validation error:', error);
            return apiError('Token validation failed', 500);
        }
    };

    logout = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Logout API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);

        try {
            return apiSuccess('Logout successful', {});
        } catch (error) {
            console.error('Logout error:', error);
            return apiError('Logout failed', 500);
        }
    };
}

module.exports = new AuthController();
