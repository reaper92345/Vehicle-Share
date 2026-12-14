const express = require('express');
const {
  generatePaymentQr,
  scanPayment,
  paymentStatus,
  confirmPayment,
  resendReceipt,
  downloadReceipt,
  generateGroupPaymentQr,
  scanGroupPayment,
  groupPaymentStatus,
} = require('../controllers/payments.controller');
const { requireAuth } = require('../middleware/auth.middleware');

const router = express.Router();

router.get('/group/scan/:token', scanGroupPayment);
router.get('/group/:groupId/qr', requireAuth, generateGroupPaymentQr);
router.get('/group/:groupId/status', requireAuth, groupPaymentStatus);

router.get('/scan/:token', scanPayment);
router.get('/:id/status', requireAuth, paymentStatus);
router.get('/:id/qr', requireAuth, generatePaymentQr);
router.post('/:id/confirm', requireAuth, confirmPayment);
router.post('/:id/resend-receipt', requireAuth, resendReceipt);
router.get('/:id/receipt', requireAuth, downloadReceipt);

module.exports = router;
