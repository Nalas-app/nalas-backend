const { toFiniteNumber, roundCurrency } = require('../../shared/utils/dishCost');

function formatMoney(amount) {
  const n = roundCurrency(toFiniteNumber(amount, 0));
  return `Rs. ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatDateDisplay(val) {
  if (!val) return '-';
  if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim())) {
    return val.trim();
  }
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toISOString().slice(0, 10);
}

function sanitizePdfText(str) {
  return String(str ?? '')
    .replace(/₹/g, 'Rs. ')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function truncateText(str, maxLen) {
  const s = String(str ?? '').trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, Math.max(0, maxLen - 3))}...`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

class EBillService {
  /**
   * Generates a valid, zero-dependency A4 PDF 1.4 Tax Invoice / E-Bill buffer.
   */
  generateEBillPDF(ebill) {
    const PAGE_WIDTH = 595.28;
    const PAGE_HEIGHT = 841.89;
    const MARGIN_X = 40;
    const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;

    const pages = [];
    let ops = [];
    let cursorY = PAGE_HEIGHT - 40;

    const startNewPage = (isFirstPage = false) => {
      if (!isFirstPage) {
        pages.push(ops.join('\n'));
        ops = [];
      }
      cursorY = PAGE_HEIGHT - 40;
    };

    const ensureSpace = (neededHeight) => {
      if (cursorY - neededHeight < 55) {
        startNewPage(false);
        drawContinuationHeader();
      }
    };

    const drawRect = (x, yBottom, w, h, fillRgb = null, strokeRgb = null, lineWidth = 0.7) => {
      ops.push('q');
      if (lineWidth) ops.push(`${lineWidth.toFixed(2)} w`);
      if (fillRgb) ops.push(`${fillRgb[0]} ${fillRgb[1]} ${fillRgb[2]} rg`);
      if (strokeRgb) ops.push(`${strokeRgb[0]} ${strokeRgb[1]} ${strokeRgb[2]} RG`);
      const mode = fillRgb && strokeRgb ? 'B' : fillRgb ? 'f' : 'S';
      ops.push(`${x.toFixed(2)} ${yBottom.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re ${mode}`);
      ops.push('Q');
    };

    const drawLine = (x1, y1, x2, y2, rgb = [0.85, 0.87, 0.89], lineWidth = 0.6) => {
      ops.push('q');
      ops.push(`${lineWidth.toFixed(2)} w ${rgb[0]} ${rgb[1]} ${rgb[2]} RG`);
      ops.push(`${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`);
      ops.push('Q');
    };

    const drawText = (text, x, y, { bold = false, size = 10, rgb = [0.12, 0.14, 0.16], align = 'left' } = {}) => {
      const clean = String(text ?? '').replace(/₹/g, 'Rs. ').replace(/[^\x20-\x7E]/g, ' ');
      let drawX = x;
      if (align === 'right' || align === 'center') {
        const approxCharWidth = bold ? size * 0.54 : size * 0.50;
        const textWidth = clean.length * approxCharWidth;
        drawX = align === 'right' ? x - textWidth : x - textWidth / 2;
      }
      const fontKey = bold ? '/F2' : '/F1';
      ops.push('BT');
      ops.push(`${rgb[0]} ${rgb[1]} ${rgb[2]} rg`);
      ops.push(`${fontKey} ${size} Tf`);
      ops.push(`1 0 0 1 ${drawX.toFixed(2)} ${y.toFixed(2)} Tm`);
      ops.push(`(${sanitizePdfText(clean)}) Tj`);
      ops.push('ET');
    };

    const biz = ebill.business || {};
    const cust = ebill.customer || {};
    const evt = ebill.event || {};
    const brk = ebill.breakdown || {};
    const tax = ebill.tax_summary || {};
    const items = Array.isArray(ebill.items) ? ebill.items : [];
    const payments = Array.isArray(ebill.payments) ? ebill.payments : [];

    const drawContinuationHeader = () => {
      drawText(`${biz.business_name || "Nalas' Inn Ruchee Catering"} — E-Bill #${ebill.invoice_number} (Continued)`, MARGIN_X, cursorY, {
        bold: true,
        size: 10,
        rgb: [0.11, 0.37, 0.13]
      });
      cursorY -= 12;
      drawLine(MARGIN_X, cursorY, PAGE_WIDTH - MARGIN_X, cursorY);
      cursorY -= 18;
    };

    startNewPage(true);

    // 1. Top Branded Banner
    const bannerHeight = 74;
    const bannerBottom = cursorY - bannerHeight + 12;
    drawRect(MARGIN_X, bannerBottom, CONTENT_WIDTH, bannerHeight, [0.11, 0.37, 0.13], null);

    drawText(truncateText(biz.business_name || "Nalas' Inn Ruchee Catering", 48), MARGIN_X + 16, cursorY - 12, {
      bold: true,
      size: 16,
      rgb: [1, 1, 1]
    });
    drawText(truncateText(biz.address || 'Coimbatore, Tamil Nadu', 72), MARGIN_X + 16, cursorY - 28, {
      size: 8.5,
      rgb: [0.88, 0.95, 0.88]
    });
    const contactParts = [
      biz.phone ? `Phone: ${biz.phone}` : null,
      biz.email ? `Email: ${biz.email}` : null,
      biz.gstin ? `GSTIN: ${biz.gstin}` : null
    ].filter(Boolean);
    drawText(truncateText(contactParts.join('  |  '), 85), MARGIN_X + 16, cursorY - 43, {
      size: 8.5,
      rgb: [0.88, 0.95, 0.88]
    });

    drawText('TAX INVOICE / E-BILL', PAGE_WIDTH - MARGIN_X - 16, cursorY - 14, {
      bold: true,
      size: 12,
      rgb: [1, 1, 1],
      align: 'right'
    });
    drawText(`#${ebill.invoice_number}`, PAGE_WIDTH - MARGIN_X - 16, cursorY - 30, {
      bold: true,
      size: 10,
      rgb: [0.92, 0.98, 0.92],
      align: 'right'
    });
    drawText(`Status: ${String(ebill.payment_status || 'pending').toUpperCase()}`, PAGE_WIDTH - MARGIN_X - 16, cursorY - 45, {
      bold: true,
      size: 9,
      rgb: [1, 0.93, 0.65],
      align: 'right'
    });

    cursorY = bannerBottom - 16;

    // 2. Invoice Metadata & Customer/Event Info Cards
    const cardHeight = 96;
    const cardBottom = cursorY - cardHeight;
    const colW = (CONTENT_WIDTH - 14) / 2;

    drawRect(MARGIN_X, cardBottom, colW, cardHeight, [0.98, 0.99, 0.98], [0.85, 0.88, 0.85]);
    drawRect(MARGIN_X + colW + 14, cardBottom, colW, cardHeight, [0.98, 0.99, 0.98], [0.85, 0.88, 0.85]);

    drawText('BILLED TO (CUSTOMER)', MARGIN_X + 12, cursorY - 16, { bold: true, size: 8.5, rgb: [0.35, 0.4, 0.35] });
    drawText(truncateText(cust.full_name || 'Valued Catering Customer', 40), MARGIN_X + 12, cursorY - 31, { bold: true, size: 10.5 });
    drawText(truncateText(`Phone: ${cust.phone || '-'}   Email: ${cust.email || '-'}`, 52), MARGIN_X + 12, cursorY - 46, { size: 8.5 });
    drawText(truncateText(`Venue: ${evt.venue_address || cust.address || '-'}`, 52), MARGIN_X + 12, cursorY - 61, { size: 8.5 });
    drawText(truncateText(`Order Ref: ${ebill.order_id || '-'}`, 52), MARGIN_X + 12, cursorY - 76, { size: 8, rgb: [0.45, 0.48, 0.5] });

    const rx = MARGIN_X + colW + 26;
    drawText('INVOICE & EVENT DETAILS', rx, cursorY - 16, { bold: true, size: 8.5, rgb: [0.35, 0.4, 0.35] });
    drawText(`Invoice Date: ${formatDateDisplay(ebill.invoice_date)}`, rx, cursorY - 31, { size: 8.8 });
    drawText(`Due Date:     ${formatDateDisplay(ebill.due_date)}`, rx, cursorY - 45, { size: 8.8 });
    drawText(
      truncateText(`Event: ${evt.event_type || 'Catering'} (${evt.guest_count || '-'} Guests)`, 46),
      rx,
      cursorY - 59,
      { bold: true, size: 8.8 }
    );
    drawText(
      `Event Date:   ${formatDateDisplay(evt.event_date)}${evt.event_time ? ` @ ${evt.event_time}` : ''}`,
      rx,
      cursorY - 73,
      { size: 8.8 }
    );
    if (ebill.quotation_number) {
      drawText(`Quotation #:  ${ebill.quotation_number}`, rx, cursorY - 86, { size: 8, rgb: [0.45, 0.48, 0.5] });
    }

    cursorY = cardBottom - 20;

    // 3. Itemized Dish Table
    drawText('ITEMIZED CATERING MENU', MARGIN_X, cursorY, { bold: true, size: 10, rgb: [0.11, 0.37, 0.13] });
    cursorY -= 8;

    const drawItemsTableHeader = () => {
      const h = 22;
      drawRect(MARGIN_X, cursorY - h, CONTENT_WIDTH, h, [0.93, 0.96, 0.93], [0.82, 0.86, 0.82]);
      const ty = cursorY - 14;
      drawText('#', MARGIN_X + 10, ty, { bold: true, size: 8.5 });
      drawText('Dish / Item Description', MARGIN_X + 34, ty, { bold: true, size: 8.5 });
      drawText('Unit', MARGIN_X + 270, ty, { bold: true, size: 8.5 });
      drawText('Qty', MARGIN_X + 360, ty, { bold: true, size: 8.5, align: 'right' });
      drawText('Unit Rate', MARGIN_X + 432, ty, { bold: true, size: 8.5, align: 'right' });
      drawText('Amount', PAGE_WIDTH - MARGIN_X - 10, ty, { bold: true, size: 8.5, align: 'right' });
      cursorY -= h;
    };

    drawItemsTableHeader();

    if (items.length === 0) {
      const rowH = 22;
      drawRect(MARGIN_X, cursorY - rowH, CONTENT_WIDTH, rowH, null, [0.88, 0.9, 0.92]);
      drawText('Catering package items as per order', MARGIN_X + 34, cursorY - 14, { size: 8.8 });
      cursorY -= rowH;
    } else {
      items.forEach((item, idx) => {
        if (cursorY - 22 < 65) {
          startNewPage(false);
          drawContinuationHeader();
          drawItemsTableHeader();
        }
        const rowH = 20;
        const fill = idx % 2 === 1 ? [0.99, 0.995, 0.99] : null;
        drawRect(MARGIN_X, cursorY - rowH, CONTENT_WIDTH, rowH, fill, [0.9, 0.92, 0.9]);
        const ty = cursorY - 13.5;
        drawText(String(idx + 1), MARGIN_X + 10, ty, { size: 8.5 });
        drawText(truncateText(item.name || 'Menu Item', 40), MARGIN_X + 34, ty, { bold: true, size: 8.5 });
        drawText(truncateText(item.base_unit || 'portion', 12), MARGIN_X + 270, ty, { size: 8.2, rgb: [0.4, 0.43, 0.45] });
        drawText(String(toFiniteNumber(item.quantity, 0)), MARGIN_X + 360, ty, { size: 8.5, align: 'right' });
        drawText(formatMoney(item.unit_price), MARGIN_X + 432, ty, { size: 8.5, align: 'right' });
        drawText(formatMoney(item.total_price), PAGE_WIDTH - MARGIN_X - 10, ty, { bold: true, size: 8.5, align: 'right' });
        cursorY -= rowH;
      });
    }

    cursorY -= 16;

    // 4. Financial & Tax Summary
    ensureSpace(190);
    const summaryWidth = 265;
    const summaryX = PAGE_WIDTH - MARGIN_X - summaryWidth;

    // Left column notes / UPI info
    const leftX = MARGIN_X;
    drawText('PAYMENT & UPI DETAILS', leftX, cursorY, { bold: true, size: 9.5, rgb: [0.11, 0.37, 0.13] });
    let noteY = cursorY - 16;
    if (biz.upi_id) {
      drawText(`UPI ID: ${biz.upi_id}`, leftX, noteY, { bold: true, size: 9 });
      noteY -= 14;
      drawText(`Payee:  ${biz.upi_payee_name || biz.business_name || 'Nalas Catering'}`, leftX, noteY, { size: 8.5 });
      noteY -= 16;
    }
    drawText('Computer-generated E-Bill from Nalas Catering System.', leftX, noteY, { size: 8, rgb: [0.45, 0.48, 0.5] });

    const summaryRows = [];
    if (ebill.breakdown) {
      summaryRows.push(['Food / Ingredient Cost', formatMoney(brk.ingredient_cost)]);
      summaryRows.push(['Labour Charges', formatMoney(brk.labour_cost)]);
      summaryRows.push(['LPG & Fuel Charges', formatMoney(brk.lpg_cost)]);
      summaryRows.push(['Transport Charges', formatMoney(brk.transport_cost)]);
      summaryRows.push(['Leaf & Disposables', formatMoney(toFiniteNumber(brk.leaf_cost, 0) + toFiniteNumber(brk.disposables_cost, 0))]);
      summaryRows.push(['Overheads', formatMoney(brk.overhead_cost)]);
      if (toFiniteNumber(brk.profit_amount, 0) > 0) {
        summaryRows.push(['Service & Margin', formatMoney(brk.profit_amount)]);
      }
      if (toFiniteNumber(brk.discount, 0) > 0) {
        summaryRows.push(['Discount', `- ${formatMoney(brk.discount)}`]);
      }
    }

    if (tax.gst_applied && toFiniteNumber(tax.total_tax_amount, 0) > 0) {
      summaryRows.push([`CGST (${tax.cgst_percentage}%)`, formatMoney(tax.cgst_amount)]);
      summaryRows.push([`SGST (${tax.sgst_percentage}%)`, formatMoney(tax.sgst_amount)]);
    } else {
      summaryRows.push(['GST', formatMoney(0)]);
    }

    let sy = cursorY;
    summaryRows.forEach(([label, val]) => {
      drawText(label, summaryX + 8, sy - 11, { size: 8.5, rgb: [0.3, 0.33, 0.36] });
      drawText(val, PAGE_WIDTH - MARGIN_X - 8, sy - 11, { size: 8.5, align: 'right' });
      drawLine(summaryX, sy - 16, PAGE_WIDTH - MARGIN_X, sy - 16, [0.92, 0.93, 0.94]);
      sy -= 17;
    });

    // Grand total highlight bar
    drawRect(summaryX, sy - 24, summaryWidth, 24, [0.11, 0.37, 0.13], null);
    drawText('GRAND TOTAL', summaryX + 10, sy - 15.5, { bold: true, size: 9.5, rgb: [1, 1, 1] });
    drawText(formatMoney(ebill.total_amount), PAGE_WIDTH - MARGIN_X - 10, sy - 15.5, {
      bold: true,
      size: 10,
      rgb: [1, 1, 1],
      align: 'right'
    });
    sy -= 26;

    drawRect(summaryX, sy - 36, summaryWidth, 36, [0.97, 0.98, 0.97], [0.84, 0.88, 0.84]);
    drawText('Amount Paid', summaryX + 10, sy - 13, { size: 8.5, rgb: [0.15, 0.5, 0.2] });
    drawText(formatMoney(ebill.paid_amount), PAGE_WIDTH - MARGIN_X - 10, sy - 13, {
      bold: true,
      size: 8.8,
      rgb: [0.15, 0.5, 0.2],
      align: 'right'
    });
    drawText('Balance Due', summaryX + 10, sy - 28, { bold: true, size: 9, rgb: [0.7, 0.18, 0.15] });
    drawText(formatMoney(ebill.pending_amount), PAGE_WIDTH - MARGIN_X - 10, sy - 28, {
      bold: true,
      size: 9.5,
      rgb: [0.7, 0.18, 0.15],
      align: 'right'
    });

    cursorY = Math.min(noteY, sy - 46) - 16;

    // 5. Payment Transactions Ledger (if any)
    if (payments.length > 0) {
      ensureSpace(70);
      drawText('PAYMENT HISTORY', MARGIN_X, cursorY, { bold: true, size: 9.5, rgb: [0.11, 0.37, 0.13] });
      cursorY -= 8;
      const ph = 18;
      drawRect(MARGIN_X, cursorY - ph, CONTENT_WIDTH, ph, [0.94, 0.96, 0.94], [0.85, 0.88, 0.85]);
      drawText('Date', MARGIN_X + 10, cursorY - 12.5, { bold: true, size: 8 });
      drawText('Method', MARGIN_X + 140, cursorY - 12.5, { bold: true, size: 8 });
      drawText('Transaction / UTR Ref', MARGIN_X + 260, cursorY - 12.5, { bold: true, size: 8 });
      drawText('Amount', PAGE_WIDTH - MARGIN_X - 10, cursorY - 12.5, { bold: true, size: 8, align: 'right' });
      cursorY -= ph;

      payments.forEach((p) => {
        ensureSpace(20);
        drawRect(MARGIN_X, cursorY - 18, CONTENT_WIDTH, 18, null, [0.9, 0.92, 0.9]);
        drawText(formatDateDisplay(p.date || p.payment_date), MARGIN_X + 10, cursorY - 12.5, { size: 8 });
        drawText(String(p.method || p.payment_method || '-').toUpperCase(), MARGIN_X + 140, cursorY - 12.5, { size: 8 });
        drawText(truncateText(p.transaction_id || '-', 28), MARGIN_X + 260, cursorY - 12.5, { size: 8 });
        drawText(formatMoney(p.amount), PAGE_WIDTH - MARGIN_X - 10, cursorY - 12.5, { bold: true, size: 8, align: 'right' });
        cursorY -= 18;
      });
    }

    pages.push(ops.join('\n'));

    // Assemble PDF 1.4 objects with exact byte-offset xref table
    // Object 1: Catalog, Object 2: Pages, Object 3: Helvetica, Object 4: Helvetica-Bold
    // Page i (0-based): Page obj = 5 + i*2, Content stream obj = 6 + i*2
    const objects = [];
    const pageObjectIds = pages.map((_, idx) => 5 + idx * 2);

    objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
    objects[2] = `<< /Type /Pages /Kids [${pageObjectIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`;
    objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
    objects[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';

    pages.forEach((streamContent, idx) => {
      const pageObjId = 5 + idx * 2;
      const contentObjId = 6 + idx * 2;
      const streamBytes = Buffer.byteLength(streamContent, 'latin1');
      objects[pageObjId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH.toFixed(2)} ${PAGE_HEIGHT.toFixed(2)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjId} 0 R >>`;
      objects[contentObjId] = `<< /Length ${streamBytes} >>\nstream\n${streamContent}\nendstream`;
    });

    const chunks = [];
    let byteOffset = 0;
    const pushStr = (str) => {
      const buf = Buffer.from(str, 'latin1');
      chunks.push(buf);
      byteOffset += buf.length;
    };

    pushStr('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

    const offsets = [0];
    for (let id = 1; id < objects.length; id++) {
      offsets[id] = byteOffset;
      pushStr(`${id} 0 obj\n${objects[id]}\nendobj\n`);
    }

    const xrefOffset = byteOffset;
    pushStr(`xref\n0 ${objects.length}\n`);
    pushStr('0000000000 65535 f \n');
    for (let id = 1; id < objects.length; id++) {
      pushStr(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
    }

    pushStr(`trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);
    return Buffer.concat(chunks);
  }

  /**
   * Generates a responsive, print-ready HTML E-Bill (with embedded UPI QR code if balance is pending).
   */
  generateEBillHTML(ebill) {
    const biz = ebill.business || {};
    const cust = ebill.customer || {};
    const evt = ebill.event || {};
    const brk = ebill.breakdown || {};
    const tax = ebill.tax_summary || {};
    const items = Array.isArray(ebill.items) ? ebill.items : [];
    const payments = Array.isArray(ebill.payments) ? ebill.payments : [];

    const itemRowsHtml = items.length > 0
      ? items.map((it, idx) => `
        <tr>
          <td>${idx + 1}</td>
          <td><strong>${escapeHtml(it.name || 'Menu Item')}</strong></td>
          <td>${escapeHtml(it.base_unit || 'portion')}</td>
          <td class="num">${toFiniteNumber(it.quantity, 0)}</td>
          <td class="num">${escapeHtml(formatMoney(it.unit_price))}</td>
          <td class="num"><strong>${escapeHtml(formatMoney(it.total_price))}</strong></td>
        </tr>
      `).join('')
      : '<tr><td colspan="6">Catering package items as per order</td></tr>';

    const paymentRowsHtml = payments.length > 0
      ? `
        <h3>Payment History</h3>
        <table>
          <thead>
            <tr><th>Date</th><th>Method</th><th>Transaction / UTR</th><th class="num">Amount</th></tr>
          </thead>
          <tbody>
            ${payments.map(p => `
              <tr>
                <td>${escapeHtml(formatDateDisplay(p.date || p.payment_date))}</td>
                <td>${escapeHtml(String(p.method || p.payment_method || '-').toUpperCase())}</td>
                <td>${escapeHtml(p.transaction_id || '-')}</td>
                <td class="num">${escapeHtml(formatMoney(p.amount))}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      `
      : '';

    const qrBlockHtml = ebill.qr_data_url
      ? `
        <div class="qr-box">
          <div class="qr-label">Scan to Pay Balance (${escapeHtml(formatMoney(ebill.pending_amount))})</div>
          <img src="${escapeHtml(ebill.qr_data_url)}" alt="UPI QR Code" width="140" height="140" />
          <div class="qr-upi">${escapeHtml(biz.upi_id || '')}</div>
        </div>
      `
      : '';

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>E-Bill ${escapeHtml(ebill.invoice_number)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f4f6f4; color: #1f2937; margin: 0; padding: 24px; }
    .sheet { max-width: 820px; margin: 0 auto; background: #fff; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 20px rgba(0,0,0,0.06); }
    .banner { background: #1B5E20; color: #fff; padding: 24px 28px; display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
    .banner h1 { margin: 0 0 6px; font-size: 22px; }
    .banner p { margin: 2px 0; font-size: 13px; opacity: 0.9; }
    .badge { display: inline-block; margin-top: 8px; padding: 4px 10px; border-radius: 999px; background: rgba(255,255,255,0.18); font-size: 12px; font-weight: 700; text-transform: uppercase; }
    .content { padding: 24px 28px; }
    .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 24px; }
    .card { background: #f9fbf9; border: 1px solid #e2e8e2; border-radius: 8px; padding: 14px 16px; font-size: 13px; line-height: 1.55; }
    .card-title { font-size: 11px; font-weight: 700; color: #4b5563; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 6px; }
    h3 { font-size: 14px; color: #1B5E20; text-transform: uppercase; letter-spacing: 0.04em; margin: 20px 0 8px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; margin-bottom: 20px; }
    th { background: #eef4ee; text-align: left; padding: 9px 10px; border-bottom: 1px solid #d5dfd5; font-size: 12px; }
    td { padding: 9px 10px; border-bottom: 1px solid #edf0ed; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .bottom-grid { display: flex; justify-content: space-between; align-items: flex-start; gap: 24px; flex-wrap: wrap; }
    .summary { min-width: 300px; margin-left: auto; border: 1px solid #e2e8e2; border-radius: 8px; overflow: hidden; font-size: 13px; }
    .summary-row { display: flex; justify-content: space-between; padding: 7px 14px; border-bottom: 1px solid #f0f2f0; }
    .summary-total { display: flex; justify-content: space-between; padding: 11px 14px; background: #1B5E20; color: #fff; font-weight: 700; font-size: 15px; }
    .qr-box { text-align: center; border: 1px solid #dce6dc; border-radius: 8px; padding: 12px 16px; background: #fafcfa; }
    .qr-label { font-size: 11px; font-weight: 700; color: #1B5E20; margin-bottom: 6px; text-transform: uppercase; }
    .qr-upi { font-size: 12px; color: #4b5563; margin-top: 4px; }
    .actions { text-align: right; max-width: 820px; margin: 0 auto 12px; }
    .btn { background: #1B5E20; color: #fff; border: none; padding: 9px 16px; border-radius: 8px; font-weight: 600; cursor: pointer; }
    @media print { body { background: #fff; padding: 0; } .sheet { box-shadow: none; } .actions { display: none; } }
  </style>
</head>
<body>
  <div class="actions">
    <button class="btn" onclick="window.print()">Print / Save E-Bill PDF</button>
  </div>
  <div class="sheet">
    <div class="banner">
      <div>
        <h1>${escapeHtml(biz.business_name || "Nalas' Inn Ruchee Catering")}</h1>
        <p>${escapeHtml(biz.address || 'Coimbatore, Tamil Nadu')}</p>
        <p>${escapeHtml([biz.phone ? `Phone: ${biz.phone}` : '', biz.email ? `Email: ${biz.email}` : '', biz.gstin ? `GSTIN: ${biz.gstin}` : ''].filter(Boolean).join('  |  '))}</p>
      </div>
      <div style="text-align:right">
        <div style="font-size:16px;font-weight:800">TAX INVOICE / E-BILL</div>
        <div style="font-size:14px;margin-top:4px">#${escapeHtml(ebill.invoice_number)}</div>
        <span class="badge">${escapeHtml(ebill.payment_status || 'pending')}</span>
      </div>
    </div>
    <div class="content">
      <div class="grid2">
        <div class="card">
          <div class="card-title">Billed To</div>
          <div><strong>${escapeHtml(cust.full_name || 'Valued Catering Customer')}</strong></div>
          <div>Phone: ${escapeHtml(cust.phone || '-')}</div>
          <div>Email: ${escapeHtml(cust.email || '-')}</div>
          <div>Venue: ${escapeHtml(evt.venue_address || cust.address || '-')}</div>
        </div>
        <div class="card">
          <div class="card-title">Invoice &amp; Event Details</div>
          <div>Invoice Date: <strong>${escapeHtml(formatDateDisplay(ebill.invoice_date))}</strong></div>
          <div>Due Date: <strong>${escapeHtml(formatDateDisplay(ebill.due_date))}</strong></div>
          <div>Event: <strong>${escapeHtml(evt.event_type || 'Catering')} (${escapeHtml(evt.guest_count || '-')} Guests)</strong></div>
          <div>Event Date: <strong>${escapeHtml(formatDateDisplay(evt.event_date))}${evt.event_time ? ` @ ${escapeHtml(evt.event_time)}` : ''}</strong></div>
        </div>
      </div>

      <h3>Itemized Catering Menu</h3>
      <table>
        <thead>
          <tr><th>#</th><th>Dish / Item</th><th>Unit</th><th class="num">Qty</th><th class="num">Unit Rate</th><th class="num">Amount</th></tr>
        </thead>
        <tbody>${itemRowsHtml}</tbody>
      </table>

      <div class="bottom-grid">
        <div>${qrBlockHtml}</div>
        <div class="summary">
          ${ebill.breakdown ? `
            <div class="summary-row"><span>Food / Ingredient Cost</span><span>${escapeHtml(formatMoney(brk.ingredient_cost))}</span></div>
            <div class="summary-row"><span>Labour Charges</span><span>${escapeHtml(formatMoney(brk.labour_cost))}</span></div>
            <div class="summary-row"><span>LPG Charges</span><span>${escapeHtml(formatMoney(brk.lpg_cost))}</span></div>
            <div class="summary-row"><span>Transport</span><span>${escapeHtml(formatMoney(brk.transport_cost))}</span></div>
            <div class="summary-row"><span>Leaf &amp; Disposables</span><span>${escapeHtml(formatMoney(toFiniteNumber(brk.leaf_cost, 0) + toFiniteNumber(brk.disposables_cost, 0)))}</span></div>
            <div class="summary-row"><span>Overheads</span><span>${escapeHtml(formatMoney(brk.overhead_cost))}</span></div>
            ${toFiniteNumber(brk.profit_amount, 0) > 0 ? `<div class="summary-row"><span>Service &amp; Margin</span><span>${escapeHtml(formatMoney(brk.profit_amount))}</span></div>` : ''}
            ${toFiniteNumber(brk.discount, 0) > 0 ? `<div class="summary-row"><span>Discount</span><span>- ${escapeHtml(formatMoney(brk.discount))}</span></div>` : ''}
          ` : ''}
          ${tax.gst_applied && toFiniteNumber(tax.total_tax_amount, 0) > 0 ? `
            <div class="summary-row"><span>CGST (${escapeHtml(tax.cgst_percentage)}%)</span><span>${escapeHtml(formatMoney(tax.cgst_amount))}</span></div>
            <div class="summary-row"><span>SGST (${escapeHtml(tax.sgst_percentage)}%)</span><span>${escapeHtml(formatMoney(tax.sgst_amount))}</span></div>
          ` : `<div class="summary-row"><span>GST</span><span>${escapeHtml(formatMoney(0))}</span></div>`}
          <div class="summary-total"><span>GRAND TOTAL</span><span>${escapeHtml(formatMoney(ebill.total_amount))}</span></div>
          <div class="summary-row" style="color:#15803d;font-weight:600"><span>Amount Paid</span><span>${escapeHtml(formatMoney(ebill.paid_amount))}</span></div>
          <div class="summary-row" style="color:#b91c1c;font-weight:700"><span>Balance Due</span><span>${escapeHtml(formatMoney(ebill.pending_amount))}</span></div>
        </div>
      </div>

      ${paymentRowsHtml}
    </div>
  </div>
</body>
</html>`;
  }
}

module.exports = new EBillService();
