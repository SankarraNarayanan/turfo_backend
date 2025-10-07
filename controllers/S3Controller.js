const {
    S3Client, PutObjectCommand
} = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

const Joi = require('joi');
const moment = require('moment');
const { responseHandler } = require('../helper/ResponseHandler');
const defaultProvider = require('../helper/defaultProvider');
const s3Client = new S3Client({
    region: process.env.REGION,
    provider: defaultProvider

});

const bucketName = process.env.S3_BUCKET_NAME;

class S3Controller {
    generatePresignedUrl = async (req, res) => {
        const [API_NAME, API_ENTRY_TIME] = ['Generate Presigned URL API', moment()];
        const [apiSuccess, apiError] = responseHandler(API_NAME, API_ENTRY_TIME, res);

        try {
            const schema = Joi.object({
                fileName: Joi.string().required(),
                fileType: Joi.string().required(),
                turfId: Joi.string().guid({ version: ['uuidv4'] }).required()
            });

            const { error, value } = schema.validate(req.body);
            if (error) return apiError(error.details[0].message, 400);

            const { fileName, fileType, turfId } = value;
            const s3Key = `${turfId}/${fileName}`;
            const s3Url = `https://${bucketName}.s3.${process.env.REGION}.amazonaws.com/${s3Key}`;
            const params = {
                Bucket: bucketName,
                Key: s3Key,
                ContentType: fileType
            };

            let presignedUrl = await getSignedUrl(s3Client, new PutObjectCommand(params), { expiresIn: 3600 });

            return apiSuccess('Presigned URL generated successfully', { presignedUrl, s3Url });
        } catch (error) {
            return apiError('Error in generating presigned URL', 500, error);
        }
    };
}

module.exports = new S3Controller();
