class LogHelper {
    entryLogger = (APIName, entryTime, payload) => {
        this.Logger(APIName, 'info', 'Entry Time', entryTime);
        this.Logger(APIName, 'info', 'Request Payload', JSON.stringify(payload));
    };

    Logger = (APIName, logType, logMessage, logDetails) => {
        if (logType.toUpperCase() === 'INFO') logType = 'INFO';
        else if (logType.toUpperCase() === 'ERROR') logType = 'ERROR';
        console.log(APIName, logType, logMessage, logDetails);
    };
}

module.exports = new LogHelper();
