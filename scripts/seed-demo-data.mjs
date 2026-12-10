// Seeds bulk realistic demo data into a real tenant by calling the actual running backend's
// REST API (not raw Prisma inserts) — guarantees every business rule (KOT auto-generation, price
// snapshotting, one-open-table-session invariant, RLS) is respected exactly as it would be for a
// real user, since this goes through the same services the app itself uses.
//
// Mints its own short-lived access token with the same { sub, tenantId } payload shape
// TokenService signs (src/auth/token.service.ts), using JWT_ACCESS_SECRET already in .env —
// avoids needing the account's real password. Never prints the secret or the token.
//
// Run with: node --env-file=.env scripts/seed-demo-data.mjs <email>
// Requires the backend (npm run start:dev) already running on PORT (default 3010).

import jwt from 'jsonwebtoken';
import { PrismaClient } from '../generated/prisma-auth/index.js';

const BASE_URL = `http://localhost:${process.env.PORT ?? 3010}`;
const email = process.argv[2];
if (!email) {
  console.error('Usage: node --env-file=.env scripts/seed-demo-data.mjs <email>');
  process.exit(1);
}

const secret = process.env.JWT_ACCESS_SECRET;
if (!secret) throw new Error('JWT_ACCESS_SECRET is not configured.');

const prisma = new PrismaClient();
const user = await prisma.user.findUnique({ where: { email } });
if (!user) throw new Error(`No user found for ${email}`);
const outlet = await prisma.outlet.findFirst({ where: { tenantId: user.tenantId, isDefault: true } });
if (!outlet) throw new Error(`No default outlet found for tenant ${user.tenantId}`);
await prisma.$disconnect();

const token = jwt.sign({ sub: user.id, tenantId: user.tenantId }, secret, { expiresIn: '2h' });

async function api(method, path, body) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.success) {
    throw new Error(`${method} ${path} failed: ${json?.error?.message ?? res.status}`);
  }
  return json.data;
}

console.log(`Seeding demo data for ${email} (tenant ${user.tenantId}, outlet ${outlet.name})...`);

// --- Tax & service charge -----------------------------------------------------------------
await api('POST', '/tax-rules', { name: 'Standard GST', cgstRatePercent: 2.5, sgstRatePercent: 2.5, isDefault: true });
await api('POST', '/service-charge-rules', { name: 'Standard Service Charge', ratePercent: 5, isDefault: true });
console.log('Tax & service charge rules created.');

// --- Modifier groups -------------------------------------------------------------------------
const spiceGroup = await api('POST', '/modifier-groups', { name: 'Spice Level', isMultiSelect: false, minSelect: 0, maxSelect: 1 });
for (const name of ['Mild', 'Medium', 'Spicy']) {
  await api('POST', `/modifier-groups/${spiceGroup.id}/modifiers`, { name, priceDelta: 0 });
}
const addonsGroup = await api('POST', '/modifier-groups', { name: 'Add-ons', isMultiSelect: true, minSelect: 0, maxSelect: 3 });
for (const [name, priceDelta] of [['Extra Cheese', 30], ['Extra Gravy', 40], ['Butter', 20]]) {
  await api('POST', `/modifier-groups/${addonsGroup.id}/modifiers`, { name, priceDelta });
}
const toppingsGroup = await api('POST', '/modifier-groups', { name: 'Toppings', isMultiSelect: true, minSelect: 0, maxSelect: 2 });
for (const [name, priceDelta] of [['Choco Sauce', 25], ['Whipped Cream', 20]]) {
  await api('POST', `/modifier-groups/${toppingsGroup.id}/modifiers`, { name, priceDelta });
}
console.log('Modifier groups created: Spice Level, Add-ons, Toppings.');

// --- Categories & products -------------------------------------------------------------------
const CATALOG = {
  Starters: {
    products: [
      ['Veg Spring Roll', 180], ['Paneer Tikka', 220], ['Chicken 65', 250],
      ['Hara Bhara Kebab', 190], ['Chilli Paneer', 230], ['Fish Finger', 260],
    ],
  },
  Soups: {
    products: [['Tomato Soup', 120], ['Sweet Corn Soup', 130], ['Hot & Sour Soup', 140], ['Manchow Soup', 150]],
  },
  Salads: {
    products: [['Greek Salad', 160], ['Caesar Salad', 180], ['Kachumber Salad', 100]],
  },
  'Main Course': {
    modifierGroups: [spiceGroup.id, addonsGroup.id],
    products: [
      ['Butter Chicken', null, [['Half', 220], ['Full', 380]]],
      ['Paneer Butter Masala', null, [['Half', 200], ['Full', 340]]],
      ['Dal Makhani', null, [['Half', 150], ['Full', 260]]],
      ['Chicken Curry', null, [['Half', 230], ['Full', 390]]],
      ['Veg Kolhapuri', null, [['Half', 180], ['Full', 300]]],
      ['Mutton Rogan Josh', null, [['Half', 320], ['Full', 540]]],
    ],
  },
  Breads: {
    products: [['Butter Naan', 50], ['Garlic Naan', 60], ['Tandoori Roti', 30], ['Lachha Paratha', 55]],
  },
  'Rice & Biryani': {
    modifierGroups: [addonsGroup.id],
    products: [
      ['Veg Biryani', null, [['Half', 180], ['Full', 300]]],
      ['Chicken Biryani', null, [['Half', 220], ['Full', 380]]],
      ['Jeera Rice', 140],
      ['Veg Fried Rice', 160],
    ],
  },
  Desserts: {
    modifierGroups: [toppingsGroup.id],
    products: [['Gulab Jamun', 90], ['Ice Cream Sundae', 150], ['Rasmalai', 110], ['Brownie', 140]],
  },
  Beverages: {
    modifierGroups: [toppingsGroup.id],
    products: [['Masala Chai', 40], ['Cold Coffee', 120], ['Fresh Lime Soda', 80], ['Mango Lassi', 110], ['Chocolate Shake', 150]],
  },
};

const allProducts = []; // { id, name, hasVariants }
let categorySort = 0;
for (const [categoryName, def] of Object.entries(CATALOG)) {
  const category = await api('POST', '/categories', { name: categoryName, sortOrder: categorySort++ });
  for (const [name, basePrice, variants] of def.products) {
    const product = await api('POST', '/products', {
      categoryId: category.id,
      name,
      basePrice: basePrice ?? 0,
      isVeg: !['Chicken 65', 'Fish Finger', 'Chicken Curry', 'Mutton Rogan Josh', 'Chicken Biryani'].includes(name),
      variants: variants?.map(([label, price], i) => ({ label, price, sortOrder: i })),
    });
    for (const groupId of def.modifierGroups ?? []) {
      await api('POST', `/products/${product.id}/modifier-groups`, { groupId });
    }
    allProducts.push({ id: product.id, name, variantIds: product.variants?.map((v) => v.id) ?? [] });
  }
  console.log(`  Category "${categoryName}": ${def.products.length} products.`);
}
console.log(`Catalog seeded: ${Object.keys(CATALOG).length} categories, ${allProducts.length} products.`);

// --- Floor plan ------------------------------------------------------------------------------
const floorPlan = [
  ['Ground Floor', ['Main Hall', 'Patio']],
  ['First Floor', ['Private Dining', 'Balcony']],
];
const tableIds = [];
let tableLabelNum = 1;
for (const [floorName, areaNames] of floorPlan) {
  const floor = await api('POST', `/outlets/${outlet.id}/floors`, { name: floorName });
  for (const areaName of areaNames) {
    const area = await api('POST', `/outlets/${outlet.id}/floors/${floor.id}/areas`, { name: areaName });
    const tableCount = areaName === 'Private Dining' || areaName === 'Balcony' ? 4 : areaName === 'Patio' ? 4 : 8;
    for (let i = 0; i < tableCount; i++) {
      const seats = areaName === 'Private Dining' ? 8 : [2, 4, 4, 6][i % 4];
      const table = await api('POST', `/outlets/${outlet.id}/tables`, {
        areaId: area.id,
        label: `T${tableLabelNum++}`,
        seats,
      });
      tableIds.push(table.id);
    }
  }
}
console.log(`Floor plan seeded: ${floorPlan.length} floors, ${tableIds.length} tables.`);

// --- Orders, bills, payments -------------------------------------------------------------------
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const randomItems = (count) => {
  const items = [];
  for (let i = 0; i < count; i++) {
    const product = pick(allProducts);
    items.push({
      productId: product.id,
      variantId: product.variantIds.length ? pick(product.variantIds) : undefined,
      quantity: 1 + Math.floor(Math.random() * 2),
    });
  }
  return items;
};

let tableCursor = 0;
const nextTable = () => tableIds[tableCursor++];

// 5 open dine-in orders — left unbilled, tables stay occupied.
for (let i = 0; i < 5; i++) {
  const tableId = nextTable();
  await api('POST', `/outlets/${outlet.id}/orders`, { orderType: 'dine_in', tableId, items: randomItems(2 + (i % 3)) });
}
console.log('5 open (unbilled) dine-in orders placed.');

// 3 bills generated but left unsettled (open bills).
for (let i = 0; i < 3; i++) {
  const tableId = nextTable();
  const order = await api('POST', `/outlets/${outlet.id}/orders`, { orderType: 'dine_in', tableId, items: randomItems(2) });
  await api('POST', `/outlets/${outlet.id}/bills`, { tableSessionId: order.tableSessionId });
}
console.log('3 bills generated and left open (unsettled).');

// 7 fully settled (paid) bills, mixed payment methods including one split-tender.
const methods = ['cash', 'card', 'upi'];
for (let i = 0; i < 7; i++) {
  const tableId = nextTable();
  const order = await api('POST', `/outlets/${outlet.id}/orders`, { orderType: 'dine_in', tableId, items: randomItems(2 + (i % 2)) });
  const bill = await api('POST', `/outlets/${outlet.id}/bills`, { tableSessionId: order.tableSessionId });
  const total = Number(bill.grandTotal);
  const payments =
    i === 0
      ? [{ method: 'cash', amount: Math.round(total / 2) }, { method: 'upi', amount: total - Math.round(total / 2) }]
      : [{ method: pick(methods), amount: total }];
  await api('POST', `/outlets/${outlet.id}/bills/${bill.id}/settle`, { payments });
}
console.log('7 bills settled (one split-tender).');

// 3 takeaway orders (no table), a mix of billed/unbilled.
for (let i = 0; i < 3; i++) {
  const order = await api('POST', `/outlets/${outlet.id}/orders`, {
    orderType: 'takeaway',
    customerName: pick(['Rahul', 'Priya', 'Amit', 'Sneha']),
    customerPhone: `98765${String(10000 + i).slice(-5)}`,
    items: randomItems(1 + (i % 2)),
  });
  if (i < 2) {
    const bill = await api('POST', `/outlets/${outlet.id}/bills`, { orderIds: [order.id] });
    if (i === 0) await api('POST', `/outlets/${outlet.id}/bills/${bill.id}/settle`, { payments: [{ method: 'cash', amount: Number(bill.grandTotal) }] });
  }
}
console.log('3 takeaway orders placed (2 billed, 1 settled).');

console.log('\nDemo data seeding complete.');
console.log(`Tables used: ${tableCursor} of ${tableIds.length} (${tableIds.length - tableCursor} left free/available).`);
