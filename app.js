const express = require('express');
require('dotenv').config();

const apiV1Router = require('./routes/route');

const app = express();

app.use(express.json({ limit: '50mb' }));
app.use((req, res, next) => {
    if (Buffer.isBuffer(req.body)) {
        try {
            if (req.body.toString() === '') {
                req.body = '';
            } else {
                req.body = JSON.parse(req.body.toString());
            }
        } catch (error) {
            console.error('[ERROR] Failed to parse Buffer body:', error);
            return res.status(400).json({ error: 'Invalid JSON in request body' });
        }
    }
    next();
});
app.use('/api/v1', apiV1Router);

module.exports = app;
