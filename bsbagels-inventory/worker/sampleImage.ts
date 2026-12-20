// Draws a picture of the SAMPLE draft invoice, so the sample data shows what an
// invoice with an attached photo looks like. Clearly marked as a sample.

import type { Invoice } from '../src/shared/types';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const money = (cents: number) => (cents / 100).toFixed(2);

export function sampleInvoiceSvg(inv: Invoice, vendorName: string): string {
  const rows = inv.lines.map((l, i) => {
    const y = 300 + i * 44;
    return `
    <text x="60" y="${y}" class="m">${esc(l.vendorCode ?? '')}</text>
    <text x="170" y="${y}" class="m">${esc(l.description)}</text>
    <text x="560" y="${y}" class="m" text-anchor="end">${l.qty}</text>
    <text x="620" y="${y}" class="m">${esc(l.unit ?? '')}</text>
    <text x="790" y="${y}" class="m" text-anchor="end">${money(l.unitPriceCents)}</text>
    <text x="940" y="${y}" class="m" text-anchor="end">${money(l.extendedCents)}</text>`;
  });
  const tableEnd = 300 + inv.lines.length * 44;
  const height = tableEnd + 260;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="${height}" viewBox="0 0 1000 ${height}">
  <style>
    .t { font: 600 34px Helvetica, Arial, sans-serif; fill: #222; }
    .s { font: 400 20px Helvetica, Arial, sans-serif; fill: #444; }
    .h { font: 700 17px Helvetica, Arial, sans-serif; fill: #333; letter-spacing: 1px; }
    .m { font: 400 19px "Courier New", monospace; fill: #222; }
    .big { font: 700 26px "Courier New", monospace; fill: #111; }
    .stamp { font: 800 64px Helvetica, Arial, sans-serif; fill: #d33; opacity: .22; }
  </style>
  <rect width="1000" height="${height}" fill="#fbfaf6"/>
  <text x="60" y="80" class="t">${esc(vendorName)}</text>
  <text x="60" y="115" class="s">Placeholder vendor — not a real company</text>
  <text x="940" y="80" class="t" text-anchor="end">INVOICE</text>
  <text x="940" y="115" class="s" text-anchor="end">No. ${esc(inv.invoiceNumber)}</text>
  <text x="940" y="145" class="s" text-anchor="end">Invoice date ${esc(inv.invoiceDate)}</text>
  <text x="940" y="175" class="s" text-anchor="end">Delivered ${esc(inv.deliveryDate)}</text>
  <text x="60" y="175" class="s">Ship to: B's Bagels</text>
  <line x1="60" y1="235" x2="940" y2="235" stroke="#333" stroke-width="2"/>
  <text x="60" y="262" class="h">ITEM #</text>
  <text x="170" y="262" class="h">DESCRIPTION</text>
  <text x="560" y="262" class="h" text-anchor="end">QTY</text>
  <text x="620" y="262" class="h">UNIT</text>
  <text x="790" y="262" class="h" text-anchor="end">PRICE</text>
  <text x="940" y="262" class="h" text-anchor="end">AMOUNT</text>
  <line x1="60" y1="275" x2="940" y2="275" stroke="#999"/>
  ${rows.join('')}
  <line x1="60" y1="${tableEnd}" x2="940" y2="${tableEnd}" stroke="#333" stroke-width="2"/>
  <text x="790" y="${tableEnd + 50}" class="h" text-anchor="end">TOTAL DUE</text>
  <text x="940" y="${tableEnd + 52}" class="big" text-anchor="end">$${money(inv.totalCents)}</text>
  <text x="500" y="${tableEnd + 170}" class="stamp" text-anchor="middle" transform="rotate(-8 500 ${tableEnd + 170})">SAMPLE</text>
</svg>`;
}
