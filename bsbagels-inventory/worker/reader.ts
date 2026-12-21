// Invoice reading: send the invoice photo(s) or PDF to Claude and get back the
// vendor, invoice number, dates, line items, quantities and prices as
// structured data. The result is only ever a DRAFT — a person reviews and
// approves it in the app before it counts.
//
// Needs ANTHROPIC_API_KEY (a pay-as-you-go key from console.anthropic.com).
// Without it, everything else works and invoices are typed in by hand.

import Anthropic from '@anthropic-ai/sdk';
import { jsonSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/json-schema';
import type { Env } from './env';

export interface ReadLine {
  description: string;
  item_code: string;
  kind: 'item' | 'fee' | 'deposit' | 'tax' | 'other';
  quantity: number;
  unit: string;
  unit_price: number;
  extended: number;
}

export interface ReadResult {
  vendor_name: string;
  invoice_number: string;
  invoice_date: string;
  delivery_date: string;
  document_type: 'invoice' | 'credit_memo';
  total: number;
  lines: ReadLine[];
  unreadable: string;
}

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['vendor_name', 'invoice_number', 'invoice_date', 'delivery_date', 'document_type', 'total', 'lines', 'unreadable'],
  properties: {
    vendor_name: { type: 'string', description: 'Company that issued the invoice, as printed.' },
    invoice_number: { type: 'string', description: 'Invoice or credit memo number exactly as printed. Empty string if none.' },
    invoice_date: { type: 'string', description: 'Invoice date as YYYY-MM-DD, or empty string if not shown.' },
    delivery_date: { type: 'string', description: 'Delivery / ship date as YYYY-MM-DD, or empty string if not shown.' },
    document_type: { type: 'string', enum: ['invoice', 'credit_memo'] },
    total: { type: 'number', description: 'Invoice total (amount due) in dollars, positive even for credit memos.' },
    lines: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['description', 'item_code', 'kind', 'quantity', 'unit', 'unit_price', 'extended'],
        properties: {
          description: { type: 'string', description: 'Line description exactly as printed.' },
          item_code: { type: 'string', description: 'Vendor item / product number if printed, else empty string.' },
          kind: {
            type: 'string',
            enum: ['item', 'fee', 'deposit', 'tax', 'other'],
            description: 'item = food/paper/beverage/cleaning goods; fee = fuel, delivery or service charges; deposit = bottle/keg/pallet deposits; tax = sales tax; other = non-inventory (smallwares, equipment, uniforms).',
          },
          quantity: { type: 'number', description: 'Quantity billed (shipped), not ordered.' },
          unit: { type: 'string', description: 'Unit as printed, e.g. CS, EA, LB. Empty string if none.' },
          unit_price: { type: 'number', description: 'Price per unit in dollars.' },
          extended: { type: 'number', description: 'Line total in dollars as printed.' },
        },
      },
    },
    unreadable: { type: 'string', description: 'Anything you could not read clearly or had to guess. Empty string if everything was clear.' },
  },
} as const;

const SYSTEM = `You read vendor invoices and credit memos for a bagel shop's back office.
Copy what is printed; never invent or "fix" numbers. If a number is not legible, use 0 and say so in "unreadable".
Use the quantity actually billed/shipped. Dates must be YYYY-MM-DD (assume the current century).
If several images are given, they are pages of the same invoice — combine them into one result, and don't repeat a line that appears on two pages.`;

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);

export function readerEnabled(env: Env): boolean {
  return !!env.ANTHROPIC_API_KEY || env.INVOICE_READER === 'mock';
}

export async function readInvoice(env: Env, files: { data: ArrayBuffer; contentType: string }[]): Promise<ReadResult> {
  if (env.INVOICE_READER === 'mock') return mockResult();
  if (!env.ANTHROPIC_API_KEY) throw new Error('Invoice reading is not set up.');
  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  for (const f of files) {
    if (f.contentType === 'application/pdf') {
      content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: toBase64(f.data) } });
    } else if (IMAGE_TYPES.has(f.contentType)) {
      content.push({
        type: 'image',
        source: { type: 'base64', media_type: f.contentType as 'image/jpeg', data: toBase64(f.data) },
      });
    }
  }
  if (!content.length) throw new Error('No readable image or PDF attached.');
  content.push({ type: 'text', text: 'Read this invoice.' });

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const response = await client.beta.messages.parse({
    model: 'claude-opus-5-5',
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: SYSTEM,
    messages: [{ role: 'user', content }],
    output_config: { effort: 'medium', format: jsonSchemaOutputFormat(SCHEMA) },
  });
  if (response.stop_reason === 'refusal') throw new Error('The invoice could not be read. Please enter it by hand.');
  if (response.stop_reason === 'max_tokens') throw new Error('This invoice is too long to read in one go. Try fewer pages at a time.');
  const parsed = response.parsed_output as ReadResult | null;
  if (!parsed) throw new Error('The reading came back empty. Please enter it by hand.');
  return parsed;
}

/** Development stand-in so the review screen can be tried without an API key. */
function mockResult(): ReadResult {
  return {
    vendor_name: 'Vendor B — Dairy (sample)',
    invoice_number: `DB-MOCK-${Math.floor(Math.random() * 9000 + 1000)}`,
    invoice_date: new Date().toISOString().slice(0, 10),
    delivery_date: new Date().toISOString().slice(0, 10),
    document_type: 'invoice',
    total: 573.6,
    lines: [
      { description: 'CRM CHS PLN 3/10#', item_code: '40112', kind: 'item', quantity: 3, unit: 'CS', unit_price: 115.2, extended: 345.6 },
      { description: 'MILK WHL 4/1GAL', item_code: '40401', kind: 'item', quantity: 6, unit: 'CS', unit_price: 18.4, extended: 110.4 },
      { description: 'EGG LRG GR A 15DZ', item_code: '40330', kind: 'item', quantity: 2, unit: 'CS', unit_price: 54, extended: 108 },
      { description: 'FUEL SURCHARGE', item_code: '', kind: 'fee', quantity: 1, unit: '', unit_price: 9.6, extended: 9.6 },
    ],
    unreadable: '',
  };
}
