const request = require('supertest');
const jwt = require('jsonwebtoken');
const db = require('../../config/database');

jest.mock('../../config/database', () => ({
  query: jest.fn(),
  getClient: jest.fn(),
  pool: { on: jest.fn(), end: jest.fn() }
}));

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret';

const app = require('../../app');
const { toDateOnlyStringIST, addCalendarDays } = require('../../shared/utils/orderThreshold');

const adminToken = jwt.sign(
  { userId: '11111111-1111-4111-8111-111111111111', email: 'admin@magilamfoods.com', role: 'admin' },
  process.env.JWT_SECRET,
  { expiresIn: '1h' }
);

const customerToken = jwt.sign(
  { userId: '22222222-2222-4222-8222-222222222222', email: 'cust1@example.com', role: 'customer' },
  process.env.JWT_SECRET,
  { expiresIn: '1h' }
);

const otherCustomerToken = jwt.sign(
  { userId: '99999999-9999-4999-8999-999999999999', email: 'cust2@example.com', role: 'customer' },
  process.env.JWT_SECRET,
  { expiresIn: '1h' }
);

describe('Order Threshold Deadline & E-Bill / Enriched Invoices', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('Configurable Threshold Ordering Date', () => {
    it('returns default 2-day threshold (1 day before not allowed) via /orders/booking-rules and /settings/order_config', async () => {
      const todayIST = toDateOnlyStringIST(new Date());
      const expectedEarliest = addCalendarDays(todayIST, 2);

      // Public /api/v1/orders/booking-rules
      db.query.mockResolvedValueOnce({ rows: [] });
      const pubRes = await request(app).get('/api/v1/orders/booking-rules');
      expect(pubRes.statusCode).toBe(200);
      expect(pubRes.body.data.threshold_days).toBe(2);
      expect(pubRes.body.data.min_advance_days).toBe(2);
      expect(pubRes.body.data.earliest_event_date).toBe(expectedEarliest);

      // Authenticated customer reading /api/v1/settings/order_config
      db.query.mockResolvedValueOnce({ rows: [] });
      const custSettingRes = await request(app)
        .get('/api/v1/settings/order_config')
        .set('Authorization', `Bearer ${customerToken}`);
      expect(custSettingRes.statusCode).toBe(200);
      expect(custSettingRes.body.data.value.threshold_days).toBe(2);

      // Customer STILL blocked from sensitive /api/v1/settings/smtp_config
      const forbiddenRes = await request(app)
        .get('/api/v1/settings/smtp_config')
        .set('Authorization', `Bearer ${customerToken}`);
      expect(forbiddenRes.statusCode).toBe(403);
    });

    it('blocks 1-day-before orders by default and enforces custom 10-day admin threshold across create & update', async () => {
      const todayIST = toDateOnlyStringIST(new Date());
      const tomorrow = addCalendarDays(todayIST, 1);
      const fiveDaysOut = addCalendarDays(todayIST, 5);
      const twelveDaysOut = addCalendarDays(todayIST, 12);
      const dosaId = '33333333-3333-4333-8333-333333333333';

      // 1. Default threshold (no DB row => 2 days): ordering 1 day before (tomorrow) MUST fail
      db.query.mockResolvedValueOnce({ rows: [] });
      const tomorrowRes = await request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({
          event_date: tomorrow,
          event_time: '18:00',
          event_type: 'House Functions',
          guest_count: 50,
          venue_address: 'Coimbatore 10, Tamil Nadu',
          order_items: [{ menu_item_id: dosaId, quantity: 50 }]
        });
      expect(tomorrowRes.statusCode).toBe(400);
      expect(tomorrowRes.body.error.message).toContain('at least 2 day(s)');

      // 2. Admin updates threshold_days to 10 via PUT /api/v1/settings/order_config
      db.query.mockResolvedValueOnce({
        rows: [{
          key: 'order_config',
          value: { threshold_days: 10, min_advance_days: 10 },
          updated_at: new Date().toISOString()
        }]
      });
      const updateCfgRes = await request(app)
        .put('/api/v1/settings/order_config')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ threshold_days: 10 });
      expect(updateCfgRes.statusCode).toBe(200);
      expect(updateCfgRes.body.data.value.threshold_days).toBe(10);
      expect(updateCfgRes.body.data.value.earliest_event_date).toBe(addCalendarDays(todayIST, 10));

      // 3. Order 5 days ahead is now rejected under the 10-day threshold
      db.query.mockResolvedValueOnce({
        rows: [{ key: 'order_config', value: { threshold_days: 10 } }]
      });
      const fiveDayRes = await request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({
          event_date: fiveDaysOut,
          event_time: '18:00',
          event_type: 'Marriage',
          guest_count: 100,
          venue_address: 'RS Puram Convention Hall',
          order_items: [{ menu_item_id: dosaId, quantity: 100 }]
        });
      expect(fiveDayRes.statusCode).toBe(400);
      expect(fiveDayRes.body.error.message).toContain('at least 10 day(s)');

      // 4. Draft order update (PUT /orders/:id) trying to move event_date to 5 days out is also rejected
      const draftOrderId = '44444444-4444-4444-8444-444444444444';
      db.query
        .mockResolvedValueOnce({ rows: [{ id: draftOrderId, status: 'draft' }] })
        .mockResolvedValueOnce({ rows: [{ key: 'order_config', value: { threshold_days: 10 } }] });

      const badUpdateRes = await request(app)
        .put(`/api/v1/orders/${draftOrderId}`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ event_date: fiveDaysOut });
      expect(badUpdateRes.statusCode).toBe(400);

      // 5. Order 12 days ahead succeeds under the 10-day threshold
      db.query
        .mockResolvedValueOnce({ rows: [{ key: 'order_config', value: { threshold_days: 10 } }] })
        .mockResolvedValueOnce({
          rows: [{
            id: draftOrderId,
            customer_id: '22222222-2222-4222-8222-222222222222',
            event_date: twelveDaysOut,
            event_time: '18:00',
            event_type: 'Marriage',
            guest_count: 100,
            venue_address: 'RS Puram Convention Hall',
            status: 'draft'
          }]
        })
        .mockResolvedValueOnce({ rows: [{ id: dosaId, name: 'Plain Dosa', min_quantity: 10 }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ id: 'oi-1', menu_item_id: dosaId, quantity: 100, unit_price: 45, total_price: 4500 }] })
        .mockResolvedValueOnce({ rows: [{ id: draftOrderId, total_amount: 4500 }] })
        .mockResolvedValueOnce({ rows: [{}] });

      const validOrderRes = await request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({
          event_date: twelveDaysOut,
          event_time: '18:00',
          event_type: 'Marriage',
          guest_count: 100,
          venue_address: 'RS Puram Convention Hall',
          order_items: [{ menu_item_id: dosaId, quantity: 100, unit_price: 45 }]
        });
      expect(validOrderRes.statusCode).toBe(201);
    });
  });

  describe('E-Bill & Enriched Invoices APIs', () => {
    const invoiceId = '55555555-5555-4555-8555-555555555555';
    const orderId = '66666666-6666-4666-8666-666666666666';

    const mockFullEBillDbCalls = (ownerId = '22222222-2222-4222-8222-222222222222') => {
      db.query
        // findInvoiceById (or findInvoiceByOrderId)
        .mockResolvedValueOnce({
          rows: [{
            id: invoiceId,
            order_id: orderId,
            invoice_number: 'INV-2026120801',
            invoice_date: '2026-12-08',
            due_date: '2026-12-23',
            total_amount: '99783.75',
            paid_amount: '25000.00',
            payment_status: 'partial',
            pdf_url: null,
            created_at: '2026-12-08T08:00:00.000Z'
          }]
        })
        // findOrderById
        .mockResolvedValueOnce({
          rows: [{
            id: orderId,
            customer_id: ownerId,
            event_date: '2026-12-20',
            event_time: '18:30:00',
            event_type: 'House Functions',
            guest_count: 100,
            venue_address: 'Singanallur, Coimbatore',
            status: 'confirmed'
          }]
        })
        // getOrderItems
        .mockResolvedValueOnce({
          rows: [{
            id: 'oi-1',
            menu_item_id: 'm-dosa',
            name: 'Plain Dosa',
            category_name: 'Dosa Varieties',
            base_unit: 'plate',
            quantity: '100',
            unit_price: '45.00',
            total_price: '4500.00'
          }]
        })
        // findCustomerSummaryById
        .mockResolvedValueOnce({
          rows: [{
            id: ownerId,
            full_name: 'Poojitha Customer',
            email: 'cust1@example.com',
            phone: '9876543210',
            address: 'Coimbatore'
          }]
        })
        // findQuotationByOrderId
        .mockResolvedValueOnce({
          rows: [{
            id: 'quot-1',
            order_id: orderId,
            quotation_number: 'QUOT-2026120801',
            subtotal: '61500.00',
            labor_cost: '50000.00',
            overhead_cost: '6150.00',
            discount: '0.00',
            tax_amount: '15221.25',
            grand_total: '99783.75'
          }]
        })
        // _buildQuotationBreakdown -> getSetting('quotation_config')
        .mockResolvedValueOnce({
          rows: [{
            key: 'quotation_config',
            value: {
              labour_cost_per_guest: 500,
              lpg_cost_per_guest: 30,
              transport_flat: 1000,
              leaf_cost_per_guest: 10,
              disposables_cost_per_guest: 20,
              overhead_percentage: 10,
              profit_percentage: 25,
              gst_percentage: 18
            }
          }]
        })
        // _buildQuotationBreakdown -> findOrderById
        .mockResolvedValueOnce({ rows: [{ id: orderId, guest_count: 100 }] })
        // getPayments
        .mockResolvedValueOnce({
          rows: [{
            id: 'pay-1',
            amount: '25000.00',
            payment_method: 'upi',
            transaction_id: 'UTR123456789012',
            payment_date: '2026-12-08T09:00:00.000Z'
          }]
        })
        // _loadBusinessInfo -> getSetting('business_info')
        .mockResolvedValueOnce({
          rows: [{
            key: 'business_info',
            value: {
              business_name: "Nalas' Inn Ruchee Catering",
              gstin: '33AABCN1234F1Z5',
              upi_id: 'nalas@okhdfcbank',
              upi_payee_name: 'Nalas Catering',
              phone: '08111097079'
            }
          }]
        });
    };

    it('returns enriched E-Bill JSON with itemized dishes, CGST/SGST split, and UPI QR on GET /invoices/:id and /invoices/order/:orderId', async () => {
      mockFullEBillDbCalls();

      const res = await request(app)
        .get(`/api/v1/billing/invoices/${invoiceId}`)
        .set('Authorization', `Bearer ${customerToken}`);

      expect(res.statusCode).toBe(200);
      const data = res.body.data;
      expect(data.invoice_number).toBe('INV-2026120801');
      expect(data.pending_amount).toBe(74783.75);
      expect(data.ebill_url).toBe(`/api/v1/billing/invoices/${invoiceId}/ebill`);
      expect(data.pdf_url).toBe(`/api/v1/billing/invoices/${invoiceId}/pdf`);
      expect(data.business.gstin).toBe('33AABCN1234F1Z5');
      expect(data.customer.full_name).toBe('Poojitha Customer');
      expect(data.items).toHaveLength(1);
      expect(data.items[0].name).toBe('Plain Dosa');
      expect(data.breakdown.ingredient_cost).toBe(4500);
      expect(data.tax_summary.cgst_percentage).toBe(9);
      expect(data.tax_summary.sgst_percentage).toBe(9);
      expect(data.tax_summary.cgst_amount + data.tax_summary.sgst_amount).toBeCloseTo(15221.25, 2);
      expect(data.qr_data_url).toMatch(/^data:image\/png;base64,/);

      // Lookup by orderId
      mockFullEBillDbCalls();
      const byOrderRes = await request(app)
        .get(`/api/v1/billing/invoices/order/${orderId}`)
        .set('Authorization', `Bearer ${customerToken}`);
      expect(byOrderRes.statusCode).toBe(200);
      expect(byOrderRes.body.data.id).toBe(invoiceId);
    });

    it('blocks other customers from accessing someone else’s E-Bill (403 Forbidden)', async () => {
      db.query
        .mockResolvedValueOnce({
          rows: [{ id: invoiceId, order_id: orderId, invoice_number: 'INV-2026120801', total_amount: '99783.75' }]
        })
        .mockResolvedValueOnce({
          rows: [{ id: orderId, customer_id: '22222222-2222-4222-8222-222222222222' }]
        });

      const res = await request(app)
        .get(`/api/v1/billing/invoices/${invoiceId}`)
        .set('Authorization', `Bearer ${otherCustomerToken}`);

      expect(res.statusCode).toBe(403);
    });

    it('streams valid A4 PDF (%PDF-1.4) and printable HTML E-Bill from /invoices/:id/ebill and /invoices/:id/pdf', async () => {
      mockFullEBillDbCalls();

      const pdfRes = await request(app)
        .get(`/api/v1/billing/invoices/${invoiceId}/pdf`)
        .set('Authorization', `Bearer ${customerToken}`)
        .buffer(true)
        .parse((res, cb) => {
          const chunks = [];
          res.on('data', chunk => chunks.push(chunk));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        });

      expect(pdfRes.statusCode).toBe(200);
      expect(pdfRes.headers['content-type']).toContain('application/pdf');
      expect(pdfRes.headers['content-disposition']).toContain('EBILL-INV-2026120801.pdf');
      const pdfText = pdfRes.body.toString('latin1');
      expect(pdfText.startsWith('%PDF-1.4')).toBe(true);
      expect(pdfText.trim().endsWith('%%EOF')).toBe(true);
      expect(pdfText).toContain('TAX INVOICE / E-BILL');
      expect(pdfText).toContain('Plain Dosa');
      expect(pdfText).toContain('UTR123456789012');

      // HTML format
      mockFullEBillDbCalls();
      const htmlRes = await request(app)
        .get(`/api/v1/billing/invoices/${invoiceId}/ebill?format=html`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(htmlRes.statusCode).toBe(200);
      expect(htmlRes.headers['content-type']).toContain('text/html');
      expect(htmlRes.text).toContain('TAX INVOICE / E-BILL');
      expect(htmlRes.text).toContain('INV-2026120801');
      expect(htmlRes.text).toContain('data:image/png;base64,');
    });

    it('scopes GET /api/v1/billing/invoices to customer_id for customers and returns due_date + ebill_url', async () => {
      db.query.mockImplementationOnce(async (sql, params) => {
        expect(sql).toContain('o.customer_id = $1');
        expect(params[0]).toBe('22222222-2222-4222-8222-222222222222');
        return {
          rows: [{
            id: invoiceId,
            invoice_number: 'INV-2026120801',
            order_id: orderId,
            invoice_date: '2026-12-08',
            due_date: '2026-12-23',
            total_amount: '99783.75',
            paid_amount: '25000.00',
            payment_status: 'partial',
            customer_id: '22222222-2222-4222-8222-222222222222',
            customer_name: 'Poojitha Customer',
            event_type: 'House Functions',
            guest_count: 100
          }]
        };
      });

      const listRes = await request(app)
        .get('/api/v1/billing/invoices?status=partial')
        .set('Authorization', `Bearer ${customerToken}`);

      expect(listRes.statusCode).toBe(200);
      expect(listRes.body.data).toHaveLength(1);
      expect(listRes.body.data[0].due_date).toBe('2026-12-23');
      expect(listRes.body.data[0].ebill_url).toBe(`/api/v1/billing/invoices/${invoiceId}/ebill`);
      expect(listRes.body.data[0].customer_name).toBe('Poojitha Customer');
    });
  });
});
