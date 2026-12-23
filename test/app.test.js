'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { lineTotal, cartTotals, commission, validateQuantity, quantityStep, availability, consolidateCart, composeGallery } = require('../src/logic');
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
    customer: { name: 'Adaeze', phone: '08030000002', email: 'customer@aso.example', address: '1 Allen Ave', state: 'Lagos', city: 'Ikeja' } } });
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


test('quantity steps, availability and cart consolidation rules', () => {
  assert.equal(quantityStep('yard'), 0.5);
  assert.equal(quantityStep('metre'), 0.5);
  assert.equal(quantityStep('piece'), 1);
  assert.equal(quantityStep('roll'), 1);
  assert.deepEqual(validateQuantity({ min_quantity: 1, stock: 10, unit: 'piece', status: 'active' }, 2), []);
  assert.ok(validateQuantity({ min_quantity: 1, stock: 10, unit: 'piece', status: 'active' }, 1.5).length);
  assert.ok(validateQuantity({ min_quantity: 2, stock: 10, unit: 'yard', status: 'active' }, 'x').length);
  assert.ok(validateQuantity({ min_quantity: 2, stock: 10, unit: 'yard', status: 'active' }, -1).length);
  assert.equal(availability({ status: 'active', stock: 100, min_quantity: 2 }), 'in_stock');
  assert.equal(availability({ status: 'active', stock: 8, min_quantity: 2 }), 'limited_stock');
  assert.equal(availability({ status: 'active', stock: 1, min_quantity: 2 }), 'out_of_stock');
  assert.equal(availability({ status: 'archived', stock: 100, min_quantity: 2 }), 'out_of_stock');
  assert.deepEqual(consolidateCart([
    { material_id: 1, quantity: 2 }, { material_id: 2, quantity: 5 }, { material_id: 1, quantity: 1.5 },
  ]).map(i => [i.material_id, i.quantity]), [[1, 3.5], [2, 5]]);
});

test('related materials and vendor storefront endpoints', async () => {
  const mats = (await call('/api/materials')).data.data;
  const baseMat = mats[0];
  const rel = await call(`/api/materials/${baseMat.id}/related?limit=12`);
  assert.equal(rel.status, 200);
  assert.ok(rel.data.data.items.length > 0 && rel.data.data.items.length <= 12);
  assert.ok(rel.data.data.items.every(m => m.id !== baseMat.id), 'excludes itself');
  assert.ok(rel.data.data.items.every(m => m.stock >= m.min_quantity), 'only available items');
  const perVendor = {};
  rel.data.data.items.forEach(m => perVendor[m.vendor_id] = (perVendor[m.vendor_id] || 0) + 1);
  assert.ok(Math.max(...Object.values(perVendor)) <= 6, 'no single-vendor domination');
  const page2 = await call(`/api/materials/${baseMat.slug}/related?limit=5&offset=5`);
  assert.equal(page2.status, 200);
  assert.ok(!page2.data.data.items.some(m => rel.data.data.items.slice(0, 5).some(x => x.id === m.id)), 'pagination advances');
  const shop = await call('/api/vendors/' + baseMat.vendor_slug);
  assert.equal(shop.status, 200);
  assert.equal(shop.data.data.vendor.shop_name, baseMat.vendor_name);
  assert.ok(shop.data.data.materials.length > 0);
  assert.ok(shop.data.data.materials.every(m => m.vendor_id === shop.data.data.vendor.id));
  assert.equal((await call('/api/vendors/no-such-shop')).status, 404);
  const detail = (await call('/api/materials/' + baseMat.slug)).data.data;
  assert.ok(detail.recommended_use && detail.availability && detail.quantity_step);
});

test('cart validate surfaces price changes, stock errors and consolidates', async () => {
  const mats = (await call('/api/materials')).data.data;
  const m = mats.find(x => x.stock > x.min_quantity + 2);
  const v = await call('/api/cart/validate', { method: 'POST', body: { items: [
    { material_id: m.id, quantity: m.min_quantity, price: m.price - 500 },
    { material_id: m.id, quantity: 0.5 },
  ] } });
  assert.equal(v.status, 200);
  assert.equal(v.data.data.items.length, 1, 'duplicate lines consolidated');
  assert.equal(v.data.data.items[0].quantity, m.min_quantity + 0.5);
  assert.equal(v.data.data.items[0].price_changed, true);
  assert.equal(v.data.data.items[0].previous_price, m.price - 500);
  assert.equal(v.data.data.valid, true);
  const over = await call('/api/cart/validate', { method: 'POST', body: { items: [
    { material_id: m.id, quantity: m.stock + 10 }] } });
  assert.equal(over.data.data.valid, false);
  assert.ok(over.data.data.items[0].errors.length);
  const tampered = await call('/api/cart/validate', { method: 'POST', body: { items: [
    { material_id: 999999, quantity: 2 }] } });
  assert.equal(tampered.data.data.valid, false);
});

test('idempotent checkout, unauthorized order access, out-of-stock rejection', async () => {
  const login = await call('/api/auth/login', { method: 'POST', body: { email: 'customer@aso.example', password: 'Customer123!' } });
  const cookie = sessionCookie(login.cookie);
  const mats = (await call('/api/materials')).data.data;
  const m = mats.find(x => x.stock > x.min_quantity + 5);
  const body = { items: [{ material_id: m.id, quantity: m.min_quantity }], payment_method: 'cod',
    idempotency_key: 'chk-test-idempotent-1',
    customer: { name: 'Adaeze', phone: '08030000002', email: 'customer@aso.example', address: '1 Allen Ave', state: 'Lagos', city: 'Ikeja' } };
  const stockBefore = (await call('/api/materials/' + m.id)).data.data.stock;
  const first = await call('/api/checkout', { method: 'POST', cookie, body });
  assert.equal(first.status, 201, JSON.stringify(first.data));
  const retry = await call('/api/checkout', { method: 'POST', cookie, body });
  assert.equal(retry.status, 200);
  assert.equal(retry.data.data.reference, first.data.data.reference, 'same order returned');
  assert.equal(retry.data.data.duplicate, true);
  const stockAfter = (await call('/api/materials/' + m.id)).data.data.stock;
  assert.equal(stockAfter, stockBefore - m.min_quantity, 'stock decremented exactly once');
  // owner can read it; another customer and guests cannot
  const own = await call('/api/orders/' + first.data.data.reference, { cookie });
  assert.equal(own.status, 200);
  assert.ok(own.data.data.items.length === 1 && own.data.data.items[0].vendor_name);
  const reg = await call('/api/auth/register', { method: 'POST', body: { name: 'Other', email: 'other@aso.example', password: 'Password123' } });
  const other = await call('/api/orders/' + first.data.data.reference, { cookie: sessionCookie(reg.cookie) });
  assert.equal(other.status, 404);
  assert.equal((await call('/api/orders/' + first.data.data.reference)).status, 401);
  // out of stock: zero a material directly, inspection data + checkout reflect it
  server.db.prepare('UPDATE materials SET stock=0 WHERE id=?').run(m.id);
  const detail = (await call('/api/materials/' + m.id)).data.data;
  assert.equal(detail.availability, 'out_of_stock');
  const oos = await call('/api/checkout', { method: 'POST', cookie, body: { ...body, idempotency_key: 'chk-test-oos-1' } });
  assert.equal(oos.status, 422);
  server.db.prepare('UPDATE materials SET stock=? WHERE id=?').run(stockAfter, m.id);
});

test('paystack initialize, verify, duplicate webhook, failed payment', async () => {
  const http = require('node:http');
  const crypto = require('node:crypto');
  const txStatus = {};
  const mock = http.createServer((req, res) => {
    let raw = ''; req.on('data', c => raw += c); req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/transaction/initialize') {
        const b = JSON.parse(raw);
        txStatus[b.reference] = { amount: b.amount, status: 'success' };
        return res.end(JSON.stringify({ status: true, data: { authorization_url: 'https://pay.example/' + b.reference } }));
      }
      if (req.url.startsWith('/transaction/verify/')) {
        const ref = decodeURIComponent(req.url.split('/').pop());
        const tx = txStatus[ref] || { amount: 0, status: 'abandoned' };
        return res.end(JSON.stringify({ status: true, data: { reference: ref, amount: tx.amount, currency: 'NGN', status: tx.status } }));
      }
      res.statusCode = 404; res.end('{}');
    });
  });
  await new Promise(r => mock.listen(0, r));
  process.env.PAYSTACK_SECRET_KEY = 'sk_test_unit';
  process.env.PAYSTACK_API_BASE = 'http://127.0.0.1:' + mock.address().port;
  try {
    const alogin = await call('/api/auth/login', { method: 'POST', body: { email: 'admin@aso.example', password: 'Admin123!' } });
    await call('/api/admin/settings', { method: 'PUT', cookie: sessionCookie(alogin.cookie), body: { payment_paystack: '1' } });
    const login = await call('/api/auth/login', { method: 'POST', body: { email: 'customer@aso.example', password: 'Customer123!' } });
    const cookie = sessionCookie(login.cookie);
    const mats = (await call('/api/materials')).data.data;
    const m = mats.find(x => x.stock > x.min_quantity + 5);
    const mkOrder = key => call('/api/checkout', { method: 'POST', cookie, body: {
      items: [{ material_id: m.id, quantity: m.min_quantity }], payment_method: 'paystack', idempotency_key: key,
      customer: { name: 'Adaeze', phone: '08030000002', email: 'customer@aso.example', address: '1 Allen Ave', state: 'Lagos', city: 'Ikeja' } } });
    const order = await mkOrder('chk-test-paystack-1');
    assert.equal(order.status, 201, JSON.stringify(order.data));
    assert.equal(order.data.data.payment_status, 'unpaid', 'not paid before verification');
    const init = await call('/api/payments/paystack/initialize', { method: 'POST', cookie, body: { reference: order.data.data.reference } });
    assert.equal(init.status, 200, JSON.stringify(init.data));
    assert.ok(init.data.data.authorization_url);
    const verified = await call('/api/payments/paystack/verify', { method: 'POST', cookie, body: { reference: order.data.data.reference } });
    assert.equal(verified.data.data.payment_status, 'paid');
    assert.equal(verified.data.data.status, 'confirmed');
    // duplicate signed webhook must be a no-op
    const payload = JSON.stringify({ event: 'charge.success', data: {
      reference: init.data.data.payment_reference, amount: order.data.data.total * 100, currency: 'NGN' } });
    const sig = crypto.createHmac('sha512', 'sk_test_unit').update(payload).digest('hex');
    for (let i = 0; i < 2; i++) {
      const wh = await fetch(base + '/api/payments/paystack/webhook', { method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-paystack-signature': sig }, body: payload });
      assert.equal(wh.status, 200);
    }
    const payments = server.db.prepare("SELECT COUNT(*) c FROM payments WHERE order_id=? AND status='success'").get(order.data.data.id);
    assert.equal(payments.c, 1, 'exactly one successful payment record');
    // bad signature rejected
    const badWh = await fetch(base + '/api/payments/paystack/webhook', { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-paystack-signature': 'deadbeef' }, body: payload });
    assert.equal(badWh.status, 401);
    // failed payment never marks paid
    const order2 = await mkOrder('chk-test-paystack-2');
    const init2 = await call('/api/payments/paystack/initialize', { method: 'POST', cookie, body: { reference: order2.data.data.reference } });
    txStatus[init2.data.data.payment_reference].status = 'failed';
    const verified2 = await call('/api/payments/paystack/verify', { method: 'POST', cookie, body: { reference: order2.data.data.reference } });
    assert.equal(verified2.data.data.payment_status, 'unpaid');
    assert.equal(verified2.data.data.status, 'pending_payment');
  } finally {
    delete process.env.PAYSTACK_SECRET_KEY;
    delete process.env.PAYSTACK_API_BASE;
    mock.close();
  }
});
