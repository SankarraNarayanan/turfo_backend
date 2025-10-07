const moment = require('moment');
const { v4: uuidv4 } = require('uuid');
const { responseHandler } = require('../helper/ResponseHandler');
const DynamoDb = require('../helper/dbQueryHelper');

const table = process.env.TABLE;

class TournamentSurveyController {
    submitTournamentSurvey = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Submit Tournament Survey API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);

        try {
            const respondentId = res.locals.phoneNumber;
            const {
                preferredTurfName,
                respondentName,
                contactNumber,
                preferredTeamName,
                ageCategory,
                preferredTeamSize,
                sport
            } = req.body;

            // Survey Validation
            if (!preferredTurfName || !preferredTurfName.trim()) {
                return apiError('Preferred Turf Name is required', 400);
            }

            if (!respondentName || !respondentName.trim()) {
                return apiError('Respondent Name is required', 400);
            }

            if (!contactNumber || !contactNumber.trim()) {
                return apiError('Contact Number is required', 400);
            }

            if (!preferredTeamName || !preferredTeamName.trim()) {
                return apiError('Preferred Team Name is required', 400);
            }

            if (!ageCategory) {
                return apiError('Age Category is required', 400);
            }

            if (!sport) {
                return apiError('Sport is required', 400);
            }

            // Validate age category values
            const validAgeCategories = ['Below 18', '18-24', '24-30', '30+'];
            if (!validAgeCategories.includes(ageCategory)) {
                return apiError('Invalid Age Category. Must be one of: Below 18, 18-24, 24-30, 30+', 400);
            }

            const validSport = ['cricket', 'football', 'badminton'];
            if (!validSport.includes(sport)) {
                return apiError('Invalid sport. Must be one of: cricket, football, badminton', 400);
            }

            if (!preferredTeamSize || preferredTeamSize < 1) {
                return apiError('Preferred Team Size is required and must be greater than 0', 400);
            }

            // Contact number validation (basic format check)
            const phoneRegex = /^\+?[\d\s\-\(\)]+$/;
            if (!phoneRegex.test(contactNumber)) {
                return apiError('Invalid contact number format', 400);
            }

            // Generate unique survey response ID
            const surveyResponseId = uuidv4();
            const currentTime = moment().toISOString();

            // Prepare survey response data
            const surveyResponse = {
                pk: `TOURNAMENT_SURVEY#${surveyResponseId}`,
                sk: `TOURNAMENT_SURVEY#${surveyResponseId}`,
                gsipk: 'TOURNAMENT_SURVEY_RESPONSE',
                gsisk: currentTime,
                surveyResponseId,
                respondentId,
                preferredTurfName: preferredTurfName.trim(),
                respondentName: respondentName.trim(),
                contactNumber: contactNumber.trim(),
                preferredTeamName: preferredTeamName.trim(),
                sport,
                ageCategory,
                preferredTeamSize: parseInt(preferredTeamSize, 10),
                surveyStatus: 'COMPLETED',
                submittedAt: currentTime,
                updatedAt: currentTime,
            };

            // Store in DynamoDB
            await DynamoDb.put({
                TableName: table,
                Item: surveyResponse,
                ConditionExpression: 'attribute_not_exists(pk)' // Prevent duplicate entries
            }).promise();

            return apiSuccess('Tournament survey submitted successfully', {
                surveyResponseId,
                surveyStatus: 'COMPLETED',
                message: 'Thank you for participating in our tournament survey!'
            });

        } catch (error) {
            // Handle conditional check failed error (duplicate entry)
            if (error.code === 'ConditionalCheckFailedException') {
                return apiError('Survey response already exists', 409);
            }
            
            return apiError('Tournament survey submission failed', 500, error);
        }
    };

    // Get all survey responses for analytics (Admin function)
    getAllSurveyResponses = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Get All Survey Responses API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);

        try {
            const { limit = 100, ageCategory, preferredTurfName } = req.query;

            let filterExpression = '';
            let expressionAttributeValues = {
                ':gsipk': 'TOURNAMENT_SURVEY_RESPONSE'
            };

            // Add optional filters for analytics
            const filters = [];
            if (ageCategory) {
                filters.push('ageCategory = :ageCategory');
                expressionAttributeValues[':ageCategory'] = ageCategory;
            }
            if (preferredTurfName) {
                filters.push('contains(preferredTurfName, :turfName)');
                expressionAttributeValues[':turfName'] = preferredTurfName;
            }

            if (filters.length > 0) {
                filterExpression = filters.join(' AND ');
            }

            const queryParams = {
                TableName: table,
                IndexName: process.env.GSI_INDEX_VALUE_0,
                KeyConditionExpression: 'gsipk = :gsipk',
                ExpressionAttributeValues: expressionAttributeValues,
                ScanIndexForward: false,
                Limit: parseInt(limit, 10)
            };

            if (filterExpression) {
                queryParams.FilterExpression = filterExpression;
            }

            const result = await DynamoDb.query(queryParams).promise();

            const surveyResponses = result.Items || [];

            // Analytics: Group responses by different categories
            const analytics = {
                totalResponses: surveyResponses.length,
                ageCategoryBreakdown: surveyResponses.reduce((acc, response) => {
                    acc[response.ageCategory] = (acc[response.ageCategory] || 0) + 1;
                    return acc;
                }, {}),
                averageTeamSize: surveyResponses.length > 0 ? 
                    Math.round(surveyResponses.reduce((sum, response) => sum + response.preferredTeamSize, 0) / surveyResponses.length) : 0,
                popularTurfs: surveyResponses.reduce((acc, response) => {
                    acc[response.preferredTurfName] = (acc[response.preferredTurfName] || 0) + 1;
                    return acc;
                }, {})
            };

            return apiSuccess('All survey responses fetched successfully', {
                surveyResponses,
                analytics
            });

        } catch (error) {
            return apiError('Failed to fetch survey responses', 500, error);
        }
    };
}

module.exports = new TournamentSurveyController();