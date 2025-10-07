const { fetchCustomerBookings, getGoldenHoursByTurfIdService } = require('../services/bookingsService');

class OfferRuleEngine {
    constructor() {
        this.rules = {
            // User-based rules
            FIRST_SLOT_BOOKING: this.checkFirstTimeUser.bind(this),
            IS_WEEKEND: this.checkWeekend.bind(this),
            GOLDEN_HOURS: this.checkGoldenHours.bind(this)
        };
    }

    async checkOfferEligibility(userContext, offer) {
        try {
            const eligibilityResult = {
                isEligible: true,
                failedRules: [],
                passedRules: [],
                metadata: {}
            };

            // If offer has no rules, user is eligible by default
            if (!offer.ruleSets || Object.keys(offer.ruleSets).length === 0) {
                console.log('Offer has no rules, user is eligible by default');
                return eligibilityResult;
            }

            // Check each rule
            for (const [ruleType, ruleConfig] of Object.entries(offer.ruleSets)) {
                if (this.rules[ruleType]) {
                    const ruleResult = await this.rules[ruleType](userContext, ruleConfig, offer);
                    console.log(`Rule ${ruleType} result:`, ruleResult);
                    if (ruleResult.passed) {
                        eligibilityResult.passedRules.push({
                            rule: ruleType,
                            config: ruleConfig,
                            result: ruleResult
                        });
                    } else {
                        eligibilityResult.isEligible = false;
                        eligibilityResult.failedRules.push({
                            rule: ruleType,
                            config: ruleConfig,
                            result: ruleResult,
                            reason: ruleResult.reason
                        });

                    }
                } else {
                    console.warn(`Unknown rule type: ${ruleType}`);
                }
            }

            return eligibilityResult;

        } catch (error) {
            console.error('Error in offer eligibility check:', error);
            return {
                isEligible: false,
                failedRules: [{ rule: 'SYSTEM_ERROR', reason: error.message }],
                passedRules: [],
                metadata: { error: error.message }
            };
        }
    }

    async filterEligibleOffers(offers, userContext) {
        const eligibleOffers = [];

        for (const offer of offers) {
            const eligibility = await this.checkOfferEligibility(userContext, offer);

            if (eligibility.isEligible) {
                eligibleOffers.push({
                    ...offer,
                    eligibilityMetadata: {
                        passedRules: eligibility.passedRules.map((r) => r.rule)
                    }
                });
            }
        }

        // Sort by eligibility score (highest first)
        return eligibleOffers.sort((a, b) => (b.eligibilityMetadata?.score || 0) - (a.eligibilityMetadata?.score || 0));
    }

    async checkWeekend(userContext, ruleConfig) {
        try {
        // Check if bookingDate exists in userContext
            if (!userContext || !userContext.bookingDate) {
                return {
                    passed: false,
                    reason: 'No booking date found in user context'
                };
            }

            // Parse the booking date
            const bookingDate = new Date(userContext.bookingDate);

            // Validate the date
            if (Number.isNaN(bookingDate.getTime())) {
                return {
                    passed: false,
                    reason: `Invalid booking date format: ${userContext.bookingDate}`
                };
            }

            const dayOfWeek = bookingDate.getDay(); // 0 = Sunday, 6 = Saturday

            // Check if it's weekend (Saturday = 6, Sunday = 0)
            const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;

            // Check against rule configuration
            const shouldBeWeekend = ruleConfig.required === true;
            const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
            const currentDayName = dayNames[dayOfWeek];

            return {
                passed: isWeekend === shouldBeWeekend,
                reason: isWeekend ? `Booking date ${userContext.bookingDate} is ${currentDayName} (weekend)` : `Booking date ${userContext.bookingDate} is ${currentDayName} (weekday)`,
                metadata: {
                    dayOfWeek,
                    currentDayName,
                    isWeekend,
                    bookingDate: userContext.bookingDate,
                    parsedDate: bookingDate.toISOString().split('T')[0] // YYYY-MM-DD format
                }
            };
        } catch (error) {
            return {
                passed: false,
                reason: `Error checking weekend: ${error.message}`
            };
        }
    }

    async checkFirstTimeUser(userContext, ruleConfig) {
        try {
            const { customerId } = userContext;
            console.log(`Checking first time user for customerId: ${customerId}`);
            console.log('Rule config:', ruleConfig);
            // Query user's booking history
            const bookingCount = await fetchCustomerBookings(customerId);
            let isFirstTime;
            if (bookingCount === 0) {
                isFirstTime = true;
            } else {
                isFirstTime = false;
            }
            const shouldBeFirstTime = ruleConfig.required === true;

            return {
                passed: isFirstTime === shouldBeFirstTime,
                reason: isFirstTime ? 'User is first time' : `User has ${bookingCount} previous bookings`,
                metadata: { bookingCount, isFirstTime }
            };
        } catch (error) {
            return { passed: false, reason: `Error checking first time user: ${error.message}` };
        }
    }

    async checkGoldenHours(userContext, ruleConfig) {
        try {
            const { turfId, bookingStartHour, bookingEndHour } = userContext;

            if (!turfId) {
                return {
                    passed: false,
                    reason: 'Turf ID is required for golden hours check'
                };
            }

            if (bookingStartHour === undefined || bookingStartHour === null) {
                return {
                    passed: false,
                    reason: 'Booking start hour is required'
                };
            }

            if (bookingEndHour === undefined || bookingEndHour === null) {
                return {
                    passed: false,
                    reason: 'Booking end hour is required'
                };
            }

            console.log(`Checking golden hours for turfId: ${turfId}`);
            console.log('Rule config:', ruleConfig);
            console.log('Booking hours:', `${bookingStartHour}:00 - ${bookingEndHour}:00`);

            const goldenHoursData = await getGoldenHoursByTurfIdService(turfId);

            if (!goldenHoursData) {
                return {
                    passed: false,
                    reason: 'Golden hours not configured for this turf'
                };
            }

            const { slotStartHrs, slotEndHrs } = goldenHoursData[0];
            console.log(`Golden hours: ${slotStartHrs}:00 - ${slotEndHrs}:00`);

            const startHour = parseInt(bookingStartHour, 10);
            const endHour = parseInt(bookingEndHour, 10);

            if (startHour < 0 || startHour > 23 || endHour < 0 || endHour > 23) {
                return {
                    passed: false,
                    reason: 'Invalid booking hours. Hours must be between 0 and 23'
                };
            }

            if (startHour >= endHour) {
                return {
                    passed: false,
                    reason: 'Booking start hour must be less than end hour'
                };
            }

            const overlapStart = Math.max(startHour, slotStartHrs);
            const overlapEnd = Math.min(endHour, slotEndHrs);
            const overlappingHours = Math.max(0, overlapEnd - overlapStart);

            const totalBookingHours = endHour - startHour;
            const nonOverlappingHours = totalBookingHours - overlappingHours;

            const eligibleSlots = [];
            const ineligibleSlots = [];

            for (let hour = startHour; hour < endHour; hour++) {
                const isInGoldenHours = hour >= slotStartHrs && hour < slotEndHrs;
                const hourSlot = {
                    timeSlot: `${hour}:00 - ${hour + 1}:00`,
                    startHour: hour,
                    endHour: hour + 1,
                    isEligible: isInGoldenHours
                };

                if (isInGoldenHours) {
                    eligibleSlots.push(hourSlot);
                } else {
                    ineligibleSlots.push(hourSlot);
                }
            }

            const rulePassed = overlappingHours > 0;
            let reason = '';

            if (rulePassed) {
                reason = `${overlappingHours} out of ${totalBookingHours} hours fall within golden hours (${slotStartHrs}:00 - ${slotEndHrs}:00)`;
            } else {
                reason = `No hours overlap with golden hours (${slotStartHrs}:00 - ${slotEndHrs}:00). Booking: ${startHour}:00 - ${endHour}:00`;
            }

            const goldenHoursResult = {
                totalBookingHours: totalBookingHours,
                goldenHoursStart: slotStartHrs,
                goldenHoursEnd: slotEndHrs,
                overlappingHours: overlappingHours,
                eligibleHours: overlappingHours,
                ineligibleHours: nonOverlappingHours,
                eligibleSlots: eligibleSlots.length,
                ineligibleSlots: ineligibleSlots.length
            };

            return {
                passed: rulePassed,
                reason: reason,
                eligibleSlots: eligibleSlots,
                ineligibleSlots: ineligibleSlots,
                goldenHoursResult: goldenHoursResult,
                metadata: {
                    goldenHours: {
                        startHour: slotStartHrs,
                        endHour: slotEndHrs
                    },
                    booking: {
                        startHour: startHour,
                        endHour: endHour,
                        duration: totalBookingHours
                    },
                    overlap: {
                        hours: overlappingHours,
                        percentage: Math.round((overlappingHours / totalBookingHours) * 100)
                    }
                }
            };

        } catch (error) {
            console.error('Error checking golden hours:', error);
            return {
                passed: false,
                reason: `Error checking golden hours: ${error.message}`,
                eligibleSlots: [],
                ineligibleSlots: [],
                goldenHoursResult: {}
            };
        }
    }

    calculateOverlappingHours(bookingStart, bookingEnd, goldenStart, goldenEnd) {
        const overlapStart = Math.max(bookingStart, goldenStart);
        const overlapEnd = Math.min(bookingEnd, goldenEnd);
        return Math.max(0, overlapEnd - overlapStart);
    }

}

module.exports = OfferRuleEngine;
