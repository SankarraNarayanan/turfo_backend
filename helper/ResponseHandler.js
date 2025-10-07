const successHandler = (API_NAME, API_ENTRY_TIME, apiResponse) => (message, payloadToSend = undefined, statusCode = 200,) => {
    console.log(`[INFO] '${API_NAME}' API SUCCESS: ${message}, Total execution time: ${Date.now() - API_ENTRY_TIME}ms`);
    apiResponse.status(statusCode).json({ success: true, message, data: payloadToSend });
};

const errorHandler = (API_NAME, API_ENTRY_TIME, apiResponse) => (message, statusCode = 400, serverErrorMessage = message) => {
    console.log(`[ERROR] '${API_NAME}' API FAILED: ${serverErrorMessage}, Total execution time: ${Date.now() - API_ENTRY_TIME}ms`);
    apiResponse.status(statusCode).json({ success: false, message });
};

const responseHandler = (API_NAME, API_ENTRY_TIME, apiResponse) => [
    successHandler(API_NAME, API_ENTRY_TIME, apiResponse),
    errorHandler(API_NAME, API_ENTRY_TIME, apiResponse)
];

module.exports = { responseHandler };
