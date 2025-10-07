const router = require('express').Router();
const cors = require('cors');
router.use(cors());

// Import Controllers
const AuthController = require('../controllers/AuthController');
const UserController = require('../controllers/UserController');
const TurfController = require('../controllers/TurfController');
const BookingController = require('../controllers/BookingController');
const S3Controller = require('../controllers/S3Controller');
const OtpController = require('../controllers/OtpController');
const CommonController = require('../controllers/CommonController');
const NotificationController = require('../controllers/NotificationController');
const PushNotificationController = require('../controllers/PushNotificationController');
const OfferController = require('../controllers/OfferController');
const TournamentController = require('../controllers/TournamentController');

// Authentication
router.post('/admin/login', AuthController.adminLogin);
router.post('/user/login', AuthController.userLogin);
router.post('/user/verify', OtpController.verifyOtp);
router.post('/otp/send', OtpController.sendOtp);

// User Management (Admin)
router.get('/users', AuthController.validateToken, UserController.listUsers);
router.get('/user', AuthController.validateToken, UserController.getUser);
router.post('/user/customer', AuthController.validateTempToken, UserController.createCustomer);
router.post('/user/turfOwner', AuthController.validateToken, UserController.createTurfOwner); // works only with admin token
router.put('/user/:userId', AuthController.validateToken, UserController.updateUser);
router.delete('/user', AuthController.validateToken, UserController.deleteUser);

// Turf Management (Turf Owner)
router.post('/turfs', AuthController.validateToken, TurfController.createTurf);
router.get('/turfs/owner', AuthController.validateToken, TurfController.getTurfsByTurfOwner);
router.get('/turfs', TurfController.listAllTurfs);
router.get('/turfs/:turfId', TurfController.getTurf);
router.put('/turfs', AuthController.validateToken, TurfController.updateTurf);
router.get('/bookings/turf/:turfId', AuthController.validateToken, BookingController.getTurfBookings);
router.get('/bookings/turf/graph/:turfId', BookingController.getTurfBookingGraph);
router.post('/slot/lock', AuthController.validateToken, BookingController.blockSlot);
router.post('/slot/unlock', AuthController.validateToken, BookingController.unblockSlot);
// Booking Management (Customer)
router.post('/bookings', AuthController.validateToken, BookingController.createBooking);
router.get('/bookings/customer', AuthController.validateToken, BookingController.getCustomerBookings);
router.get('/bookings/cancelled', AuthController.validateToken, BookingController.getCancelledBookings);
router.get('/bookings/slots', AuthController.validateToken, BookingController.getBookedHours);
router.put('/bookings/cancel', AuthController.validateToken, BookingController.cancelBooking);
router.get('/bookings/status/:bookingId', AuthController.validateToken, BookingController.checkBookedSlot);

// router.post('/bookings/callback', BookingController.handlePhonpeCallback);
router.post('/bookings/callback', BookingController.handleCCAvenueCallback);

router.post('/s3/upload', AuthController.validateToken, S3Controller.generatePresignedUrl);

router.get('/customer/home', AuthController.validateToken, CommonController.getHomePageEnhanced);

// Notification Management
router.post('/notification', NotificationController.createNotification);
router.get('/notifications', NotificationController.getNotifications);
router.get('/notification/:notificationId', NotificationController.getNotificationById);

// Push Notification Management
router.post('/notification/push', PushNotificationController.sendNotification);

// Offer Management

router.post('/offer', AuthController.validateToken, OfferController.createOffer);
router.post('/getOffer', AuthController.validateToken, OfferController.getOffers);
router.get('/goldenHrs/:turfId', AuthController.validateToken, OfferController.getGoldenHoursByTurfId);
router.post('/goldenHrs', AuthController.validateToken, OfferController.createGoldenHours);

router.post('/survey', AuthController.validateToken, TournamentController.submitTournamentSurvey);
router.get('/survey', AuthController.validateToken, TournamentController.getAllSurveyResponses);
module.exports = router;
