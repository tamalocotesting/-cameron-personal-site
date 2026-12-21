// SAMPLE DATA — placeholders only. None of these vendors, items or prices are
// B's Bagels' real ones; every record is marked `sample: true`, shows a SAMPLE
// badge in the app, and is removed in one tap (Settings → Sample data).
//
// The generator builds five closed months plus the current month in progress,
// running everything through the same close logic the real app uses, so the
// history, trends and beginning inventories are internally consistent.

import { missingInvoiceAlerts } from './alerts';
import { buildSnapshot, computeMonth, type Dataset } from './compute';
import { addDays, addMonths, daysInMonth, diffDays, firstDay, lastDay, monthKeyOf, weekStart, weekday, type LocalDate, type MonthKey } from './dates';
import { computeFlags } from './flags';
import { costUpdatesFromInvoice } from './invoices';
import { matchKey } from './matching';
import { roundCents } from './money';
import {
  emptyByCategory,
  ids,
  type AlertResolution,
  type AnyRecord,
  type Area,
  type Category,
  type CountEntry,
  type CountLine,
  type FlagResolution,
  type Invoice,
  type InvoiceLine,
  type Item,
  type Location,
  type MatchRule,
  type MonthRecord,
  type Schedule,
  type Vendor,
} from './types';
import { breakdown } from './units';

export type AreaKey = 'walkin' | 'freezer' | 'dry' | 'line' | 'foh' | 'warehouse';

export const DEFAULT_AREAS: { key: AreaKey; name: string; offsite?: boolean }[] = [
  { key: 'walkin', name: 'Walk-in' },
  { key: 'freezer', name: 'Freezer' },
  { key: 'dry', name: 'Dry storage' },
  { key: 'line', name: 'Line / reach-ins' },
  { key: 'foh', name: 'Front of house' },
  { key: 'warehouse', name: 'Off-site bagel warehouse', offsite: true },
];

type VKey = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';

const VENDORS: { key: VKey; name: string; main: Category; days: number[]; freq: 'weekly' | 'biweekly'; prefix: string }[] = [
  { key: 'A', name: 'Vendor A — Broadline (sample)', main: 'food', days: [2, 5], freq: 'weekly', prefix: '7' },
  { key: 'B', name: 'Vendor B — Dairy (sample)', main: 'food', days: [1, 4], freq: 'weekly', prefix: 'DB-' },
  { key: 'C', name: 'Vendor C — Bagel bakery (sample)', main: 'food', days: [3], freq: 'weekly', prefix: 'C' },
  { key: 'D', name: 'Vendor D — Paper & janitorial (sample)', main: 'paper', days: [4], freq: 'biweekly', prefix: 'PJ' },
  { key: 'E', name: 'Vendor E — Coffee & beverage (sample)', main: 'beverage', days: [1], freq: 'weekly', prefix: 'E-' },
  { key: 'F', name: 'Vendor F — Produce (sample)', main: 'food', days: [6], freq: 'weekly', prefix: 'F' },
];

interface ItemSpec {
  key: string;
  name: string;
  cat: Category;
  v: VKey;
  cu: string;
  pu: string;
  upp: number;
  packs?: [string, number][];
  cost: number; // cents per purchase unit
  areas: AreaKey[];
  usage: number; // purchase units per month
  onHand: number; // typical count units on hand
  desc: string; // how the vendor prints it
  code: string;
  step?: number; // counting precision in count units
  drift?: number; // monthly price drift
}

const ITEMS: ItemSpec[] = [
  { key: 'bagel', name: 'Bagels, regular', cat: 'food', v: 'C', cu: 'each', pu: 'box', upp: 72, packs: [['pallet', 2880]], cost: 2520, areas: ['warehouse', 'freezer'], usage: 230, onHand: 9000, desc: 'BAGEL ASST 72CT BOX', code: 'BG72' },
  { key: 'gf', name: 'Bagels, gluten-free', cat: 'food', v: 'C', cu: 'each', pu: 'case', upp: 24, packs: [['pack', 4]], cost: 3840, areas: ['freezer'], usage: 10, onHand: 60, desc: 'GF BAGEL 6/4CT', code: 'GF24' },
  { key: 'ccp', name: 'Cream cheese, plain', cat: 'food', v: 'B', cu: 'lb', pu: 'case', upp: 30, packs: [['tub', 10]], cost: 9600, areas: ['walkin', 'line'], usage: 28, onHand: 150, desc: 'CRM CHS PLN 3/10#', code: '40112', step: 0.5, drift: 0.012 },
  { key: 'ccw', name: 'Cream cheese, whipped', cat: 'food', v: 'B', cu: 'lb', pu: 'case', upp: 20, packs: [['tub', 5]], cost: 7800, areas: ['walkin', 'line'], usage: 8, onHand: 50, desc: 'CRM CHS WHIP 4/5#', code: '40118', step: 0.5 },
  { key: 'butter', name: 'Butter, salted', cat: 'food', v: 'B', cu: 'lb', pu: 'case', upp: 36, cost: 13500, areas: ['walkin'], usage: 3, onHand: 30, desc: 'BUTTER SLTD 36/1#', code: '40201' },
  { key: 'eggs', name: 'Eggs, large', cat: 'food', v: 'B', cu: 'each', pu: 'case', upp: 180, packs: [['dozen', 12]], cost: 5400, areas: ['walkin'], usage: 14, onHand: 360, desc: 'EGG LRG GR A 15DZ', code: '40330', drift: 0.02 },
  { key: 'milk', name: 'Milk, whole', cat: 'beverage', v: 'B', cu: 'gallon', pu: 'case', upp: 4, cost: 1840, areas: ['walkin', 'foh'], usage: 30, onHand: 16, desc: 'MILK WHL 4/1GAL', code: '40401' },
  { key: 'hh', name: 'Half & half', cat: 'beverage', v: 'B', cu: 'quart', pu: 'case', upp: 12, cost: 3000, areas: ['walkin', 'foh'], usage: 10, onHand: 24, desc: 'HALF&HALF 12/1QT', code: '40410' },
  { key: 'bacon', name: 'Bacon, sliced', cat: 'food', v: 'A', cu: 'lb', pu: 'case', upp: 15, cost: 8200, areas: ['walkin', 'line'], usage: 18, onHand: 40, desc: 'BACON SLCD 14/18 15#', code: '118204', step: 0.5, drift: 0.01 },
  { key: 'sausage', name: 'Sausage patties', cat: 'food', v: 'A', cu: 'each', pu: 'case', upp: 160, packs: [['bag', 40]], cost: 5800, areas: ['freezer'], usage: 8, onHand: 400, desc: 'SAUSAGE PATTY 1.5OZ 160CT', code: '118230' },
  { key: 'turkey', name: 'Turkey breast, sliced', cat: 'food', v: 'A', cu: 'lb', pu: 'case', upp: 12, cost: 7000, areas: ['walkin', 'line'], usage: 6, onHand: 20, desc: 'TURKEY BRST SLCD 6/2#', code: '118301', step: 0.5 },
  { key: 'ham', name: 'Ham, sliced', cat: 'food', v: 'A', cu: 'lb', pu: 'case', upp: 12, cost: 6200, areas: ['walkin'], usage: 4, onHand: 15, desc: 'HAM SLCD 6/2#', code: '118310', step: 0.5 },
  { key: 'lox', name: 'Smoked salmon (lox)', cat: 'food', v: 'A', cu: 'lb', pu: 'case', upp: 10, cost: 16000, areas: ['walkin', 'line'], usage: 6, onHand: 14, desc: 'SALMON SMKD SLCD 10/1#', code: '118402', step: 0.5, drift: 0.015 },
  { key: 'amer', name: 'American cheese, sliced', cat: 'food', v: 'A', cu: 'lb', pu: 'case', upp: 20, packs: [['loaf', 5]], cost: 7200, areas: ['walkin', 'line'], usage: 6, onHand: 30, desc: 'CHS AMER SLCD 4/5#', code: '118501', step: 0.5 },
  { key: 'ched', name: 'Cheddar, sliced', cat: 'food', v: 'A', cu: 'lb', pu: 'case', upp: 12, packs: [['loaf', 6]], cost: 5800, areas: ['walkin'], usage: 4, onHand: 18, desc: 'CHS CHED SLCD 2/6#', code: '118505', step: 0.5 },
  { key: 'swiss', name: 'Swiss, sliced', cat: 'food', v: 'A', cu: 'lb', pu: 'case', upp: 12, packs: [['loaf', 6]], cost: 6400, areas: ['walkin'], usage: 2, onHand: 10, desc: 'CHS SWISS SLCD 2/6#', code: '118509', step: 0.5 },
  { key: 'tomato', name: 'Tomatoes', cat: 'food', v: 'F', cu: 'lb', pu: 'case', upp: 25, cost: 3200, areas: ['walkin', 'line'], usage: 16, onHand: 35, desc: 'TOMATO 5X6 25#', code: 'TOM56', step: 1, drift: 0.03 },
  { key: 'onion', name: 'Red onions', cat: 'food', v: 'F', cu: 'lb', pu: 'sack', upp: 25, cost: 1800, areas: ['dry', 'line'], usage: 6, onHand: 30, desc: 'ONION RED JUMBO 25#', code: 'ONR25', step: 1 },
  { key: 'lettuce', name: 'Lettuce, romaine', cat: 'food', v: 'F', cu: 'head', pu: 'case', upp: 24, cost: 3400, areas: ['walkin'], usage: 6, onHand: 20, desc: 'ROMAINE 24CT', code: 'ROM24' },
  { key: 'spinach', name: 'Spinach, baby', cat: 'food', v: 'F', cu: 'lb', pu: 'case', upp: 4, cost: 1600, areas: ['walkin'], usage: 8, onHand: 4, desc: 'SPINACH BABY 4#', code: 'SPB4', step: 0.5 },
  { key: 'capers', name: 'Capers', cat: 'food', v: 'A', cu: 'jar', pu: 'case', upp: 12, cost: 4500, areas: ['dry', 'line'], usage: 1, onHand: 8, desc: 'CAPERS NONPAREIL 12/32OZ', code: '119020' },
  { key: 'season', name: 'Everything seasoning', cat: 'food', v: 'A', cu: 'lb', pu: 'tub', upp: 5, cost: 3200, areas: ['dry'], usage: 4, onHand: 8, desc: 'SEASONING EVERYTHING 5#', code: '119044', step: 0.5 },
  { key: 'flour', name: 'Flour, high-gluten', cat: 'food', v: 'A', cu: 'lb', pu: 'bag', upp: 50, cost: 2800, areas: ['dry'], usage: 6, onHand: 120, desc: 'FLOUR HI GLUTEN 50#', code: '119101', step: 1 },
  { key: 'sugar', name: 'Sugar, granulated', cat: 'food', v: 'A', cu: 'lb', pu: 'bag', upp: 25, cost: 1900, areas: ['dry', 'foh'], usage: 2, onHand: 30, desc: 'SUGAR GRAN 25#', code: '119110', step: 1 },
  { key: 'hash', name: 'Hash brown patties', cat: 'food', v: 'A', cu: 'each', pu: 'case', upp: 120, packs: [['bag', 30]], cost: 4000, areas: ['freezer'], usage: 6, onHand: 180, desc: 'HASHBRN PATTY 120CT', code: '118620' },
  { key: 'avo', name: 'Avocado, smashed', cat: 'food', v: 'A', cu: 'lb', pu: 'case', upp: 12, packs: [['pouch', 2]], cost: 6600, areas: ['freezer', 'line'], usage: 5, onHand: 16, desc: 'AVOCADO PULP 6/2#', code: '118640', step: 0.5 },
  { key: 'oat', name: 'Oat milk', cat: 'beverage', v: 'E', cu: 'carton', pu: 'case', upp: 6, cost: 2100, areas: ['dry', 'foh'], usage: 12, onHand: 18, desc: 'OAT MILK BARISTA 6/32OZ', code: 'E-OAT6' },
  { key: 'coffee', name: 'Coffee beans, house blend', cat: 'beverage', v: 'E', cu: 'lb', pu: 'case', upp: 30, packs: [['bag', 5]], cost: 27000, areas: ['dry', 'foh'], usage: 4, onHand: 45, desc: 'COFFEE HOUSE BLEND 6/5#', code: 'E-HB30', drift: 0.01 },
  { key: 'coldbrew', name: 'Cold brew concentrate', cat: 'beverage', v: 'E', cu: 'box', pu: 'case', upp: 2, cost: 5600, areas: ['walkin'], usage: 6, onHand: 4, desc: 'COLD BREW CONC 2/2.5GAL', code: 'E-CB2' },
  { key: 'water', name: 'Bottled water', cat: 'beverage', v: 'E', cu: 'bottle', pu: 'case', upp: 24, cost: 900, areas: ['dry', 'foh'], usage: 10, onHand: 60, desc: 'WATER SPRING 24/16.9OZ', code: 'E-W24' },
  { key: 'oj', name: 'Orange juice, bottled', cat: 'beverage', v: 'E', cu: 'bottle', pu: 'case', upp: 12, cost: 1800, areas: ['walkin', 'foh'], usage: 8, onHand: 30, desc: 'OJ BTL 12/12OZ', code: 'E-OJ12' },
  { key: 'tea', name: 'Iced tea, bottled', cat: 'beverage', v: 'E', cu: 'bottle', pu: 'case', upp: 12, cost: 1500, areas: ['foh'], usage: 5, onHand: 20, desc: 'ICED TEA BTL 12/16OZ', code: 'E-IT12' },
  { key: 'vanilla', name: 'Syrup, vanilla', cat: 'beverage', v: 'E', cu: 'bottle', pu: 'case', upp: 4, cost: 2800, areas: ['dry', 'foh'], usage: 3, onHand: 6, desc: 'SYRUP VANILLA 4/750ML', code: 'E-SV4' },
  { key: 'chai', name: 'Chai concentrate', cat: 'beverage', v: 'E', cu: 'carton', pu: 'case', upp: 6, cost: 3300, areas: ['walkin', 'foh'], usage: 3, onHand: 6, desc: 'CHAI CONC 6/32OZ', code: 'E-CH6' },
  { key: 'hotcup', name: 'Hot cups, 12 oz', cat: 'paper', v: 'D', cu: 'each', pu: 'case', upp: 1000, packs: [['sleeve', 50]], cost: 7800, areas: ['dry', 'foh'], usage: 3, onHand: 1200, desc: 'CUP HOT 12OZ 1000CT', code: 'PJ-H12' },
  { key: 'lid', name: 'Hot cup lids', cat: 'paper', v: 'D', cu: 'each', pu: 'case', upp: 1000, packs: [['sleeve', 100]], cost: 5200, areas: ['dry', 'foh'], usage: 3, onHand: 1300, desc: 'LID HOT 12-20OZ 1000CT', code: 'PJ-LH' },
  { key: 'coldcup', name: 'Cold cups, 16 oz', cat: 'paper', v: 'D', cu: 'each', pu: 'case', upp: 1000, packs: [['sleeve', 50]], cost: 8500, areas: ['dry', 'foh'], usage: 2, onHand: 900, desc: 'CUP COLD PET 16OZ 1000CT', code: 'PJ-C16' },
  { key: 'bagelbag', name: 'Bagel bags, paper', cat: 'paper', v: 'D', cu: 'each', pu: 'case', upp: 2000, packs: [['bundle', 500]], cost: 6400, areas: ['dry', 'line'], usage: 4, onHand: 3000, desc: 'BAG BAGEL KRAFT 2000CT', code: 'PJ-BB' },
  { key: 'napkin', name: 'Napkins', cat: 'paper', v: 'D', cu: 'pack', pu: 'case', upp: 12, cost: 4400, areas: ['dry', 'foh'], usage: 3, onHand: 20, desc: 'NAPKIN DISP 12/500', code: 'PJ-NP' },
  { key: 'togo', name: 'To-go boxes', cat: 'paper', v: 'D', cu: 'each', pu: 'case', upp: 200, cost: 5800, areas: ['dry'], usage: 3, onHand: 300, desc: 'CLAMSHELL KRAFT 200CT', code: 'PJ-CL' },
  { key: 'deli', name: 'Deli paper sheets', cat: 'paper', v: 'D', cu: 'box', pu: 'case', upp: 12, cost: 6000, areas: ['dry', 'line'], usage: 2, onHand: 14, desc: 'DELI SHEET 12X12 12/500', code: 'PJ-DS' },
  { key: 'gloves', name: 'Gloves, nitrile (L)', cat: 'paper', v: 'D', cu: 'box', pu: 'case', upp: 10, cost: 6500, areas: ['dry', 'line'], usage: 3, onHand: 14, desc: 'GLOVE NITRILE LG 10/100', code: 'PJ-GL' },
  { key: 'towel', name: 'Paper towels', cat: 'paper', v: 'D', cu: 'roll', pu: 'case', upp: 6, cost: 3800, areas: ['dry'], usage: 4, onHand: 12, desc: 'TOWEL ROLL 6/800FT', code: 'PJ-TW' },
  { key: 'sanit', name: 'Sanitizer, quat', cat: 'cleaning', v: 'D', cu: 'jug', pu: 'case', upp: 4, cost: 4800, areas: ['dry'], usage: 2, onHand: 6, desc: 'SANITIZER QUAT 4/1GAL', code: 'PJ-SQ' },
  { key: 'dish', name: 'Dish detergent', cat: 'cleaning', v: 'D', cu: 'jug', pu: 'case', upp: 4, cost: 5200, areas: ['dry'], usage: 1, onHand: 4, desc: 'DETERGENT POT&PAN 4/1GAL', code: 'PJ-DD' },
  { key: 'trash', name: 'Trash bags, 55 gal', cat: 'cleaning', v: 'D', cu: 'roll', pu: 'case', upp: 10, cost: 4200, areas: ['dry'], usage: 1, onHand: 8, desc: 'LINER 55GAL 10/25', code: 'PJ-TL' },
  { key: 'degreaser', name: 'Degreaser', cat: 'cleaning', v: 'D', cu: 'bottle', pu: 'case', upp: 6, cost: 3600, areas: ['dry'], usage: 1, onHand: 5, desc: 'DEGREASER RTU 6/32OZ', code: 'PJ-DG' },
];

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SampleInput {
  location: Location;
  areas: Area[];
  areaKeys: Record<AreaKey, string>;
  managerId: string;
  counterIds: string[];
  today: LocalDate;
  /** Set to attach a picture to the sample Draft invoice. */
  draftAttachment?: { key: string; name: string; contentType: string; size: number };
}

export interface SampleOutput {
  records: AnyRecord[];
  /** Area records updated with a shelf order. */
  areas: Area[];
  draftInvoiceId: string;
  sampleDraftLines: { description: string; code: string; qty: number; unit: string; priceCents: number }[];
}

export function generateSample(input: SampleInput): SampleOutput {
  const rnd = mulberry32(20261220);
  const noise = (lo: number, hi: number) => lo + (hi - lo) * rnd();
  const pick = <T,>(arr: T[]) => arr[Math.floor(rnd() * arr.length)];
  const loc = input.location;
  const L = loc.id;
  const currentMonth = monthKeyOf(input.today);
  const firstMonth = addMonths(currentMonth, -5);
  const monthsList: MonthKey[] = [];
  for (let m = firstMonth; m <= currentMonth; m = addMonths(m, 1)) monthsList.push(m);
  const staff = [input.managerId, ...input.counterIds];
  const stamp = (d: LocalDate, hh = 20) => `${d}T${String(hh).padStart(2, '0')}:${String(Math.floor(rnd() * 60)).padStart(2, '0')}:00`;

  // Vendors and schedules
  const vendorId: Record<VKey, string> = {} as Record<VKey, string>;
  const vendors: Vendor[] = VENDORS.map((v) => {
    vendorId[v.key] = `vendor_sample_${v.key}`;
    return { id: vendorId[v.key], type: 'vendor', locationId: null, name: v.name, mainCategory: v.main, active: true, sample: true, notes: 'Placeholder vendor — replace with your real vendors.' };
  });
  const scheduleStart = firstDay(firstMonth);
  const schedules: Schedule[] = VENDORS.map((v) => ({
    id: `sched_sample_${v.key}_${L}`,
    type: 'schedule',
    locationId: L,
    vendorId: vendorId[v.key],
    weekdays: v.days,
    frequency: v.freq,
    startDate: scheduleStart,
    active: true,
    sample: true,
  }));

  // Items
  const items = new Map<string, Item>();
  const itemId = (key: string) => `item_sample_${key}`;
  for (const s of ITEMS) {
    items.set(itemId(s.key), {
      id: itemId(s.key),
      type: 'item',
      locationId: null,
      name: s.name,
      category: s.cat,
      countUnit: s.cu,
      purchaseUnit: s.pu,
      unitsPerPurchase: s.upp,
      costCents: s.cost,
      costSource: { invoiceId: null, date: null, manual: true },
      vendorId: vendorId[s.v],
      vendorCode: s.code,
      par: Math.round(s.onHand * 1.1),
      packs: (s.packs ?? []).map(([name, size]) => ({ name, size })),
      areaIds: s.areas.map((a) => input.areaKeys[a]),
      active: true,
      sample: true,
    });
  }
  const areas = input.areas.map((a) => {
    const key = (Object.keys(input.areaKeys) as AreaKey[]).find((k) => input.areaKeys[k] === a.id);
    const order = ITEMS.filter((s) => key && s.areas.includes(key)).map((s) => itemId(s.key));
    return { ...a, itemOrder: order };
  });

  // Match memory: how each vendor prints each item
  const matchRules: MatchRule[] = ITEMS.map((s) => {
    const key = matchKey({ vendorCode: s.code, description: s.desc });
    return { id: ids.match(vendorId[s.v], key), type: 'match', locationId: null, vendorId: vendorId[s.v], key, itemId: itemId(s.key), kind: 'item', unitsPerInvoiceUnit: 1, sample: true };
  });

  // Invoices
  const invoices: Invoice[] = [];
  const seq: Record<VKey, number> = { A: 104820, B: 55120, C: 3310, D: 88040, E: 21500, F: 610 };
  const deliveryDates = (v: (typeof VENDORS)[number], mk: MonthKey, wholeMonth = false): LocalDate[] => {
    const out: LocalDate[] = [];
    for (let d = 1; d <= daysInMonth(mk); d++) {
      const date = `${mk}-${String(d).padStart(2, '0')}`;
      if (!wholeMonth && date > input.today) break;
      if (!v.days.includes(weekday(date))) continue;
      if (v.freq === 'biweekly' && Math.round(diffDays(weekStart(date), weekStart(scheduleStart)) / 7) % 2 !== 0) continue;
      out.push(date);
    }
    return out;
  };
  const price = (s: ItemSpec, mk: MonthKey) => {
    const idx = monthsList.indexOf(mk);
    const drift = s.drift ?? 0;
    return roundCents(s.cost * (1 + drift * idx) * noise(0.985, 1.015));
  };
  // Skipped deliveries (missing-invoice demos)
  const skipWeek = new Set<string>([
    `E|${weekStart(addDays(firstDay(currentMonth), 7))}`, // current month: a missing coffee invoice
    `C|${weekStart(`${addMonths(currentMonth, -1)}-25`)}`, // last month: bakery skipped a week (resolved)
  ]);

  for (const mk of monthsList) {
    for (const v of VENDORS) {
      const dates = deliveryDates(v, mk).filter((d) => !skipWeek.has(`${v.key}|${weekStart(d)}`));
      if (!dates.length) continue;
      const lineMap = new Map<LocalDate, InvoiceLine[]>();
      for (const s of ITEMS.filter((x) => x.v === v.key)) {
        const share = deliveryDates(v, mk).length / Math.max(1, deliveryDates(v, mk, true).length);
        const q = Math.max(0, Math.round(s.usage * noise(0.85, 1.15) * share));
        const perDate = new Map<LocalDate, number>();
        for (let i = 0; i < q; i++) {
          const d = dates[Math.floor(rnd() * dates.length)];
          perDate.set(d, (perDate.get(d) ?? 0) + 1);
        }
        const p = price(s, mk);
        for (const [d, qty] of perDate) {
          const arr = lineMap.get(d) ?? [];
          arr.push({ id: `ln_${s.key}_${d}`, description: s.desc, vendorCode: s.code, itemId: itemId(s.key), kind: 'item', qty, unit: s.pu.toUpperCase(), unitsPerInvoiceUnit: 1, unitPriceCents: p, extendedCents: roundCents(qty * p) });
          lineMap.set(d, arr);
        }
      }
      for (const d of dates) {
        const lines = lineMap.get(d) ?? [];
        if (!lines.length) continue;
        if (v.key === 'A') lines.push({ id: `ln_fuel_${d}`, description: 'FUEL SURCHARGE', kind: 'fee', qty: 1, unitPriceCents: 495, extendedCents: 495 });
        if (v.key === 'D') {
          const taxable = lines.filter((l) => items.get(l.itemId ?? '')?.category === 'cleaning').reduce((t, l) => t + l.extendedCents, 0);
          if (taxable) lines.push({ id: `ln_tax_${d}`, description: 'SALES TAX 7%', kind: 'tax', qty: 1, unitPriceCents: roundCents(taxable * 0.07), extendedCents: roundCents(taxable * 0.07) });
        }
        const total = lines.reduce((t, l) => t + l.extendedCents, 0);
        const ageDays = diffDays(input.today, d);
        const inv: Invoice = {
          id: `inv_sample_${v.key}_${d}`,
          type: 'invoice',
          locationId: L,
          vendorId: vendorId[v.key],
          invoiceNumber: `${v.prefix}${seq[v.key]++}`,
          kind: 'invoice',
          invoiceDate: v.key === 'C' ? addDays(d, -1) : d,
          deliveryDate: d,
          totalCents: total,
          status: mk === currentMonth && ageDays <= 2 ? 'entered' : 'checked',
          entryMode: 'lines',
          lines,
          categoryAmounts: {},
          monthKey: mk,
          countTiming: d === lastDay(mk) ? 'before' : null,
          cutoffConfirmed: true,
          attachments: [],
          enteredBy: pick(staff),
          enteredAt: stamp(d, 14),
          checkedBy: mk === currentMonth && ageDays <= 2 ? null : input.managerId,
          checkedAt: mk === currentMonth && ageDays <= 2 ? null : stamp(addDays(d, 1), 10),
          sample: true,
        };
        invoices.push(inv);
      }
    }
  }

  // Current-month demos
  const cur = invoices.filter((i) => i.monthKey === currentMonth).sort((a, b) => a.deliveryDate.localeCompare(b.deliveryDate));
  const curA = cur.filter((i) => i.vendorId === vendorId.A);
  if (curA[0]) curA[0].cutoffConfirmed = false; // near the cutoff → shows in Review
  if (curA[2]) {
    const t = curA[2].lines.find((l) => l.itemId === itemId('turkey')) ?? curA[2].lines.find((l) => l.kind === 'item');
    if (t) t.shortQty = 1; // driver was a case short
    curA[2].notes = 'Driver shorted 1 case — vendor to credit.';
  }
  if (curA[1]) {
    const bacon = items.get(itemId('bacon'))!;
    const p = price(ITEMS.find((s) => s.key === 'bacon')!, currentMonth);
    invoices.push({
      id: `inv_sample_A_credit_${currentMonth}`,
      type: 'invoice',
      locationId: L,
      vendorId: vendorId.A,
      invoiceNumber: `CM-${seq.A++}`,
      kind: 'credit',
      invoiceDate: addDays(curA[1].deliveryDate, 1),
      deliveryDate: addDays(curA[1].deliveryDate, 1),
      totalCents: p,
      status: 'entered',
      entryMode: 'lines',
      lines: [{ id: 'ln_credit_bacon', description: 'CREDIT — BACON SLCD 15# DAMAGED', vendorCode: bacon.vendorCode, itemId: bacon.id, kind: 'item', qty: 1, unit: 'CASE', unitsPerInvoiceUnit: 1, unitPriceCents: p, extendedCents: p }],
      categoryAmounts: {},
      monthKey: currentMonth,
      linkedInvoiceId: curA[1].id,
      cutoffConfirmed: true,
      attachments: [],
      notes: 'Damaged case returned on delivery.',
      enteredBy: input.managerId,
      enteredAt: stamp(addDays(curA[1].deliveryDate, 1), 11),
      sample: true,
    });
  }
  const curF = cur.filter((i) => i.vendorId === vendorId.F);
  if (curF[0]) {
    const food = curF[0].totalCents;
    Object.assign(curF[0], { entryMode: 'categories', lines: [], categoryAmounts: { food }, notes: 'Handwritten ticket — entered by category instead of line by line.' });
  }
  // The Draft: latest dairy delivery, read from a photo, with a price jump and an item not in the catalog
  const curB = cur.filter((i) => i.vendorId === vendorId.B);
  const draft = curB[curB.length - 1];
  const sampleDraftLines: SampleOutput['sampleDraftLines'] = [];
  if (draft) {
    draft.status = 'draft';
    draft.checkedBy = null;
    draft.checkedAt = null;
    draft.readByAi = true;
    draft.enteredBy = null;
    draft.enteredAt = null;
    const cc = draft.lines.find((l) => l.itemId === itemId('ccp'));
    const ccItem = items.get(itemId('ccp'))!;
    if (cc) {
      cc.unitPriceCents = roundCents(ccItem.costCents * 1.14 * (1 + 0.012 * 5));
      cc.extendedCents = roundCents(cc.qty * cc.unitPriceCents);
    } else {
      const up = roundCents(ccItem.costCents * 1.14 * 1.06);
      draft.lines.unshift({ id: 'ln_ccp_draft', description: 'CRM CHS PLN 3/10#', vendorCode: '40112', itemId: ccItem.id, kind: 'item', qty: 2, unit: 'CASE', unitsPerInvoiceUnit: 1, unitPriceCents: up, extendedCents: up * 2 });
    }
    draft.lines.push({ id: 'ln_jal_draft', description: 'CRM CHS JALAPENO 3/5#', vendorCode: '40125', itemId: null, kind: 'item', qty: 1, unit: 'CASE', unitsPerInvoiceUnit: 1, unitPriceCents: 6150, extendedCents: 6150 });
    draft.totalCents = draft.lines.reduce((t, l) => t + l.extendedCents, 0);
    draft.attachments = input.draftAttachment ? [{ ...input.draftAttachment, uploaded: true }] : [];
    draft.notes = 'SAMPLE: read from a photo — review the matches, then approve.';
    for (const l of draft.lines) sampleDraftLines.push({ description: l.description, code: l.vendorCode ?? '', qty: l.qty, unit: l.unit ?? '', priceCents: l.unitPriceCents });
  }

  // Month records, counts and closes
  const months = new Map<MonthKey, MonthRecord>();
  const counts: CountLine[] = [];
  const costItems = new Map([...items].map(([k, v]) => [k, { ...v }]));
  const roundStep = (x: number, step: number) => Math.max(0, Math.round(x / step) * step);

  const makeCounts = (mk: MonthKey, filter?: (s: ItemSpec, area: AreaKey, i: number) => boolean) => {
    const out: CountLine[] = [];
    for (const s of ITEMS) {
      const item = items.get(itemId(s.key))!;
      const total = s.onHand * noise(0.75, 1.25);
      s.areas.forEach((a, i) => {
        if (filter && !filter(s, a, i)) return;
        const share = s.areas.length === 1 ? 1 : i === 0 ? 0.75 : 0.25 / (s.areas.length - 1);
        const qty = roundStep(total * share, s.step ?? 1);
        const entries: CountEntry[] = breakdown(qty, item);
        out.push({
          id: ids.count(L, mk, input.areaKeys[a], item.id),
          type: 'count',
          locationId: L,
          monthKey: mk,
          areaId: input.areaKeys[a],
          itemId: item.id,
          entries: entries.length ? entries : [{ unit: item.countUnit, qty: 0, factor: 1 }],
          countedBy: pick(staff),
          countedAt: stamp(lastDay(mk) <= input.today ? lastDay(mk) : input.today, 21),
          sample: true,
        });
      });
    }
    return out;
  };

  const salesFor = () => {
    const food = roundCents(noise(55_000, 58_500) * 100);
    const beverage = roundCents(noise(11_000, 12_500) * 100);
    return { food, beverage, total: food + beverage, labor: roundCents(noise(18_000, 20_000) * 100) };
  };

  for (const mk of monthsList) {
    const monthInvoices = invoices.filter((i) => i.monthKey === mk && i.status !== 'draft').sort((a, b) => a.deliveryDate.localeCompare(b.deliveryDate));
    for (const inv of monthInvoices) {
      for (const u of costUpdatesFromInvoice(inv, (id) => costItems.get(id))) costItems.set(u.id, u);
    }
    const rec: MonthRecord = {
      id: ids.month(L, mk),
      type: 'month',
      locationId: L,
      monthKey: mk,
      status: 'open',
      areasDone: [],
      sample: true,
    };
    if (mk === firstMonth) {
      const opening = emptyByCategory();
      for (const s of ITEMS) opening[s.cat] += roundCents(s.onHand * (s.cost / s.upp));
      rec.openingInventory = opening;
    }
    months.set(mk, rec);
    if (mk === currentMonth) continue;
    const mc = makeCounts(mk);
    counts.push(...mc);
    const s = salesFor();
    Object.assign(rec, {
      foodSalesCents: s.food,
      beverageSalesCents: s.beverage,
      totalSalesCents: s.total,
      laborCents: s.labor,
      areasDone: input.areas.map((a) => a.id),
    });
    const ds: Dataset = {
      location: loc,
      items: costItems,
      areas,
      vendors: new Map(vendors.map((v) => [v.id, v])),
      invoices,
      counts,
      months,
    };
    const comp = computeMonth(ds, mk);
    const closedAt = stamp(addDays(lastDay(mk), 3), 15);
    Object.assign(rec, {
      status: 'closed',
      snapshot: buildSnapshot(comp),
      closedBy: input.managerId,
      closedAt,
      history: [{ action: 'closed', by: input.managerId, at: closedAt }],
    });
  }

  // Current month: freezer and warehouse done, walk-in half-counted with two typos to catch in Review
  const curRec = months.get(currentMonth)!;
  const curCounts = makeCounts(currentMonth, (s, a) => a === 'freezer' || a === 'warehouse' || (a === 'walkin' && ITEMS.indexOf(s) % 2 === 0));
  const prevCounts = counts.filter((c) => c.monthKey === addMonths(currentMonth, -1));
  const tweak = (key: string, area: AreaKey, fn: (prevQty: number) => number) => {
    const c = curCounts.find((x) => x.itemId === itemId(key) && x.areaId === input.areaKeys[area]);
    const p = prevCounts.find((x) => x.itemId === itemId(key) && x.areaId === input.areaKeys[area]);
    const item = items.get(itemId(key))!;
    if (!c || !p) return;
    const prevQty = p.entries.reduce((t, e) => t + e.qty * e.factor, 0);
    c.entries = [{ unit: item.countUnit, qty: fn(prevQty), factor: 1 }];
  };
  tweak('ccp', 'walkin', (q) => Math.round(q) * 10); // extra zero
  tweak('butter', 'walkin', (q) => {
    const s = String(Math.round(q));
    return s.length < 2 ? q : Number(s[1] + s[0] + s.slice(2)); // first two digits swapped
  });
  counts.push(...curCounts);
  curRec.areasDone = [input.areaKeys.freezer, input.areaKeys.warehouse];

  // Final item costs = latest approved invoice prices
  const finalItems = [...costItems.values()];

  // Resolve last month's skipped bakery week
  const resolutions: AlertResolution[] = [];
  const alerts = missingInvoiceAlerts({ schedules, invoices, resolutions: new Map(), today: input.today, graceDays: loc.missingGraceDays });
  for (const a of alerts) {
    if (a.weekStart < firstDay(currentMonth) && a.vendorId === vendorId.C) {
      resolutions.push({ id: a.id, type: 'alertres', locationId: L, vendorId: a.vendorId, weekStart: a.weekStart, resolution: 'no-delivery', note: 'Bakery skipped the holiday week — no delivery.', by: input.managerId, at: stamp(a.weekEnd, 9), sample: true });
    }
  }

  // Closed months were reviewed before closing (the app won't close a month
  // with open flags), so confirm whatever the review would have shown
  const flagRes: FlagResolution[] = [];
  const finalDs: Dataset = { location: loc, items: new Map(finalItems.map((i) => [i.id, i])), areas, vendors: new Map(vendors.map((v) => [v.id, v])), invoices, counts, months };
  const finalAlerts = missingInvoiceAlerts({ schedules, invoices, resolutions: new Map(resolutions.map((r) => [r.id, r])), today: input.today, graceDays: loc.missingGraceDays });
  for (const m of months.values()) {
    if (m.status !== 'closed') continue;
    for (const f of computeFlags(finalDs, m.monthKey, { alerts: finalAlerts, resolutions: new Map() })) {
      if (f.resolved || !f.confirmable) continue;
      flagRes.push({ id: ids.flagres(L, m.monthKey, f.id), type: 'flagres', locationId: L, monthKey: m.monthKey, flagId: f.id, fingerprint: f.fingerprint, resolution: 'confirmed', note: 'Sample: checked before closing.', by: input.managerId, at: m.closedAt ?? stamp(lastDay(m.monthKey), 15), sample: true });
    }
  }

  const records: AnyRecord[] = [
    ...flagRes,
    ...vendors,
    ...finalItems,
    ...schedules,
    ...matchRules,
    ...invoices,
    ...counts,
    ...months.values(),
    ...resolutions,
  ];
  // Sanity: everything is sample
  for (const r of records) r.sample = true;
  return { records, areas, draftInvoiceId: draft?.id ?? '', sampleDraftLines };
}
