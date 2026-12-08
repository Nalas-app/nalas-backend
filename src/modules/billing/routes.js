const express = require('express');
const billingController = require('./controller');
const { validate } = require('../../middlewares/validate.middleware');
const { authenticate } = require('../../middlewares/auth.middleware');
const { requireRole } = require('../../middlewares/rbac.middleware');
const {
  createQuotationSchema,
  createInvoiceSchema,
  createPaymentSchema,
  processRefundSchema,
  querySchema
} = require('./validators');

const router = express.Router();

// ===== QUOTATIONS =====
// Create quotation (admin only)
router.post(
  '/quotations',
  authenticate,
  requireRole('admin', 'super_admin'),
  validate(createQuotationSchema),
  billingController.createQuotation
);

// Get quotation by ID
router.get(
  '/quotations/:id',
  authenticate,
  billingController.getQuotation
);

// List all quotations (admin only)
router.get(
  '/quotations',
  authenticate,
  requireRole('admin', 'super_admin'),
  billingController.listQuotations
);

// ===== INVOICES =====
// Create invoice (admin only)
router.post(
  '/invoices',
  authenticate,
  requireRole('admin', 'super_admin'),
  validate(createInvoiceSchema),
  billingController.createInvoice
);

// Get invoice / full E-Bill by Order ID
router.get(
  '/invoices/order/:orderId',
  authenticate,
  billingController.getInvoiceByOrder
);

// Download or view E-Bill (PDF by default, or ?format=html|json)
router.get(
  '/invoices/:id/ebill',
  authenticate,
  billingController.getInvoiceEBill
);

// Direct PDF download alias for invoice E-Bill
router.get(
  '/invoices/:id/pdf',
  authenticate,
  (req, res, next) => {
    req.forcedFormat = 'pdf';
    return billingController.getInvoiceEBill(req, res, next);
  }
);

// Get invoice by ID
router.get(
  '/invoices/:id',
  authenticate,
  billingController.getInvoice
);

// List all invoices
router.get(
  '/invoices',
  authenticate,
  validate(querySchema, 'query'),
  billingController.listInvoices
);

// ===== PAYMENTS =====
// Record payment
router.post(
  '/payments',
  authenticate,
  validate(createPaymentSchema),
  billingController.recordPayment
);

// Get payments for invoice
router.get(
  '/invoices/:id/payments',
  authenticate,
  billingController.getPayments
);

// ===== REFUNDS =====
// Process a refund (admin only)
router.post(
  '/payments/refund',
  authenticate,
  requireRole('admin', 'super_admin'),
  validate(processRefundSchema),
  billingController.processRefund
);

// ===== UPI QR CODE =====
// Get QR pre-loaded with invoice pending amount
router.get(
  '/invoices/:id/qr',
  authenticate,
  billingController.getInvoiceQR
);

// Get blank QR (customer enters amount manually)
router.get(
  '/qr/blank',
  authenticate,
  billingController.getBlankQR
);

module.exports = router;
