const express = require('express');
const { generatePaymentQr, scanPayment, paymentStatus, confirmPayment, resendReceipt, downloadReceipt } = require('../controllers/payments.controller');
const { requireAuth } = require('../middleware/auth.middleware');

const router = express.Router();

router.get('/scan/:token', scanPayment);
router.get('/:id/status', requireAuth, paymentStatus);
router.get('/:id/qr', requireAuth, generatePaymentQr);
router.post('/:id/confirm', requireAuth, confirmPayment);
router.post('/:id/resend-receipt', requireAuth, resendReceipt);
router.get('/:id/receipt', requireAuth, downloadReceipt);

module.exports = router;
