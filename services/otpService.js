const axios = require('axios');

class OtpService {
    constructor() {
        const requiredEnvVars = [
            'MSG91_AUTH_KEY',
            'MSG91_TEMPLATE_ID',
            'MSG91_API_URL'
        ];

        requiredEnvVars.forEach((varName) => {
            if (!process.env[varName]) {
                console.warn(`Warning: Environment variable ${varName} is missing for OTP service`);
            }
        });

        this.authKey = process.env.MSG91_AUTH_KEY;
        this.templateId = process.env.MSG91_TEMPLATE_ID;
        this.apiUrl = process.env.MSG91_API_URL;

        this.isDevelopment = process.env.NODE_ENV === 'development';
    }

    async sendOtp(phoneNumber) {
        try {
            if (!this.validatePhoneNumber(phoneNumber)) {
                return { success: false, message: 'Invalid phone number format' };
            }

            if (this.isDevelopment) {
                console.log(`[DEV MODE] OTP request for ${phoneNumber} - Using MSG91's test OTP`);
                return {
                    success: true,
                    message: 'OTP sent successfully (DEV MODE)',
                    testOtp: '111111'
                };
            }

            const formattedPhone = phoneNumber.startsWith('+')
                ? phoneNumber.substring(1)
                : `91${phoneNumber}`;

            const response = await axios.post(`${this.apiUrl}/otp`, {
                template_id: this.templateId,
                mobile: formattedPhone,
                authkey: this.authKey,
                // sender: this.senderId,
                otp_length: 6,
                otp_expiry: 5,
            }, {
                headers: {
                    'Content-Type': 'application/json',
                    'Accept': 'application/json'
                }
            });

            if (response.data && response.data.type === 'success') {
                return {
                    success: true,
                    message: 'OTP sent successfully',
                    requestId: response.data.request_id
                };
            } else {
                console.error('MSG91 API Error:', response.data);
                return { success: false, message: 'Failed to send OTP' };
            }
        } catch (error) {
            console.error('OTP Send Error:', error.response?.data || error.message);
            return {
                success: false,
                message: 'Error sending OTP',
                error: error.response?.data?.message || error.message
            };
        }
    }

    async verifyOtp(phoneNumber, otp, requestId = null) {
        try {
            if (this.isDevelopment && otp === '111111') {
                console.log(`[DEV MODE] OTP verified for ${phoneNumber}`);
                return true;
            }

            const formattedPhone = phoneNumber.startsWith('+')
                ? phoneNumber.substring(1)
                : `91${phoneNumber}`;

            const payload = {
                authkey: this.authKey,
                mobile: formattedPhone,
                otp: otp
            };

            if (requestId) {
                payload.request_id = requestId;
            }

            const response = await axios.post(`${this.apiUrl}/otp/verify`, payload, {
                headers: {
                    'Content-Type': 'application/json',
                    'Accept': 'application/json'
                }
            });

            if (response.data && response.data.type === 'success') {
                return true;
            } else {
                console.warn('OTP Verification Failed:', response.data);
                return false;
            }
        } catch (error) {
            console.error('OTP Verification Error:', error.response?.data || error.message);
            return false;
        }
    }

    async resendOtp(phoneNumber, requestId = null, retryType = 'text') {
        try {
            if (this.isDevelopment) {
                console.log(`[DEV MODE] Resending OTP for ${phoneNumber}`);
                return {
                    success: true,
                    message: 'OTP resent successfully (DEV MODE)',
                    testOtp: '111111'
                };
            }

            const formattedPhone = phoneNumber.startsWith('+')
                ? phoneNumber.substring(1)
                : `91${phoneNumber}`;

            const payload = {
                authkey: this.authKey,
                mobile: formattedPhone,
                retrytype: retryType
            };

            if (requestId) {
                payload.request_id = requestId;
            }

            const response = await axios.post(`${this.apiUrl}/otp/retry`, payload, {
                headers: {
                    'Content-Type': 'application/json',
                    'Accept': 'application/json'
                }
            });

            if (response.data && response.data.type === 'success') {
                return {
                    success: true,
                    message: 'OTP resent successfully',
                    requestId: response.data.request_id
                };
            } else {
                console.error('MSG91 API Error:', response.data);
                return { success: false, message: 'Failed to resend OTP' };
            }
        } catch (error) {
            console.error('OTP Resend Error:', error.response?.data || error.message);
            return {
                success: false,
                message: 'Error resending OTP',
                error: error.response?.data?.message || error.message
            };
        }
    }

    validatePhoneNumber(phoneNumber) {
        if (phoneNumber.startsWith('+')) {
            return /^\+\d{1,3}\d{10}$/.test(phoneNumber);
        }
        return /^\d{10}$/.test(phoneNumber);
    }
}

module.exports = new OtpService();
