'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { lineTotal, cartTotals, commission, validateQuantity, composeGallery } = require('../src/logic');
const { createApp } = require('../src/app');

test('pricing and cart totals group by vendor', () => {
  assert.equal(lineTotal(4500, 2.5), 11250);
  const t = cartTotals([
    { pricePerUnit: 4500, quantity: 2, vendorId: 1 },
    { pricePerUnit: 18500, quantity: 5, vendorId: 2 },
    { pricePerUnit: 1000, quantity: 1, vendorId: 1 },
  ], 2500);
  assert.equal(t.subtotal, 9000 + 92500 + 1000);
  assert.equal(t.total, t.subtotal + 2500);
  assert.equal(t.byVendor[1], 10000);
  assert.equal(cartTotals([], 2500).delivery, 0);
});
test('commission calculation', () => {
  assert.equal(commission(100000, 8), 8000);
  assert.equal(commission(33333, 7.5), 2500);
  assert.throws(() => commission(100, 101));
});
test('inventory and minimum quantity validation', () => {
  const m = { min_quantity: 2, stock: 10, unit: 'yard', status: 'active' };
  assert.deepEqual(validateQuantity(m, 2.5), []);
  assert.ok(validateQuantity(m, 1).length);
  assert.ok(validateQuantity(m, 11).length);
  assert.ok(validateQuantity(m, 2.25).length);
  assert.ok(validateQuantity({ ...m, status: 'archived' }, 2).length);
});
test('gallery composition promo frequency rules', () => {
  const mats = Array.from({ length: 20 }, (_, i) => ({ id: i }));
  const promos = Array.from({ length: 10 }, (_, i) => ({ id: i, tile_type: 'promo', priority: 10 - i }));
  const tiles = composeGallery(mats, promos);
  const promoIdx = tiles.map((t, i) => t.type !== 'fabric' ? i : -1).filter(i => i >= 0);
  assert.ok(promoIdx.length <= 5);
  assert.ok(promoIdx[0] >= 4, 'first promo after at least 4 fabrics');
  for (let i = 1; i < promoIdx.length; i++) assert.ok(promoIdx[i] - promoIdx[i - 1] > 4, 'no consecutive / too-frequent promos');
});

// ---- integration ----
let server, base;
before(async () => {
  server = createApp(':memory:');
  await new Promise(r => server.listen(0, r));
  base = 'http://127.0.0.1:' + server.address().port;
});
after(() => server.close());
async function call(path, { method = 'GET', body, cookie } = {}) {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => ({})), cookie: r.headers.get('set-cookie') };
}
const sessionCookie = c => c && c.split(';')[0];

test('seed catalogue: vendors, collections, materials, search', async () => {
  const home = await call('/api/home');
  assert.equal(home.status, 200);
  assert.ok(home.data.data.vendors.length >= 4);
  assert.ok(home.data.data.collections.length >= 6);
  const mats = await call('/api/materials?q=ankara');
  assert.ok(mats.data.data.length >= 4);
  const all = await call('/api/materials');
  assert.ok(all.data.data.length >= 24);
  const slug = home.data.data.collections[0].slug;
  const col = await call('/api/collections/' + slug);
  assert.ok(col.data.data.tiles.some(t => t.type === 'fabric'));
});
test('seed materials carry real stock media', async () => {
  const all = (await call('/api/materials')).data.data;
  assert.equal(all.length, 28);
  for (const m of all) {
    assert.ok(m.media && /^https:\/\/images\.pexels\.com\//.test(m.media.preview_path), m.slug + ' photo');
    assert.equal(m.media.original_path, 'seed:pexels-stock');
  }
  assert.equal(new Set(all.map(m => m.media.preview_path)).size, 28, 'distinct photo per material');
  assert.equal(all.filter(m => m.media.mp4_path).length, 28, 'every material has a real video');
  for (const m of all) assert.ok(/^https:\/\/videos\.pexels\.com\//.test(m.media.mp4_path), m.slug + ' video');
  assert.equal(new Set(all.map(m => m.media.mp4_path)).size, 28, 'distinct video per material');
  const home = (await call('/api/home')).data.data;
  assert.ok(/^https:\/\/images\.pexels\.com\//.test(home.hero_image));
  assert.ok(home.collections.every(c => c.cover_photo), 'collection covers');
  assert.ok(home.campaigns.every(c => c.image_url), 'campaign tile photos');
});
test('auth, checkout creates multi-vendor order and decrements stock', async () => {
  const login = await call('/api/auth/login', { method: 'POST', body: { email: 'customer@aso.example', password: 'Customer123!' } });
  assert.equal(login.status, 200);
  const cookie = sessionCookie(login.cookie);
  const mats = (await call('/api/materials')).data.data;
  const a = mats.find(m => m.vendor_id !== mats[0].vendor_id);
  const items = [
    { material_id: mats[0].id, quantity: mats[0].min_quantity },
    { material_id: a.id, quantity: a.min_quantity },
  ];
  const beforeStock = mats[0].stock;
  const order = await call('/api/checkout', { method: 'POST', cookie, body: {
    items, payment_method: 'cod',
    customer: { name: 'Adaeze', phone: '0803', email: 'customer@aso.example', address: '1 Allen Ave', state: 'Lagos', city: 'Ikeja' } } });
  assert.equal(order.status, 201, JSON.stringify(order.data));
  assert.ok(order.data.data.reference.startsWith('ASO-'));
  const expected = Math.round(mats[0].price * items[0].quantity) + Math.round(a.price * items[1].quantity) + 2500;
  assert.equal(order.data.data.total, expected);
  const afterMat = (await call('/api/materials/' + mats[0].id)).data.data;
  assert.equal(afterMat.stock, beforeStock - items[0].quantity);
  const orders = await call('/api/orders', { cookie });
  assert.equal(orders.data.data.length, 1);
  // over-stock rejected
  const bad = await call('/api/checkout', { method: 'POST', cookie, body: {
    items: [{ material_id: mats[0].id, quantity: 99999 }], payment_method: 'cod',
    customer: { name: 'A', phone: '1', address: 'x' } } });
  assert.equal(bad.status, 422);
});
test('vendor isolation and admin role enforcement', async () => {
  const vlogin = await call('/api/auth/login', { method: 'POST', body: { email: 'vendor@aso.example', password: 'Vendor123!' } });
  const vcookie = sessionCookie(vlogin.cookie);
  const mine = (await call('/api/vendor/materials', { cookie: vcookie })).data.data;
  assert.ok(mine.length > 0 && mine.every(m => m.vendor_name === 'Kola Ankara House'));
  const all = (await call('/api/materials')).data.data;
  const other = all.find(m => m.vendor_name !== 'Kola Ankara House');
  const steal = await call('/api/vendor/materials/' + other.id, { method: 'PUT', cookie: vcookie, body: { price: 1 } });
  assert.equal(steal.status, 404);
  const adminAsVendor = await call('/api/admin/vendors', { cookie: vcookie });
  assert.equal(adminAsVendor.status, 403);
  const alogin = await call('/api/auth/login', { method: 'POST', body: { email: 'admin@aso.example', password: 'Admin123!' } });
  const acookie = sessionCookie(alogin.cookie);
  const vendors = await call('/api/admin/vendors', { cookie: acookie });
  assert.ok(vendors.data.data.length >= 4);
  const settings = await call('/api/admin/settings', { method: 'PUT', cookie: acookie, body: { commission_percent: '10' } });
  assert.equal(settings.data.data.commission_percent, '10');
  const audit = await call('/api/admin/audit', { cookie: acookie });
  assert.ok(audit.data.data.some(a => a.action === 'settings_update'));
});
test('register + wrong password rejected', async () => {
  const reg = await call('/api/auth/register', { method: 'POST', body: { name: 'New User', email: 'new@aso.example', password: 'Password123' } });
  assert.equal(reg.status, 201);
  const bad = await call('/api/auth/login', { method: 'POST', body: { email: 'new@aso.example', password: 'wrong-password' } });
  assert.equal(bad.status, 401);
});
