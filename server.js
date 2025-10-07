const serverless = require('serverless-http');
const app = require('./app');
const PORT = process.env.PORT || 3007;
app.listen(PORT, () => {
    console.log('server started at PORT ', PORT);
});

module.exports.handler = serverless(app);
