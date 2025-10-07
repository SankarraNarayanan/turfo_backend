const { SNSClient, PublishCommand } = require('@aws-sdk/client-sns');
const moment = require('moment');
// const axios = require('axios');
const Joi = require('joi');
const { v4: uuidv4 } = require('uuid');
const crypto = require('crypto');
// const qs = require('querystring');
const { StandardCheckoutClient, RefundRequest } = require('pg-sdk-node');
const { responseHandler } = require('../helper/ResponseHandler');
const DynamoDb = require('../helper/dbQueryHelper');
const { getGoldenHoursByTurfIdService } = require('../services/bookingsService');

// phonepe
const clientId = process.env.PHONEPE_CLIENT_ID;
const clientSecret = process.env.PHONEPE_CLIENT_SECRET;
const clientVersion = 1;
const env = process.env.PHONEPE_ENVIRONMENT;

const snsClient = new SNSClient({
    region: 'us-east-1',
    // credentials: {
    //     accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    //     secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    // },
});

const phonepeClient = StandardCheckoutClient.getInstance(clientId, clientSecret, clientVersion, env);

const table = process.env.TABLE;
const bookingTable = process.env.BOOKING_TABLE;
// Helper function to aggregate booking data
const aggregateBookingDataWithQuery = async (turfId, frequency) => {
    // Helper function to get hour from createdAt timestamp
    function getHourFromTimestamp(timestamp) {
        return new Date(timestamp).getHours();
    }

    // Helper function to get day of week (0 = Sunday, 1 = Monday, etc.)
    function getDayOfWeek(date) {
        return date.getDay();
    }

    const today = new Date();

    if (frequency === 'hourly') {
        // For 1 DAY - current day only, query with epoch range
        console.log('Querying current day bookings with epoch range...');

        // Calculate epoch range for current day (00:00 to 23:59)
        const startOfDay = new Date(today);
        startOfDay.setHours(0, 0, 0, 0);
        const endOfDay = new Date(today);
        endOfDay.setHours(23, 59, 59, 999);

        const startEpoch = Math.floor(startOfDay.getTime() / 1000);
        const endEpoch = Math.floor(endOfDay.getTime() / 1000);

        console.log(`Querying from epoch ${startEpoch} to ${endEpoch}`);
        console.log(`Date range: ${startOfDay.toISOString()} to ${endOfDay.toISOString()}`);

        const queryParams = {
            TableName: bookingTable,
            IndexName: process.env.GSI_INDEX_VALUE_1,
            KeyConditionExpression: 'gsipk1 = :gsipk1 AND gsisk1 BETWEEN :startEpoch AND :endEpoch',
            ExpressionAttributeValues: {
                ':gsipk1': `TURF_BOOKING#${turfId}`,
                ':startEpoch': startEpoch,
                ':endEpoch': endEpoch
            },
            ProjectionExpression: 'createdAt, bookingDate, bookingStartHour, bookingEndHour, turfId, bookingId, turfName, price, customerId, pendingAmount'
        };

        const result = await DynamoDb.query(queryParams).promise();
        const bookings = result.Items || [];

        console.log(`Found ${bookings.length} bookings for current day`);

        const hourlyBuckets = {
            '12AM': { start: 0, end: 4, data: 0 },
            '4AM': { start: 4, end: 8, data: 0 },
            '8AM': { start: 8, end: 12, data: 0 },
            '12PM': { start: 12, end: 16, data: 0 },
            '4PM': { start: 16, end: 20, data: 0 },
            '8PM': { start: 20, end: 24, data: 0 }
        };

        bookings.forEach((booking) => {
            const hour = getHourFromTimestamp(booking.createdAt);
            Object.keys(hourlyBuckets).forEach((bucket) => {
                const { start, end } = hourlyBuckets[bucket];
                if (hour >= start && hour < end) {
                    hourlyBuckets[bucket].data += booking.price || 0;
                }
            });
        });

        return {
            data: Object.values(hourlyBuckets).map((bucket) => bucket.data),
            labels: Object.keys(hourlyBuckets),
            queriedBookings: bookings.length
        };
    }

    if (frequency === 'threeDays') {
        // For 3 DAYS - last 3 days including today
        console.log('Querying last 3 days bookings with epoch range...');

        // Calculate epoch range for last 3 days
        const threeDaysAgo = new Date(today);
        threeDaysAgo.setDate(today.getDate() - 2);
        threeDaysAgo.setHours(0, 0, 0, 0);

        const endOfToday = new Date(today);
        endOfToday.setHours(23, 59, 59, 999);

        const startEpoch = Math.floor(threeDaysAgo.getTime() / 1000);
        const endEpoch = Math.floor(endOfToday.getTime() / 1000);

        console.log(`Querying from epoch ${startEpoch} to ${endEpoch}`);

        const queryParams = {
            TableName: bookingTable,
            IndexName: process.env.GSI_INDEX_VALUE_1,
            KeyConditionExpression: 'gsipk1 = :gsipk1 AND gsisk1 BETWEEN :startEpoch AND :endEpoch',
            ExpressionAttributeValues: {
                ':gsipk1': `TURF_BOOKING#${turfId}`,
                ':startEpoch': startEpoch,
                ':endEpoch': endEpoch
            },
            ProjectionExpression: 'createdAt, bookingDate, bookingStartHour, bookingEndHour, turfId, bookingId, turfName, price, customerId, pendingAmount'
        };

        const result = await DynamoDb.query(queryParams).promise();
        const bookings = result.Items || [];

        console.log(`Found ${bookings.length} bookings for last 3 days`);

        const dayBuckets = {
            'Day 1': 0, // 2 days ago
            'Day 2': 0, // 1 day ago
            'Day 3': 0 // today
        };

        // Calculate date boundaries for each day
        const day1Start = new Date(today);
        day1Start.setDate(today.getDate() - 2);
        day1Start.setHours(0, 0, 0, 0);
        const day1End = new Date(day1Start);
        day1End.setHours(23, 59, 59, 999);

        const day2Start = new Date(today);
        day2Start.setDate(today.getDate() - 1);
        day2Start.setHours(0, 0, 0, 0);
        const day2End = new Date(day2Start);
        day2End.setHours(23, 59, 59, 999);

        const day3Start = new Date(today);
        day3Start.setHours(0, 0, 0, 0);
        const day3End = new Date(today);
        day3End.setHours(23, 59, 59, 999);

        bookings.forEach((booking) => {
            // Parse booking date from YYYYMMDD format
            const year = booking.bookingDate.substring(0, 4);
            const month = booking.bookingDate.substring(4, 6);
            const day = booking.bookingDate.substring(6, 8);
            const bookingDate = new Date(year, month - 1, day);

            console.log(`Booking ${booking.bookingId}: Date ${booking.bookingDate} -> ${bookingDate.toDateString()}`);

            if (bookingDate >= day1Start && bookingDate <= day1End) {
                dayBuckets['Day 1'] += booking.price || 0;
                console.log(`Added ₹${booking.price} to Day 1`);
            } else if (bookingDate >= day2Start && bookingDate <= day2End) {
                dayBuckets['Day 2'] += booking.price || 0;
                console.log(`Added ₹${booking.price} to Day 2`);
            } else if (bookingDate >= day3Start && bookingDate <= day3End) {
                dayBuckets['Day 3'] += booking.price || 0;
                console.log(`Added ₹${booking.price} to Day 3`);
            }
        });

        return {
            data: Object.values(dayBuckets),
            labels: Object.keys(dayBuckets),
            queriedBookings: bookings.length
        };
    }

    if (frequency === 'weekly') {
        // For 1 WEEK - last 7 days including today
        console.log('Querying last 7 days bookings with epoch range...');

        // Calculate epoch range for last 7 days
        const sevenDaysAgo = new Date(today);
        sevenDaysAgo.setDate(today.getDate() - 6);
        sevenDaysAgo.setHours(0, 0, 0, 0);

        const endOfToday = new Date(today);
        endOfToday.setHours(23, 59, 59, 999);

        const startEpoch = Math.floor(sevenDaysAgo.getTime() / 1000);
        const endEpoch = Math.floor(endOfToday.getTime() / 1000);

        console.log(`Querying from epoch ${startEpoch} to ${endEpoch}`);

        const queryParams = {
            TableName: bookingTable,
            IndexName: process.env.GSI_INDEX_VALUE_1,
            KeyConditionExpression: 'gsipk1 = :gsipk1 AND gsisk1 BETWEEN :startEpoch AND :endEpoch',
            ExpressionAttributeValues: {
                ':gsipk1': `TURF_BOOKING#${turfId}`,
                ':startEpoch': startEpoch,
                ':endEpoch': endEpoch
            },
            ProjectionExpression: 'createdAt, bookingDate, bookingStartHour, bookingEndHour, turfId, bookingId, turfName, price, customerId, pendingAmount'
        };

        const result = await DynamoDb.query(queryParams).promise();
        const bookings = result.Items || [];

        console.log(`Found ${bookings.length} bookings for last 7 days`);

        const weekBuckets = {
            'Mon': 0, 'Tue': 0, 'Wed': 0, 'Thu': 0, 'Fri': 0, 'Sat': 0, 'Sun': 0
        };
        const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

        bookings.forEach((booking) => {
            // Parse booking date from YYYYMMDD format
            const year = booking.bookingDate.substring(0, 4);
            const month = booking.bookingDate.substring(4, 6);
            const day = booking.bookingDate.substring(6, 8);
            const bookingDate = new Date(year, month - 1, day);

            const dayOfWeek = getDayOfWeek(bookingDate);
            const dayName = dayNames[dayOfWeek];

            console.log(`Booking ${booking.bookingId}: Date ${booking.bookingDate} -> ${bookingDate.toDateString()} -> ${dayName} -> ₹${booking.price}`);

            if (Object.prototype.hasOwnProperty.call(weekBuckets, dayName)) {
                weekBuckets[dayName] += booking.price || 0;
            }
        });

        return {
            data: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => weekBuckets[day]),
            labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
            queriedBookings: bookings.length
        };
    }

    if (frequency === 'biweekly') {
        // For 2 WEEKS - last 14 days
        console.log('Querying last 2 weeks bookings with epoch range...');

        // Calculate epoch range for last 14 days
        const fourteenDaysAgo = new Date(today);
        fourteenDaysAgo.setDate(today.getDate() - 13);
        fourteenDaysAgo.setHours(0, 0, 0, 0);

        const endOfToday = new Date(today);
        endOfToday.setHours(23, 59, 59, 999);

        const startEpoch = Math.floor(fourteenDaysAgo.getTime() / 1000);
        const endEpoch = Math.floor(endOfToday.getTime() / 1000);

        console.log(`Querying from epoch ${startEpoch} to ${endEpoch}`);

        const queryParams = {
            TableName: bookingTable,
            IndexName: process.env.GSI_INDEX_VALUE_1,
            KeyConditionExpression: 'gsipk1 = :gsipk1 AND gsisk1 BETWEEN :startEpoch AND :endEpoch',
            ExpressionAttributeValues: {
                ':gsipk1': `TURF_BOOKING#${turfId}`,
                ':startEpoch': startEpoch,
                ':endEpoch': endEpoch
            },
            ProjectionExpression: 'createdAt, bookingDate, bookingStartHour, bookingEndHour, turfId, bookingId, turfName, price, customerId, pendingAmount'
        };

        const result = await DynamoDb.query(queryParams).promise();
        const bookings = result.Items || [];

        console.log(`Found ${bookings.length} bookings for last 2 weeks`);

        const weekBuckets = {
            'Week 1': 0, // 2 weeks ago (days 14-8 ago)
            'Week 2': 0 // last week (days 7-1 ago + today)
        };

        // Calculate week boundaries
        const week1Start = new Date(today);
        week1Start.setDate(today.getDate() - 13);
        week1Start.setHours(0, 0, 0, 0);
        const week1End = new Date(today);
        week1End.setDate(today.getDate() - 7);
        week1End.setHours(23, 59, 59, 999);

        const week2Start = new Date(today);
        week2Start.setDate(today.getDate() - 6);
        week2Start.setHours(0, 0, 0, 0);
        const week2End = new Date(today);
        week2End.setHours(23, 59, 59, 999);

        bookings.forEach((booking) => {
            // Parse booking date from YYYYMMDD format
            const year = booking.bookingDate.substring(0, 4);
            const month = booking.bookingDate.substring(4, 6);
            const day = booking.bookingDate.substring(6, 8);
            const bookingDate = new Date(year, month - 1, day);

            console.log(`Booking ${booking.bookingId}: Date ${booking.bookingDate} -> ${bookingDate.toDateString()}`);

            if (bookingDate >= week1Start && bookingDate <= week1End) {
                weekBuckets['Week 1'] += booking.price || 0;
                console.log(`Added ₹${booking.price} to Week 1`);
            } else if (bookingDate >= week2Start && bookingDate <= week2End) {
                weekBuckets['Week 2'] += booking.price || 0;
                console.log(`Added ₹${booking.price} to Week 2`);
            }
        });

        return {
            data: Object.values(weekBuckets),
            labels: Object.keys(weekBuckets),
            queriedBookings: bookings.length
        };
    }

    return { data: [], labels: [], queriedBookings: 0 };
};

const sendSNSEmail = async (topicArn, subject, message, options = {}) => {
    try {
        const params = {
            TopicArn: topicArn,
            Subject: subject,
            Message: message,
            MessageAttributes: options.messageAttributes || {},
        };

        const command = new PublishCommand(params);
        const response = await snsClient.send(command);

        console.log('SNS email sent successfully:', response.MessageId);
        return {
            success: true,
            messageId: response.MessageId,
            response: response,
        };
    } catch (error) {
        console.error('Error sending SNS email:', error);
        return {
            success: false,
            error: error.message,
        };
    }
};

const savePendingBooking = async (orderId, bookingData) => {
    const currentTime = moment().valueOf();
    const expiryTime = moment(currentTime);
    expiryTime.add(2, 'hours');
    const params = {
        TableName: table,
        Item: {
            orderId,
            pk: `PENDING_BOOKING#${orderId}`,
            sk: `PENDING_BOOKING#${orderId}`,
            gsipk: 'PENDING_BOOKING',
            gsisk: 'PENDING_BOOKING',
            data: { ...bookingData },
            createdAt: currentTime,
            expiryAt: expiryTime.valueOf()
        }
    };
    await DynamoDb.put(params).promise();
};

const deletePendingBooking = async (orderId) => {
    const params = {
        TableName: table,
        Key: {
            pk: `PENDING_BOOKING#${orderId}`,
            sk: `PENDING_BOOKING#${orderId}`
        }
    };
    try {
        const response = await DynamoDb.delete(params).promise();
        return response;
    } catch (error) {
        console.log('error');
        return false;
    }
};

const getPendingBooking = async (orderId) => {
    const params = {
        TableName: table,
        Key: {
            pk: `PENDING_BOOKING#${orderId}`,
            sk: `PENDING_BOOKING#${orderId}`
        }
    };
    const result = await DynamoDb.get(params).promise();
    return result.Item?.data;
};

const calculateDynamicPrice = (turfDetails, bookingStartHour, bookingEndHour) => {
    if (!turfDetails.slotPricing || !Array.isArray(turfDetails.slotPricing)) {
        return turfDetails.basePrice * (bookingEndHour - bookingStartHour);
    }

    let totalAmount = 0;

    for (let hour = bookingStartHour; hour < bookingEndHour; hour++) {
        let hourPrice = turfDetails.basePrice;

        for (const priceSlot of turfDetails.slotPricing) {
            if (priceSlot.slots.includes(hour)) {
                hourPrice = priceSlot.price;
                break;
            }
        }

        totalAmount += hourPrice;
    }

    return totalAmount;
};

const encryptCCAvenueRequest = (params) => {
    const workingKey = process.env.CCAVENUE_WORKING_KEY;

    const queryString = Object.keys(params)
        .map((key) => `${key}=${encodeURIComponent(params[key] || '')}`)
        .join('&');

    const algorithm = 'aes-128-cbc';
    const key = crypto.createHash('md5').update(workingKey, 'utf-8').digest();
    const iv = Buffer.from([0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f]);

    const cipher = crypto.createCipheriv(algorithm, key, iv);
    let encrypted = cipher.update(queryString, 'utf8', 'hex');
    encrypted += cipher.final('hex');

    return encrypted;

};

class BookingController {
    createBooking = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Create Booking API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);

        try {
            const bookingSchema = Joi.object({
                turfId: Joi.string().required(),
                offerId: Joi.string().optional().allow('').allow(null),
                bookingStartHour: Joi.number().required(),
                bookingEndHour: Joi.number().required(),
                bookingDate: Joi.string().required()
                    .pattern(/^\d{4}-\d{2}-\d{2}$/)
                    .required()
                    .messages({
                        'string.pattern.base': 'bookingDate must be in YYYY-MM-DD format'
                    }),
                price: Joi.number().required(),
                playerCount: Joi.number().required(),
                isAdvance: Joi.boolean().required()
            });

            const { error } = bookingSchema.validate(req.body);
            if (error) return apiError(error.details[0].message, 400);

            const {
                turfId, bookingStartHour, bookingEndHour, bookingDate, price, playerCount, isAdvance, offerId
            } = req.body;

            if (bookingStartHour >= bookingEndHour) {
                return apiError('Booking start time must be less than end time', 400);
            }

            const playHours = bookingEndHour - bookingStartHour;

            const customerId = res.locals.phoneNumber;
            const createdAt = moment().valueOf();
            const formattedBookingDate = moment(bookingDate).format('YYYYMMDD');
            const bookingId = `${moment().format('YYMMDD-HHmmss-SSS')}-${turfId.split('-')[0]}`;
            const bookedEpoch = moment(bookingDate)
                .startOf('day')
                .add(bookingStartHour, 'hours')
                .unix();

            const turfParams = {
                TableName: table,
                KeyConditionExpression: 'pk = :pk',
                ExpressionAttributeValues: {
                    ':pk': `TURF#${turfId}`
                }
            };

            let turfDetails = await DynamoDb.query(turfParams).promise();
            if (!turfDetails || !turfDetails.Items || turfDetails.Items.length === 0) {
                return apiError('Turf not found', 404);
            }

            turfDetails = turfDetails.Items[0];
            const turfOwnerId = turfDetails.createdBy;

            let finalAmount = calculateDynamicPrice(turfDetails, bookingStartHour, bookingEndHour);
            console.log('Dynamic pricing calculated:', finalAmount);

            if (offerId) {
                const offerParams = {
                    TableName: table,
                    KeyConditionExpression: 'pk = :pk',
                    ExpressionAttributeValues: {
                        ':pk': `OFFER#${offerId}`
                    }
                };

                const offerItem = await DynamoDb.query(offerParams).promise();

                if (offerItem.Items.length === 0) {
                    return apiError('Offer not found', 400);
                } else {
                    const offer = offerItem.Items[0];
                    console.log('offer', offer);
                    const goldenHrs = await getGoldenHoursByTurfIdService(turfId);
                    let fetchedGoldenStartHrs = goldenHrs[0].slotStartHrs;
                    let fetchedGoldenEndHrs = goldenHrs[0].slotEndHrs;

                    if (offer.discountType === 'PERCENTAGE') {

                        if (offer.offerCode == 'GOLDEN_SLOT') {
                            const goldenStartHour = Number(fetchedGoldenStartHrs);
                            const goldenEndHour = Number(fetchedGoldenEndHrs);

                            const overlapStart = Math.max(bookingStartHour, goldenStartHour);
                            const overlapEnd = Math.min(bookingEndHour, goldenEndHour);

                            const overlappingHours = Math.max(0, overlapEnd - overlapStart);

                            if (overlappingHours > 0) {
                                let discountAmount = 0;

                                for (let hour = overlapStart; hour < overlapEnd; hour++) {
                                    let hourPrice = turfDetails.basePrice;

                                    if (turfDetails.slotPricing && Array.isArray(turfDetails.slotPricing)) {
                                        for (const priceSlot of turfDetails.slotPricing) {
                                            if (priceSlot.slots.includes(hour)) {
                                                hourPrice = priceSlot.price;
                                                break;
                                            }
                                        }
                                    }

                                    discountAmount += hourPrice * (Number(offer.discountValue) / 100);
                                }

                                finalAmount = finalAmount - discountAmount;

                                console.log(`Golden Hours Applied: ${overlappingHours} hours at ${offer.discountValue}% discount`);
                                console.log(`Discount Amount: ${discountAmount}`);
                                console.log(`Final Amount: ${finalAmount}`);
                            } else {
                                console.log('No overlap with golden hours, regular pricing applied');
                            }
                        } else if (offer.offerCode == 'IS_FIRST_TIME') {
                            if (offer.discountType === 'PERCENTAGE') {
                                const discountPercentage = Number(offer.discountValue);

                                let firstHourPrice = turfDetails.basePrice;

                                if (turfDetails.slotPricing && Array.isArray(turfDetails.slotPricing)) {
                                    for (const priceSlot of turfDetails.slotPricing) {
                                        if (priceSlot.slots.includes(bookingStartHour)) {
                                            firstHourPrice = priceSlot.price;
                                            break;
                                        }
                                    }
                                }

                                const firstSlotDiscount = firstHourPrice * (discountPercentage / 100);
                                finalAmount = finalAmount - firstSlotDiscount;

                                console.log(`First Time Offer Applied: First slot at ${discountPercentage}% discount`);
                                console.log(`First slot discount: ${firstSlotDiscount}`);
                                console.log(`Final Amount: ${finalAmount}`);
                            }
                        }
                    }
                }
            }

            if (price !== finalAmount) {
                return apiError('Price mismatch', 400);
            }

            const advanceAmount = turfDetails.advancePrice * playHours;

            const existingBookingsParams = {
                TableName: bookingTable,
                IndexName: process.env.GSI_INDEX_VALUE_2,
                KeyConditionExpression: 'gsipk2 = :gsipk2',
                FilterExpression: 'bookingStartHour < :endHour AND bookingEndHour > :startHour',
                ExpressionAttributeValues: {
                    ':gsipk2': `TURF#${turfId}#DATE#${formattedBookingDate}`,
                    ':startHour': bookingStartHour,
                    ':endHour': bookingEndHour
                }
            };

            const existingBookings = await DynamoDb.query(existingBookingsParams).promise();
            if (existingBookings.Items && existingBookings.Items.length > 0) {
                return apiError('Time slot is already booked', 409, existingBookings.Items);
            }

            const bookingItem = {
                pk: bookingId,
                sk: bookingId,
                gsipk: `CUSTOMER#${customerId}`,
                gsisk: bookedEpoch,
                gsipk1: `TURF_BOOKING#${turfId}`,
                gsisk1: bookedEpoch,
                gsipk2: `TURF#${turfId}#DATE#${formattedBookingDate}`,
                gsisk2: bookedEpoch,
                customerId,
                turfId,
                bookingId,
                turfOwnerId,
                bookingStartHour,
                bookingEndHour,
                bookingDate: formattedBookingDate,
                createdAt,
                turfName: turfDetails.turfName,
                price,
                offerId: offerId || undefined,
                playerCount,
                advanceAmount,
                pendingAmount: isAdvance ? price - advanceAmount : 0
            };

            await savePendingBooking(bookingId, bookingItem);

            let amount = isAdvance ? advanceAmount : price;

            const customerParams = {
                TableName: table,
                Key: {
                    pk: `USER#${customerId}`,
                    sk: `USER#${customerId}`
                }
            };

            let customerDetails = {};
            try {
                const customerResult = await DynamoDb.get(customerParams).promise();
                if (customerResult.Item) {
                    customerDetails = {
                        name: customerResult.Item.customerName || 'Customer',
                        email: customerResult.Item.email || `${customerId}@example.com`,
                        phone: customerResult.Item.phoneNumber || customerId
                    };
                }
            } catch (err) {
                console.log('Customer details not found, using defaults');
                customerDetails = {
                    name: 'Customer',
                    email: `${customerId}@example.com`,
                    phone: customerId
                };
            }

            const returnUrl = `${process.env.CCAVENUE_RETURN_URL}/booking/response`;
            const cancelUrl = `${process.env.CCAVENUE_CANCEL_URL}/booking/cancel`;

            const ccavenueParams = {
                merchant_id: process.env.CCAVENUE_MERCHANT_ID,
                order_id: bookingId,
                amount: amount.toFixed(2),
                currency: 'INR',
                redirect_url: returnUrl,
                cancel_url: cancelUrl,
                language: 'EN',
                billing_name: customerDetails.name,
                billing_tel: customerDetails.phone,
                billing_email: customerDetails.email,
                billing_address: 'Customer Address',
                billing_city: 'City',
                billing_state: 'State',
                billing_zip: '123456',
                billing_country: 'India',
                delivery_name: customerDetails.name,
                delivery_address: 'Customer Address',
                delivery_city: 'City',
                delivery_state: 'State',
                delivery_zip: '123456',
                delivery_country: 'India',
                delivery_tel: customerDetails.phone,
                merchant_param1: turfId,
                merchant_param2: customerId,
                merchant_param3: bookingDate,
                merchant_param4: `${bookingStartHour}-${bookingEndHour}`,
                merchant_param5: playerCount.toString()
            };

            const encryptedRequest = encryptCCAvenueRequest(ccavenueParams);

            return apiSuccess('Payment initiated', {
                encryptedRequest,
                accessCode: process.env.CCAVENUE_ACCESS_CODE,
                ccavenueUrl: `${process.env.CCAVENUE_URL}&access_code=${process.env.CCAVENUE_ACCESS_CODE}&encRequest=${encryptedRequest}`,
                bookingId: bookingId,
                amount: amount,
                turfName: turfDetails.turfName,
                bookingDetails: {
                    date: bookingDate,
                    startHour: bookingStartHour,
                    endHour: bookingEndHour,
                    playerCount: playerCount
                }
            });

        } catch (error) {
            console.error('Error creating booking:', error);
            return apiError('Error in creating booking', 500, error);
        }
    };

    blockSlot = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Block Slot API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);

        try {
            const blockSlotSchema = Joi.object({
                turfId: Joi.string().required(),
                blockSlotHrs: Joi.array().items(
                    Joi.object({
                        blockStartHour: Joi.number().required(),
                        blockEndHour: Joi.number().required()
                    })
                ).min(1).required(),
                blockDate: Joi.string().required()
                    .pattern(/^\d{4}-\d{2}-\d{2}$/)
                    .messages({
                        'string.pattern.base': 'blockDate must be in YYYY-MM-DD format'
                    }),
                reason: Joi.string().optional().default('Slot blocked by owner'),
                blockType: Joi.string().optional()
            });

            const { error } = blockSlotSchema.validate(req.body);
            if (error) return apiError(error.details[0].message, 400);

            const {
                turfId, blockSlotHrs, blockDate, reason, blockType
            } = req.body;

            for (const slot of blockSlotHrs) {
                const startHour = slot.blockStartHour;
                const endHour = slot.blockEndHour;

                if (startHour >= endHour) {
                    return apiError(`Invalid time slot: start time ${startHour} must be less than end time ${endHour}`, 400);
                }
            }

            const { userRole } = res.locals;
            if (userRole !== 'TURF_OWNER') {
                return apiError('Not authorized to perform this action', 403);
            }

            const blockerId = res.locals.phoneNumber;
            const createdAt = moment().valueOf();
            const formattedBlockDate = moment(blockDate).format('YYYYMMDD');

            const turfParams = {
                TableName: table,
                KeyConditionExpression: 'pk = :pk',
                ExpressionAttributeValues: {
                    ':pk': `TURF#${turfId}`
                }
            };

            let turfDetails = await DynamoDb.query(turfParams).promise();
            if (!turfDetails || !turfDetails.Items || turfDetails.Items.length === 0) {
                return apiError('Turf not found', 404);
            }

            turfDetails = turfDetails.Items[0];

            const blockedSlots = [];
            const conflicts = [];

            for (let i = 0; i < blockSlotHrs.length; i++) {
                const slot = blockSlotHrs[i];
                const blockStartHour = slot.blockStartHour;
                const blockEndHour = slot.blockEndHour;

                const existingBookingsParams = {
                    TableName: bookingTable,
                    IndexName: process.env.GSI_INDEX_VALUE_2,
                    KeyConditionExpression: 'gsipk2 = :gsipk2',
                    FilterExpression: 'bookingStartHour < :endHour AND bookingEndHour > :startHour AND attribute_not_exists(blockId)',
                    ExpressionAttributeValues: {
                        ':gsipk2': `TURF#${turfId}#DATE#${formattedBlockDate}`,
                        ':startHour': blockStartHour,
                        ':endHour': blockEndHour
                    }
                };

                const existingBookings = await DynamoDb.query(existingBookingsParams).promise();
                if (existingBookings.Items && existingBookings.Items.length > 0) {
                    conflicts.push({
                        slotIndex: i,
                        timeSlot: `${blockStartHour}:00 - ${blockEndHour}:00`,
                        conflictType: 'existing_bookings',
                        conflictingBookings: existingBookings.Items.map((booking) => ({
                            bookingId: booking.bookingId,
                            startHour: booking.bookingStartHour,
                            endHour: booking.bookingEndHour,
                            customerId: booking.customerId
                        }))
                    });
                    continue;
                }

                const existingBlocksParams = {
                    TableName: bookingTable,
                    IndexName: process.env.GSI_INDEX_VALUE_2,
                    KeyConditionExpression: 'gsipk2 = :gsipk2',
                    FilterExpression: 'blockStartHour < :endHour AND blockEndHour > :startHour AND attribute_exists(blockId)',
                    ExpressionAttributeValues: {
                        ':gsipk2': `TURF#${turfId}#DATE#${formattedBlockDate}`,
                        ':startHour': blockStartHour,
                        ':endHour': blockEndHour
                    }
                };

                const existingBlocks = await DynamoDb.query(existingBlocksParams).promise();
                if (existingBlocks.Items && existingBlocks.Items.length > 0) {
                    conflicts.push({
                        slotIndex: i,
                        timeSlot: `${blockStartHour}:00 - ${blockEndHour}:00`,
                        conflictType: 'existing_blocks',
                        existingBlocks: existingBlocks.Items.map((block) => ({
                            blockId: block.blockId,
                            startHour: block.blockStartHour,
                            endHour: block.blockEndHour,
                            reason: block.reason,
                            blockType: block.blockType
                        }))
                    });
                    continue;
                }

                const blockId = `BLOCK-${moment().format('YYMMDD-HHmmss-SSS')}-${turfId.split('-')[0]}-${i}`;
                const blockedEpoch = moment(blockDate)
                    .startOf('day')
                    .add(blockStartHour, 'hours')
                    .unix();

                const blockItem = {
                    pk: blockId,
                    sk: blockId,
                    gsipk: `TURF_OWNER#${blockerId}`,
                    gsisk: blockedEpoch,
                    gsipk1: `TURF_BLOCKS#${turfId}`,
                    gsisk1: blockedEpoch,
                    gsipk2: `TURF#${turfId}#DATE#${formattedBlockDate}`,
                    gsisk2: blockedEpoch,
                    blockId,
                    turfId,
                    turfName: turfDetails.turfName,
                    blockerId,
                    bookingStartHour: blockStartHour,
                    bookingEndHour: blockEndHour,
                    blockStartHour,
                    blockEndHour,
                    blockDate: formattedBlockDate,
                    reason,
                    blockType,
                    createdAt,
                    status: 'ACTIVE'
                };
                const blockItemCount = {
                    pk: 'BLOCK_SLOT',
                    sk: `BLOCK_SLOT#${blockedEpoch}`,
                    turfName: turfDetails.turfName,
                    bookingStartHour: blockStartHour,
                    bookingEndHour: blockEndHour,
                    blockDate: formattedBlockDate,
                    turfId,
                    createdAt
                };

                const putParams = {
                    TableName: bookingTable,
                    Item: blockItem,
                    ConditionExpression: 'attribute_not_exists(pk) AND attribute_not_exists(sk)'
                };
                const putItemCountParams = {
                    TableName: bookingTable,
                    Item: blockItemCount
                };

                try {
                    let blockSlot = await DynamoDb.put(putParams).promise();
                    if (blockSlot.$metadata.httpStatusCode !== 200) {
                        throw new Error(`Failed to create block: ${blockId}`);
                    }
                    let addBookedSlotCount = await DynamoDb.put(putItemCountParams).promise();
                    if (addBookedSlotCount.$metadata.httpStatusCode !== 200) {
                        throw new Error(`Failed to add block slot count for: ${blockId}`);
                    }
                    blockedSlots.push({
                        blockId,
                        timeSlot: `${blockStartHour}:00 - ${blockEndHour}:00`,
                        blockStartHour,
                        blockEndHour,
                        reason,
                        blockType
                    });
                } catch (putError) {
                    console.error(`Error creating block ${blockId}:`, putError);
                    conflicts.push({
                        slotIndex: i,
                        timeSlot: `${blockStartHour}:00 - ${blockEndHour}:00`,
                        conflictType: 'creation_error',
                        error: putError.message
                    });
                }
            }
            const responseData = {
                turfId,
                turfName: turfDetails.turfName,
                blockDate,
                totalSlots: blockSlotHrs.length,
                successfullyBlocked: blockedSlots.length,
                conflicts: conflicts.length,
                blockedSlots,
                ...(conflicts.length > 0 && { conflictDetails: conflicts })
            };

            if (blockedSlots.length > 0) {
                try {
                    const topicArn = process.env.SNS_TOPIC_ARN;
                    const blockData = {
                        turfId,
                        turfName: turfDetails.turfName,
                        blockDate,
                        blockType
                    };

                    const snsResult = await sendSNSEmail(topicArn, blockData, blockedSlots);
                    console.log('SNS notification sent successfully:', snsResult);
                } catch (snsError) {
                    console.error('Failed to send SNS notification:', snsError);
                }
            }

            if (blockedSlots.length === 0) {
                return apiError('No slots could be blocked due to conflicts', 409, responseData);
            }

            if (conflicts.length > 0) {
                return apiSuccess('Slots partially blocked - some conflicts found', responseData);
            }

            return apiSuccess('All slots blocked successfully', responseData);

        } catch (error) {
            console.error('Error blocking slots:', error);
            return apiError('Error in blocking slots', 500, error);
        }
    };

    unblockSlot = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Unblock Slot API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);

        try {
            const unblockSlotSchema = Joi.object({
                turfId: Joi.string().required(),
                blockStartHour: Joi.number().required(),
                blockEndHour: Joi.number().required(),
                blockDate: Joi.string().required()
                    .pattern(/^\d{4}-\d{2}-\d{2}$/)
                    .messages({
                        'string.pattern.base': 'blockDate must be in YYYY-MM-DD format'
                    })
            });

            const { error } = unblockSlotSchema.validate(req.body);
            if (error) return apiError(error.details[0].message, 400);

            const {
                turfId, blockStartHour, blockEndHour, blockDate
            } = req.body;

            // Validate time slot
            if (blockStartHour >= blockEndHour) {
                return apiError('Block start time must be less than end time', 400);
            }

            // Check authorization
            const { userRole } = res.locals;
            if (userRole !== 'TURF_OWNER') {
                return apiError('Not authorized to perform this action', 403);
            }

            const blockerId = res.locals.phoneNumber;
            const formattedBlockDate = moment(blockDate).format('YYYYMMDD');

            // Verify turf exists
            const turfParams = {
                TableName: table,
                KeyConditionExpression: 'pk = :pk',
                ExpressionAttributeValues: {
                    ':pk': `TURF#${turfId}`
                }
            };

            let turfDetails = await DynamoDb.query(turfParams).promise();
            if (!turfDetails || !turfDetails.Items || turfDetails.Items.length === 0) {
                return apiError('Turf not found', 404);
            }

            turfDetails = turfDetails.Items[0];

            // Find the specific block record using GSI2
            const findBlockParams = {
                TableName: bookingTable,
                IndexName: process.env.GSI_INDEX_VALUE_2,
                KeyConditionExpression: 'gsipk2 = :gsipk2',
                FilterExpression: 'bookingStartHour = :startHour AND bookingEndHour = :endHour AND attribute_exists(blockId)',
                ExpressionAttributeValues: {
                    ':gsipk2': `TURF#${turfId}#DATE#${formattedBlockDate}`,
                    ':startHour': blockStartHour,
                    ':endHour': blockEndHour
                }
            };

            const blockResult = await DynamoDb.query(findBlockParams).promise();

            if (!blockResult.Items || blockResult.Items.length === 0) {
                return apiError('Block not found for the specified time slot', 404);
            }

            const blockRecord = blockResult.Items[0];

            // Verify the block belongs to the requesting turf owner
            if (blockRecord.blockerId !== blockerId) {
                return apiError('Not authorized to unblock this slot', 403);
            }

            // Delete the block record using primary key
            const deleteParams = {
                TableName: bookingTable,
                Key: {
                    pk: blockRecord.pk,
                    sk: blockRecord.sk
                },
                ConditionExpression: 'attribute_exists(pk) AND attribute_exists(sk) AND #status = :status',
                ExpressionAttributeNames: {
                    '#status': 'status'
                },
                ExpressionAttributeValues: {
                    ':status': 'ACTIVE'
                }
            };

            await DynamoDb.delete(deleteParams).promise();

            // Prepare response data
            const responseData = {
                blockId: blockRecord.blockId,
                turfId: blockRecord.turfId,
                turfName: blockRecord.turfName,
                blockDate: blockRecord.blockDate,
                blockStartHour: blockRecord.blockStartHour,
                blockEndHour: blockRecord.blockEndHour,
                reason: blockRecord.reason,
                blockType: blockRecord.blockType,
                timeSlot: `${blockRecord.blockStartHour}:00 - ${blockRecord.blockEndHour}:00`,
                unblocked: true,
                unblockedAt: moment().valueOf(),
                unblockedBy: blockerId
            };

            return apiSuccess('Slot unblocked successfully', responseData);

        } catch (error) {
            console.error('Error unblocking slot:', error);

            // Handle specific DynamoDB errors
            if (error.code === 'ConditionalCheckFailedException') {
                return apiError('Block record not found or already deleted', 404);
            }

            return apiError('Error in unblocking slot', 500, error);
        }
    };

    handlePhonpeCallback = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Phonepe callback Booking API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);

        try {
            const event = req.body;

            const authHeader = req.headers['authorization'] || req.headers['Authorization'];
            const responseBody = JSON.stringify(req.body);

            if (!authHeader) {
                return apiError('Missing or invalid Authorization header', 401);
            }

            const callbackData = await phonepeClient.validateCallback(
                process.env.MERCHANT_USERNAME,
                process.env.MERCHANT_PASSWORD,
                authHeader,
                responseBody
            );

            if (!callbackData) {
                console.error('Invalid callback received');
                return apiError('Invalid callback', 401);
            }

            // const status = callbackData.payload.state;
            console.log('callback data from phonepe', callbackData, event);
            const callbackType = callbackData.type;

            if (callbackType == 'CHECKOUT_ORDER_COMPLETED') {
                const orderId = callbackData.payload?.merchantOrderId;

                if (!orderId) {
                    return apiError('Missing orderId', 400);
                }
                const pendingBooking = await getPendingBooking(orderId);
                await deletePendingBooking(orderId);

                if (!pendingBooking) {
                    return apiError('Pending booking not found', 404);
                }

                const {
                    bookingStartHour,
                    bookingEndHour,
                    turfId,
                    bookingDate
                } = pendingBooking;

                const existingBookingsParams = {
                    TableName: bookingTable,
                    IndexName: process.env.GSI_INDEX_VALUE_2,
                    KeyConditionExpression: 'gsipk2 = :gsipk2',
                    FilterExpression: 'bookingStartHour < :endHour AND bookingEndHour > :startHour',
                    ExpressionAttributeValues: {
                        ':gsipk2': `TURF#${turfId}#DATE#${bookingDate}`,
                        ':startHour': bookingStartHour,
                        ':endHour': bookingEndHour
                    }
                };

                const existingBookings = await DynamoDb.query(existingBookingsParams).promise();
                if (existingBookings.Items && existingBookings.Items.length > 0) {
                    return apiError('Time slot is already booked', 409, existingBookings.Items);
                }

                const putParams = {
                    TableName: process.env.BOOKING_TABLE,
                    Item: pendingBooking,
                    ConditionExpression: 'attribute_not_exists(pk) AND attribute_not_exists(sk)'
                };

                await DynamoDb.put(putParams).promise();

                return apiSuccess('Booking confirmed');
            } else if (callbackType === 'PG_REFUND_COMPLETED' || callbackType == 'PG_REFUND_FAILED') {
                const orderId = callbackData.payload?.originalMerchantOrderId;

                const cancelledBookingId = `CANCELLED-${orderId}`;
                const refundStatus = callbackType.split('_').pop();

                try {
                    const timestamp = moment().valueOf();

                    const updateParams = {
                        TableName: process.env.BOOKING_TABLE,
                        Key: {
                            pk: cancelledBookingId,
                            sk: cancelledBookingId
                        },
                        UpdateExpression: `
                            SET refundStatus = :status,
                                refundResponse = :response,
                                refundProcessedAt = :processedAt
                        `,
                        ExpressionAttributeValues: {
                            ':status': refundStatus,
                            ':response': JSON.stringify(callbackData),
                            ':processedAt': timestamp
                        },
                        ConditionExpression: 'attribute_exists(pk) AND attribute_exists(sk)'
                    };

                    await DynamoDb.update(updateParams).promise();

                    console.log(`Refund marked as ${refundStatus} for ${cancelledBookingId}`);
                    return apiSuccess('Refund status updated successfully');
                } catch (err) {
                    console.error('Failed to update refund status for callback:', err);
                    return apiError('Failed to update refund status', 500, err);
                }
            } else {
                return apiSuccess('Booking confirmed');
            }

        } catch (error) {
            console.error('Webhook error:', error);
            return apiError('Internal Server Error', 500, error);
        }
    };

    handleCCAvenueCallback = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['CCAvenue Webhook Booking API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);

        try {
            const webhookData = req.body;

            console.log('CCAvenue Webhook Data:', webhookData);

            const {
                order_id: orderId,
                order_status: orderStatus,
                tracking_id: trackingId,
                bank_ref_no: bankRefNo,
                failure_message: failureMessage,
                payment_mode: paymentMode,
                card_name: cardName,
                status_code: statusCode,
                status_message: statusMessage,
                amount,
                billing_name: billingName,
                billing_email: billingEmail,
                billing_tel: billingTel
            } = webhookData;

            if (!orderId) {
                return apiError('Missing order ID in webhook', 400);
            }

            if (orderStatus === 'Success') {
                const pendingBooking = await getPendingBooking(orderId);

                if (!pendingBooking) {
                    return apiError('Pending booking not found', 404);
                }

                const {
                    bookingStartHour,
                    bookingEndHour,
                    turfId: bookingTurfId,
                    bookingDate: bookingFormattedDate
                } = pendingBooking;

                const existingBookingsParams = {
                    TableName: bookingTable,
                    IndexName: process.env.GSI_INDEX_VALUE_2,
                    KeyConditionExpression: 'gsipk2 = :gsipk2',
                    FilterExpression: 'bookingStartHour < :endHour AND bookingEndHour > :startHour',
                    ExpressionAttributeValues: {
                        ':gsipk2': `TURF#${bookingTurfId}#DATE#${bookingFormattedDate}`,
                        ':startHour': bookingStartHour,
                        ':endHour': bookingEndHour
                    }
                };

                const existingBookings = await DynamoDb.query(existingBookingsParams).promise();
                if (existingBookings.Items && existingBookings.Items.length > 0) {
                    await deletePendingBooking(orderId);
                    return apiError('Time slot is already booked', 409, existingBookings.Items);
                }

                const finalBookingItem = {
                    ...pendingBooking,
                    paymentStatus: 'COMPLETED',
                    paymentMode: paymentMode || 'Unknown',
                    trackingId,
                    bankRefNo,
                    cardName,
                    statusCode,
                    statusMessage,
                    paidAmount: parseFloat(amount || pendingBooking.price),
                    paymentCompletedAt: moment().valueOf(),
                    paymentGateway: 'CCAVENUE',
                    billingDetails: {
                        name: billingName,
                        email: billingEmail,
                        phone: billingTel
                    }
                };

                const putParams = {
                    TableName: process.env.BOOKING_TABLE,
                    Item: finalBookingItem,
                    ConditionExpression: 'attribute_not_exists(pk) AND attribute_not_exists(sk)'
                };

                await DynamoDb.put(putParams).promise();

                await deletePendingBooking(orderId);

                console.log(`Booking confirmed successfully: ${orderId}, Tracking ID: ${trackingId}`);
                return apiSuccess('Booking confirmed successfully', {
                    bookingId: orderId,
                    paymentStatus: 'COMPLETED',
                    trackingId,
                    amount: parseFloat(amount || pendingBooking.price),
                    paymentMode
                });

            } else if (orderStatus === 'Failure') {
                const pendingBooking = await getPendingBooking(orderId);

                if (pendingBooking) {
                    await deletePendingBooking(orderId);
                }

                console.log(`Payment failed for booking: ${orderId}, Reason: ${failureMessage}, Tracking ID: ${trackingId}`);
                return apiError('Payment failed', 400, {
                    bookingId: orderId,
                    paymentStatus: 'FAILED',
                    failureReason: failureMessage || 'Payment failed',
                    trackingId,
                    statusMessage
                });

            } else if (orderStatus === 'Aborted') {
                const pendingBooking = await getPendingBooking(orderId);

                if (pendingBooking) {
                    await deletePendingBooking(orderId);
                }

                console.log(`Payment aborted for booking: ${orderId}, Tracking ID: ${trackingId}`);
                return apiSuccess('Payment aborted', {
                    bookingId: orderId,
                    paymentStatus: 'ABORTED',
                    trackingId
                });

            } else if (orderStatus === 'Invalid') {
                const pendingBooking = await getPendingBooking(orderId);

                if (pendingBooking) {
                    await deletePendingBooking(orderId);
                }

                console.log(`Invalid payment for booking: ${orderId}, Tracking ID: ${trackingId}`);
                return apiError('Invalid payment', 400, {
                    bookingId: orderId,
                    paymentStatus: 'INVALID',
                    trackingId,
                    statusMessage
                });

            } else {
                console.log(`Unknown payment status: ${orderStatus} for booking: ${orderId}, Tracking ID: ${trackingId}`);

                return apiSuccess('Webhook received with unknown status', {
                    bookingId: orderId,
                    paymentStatus: orderStatus,
                    trackingId,
                    statusMessage,
                    note: 'Manual verification may be required'
                });
            }

        } catch (error) {
            console.error('CCAvenue webhook error:', error);
            return apiError('Internal Server Error', 500, error);
        }
    };

    checkBookedSlot = async (apiRequest, apiResponse) => {
        const [API_NAME, API_ENTRY_TIME] = ['Get Customer Booking status API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, apiResponse);
        try {
            const { bookingId } = apiRequest.params;
            const customerId = apiResponse.locals.phoneNumber;
            const result = await DynamoDb.query({
                TableName: bookingTable,
                KeyConditionExpression: 'pk = :pk',
                ExpressionAttributeValues: {
                    ':pk': bookingId
                },
                ProjectionExpression: 'createdAt, bookingDate, bookingStartHour, bookingEndHour, turfId, bookingId, turfName, price, customerId'
            }).promise();

            console.log('result.Items', result.Items);

            if (result.Count === 0) {
                console.log('bookingId:', bookingId);
                return apiError('Get customer booking status failed', 500);
            } else if (customerId != result.Items[0].customerId) {
                return apiError('You are not allowed to access this booking', 403, 'Forbidden');
            }

            return apiSuccess('Customer booking status', 'success');
        } catch (error) {
            return apiError('Get customer bookings failed', 500, error);
        }
    };

    getCustomerBookings = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Get Customer Bookings API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);
        try {
            const customerId = res.locals.phoneNumber;
            const result = await DynamoDb.query({
                TableName: bookingTable,
                IndexName: process.env.GSI_INDEX_VALUE_0,
                KeyConditionExpression: 'gsipk = :gsipk',
                ExpressionAttributeValues: {
                    ':gsipk': `CUSTOMER#${customerId}`
                },
                ProjectionExpression: 'createdAt, bookingDate, bookingStartHour, bookingEndHour, turfId, bookingId, turfName, price, pendingAmount'
            }).promise();

            const bookings = result.Items;

            console.log('bookings', bookings);

            if (bookings.length === 0) {
                return apiError('No Bookings found', 404);
            }

            const uniqueTurfIds = [...new Set(bookings.map((booking) => booking.turfId))];

            const turfBatchParams = {
                RequestItems: {
                    [table]: {
                        Keys: uniqueTurfIds.map((turfId) => ({ pk: `TURF#${turfId}`, sk: `TURF#${turfId}` })),
                        ProjectionExpression: 'turfId, turfImages, turfLocation, sports, turfMapLocation'
                    }
                }
            };

            const turfResult = await DynamoDb.batchGet(turfBatchParams).promise();
            const turfData = turfResult.Responses[table] || [];

            const turfImageMap = new Map();
            turfData.forEach((turf) => {
                turfImageMap.set(turf.turfId, {
                    image: turf.turfImages[0],
                    location: turf.turfLocation,
                    sports: turf.sports,
                    turfMapLocation: turf.turfMapLocation
                });
            });

            const enrichedBookings = bookings.map((booking) => ({
                ...booking,
                turfImage: turfImageMap.get(booking.turfId)?.image || null,
                turfLocation: turfImageMap.get(booking.turfId)?.location || null,
                sports: turfImageMap.get(booking.turfId)?.sports || null,
                turfMapLocation: turfImageMap.get(booking.turfId)?.turfMapLocation || null,
            }));

            return apiSuccess('Customer bookings fetched', enrichedBookings);
        } catch (error) {
            return apiError('Get customer bookings failed', 500, error);
        }
    };

    getBookedHours = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Get Booked Hours API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);

        try {
            const querySchema = Joi.object({
                turfId: Joi.string().required(),
                bookingDate: Joi.string().required()
                    .pattern(/^\d{4}-\d{2}-\d{2}$/)
                    .messages({
                        'string.pattern.base': 'bookingDate must be in YYYY-MM-DD format'
                    })
            });

            const { error } = querySchema.validate(req.query);
            if (error) return apiError(error.details[0].message, 400);

            const { turfId, bookingDate } = req.query;
            const formattedBookingDate = moment(bookingDate).format('YYYYMMDD');

            const turfParams = {
                TableName: table,
                KeyConditionExpression: 'pk = :pk',
                ExpressionAttributeValues: {
                    ':pk': `TURF#${turfId}`
                }
            };

            const turfDetails = await DynamoDb.query(turfParams).promise();
            if (!turfDetails || !turfDetails.Items || turfDetails.Items.length === 0) {
                return apiError('Turf not found', 404);
            }

            const bookingsParams = {
                TableName: bookingTable,
                IndexName: process.env.GSI_INDEX_VALUE_2,
                KeyConditionExpression: 'gsipk2 = :gsipk2',
                ExpressionAttributeValues: {
                    ':gsipk2': `TURF#${turfId}#DATE#${formattedBookingDate}`
                }
            };

            const bookingsResult = await DynamoDb.query(bookingsParams).promise();

            if (!bookingsResult.Items || bookingsResult.Items.length === 0) {
                return apiSuccess('No bookings found for this date', {
                    turfId,
                    bookingDate,
                    bookedHours: [],
                    totalBookings: 0
                });
            }
            const bookedTimeSlots = bookingsResult.Items.map((booking) => ({
                bookingId: booking.bookingId,
                startHour: booking.bookingStartHour,
                endHour: booking.bookingEndHour,
                customerId: booking.customerId,
                playerCount: booking.playerCount,
                price: booking.price,
                createdAt: booking.createdAt,
                timeSlot: `${booking.bookingStartHour}:00 - ${booking.bookingEndHour}:00`
            }));
            bookedTimeSlots.sort((a, b) => a.startHour - b.startHour);

            const individualBookedHours = [];
            bookingsResult.Items.forEach((booking) => {
                for (let hour = booking.bookingStartHour; hour < booking.bookingEndHour; hour++) {
                    individualBookedHours.push(hour);
                }
            });

            const uniqueBookedHours = [...new Set(individualBookedHours)].sort((a, b) => a - b);

            const responseData = {
                turfId,
                turfName: turfDetails.Items[0].turfName,
                bookingDate,
                bookedHours: uniqueBookedHours,
                totalBookings: bookingsResult.Items.length
            };

            return apiSuccess('Booked hours retrieved successfully', responseData);

        } catch (error) {
            console.error('Error fetching booked hours:', error);
            return apiError('Error in fetching booked hours', 500, error);
        }
    };

    getTurfBookings = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Get Turf Bookings API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);
        try {
            const { turfId } = req.params;

            const { userRole } = res.locals;
            if (userRole !== 'TURF_OWNER') {
                return apiError('Not authorized to perform this action', 403);
            }

            if (!turfId) return apiError('TurfId is required', 400);

            console.log('turfId', turfId);

            const result = await DynamoDb.query({
                TableName: bookingTable,
                IndexName: process.env.GSI_INDEX_VALUE_1,
                KeyConditionExpression: 'gsipk1 = :gsipk1',
                ExpressionAttributeValues: {
                    ':gsipk1': `TURF_BOOKING#${turfId}`
                },
                ProjectionExpression: 'createdAt, bookingDate, bookingStartHour, bookingEndHour, turfId, bookingId, turfName, price, customerId, pendingAmount'
            }).promise();

            const bookings = result.Items;

            const uniqueCustomerIds = [...new Set(bookings.map((booking) => booking.customerId).filter(Boolean))];

            if (uniqueCustomerIds.length === 0) {
                return apiSuccess('Turf bookings fetched', bookings);
            }

            const customerBatchParams = {
                RequestItems: {
                    [table]: {
                        Keys: uniqueCustomerIds.map((customerId) => ({
                            pk: `USER#${customerId}`,
                            sk: `USER#${customerId}`
                        })),
                        ProjectionExpression: 'phoneNumber, customerName'
                    }
                }
            };

            const customerResult = await DynamoDb.batchGet(customerBatchParams).promise();
            const customerData = customerResult.Responses[table];

            // console.log('bookings', bookings);
            console.log('customerData', customerData);

            // Create a map for O(1) lookup
            const customerNameMap = new Map();
            customerData.forEach((customer) => {
                const customerId = customer.phoneNumber;
                const customerName = customer.customerName;

                customerNameMap.set(customerId, customerName);
            });

            // Enrich bookings with customer names
            const enrichedBookings = bookings.map((booking) => {
                const customerId = booking.customerId;
                return {
                    ...booking,
                    customerName: customerNameMap.get(customerId) || 'Unknown Customer'
                };
            });

            return apiSuccess('Turf bookings fetched', enrichedBookings);
        } catch (error) {
            return apiError('Get turf bookings failed', 500, error);
        }
    };

    cancelBooking = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Cancel Booking API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);

        try {
            const cancelBookingSchema = Joi.object({
                bookingId: Joi.string().required(),
                cancellationReason: Joi.string().optional().default('Cancelled by customer')
            });

            const { error } = cancelBookingSchema.validate(req.body);
            if (error) return apiError(error.details[0].message, 400);

            const { bookingId, cancellationReason } = req.body;
            const customerId = res.locals.phoneNumber;
            const { userRole } = res.locals;

            const getBookingParams = {
                TableName: bookingTable,
                Key: {
                    pk: bookingId,
                    sk: bookingId
                }
            };

            const existingBookingResult = await DynamoDb.get(getBookingParams).promise();

            if (!existingBookingResult.Item) {
                return apiError('Booking not found', 404);
            }

            const existingBooking = existingBookingResult.Item;

            const isCustomerOwner = customerId === existingBooking.customerId;
            const isTurfOwner = userRole === 'TURF_OWNER' && res.locals.phoneNumber === existingBooking.turfOwnerId;

            if (!isCustomerOwner && !isTurfOwner) {
                return apiError('Not authorized to cancel this booking', 403);
            }

            const bookingDateTime = moment(`${existingBooking.bookingDate} ${existingBooking.bookingStartHour}:00`, 'YYYYMMDD HH:mm');
            const currentTime = moment();
            const hoursDifference = bookingDateTime.diff(currentTime, 'hours');
            let refundPercentage = 0;
            let shouldProcessRefund = false;

            if (hoursDifference >= 48) {
                refundPercentage = 100;
                shouldProcessRefund = true;
            } else if (hoursDifference >= 24) {
                refundPercentage = 50;
                shouldProcessRefund = true;
            } else {
                refundPercentage = 0;
                shouldProcessRefund = false;
            }

            const refundAmount = Math.floor((existingBooking.advanceAmount || existingBooking.price) * (refundPercentage / 100));

            let refundResponse = null;
            let refundStatus = 'NOT_APPLICABLE';

            const cancellationTime = moment().valueOf();
            const cancelledBy = customerId;
            const cancelledBookingId = `CANCELLED-${bookingId}`;
            const refundId = uuidv4();

            if (shouldProcessRefund && refundAmount > 0) {
                try {
                    const refundRequest = RefundRequest.builder()
                        .amount(refundAmount * 100)
                        .merchantRefundId(refundId)
                        .originalMerchantOrderId(bookingId)
                        .build();

                    const refundApiResponse = await phonepeClient.refund(refundRequest);
                    const state = refundApiResponse?.state || 'FAILED';

                    if (state === 'PENDING') {
                        refundResponse = refundApiResponse;
                        refundStatus = 'PROCESSED';
                        console.log(`Refund (refund id: ${refundId}) processed successfully for booking ${bookingId}:`, refundApiResponse);
                    } else {
                        refundStatus = 'FAILED';
                        console.error(`Refund failed for booking ${bookingId}:`, refundApiResponse);
                        return apiError('Refund initiation failed! Please try again!', 500);
                    }
                } catch (refundError) {
                    refundStatus = 'FAILED';
                    console.error(`Refund API error for booking ${bookingId}:`, refundError.response?.data || refundError.message);
                    return apiError('Refund initiation failed! Please try again!', 500);

                }
            }

            const cancelledBookingItem = {
                ...existingBooking,
                pk: cancelledBookingId,
                sk: cancelledBookingId,
                gsipk: `CANCELLED_CUSTOMER#${existingBooking.customerId}`,
                gsisk: existingBooking.gsisk,
                gsipk1: `CANCELLED_TURF_BOOKING#${existingBooking.turfId}`,
                gsisk1: existingBooking.gsisk1,
                gsipk2: `CANCELLED_TURF#${existingBooking.turfId}#DATE#${existingBooking.bookingDate}`,
                gsisk2: existingBooking.gsisk2,
                originalBookingId: bookingId,
                cancellationReason,
                cancelledBy,
                cancelledAt: cancellationTime,
                status: 'CANCELLED',
                refundAmount: shouldProcessRefund ? refundAmount : 0,
                refundStatus,
                refundId: refundId,
                refundResponse: refundResponse ? JSON.stringify(refundResponse) : null,
                refundProcessedAt: refundStatus === 'PROCESSED' ? cancellationTime : null
            };

            const transactionParams = {
                TransactItems: [
                    {
                        Delete: {
                            TableName: bookingTable,
                            Key: {
                                pk: bookingId,
                                sk: bookingId
                            },
                            ConditionExpression: 'attribute_exists(pk) AND attribute_exists(sk)'
                        }
                    },
                    {
                        Put: {
                            TableName: bookingTable,
                            Item: cancelledBookingItem,
                            ConditionExpression: 'attribute_not_exists(pk) AND attribute_not_exists(sk)'
                        }
                    }
                ]
            };

            await DynamoDb.transactWrite(transactionParams).promise();

            let message = '';

            if (shouldProcessRefund) {
                if (refundStatus === 'PROCESSED') {
                    message = `Booking cancelled. A refund of ₹${refundAmount} (${refundPercentage}%) has been successfully processed.`;
                } else if (refundStatus === 'FAILED') {
                    message = `Booking cancelled. Refund of ₹${refundAmount} (${refundPercentage}%) failed to process. Please contact support.`;
                } else {
                    message = `Booking cancelled. Refund of ₹${refundAmount} (${refundPercentage}%) is being processed.`;
                }
            } else {
                message = 'Booking cancelled. No refund applicable as it was cancelled less than 24 hours before the booking time.';
            }

            const responseData = {
                originalBookingId: bookingId,
                cancelledBookingId,
                turfId: existingBooking.turfId,
                turfName: existingBooking.turfName,
                bookingDate: existingBooking.bookingDate,
                bookingStartHour: existingBooking.bookingStartHour,
                bookingEndHour: existingBooking.bookingEndHour,
                timeSlot: `${existingBooking.bookingStartHour}:00 - ${existingBooking.bookingEndHour}:00`,
                price: existingBooking.price,
                advanceAmount: existingBooking.advanceAmount,
                pendingAmount: existingBooking.pendingAmount,
                cancellationReason,
                cancelledBy,
                cancelledAt: cancellationTime,
                refundAmount: shouldProcessRefund ? refundAmount : 0,
                refundStatus,
                refundDetails: refundResponse,
                message: message
            };

            return apiSuccess('Booking cancelled successfully', responseData);

        } catch (error) {
            console.error('Error cancelling booking:', error);

            if (error.code === 'ConditionalCheckFailedException') {
                return apiError('Booking not found or already cancelled', 404);
            }

            if (error.code === 'TransactionCanceledException') {
                return apiError('Transaction failed - booking may have been modified', 409);
            }

            return apiError('Error in cancelling booking', 500, error);
        }
    };

    getCancelledBookings = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Get Cancelled Bookings API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);

        try {
            const customerId = res.locals.phoneNumber;
            const { userRole } = res.locals;

            let queryParams;

            if (userRole === 'TURF_OWNER') {
                const { turfId } = req.query;
                if (!turfId) {
                    return apiError('TurfId is required for turf owners', 400);
                }

                queryParams = {
                    TableName: bookingTable,
                    IndexName: process.env.GSI_INDEX_VALUE_1,
                    KeyConditionExpression: 'gsipk1 = :gsipk1',
                    ExpressionAttributeValues: {
                        ':gsipk1': `CANCELLED_TURF_BOOKING#${turfId}`
                    },
                    ProjectionExpression: 'refundAmount, bookingDate, bookingStartHour, refundStatus, advanceAmount, cancelledBy, playerCount, pendingAmount, refundResponse, createdAt, refundProcessedAt, originalBookingId, bookingId, bookingEndHour, turfName, cancelledAt, price, customerId'
                };
            } else {
                queryParams = {
                    TableName: bookingTable,
                    IndexName: process.env.GSI_INDEX_VALUE_0,
                    KeyConditionExpression: 'gsipk = :gsipk',
                    ExpressionAttributeValues: {
                        ':gsipk': `CANCELLED_CUSTOMER#${customerId}`
                    },
                    ProjectionExpression: 'refundAmount, bookingDate, bookingStartHour, refundStatus, advanceAmount, cancelledBy, playerCount, pendingAmount, refundResponse, createdAt, refundProcessedAt, originalBookingId, bookingId, bookingEndHour, turfName, cancelledAt, price, customerId'
                };
            }

            const result = await DynamoDb.query(queryParams).promise();

            return apiSuccess('Cancelled bookings fetched', result.Items);

        } catch (error) {
            console.error('Error fetching cancelled bookings:', error);
            return apiError('Error in fetching cancelled bookings', 500, error);
        }
    };

    getTurfBookingGraph = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Get Booking Graph API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);

        try {
            let dateFilter = req.query.dateFilter;
            let turfId = req.params.turfId;
            dateFilter = dateFilter.toUpperCase();

            let chartData;
            let responseMessage;

            if (dateFilter == 'DAY') {
                // Handle 1 day (current day) - query with epoch range
                chartData = await aggregateBookingDataWithQuery(turfId, 'hourly');
                responseMessage = 'Current day booking graph data retrieved successfully';

            } else if (dateFilter == 'DAYS') {
                // Handle last 3 days - query with epoch range
                chartData = await aggregateBookingDataWithQuery(turfId, 'threeDays');
                responseMessage = 'Last 3 days booking graph data retrieved successfully';

            } else if (dateFilter == 'WEEK') {
                // Handle last 7 days - query with epoch range
                chartData = await aggregateBookingDataWithQuery(turfId, 'weekly');
                responseMessage = 'Last 7 days booking graph data retrieved successfully';

            } else if (dateFilter == 'WEEKS') {
                // Handle last 2 weeks - query with epoch range
                chartData = await aggregateBookingDataWithQuery(turfId, 'biweekly');
                responseMessage = 'Last 2 weeks booking graph data retrieved successfully';

            } else {
                return apiError('Invalid date filter. Valid options: DAY, DAYS, WEEK, WEEKS', 400);
            }
            const totalRevenue = chartData.data.reduce((accumulator, current) => accumulator + current, 0);
            return apiSuccess(responseMessage, {
                dateFilter: dateFilter,
                turfId: turfId,
                chartData: {
                    data: chartData.data,
                    labels: chartData.labels
                },
                totalBookings: chartData.queriedBookings,
                totalRevenue: totalRevenue
            });

        } catch (error) {
            console.error('Error fetching turf booking graph:', error);
            return apiError('Get turf booking graph failed', 500, error);
        }
    };
}

module.exports = new BookingController();
