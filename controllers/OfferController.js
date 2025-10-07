const moment = require('moment');
const Joi = require('joi');
const { v4: uuidv4 } = require('uuid');
const { responseHandler } = require('../helper/ResponseHandler');
const OfferRuleEngine = require('../helper/customRuleEngine');
const DynamoDb = require('../helper/dbQueryHelper');
const table = process.env.TABLE;

class OfferController {
    createOffer = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Create Offer API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);

        try {
            const offerSchema = Joi.object({
                title: Joi.string().required(),
                offerBy: Joi.string().required(),
                offerCode: Joi.string().required(),
                validFrom: Joi.string().required()
                    .pattern(/^\d{4}-\d{2}-\d{2}$/)
                    .messages({
                        'string.pattern.base': 'validFrom must be in YYYY-MM-DD format'
                    }),
                validTill: Joi.string().required()
                    .pattern(/^\d{4}-\d{2}-\d{2}$/)
                    .messages({
                        'string.pattern.base': 'validTill must be in YYYY-MM-DD format'
                    }),
                discountType: Joi.string().valid('PERCENTAGE', 'FIXED_AMOUNT').required(),
                discountValue: Joi.number().min(1).required(),
                usageLimit: Joi.number().min(1).optional(),
                description: Joi.string().optional(),
                turfId: Joi.array().optional(),
                ruleSets: Joi.object({
                    'FIRST_SLOT_BOOKING': Joi.object({
                        'required': Joi.boolean()
                    }).optional(),
                    'IS_WEEKEND': Joi.object({
                        'required': Joi.boolean()
                    }).optional(),
                    'GOLDEN_HOURS': Joi.object().optional()
                }),

                startHappyHour: Joi.number().required(),
                endHappyHour: Joi.number().required()
            });

            const { error } = offerSchema.validate(req.body);
            if (error) return apiError(error.details[0].message, 400);

            const {
                title, offerBy, validFrom, validTill, discountType, discountValue,
                usageLimit, description, turfId, ruleSets, startHappyHour, endHappyHour, offerCode
            } = req.body;

            // Validate dates
            const fromDate = moment(validFrom);
            const tillDate = moment(validTill);
            if (tillDate.isBefore(fromDate)) {
                return apiError('Valid till date must be after valid from date', 400);
            }

            // Validate discount value based on type
            if (discountType === 'PERCENTAGE' && discountValue > 100) {
                return apiError('Percentage discount cannot exceed 100%', 400);
            }
            if (startHappyHour > endHappyHour) {
                return apiError('Start happy hour must be before end happy hour', 400);
            }
            if (startHappyHour < 0 || endHappyHour > 24) {
                return apiError('Happy hour times must be between 0 and 24', 400);
            }
            // Check if turfs exist when turfId array is provided
            if (turfId && Array.isArray(turfId) && turfId.length > 0) {
                const turfValidationPromises = turfId.map(async (id) => {
                    const turfParams = {
                        TableName: table,
                        KeyConditionExpression: 'pk = :pk',
                        ExpressionAttributeValues: {
                            ':pk': `TURF#${id}`
                        }
                    };
                    const turfDetails = await DynamoDb.query(turfParams).promise();
                    return {
                        turfId: id,
                        exists: turfDetails && turfDetails.Items && turfDetails.Items.length > 0
                    };
                });

                const turfValidationResults = await Promise.all(turfValidationPromises);
                const invalidTurfs = turfValidationResults.filter((result) => !result.exists);
                if (invalidTurfs.length > 0) {
                    return apiError(`Turf(s) not found: ${invalidTurfs.map((t) => t.turfId).join(', ')}`, 404);
                }
            }

            const createdBy = res.locals.phoneNumber;
            const createdAt = moment().valueOf();
            const baseOfferId = `OFFER-${moment().format('YYMMDD-HHmmss-SSS')}-${uuidv4().split('-')[0]}`;
            // Convert dates to YYYYMMDD format for GSI
            const validFromFormatted = moment(validFrom).format('YYYYMMDD');
            const validTillFormatted = moment(validTill).format('YYYYMMDD');

            const createdOffers = [];
            const failedOffers = [];

            if (offerBy === 'ADMIN') {
                if (turfId && Array.isArray(turfId)) {
                    // Create offers for each turf in the array
                    for (let i = 0; i < turfId.length; i++) {
                        const currentTurfId = turfId[i];
                        const offerId = `${baseOfferId}-${i + 1}`;
                        const offerItem = {
                            pk: `OFFER#${offerId}`,
                            sk: `OFFER#ADMIN#${offerId}`,
                            gsipk: 'OFFER',
                            gsisk: `${validFromFormatted}`,
                            gsipk1: `OFFER#${currentTurfId}`,
                            gsisk1: `${validFromFormatted}`,
                            offerId,
                            title,
                            offerBy,
                            validFrom: validFromFormatted,
                            validTill: validTillFormatted,
                            discountType,
                            discountValue,
                            offerCode,
                            usageLimit: usageLimit || null,
                            description: description || '',
                            turfId: currentTurfId,
                            createdBy,
                            createdAt: createdAt + i,
                            updatedAt: createdAt + i,
                            ruleSets,
                            startHappyHour,
                            endHappyHour
                        };

                        try {
                            const putParams = {
                                TableName: table,
                                Item: offerItem,
                                ConditionExpression: 'attribute_not_exists(pk) AND attribute_not_exists(sk)'
                            };

                            await DynamoDb.put(putParams).promise();
                            createdOffers.push({
                                offerId,
                                turfId: currentTurfId,
                                title,
                                validFrom,
                                validTill
                            });
                        } catch (putError) {
                            console.error(`Error creating offer for turf ${currentTurfId}:`, putError);
                            failedOffers.push({
                                turfId: currentTurfId,
                                error: putError.message
                            });
                        }
                    }
                }
            } else if (offerBy === 'TURF_OWNER') {
                // For turf owners, create offer for single turf
                const singleTurfId = Array.isArray(turfId) ? turfId[0] : turfId;
                const offerId = baseOfferId;
                const offerItem = {
                    pk: `OFFER#${offerId}`,
                    sk: `OFFER#${singleTurfId}#${offerId}`,
                    gsipk: 'OFFER',
                    gsisk: `${validFromFormatted}`,
                    gsipk1: `OFFER#${singleTurfId}`,
                    gsisk1: `${validFromFormatted}`,
                    offerId,
                    title,
                    offerBy,
                    validFrom: validFromFormatted,
                    validTill: validTillFormatted,
                    discountType,
                    discountValue,
                    usageLimit: usageLimit,
                    description: description,
                    ruleSets: ruleSets,
                    turfId: singleTurfId,
                    createdBy,
                    offerCode,
                    createdAt,
                    updatedAt: createdAt,
                    startHappyHour,
                    endHappyHour
                };

                const putParams = {
                    TableName: table,
                    Item: offerItem,
                    ConditionExpression: 'attribute_not_exists(pk) AND attribute_not_exists(sk)'
                };

                await DynamoDb.put(putParams).promise();
                createdOffers.push({
                    offerId,
                    turfId: singleTurfId,
                    title,
                    validFrom,
                    validTill
                });
            }

            const responseData = {
                totalCreated: createdOffers.length,
                totalFailed: failedOffers.length,
                createdOffers,
                ...(failedOffers.length > 0 && { failedOffers })
            };

            if (createdOffers.length === 0) {
                return apiError('No offers could be created', 500, responseData);
            }

            if (failedOffers.length > 0) {
                return apiSuccess('Offers partially created - some failed', responseData);
            }

            return apiSuccess('Offer(s) created successfully', responseData);

        } catch (error) {
            console.error('Error creating offer:', error);
            return apiError('Error in creating offer', 500, error);
        }
    };
    getOffers = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Get Offers API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);

        try {
            const querySchema = Joi.object({
                turfId: Joi.string().optional(),
                bookingStartHour: Joi.number().optional(),
                bookingEndHour: Joi.number().optional(),
                bookingDate: Joi.string().optional()
            });

            const { error } = querySchema.validate(req.body);
            if (error) return apiError(error.details[0].message, 400);

            const {
                turfId, bookingStartHour, bookingEndHour, bookingDate
            } = req.body;
            const currentDate = moment().format('YYYYMMDD');
            let customerId = res.locals.phoneNumber;
            let queryParams;

            if (turfId) {
                queryParams = {
                    TableName: table,
                    IndexName: process.env.GSI_INDEX_VALUE_1,
                    KeyConditionExpression: 'gsipk1 = :gsipk1',
                    FilterExpression: 'validFrom <= :currentDate AND validTill >= :currentDate',
                    ExpressionAttributeValues: {
                        ':gsipk1': `OFFER#${turfId}`,
                        ':currentDate': currentDate
                    }
                };
            } else {
                // Get all offers
                queryParams = {
                    TableName: table,
                    IndexName: process.env.GSI_INDEX_VALUE_0,
                    KeyConditionExpression: 'gsipk = :gsipk',
                    FilterExpression: 'validTill >= :currentDate',
                    ExpressionAttributeValues: {
                        ':gsipk': 'OFFER',
                        ':currentDate': currentDate
                    }
                };
            }
            const result = await DynamoDb.query(queryParams).promise();
            let offers = result.Items || [];
            let ruleEngine = new OfferRuleEngine();
            const userContext = {
                customerId,
                bookingStartHour,
                bookingEndHour,
                turfId,
                bookingDate
            };
            const eligibleOffers = [];

            for (const offer of offers) {
                const eligibility = await ruleEngine.checkOfferEligibility(userContext, offer);
                if (eligibility.isEligible) {
                    eligibleOffers.push({
                        offerId: offer.offerId,
                        title: offer.title,
                        offerBy: offer.offerBy,
                        offerCode: offer.offerCode,
                        validFrom: moment(offer.validFrom, 'YYYYMMDD').format('YYYY-MM-DD'),
                        validTill: moment(offer.validTill, 'YYYYMMDD').format('YYYY-MM-DD'),
                        discountType: offer.discountType,
                        discountValue: offer.discountValue,
                        description: offer.description,
                        turfId: offer.turfId,
                        createdAt: offer.createdAt,
                        status: offer.status,
                        startHappyHour: offer.startHappyHour,
                        endHappyHour: offer.endHappyHour,
                        ruleSets: offer.ruleSets || {},
                        isHappyHour: offer.isHappyHour || false,
                        // You can optionally include eligibility details if needed
                        eligibilityDetails: {
                            passedRules: eligibility.passedRules,
                            failedRules: eligibility.failedRules
                        }
                    });
                } else {
                    console.log(`Offer ${offer.offerId} not eligible. Reason:`, eligibility.failedRules.map((r) => r.reason).join(', '));
                }
            }
            // Sort by creation date (newest first)
            eligibleOffers.sort((a, b) => b.createdAt - a.createdAt);

            return apiSuccess('Offers fetched successfully', {
                totalOffers: offers.length,
                eligibleOffersCount: eligibleOffers.length,
                eligibleOffers
            });

        } catch (error) {
            console.error('Error fetching offers:', error);
            return apiError('Error in fetching offers', 500, error);
        }
    };
    getGoldenHoursByTurfId = async (req, res) => {
        try {
            const { turfId } = req.params;

            // Validate turfId parameter
            if (!turfId) {
                return res.status(400).json({
                    success: false,
                    message: 'Turf ID is required'
                });
            }

            // Validate UUID format (optional but recommended)
            const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
            if (!uuidRegex.test(turfId)) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid turf ID format'
                });
            }

            // Construct the primary key
            const primaryKey = `GOLDEN_HRS#${turfId}`;

            // DynamoDB query parameters
            const params = {
                TableName: table,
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
                return res.status(404).json({
                    success: false,
                    message: 'Golden hours record not found for the specified turf ID'
                });
            }

            // Return the record
            res.status(200).json({
                success: true,
                data: result.Items,
                message: 'Golden hours record retrieved successfully'
            });

        } catch (error) {
            console.error('Error fetching golden hours record:', error);

            // Handle specific DynamoDB errors
            if (error.code === 'ResourceNotFoundException') {
                return res.status(404).json({
                    success: false,
                    message: 'Table not found'
                });
            }

            if (error.code === 'ValidationException') {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid request parameters'
                });
            }

            // Generic error response
            res.status(500).json({
                success: false,
                message: 'Internal server error',
                error: process.env.NODE_ENV === 'development' ? error.message : undefined
            });
        }
    };
    createGoldenHours = async (req, res) => {
        try {
            const { turfId, slotStartHrs, slotEndHrs } = req.body;

            // Validate required fields
            if (!turfId) {
                return res.status(400).json({
                    success: false,
                    message: 'Turf ID is required'
                });
            }

            if (slotStartHrs === undefined || slotStartHrs === null) {
                return res.status(400).json({
                    success: false,
                    message: 'Slot start hours is required'
                });
            }

            if (slotEndHrs === undefined || slotEndHrs === null) {
                return res.status(400).json({
                    success: false,
                    message: 'Slot end hours is required'
                });
            }

            // Validate UUID format for turfId
            const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
            if (!uuidRegex.test(turfId)) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid turf ID format. Must be a valid UUID'
                });
            }

            // Validate hour ranges (0-23)
            if (slotStartHrs < 0 || slotStartHrs > 23) {
                return res.status(400).json({
                    success: false,
                    message: 'Slot start hours must be between 0 and 23'
                });
            }

            if (slotEndHrs < 0 || slotEndHrs > 23) {
                return res.status(400).json({
                    success: false,
                    message: 'Slot end hours must be between 0 and 23'
                });
            }

            // Validate logical hours (start should be before end, or handle overnight slots)
            if (slotStartHrs >= slotEndHrs) {
                return res.status(400).json({
                    success: false,
                    message: 'Slot start hours must be less than slot end hours'
                });
            }

            // Generate unique SK (sort key) with UUID
            const skUuid = uuidv4();

            // Construct the record
            const record = {
                pk: `GOLDEN_HRS#${turfId}`,
                sk: `GOLDEN_HRS#${skUuid}`,
                gsipk: 'GOLDEN_HRS',
                gsisk: 'GOLDEN_HRS',
                turfId: turfId,
                slotStartHrs: parseInt(slotStartHrs),
                slotEndHrs: parseInt(slotEndHrs),
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
            };

            // DynamoDB put parameters
            const params = {
                TableName: table,
                Item: record,
                ConditionExpression: 'attribute_not_exists(pk)'
            };

            console.log('Inserting record:', record);

            // Execute the insert
            await DynamoDb.put(params).promise();

            // Return success response
            res.status(201).json({
                success: true,
                data: record,
                message: 'Golden hours record created successfully'
            });

        } catch (error) {
            console.error('Error creating golden hours record:', error);

            // Handle conditional check failed (record already exists)
            if (error.code === 'ConditionalCheckFailedException') {
                return res.status(409).json({
                    success: false,
                    message: 'Golden hours record already exists for this turf ID'
                });
            }

            // Handle validation errors
            if (error.code === 'ValidationException') {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid request parameters',
                    details: error.message
                });
            }

            // Handle resource not found (table doesn't exist)
            if (error.code === 'ResourceNotFoundException') {
                return res.status(404).json({
                    success: false,
                    message: 'Table not found'
                });
            }

            // Generic error response
            res.status(500).json({
                success: false,
                message: 'Internal server error',
                error: process.env.NODE_ENV === 'development' ? error.message : undefined
            });
        }
    };
}

module.exports = new OfferController();
