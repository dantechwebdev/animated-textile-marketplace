'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { openDb, getSettings, HERO_IMAGE } = require('./db');
const { hashPassword, verifyPassword, newToken, tokenHash } = require('./auth');
const { cartTotals, commission, validateQuantity, quantityStep, availability, consolidateCart, composeGallery, slugify } = require('./logic');
const { processUpload } = require('./media');

const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const UPLOADS = process.env.UPLOAD_DIR || path.join(ROOT, 'data', 'uploads');

function createApp(dbFile) {
  const db = openDb(dbFile);
  const rate = new Map();
  function rateLimit(req, key, max = 30, windowMs = 60000) {
    const id = key + ':' + (req.socket.remoteAddress || '');
    const now = Date.now();
    const arr = (rate.get(id) || []).filter(t => now - t < windowMs);
    if (arr.length >= max) return false;
    arr.push(now); rate.set(id, arr); return true;
  }
  const zlib = require('node:zlib');
  function send(res, status, body, type = 'application/json') {
    let data = type === 'application/json' ? JSON.stringify(body) : body;
    const headers = { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' };
    const compressible = /json|text|javascript|xml/.test(type);
    if (compressible && data.length > 1024 && /gzip/.test(res.req.headers['accept-encoding'] || '')) {
      data = zlib.gzipSync(data); headers['Content-Encoding'] = 'gzip';
    }
    res.writeHead(status, headers);
    res.end(data);
  }
  const ok = (res, data, status = 200) => send(res, status, { ok: true, data });
  const fail = (res, status, message, details) => send(res, status, { ok: false, error: { message, details } });
  function bodyJson(req) {
    return new Promise((resolve, reject) => {
      const chunks = []; let size = 0;
      req.on('data', c => { size += c.length; if (size > 36 * 1024 * 1024) { reject(Object.assign(new Error('Body too large'), { status: 413 })); req.destroy(); } else chunks.push(c); });
      req.on('end', () => {
        const raw = Buffer.concat(chunks);
        if (!raw.length) return resolve({ json: {}, raw });
        try { resolve({ json: JSON.parse(raw.toString()), raw }); }
        catch { reject(Object.assign(new Error('Invalid JSON'), { status: 400 })); }
      });
      req.on('error', reject);
    });
  }
  function currentUser(req) {
    const cookie = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith('session='));
    if (!cookie) return null;
    const token = decodeURIComponent(cookie.slice(8));
    const row = db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?')
      .get(tokenHash(token), Date.now());
    return row || null;
  }
  function setSession(res, userId) {
    const token = newToken();
    db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(tokenHash(token), userId, Date.now() + 7 * 864e5);
    res.setHeader('Set-Cookie', `session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${7 * 86400}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
  }
  const publicUser = u => u && ({ id: u.id, name: u.name, email: u.email, phone: u.phone, role: u.role });
  function vendorOf(user) { return user && db.prepare('SELECT * FROM vendors WHERE user_id=?').get(user.id); }
  function audit(actorId, action, detail) { db.prepare('INSERT INTO audit_logs(actor_id,action,detail) VALUES(?,?,?)').run(actorId, action, detail); }
  function event(type, ids = {}) {
    db.prepare('INSERT INTO events(type,material_id,collection_id,vendor_id,campaign_id) VALUES(?,?,?,?,?)')
      .run(type, ids.material_id || null, ids.collection_id || null, ids.vendor_id || null, ids.campaign_id || null);
  }
  const matView = m => m && ({ ...m, palette: JSON.parse(m.palette || '[]'),
    availability: availability(m), quantity_step: quantityStep(m.unit),
    media: db.prepare("SELECT preview_path,webm_path,mp4_path,status,original_path FROM media_assets WHERE material_id=? AND status='ready' ORDER BY id DESC LIMIT 1").get(m.id) || null,
    gallery: db.prepare("SELECT id,preview_path,original_path FROM media_assets WHERE material_id=? AND status='ready' AND preview_path IS NOT NULL ORDER BY id DESC LIMIT 5").all(m.id) });
  const MAT_SELECT = `SELECT m.*, v.shop_name vendor_name, v.slug vendor_slug, v.speciality vendor_speciality,
    v.location vendor_location, v.description vendor_description, v.featured vendor_featured, v.status vendor_status,
    c.title collection_title, c.slug collection_slug, cat.name category_name
    FROM materials m JOIN vendors v ON v.id=m.vendor_id LEFT JOIN collections c ON c.id=m.collection_id LEFT JOIN categories cat ON cat.id=m.category_id`;

  async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname, method = req.method;
    try {
      // ---------- static / seo ----------
      if (method === 'GET' && (p === '/' || p === '/index.html')) {
        res.setHeader('Cache-Control', 'public, max-age=60');
        return send(res, 200, fs.readFileSync(path.join(PUBLIC, 'index.html')), 'text/html; charset=utf-8');
      }
      if (method === 'GET' && ['/styles.css', '/app.js', '/sw.js'].includes(p)) {
        const type = p.endsWith('.css') ? 'text/css' : 'text/javascript';
        res.setHeader('Cache-Control', 'public, max-age=3600');
        return send(res, 200, fs.readFileSync(path.join(PUBLIC, p.slice(1))), type + '; charset=utf-8');
      }
      if (method === 'GET' && p.startsWith('/uploads/')) {
        const file = path.join(UPLOADS, path.basename(p));
        if (!fs.existsSync(file)) return fail(res, 404, 'Not found');
        const types = { '.jpg': 'image/jpeg', '.webm': 'video/webm', '.mp4': 'video/mp4', '.gif': 'image/gif', '.mov': 'video/quicktime' };
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        return send(res, 200, fs.readFileSync(file), types[path.extname(file)] || 'application/octet-stream');
      }
      if (p === '/robots.txt') return send(res, 200, 'User-agent: *\nAllow: /\nSitemap: /sitemap.xml\n', 'text/plain');
      if (p === '/sitemap.xml') {
        const base = process.env.BASE_URL || '';
        const cols = db.prepare("SELECT slug FROM collections WHERE status='published'").all();
        const mats = db.prepare("SELECT slug FROM materials WHERE status='active'").all();
        const urls = ['/', ...cols.map(c => '/#collection/' + c.slug), ...mats.map(m => '/#material/' + m.slug)];
        return send(res, 200, `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map(u => `<url><loc>${base}${u}</loc></url>`).join('')}</urlset>`, 'application/xml');
      }
      if (p === '/healthz') return ok(res, { status: 'ok' });
      if (!p.startsWith('/api/')) return fail(res, 404, 'Not found');

      const user = currentUser(req);
      const seg = p.split('/').filter(Boolean); // ['api',...]
      const needRole = (...roles) => {
        if (!user) { fail(res, 401, 'Sign in required'); return false; }
        if (!roles.includes(user.role)) { fail(res, 403, 'Not permitted for your role'); return false; }
        return true;
      };

      // ---------- public catalogue ----------
      if (method === 'GET' && p === '/api/home') {
        const s = getSettings(db);
        const collections = db.prepare(`SELECT c.*, v.shop_name vendor_name, (SELECT COUNT(*) FROM materials m WHERE m.collection_id=c.id AND m.status='active') material_count, (SELECT ma.preview_path FROM materials cm JOIN media_assets ma ON ma.material_id=cm.id AND ma.status='ready' WHERE cm.collection_id=c.id AND cm.status='active' ORDER BY ma.id DESC LIMIT 1) cover_photo
          FROM collections c JOIN vendors v ON v.id=c.vendor_id WHERE c.status='published' AND v.status='approved' ORDER BY c.featured DESC, c.views DESC`).all();
        const vendors = db.prepare("SELECT * FROM vendors WHERE status='approved' ORDER BY featured DESC").all();
        const trending = db.prepare(MAT_SELECT + " WHERE m.status='active' ORDER BY m.views DESC LIMIT 12").all().map(matView);
        const fresh = db.prepare(MAT_SELECT + " WHERE m.status='active' ORDER BY m.id DESC LIMIT 12").all().map(matView);
        const campaigns = activeCampaigns();
        return ok(res, { collections, vendors, trending, fresh, campaigns, hero_image: HERO_IMAGE,
          settings: { delivery_fee: +s.delivery_fee, payment_bank_transfer: s.payment_bank_transfer === '1', payment_cod: s.payment_cod === '1', payment_paystack: s.payment_paystack === '1' && !!process.env.PAYSTACK_SECRET_KEY } });
      }
      function activeCampaigns() {
        return db.prepare(`SELECT * FROM campaigns WHERE status='active'
          AND (starts_at IS NULL OR starts_at<=datetime('now')) AND (ends_at IS NULL OR ends_at>=datetime('now'))
          ORDER BY priority DESC`).all().map(c => ({ ...c, palette: JSON.parse(c.palette || '[]') }));
      }
      if (method === 'GET' && p === '/api/collections') {
        return ok(res, db.prepare(`SELECT c.*, v.shop_name vendor_name, cat.name category_name,
          (SELECT COUNT(*) FROM materials m WHERE m.collection_id=c.id AND m.status='active') material_count, (SELECT ma.preview_path FROM materials cm JOIN media_assets ma ON ma.material_id=cm.id AND ma.status='ready' WHERE cm.collection_id=c.id AND cm.status='active' ORDER BY ma.id DESC LIMIT 1) cover_photo
          FROM collections c JOIN vendors v ON v.id=c.vendor_id LEFT JOIN categories cat ON cat.id=c.category_id
          WHERE c.status='published' AND v.status='approved' ORDER BY c.featured DESC, c.id DESC`).all());
      }
      if (method === 'GET' && seg[1] === 'collections' && seg[2]) {
        const col = db.prepare(`SELECT c.*, v.shop_name vendor_name, v.slug vendor_slug, v.description vendor_description, cat.name category_name
          FROM collections c JOIN vendors v ON v.id=c.vendor_id LEFT JOIN categories cat ON cat.id=c.category_id
          WHERE c.slug=? AND c.status='published'`).get(seg[2]);
        if (!col) return fail(res, 404, 'Collection not found');
        db.prepare('UPDATE collections SET views=views+1 WHERE id=?').run(col.id);
        event('collection_view', { collection_id: col.id, vendor_id: col.vendor_id });
        const materials = db.prepare(MAT_SELECT + " WHERE m.collection_id=? AND m.status='active' ORDER BY m.views DESC").all(col.id).map(matView);
        const promos = activeCampaigns().filter(c => !c.collection_id || c.collection_id === col.id);
        const cover = materials.find(m => m.media && m.media.preview_path);
        return ok(res, { collection: { ...col, material_count: materials.length, cover_photo: cover ? cover.media.preview_path : null }, tiles: composeGallery(materials, promos) });
      }
      if (method === 'GET' && p === '/api/materials') {
        const q = url.searchParams;
        const where = ["m.status='active'", "v.status='approved'"], args = [];
        if (q.get('q')) { where.push('(m.name LIKE ? OR m.colour LIKE ? OR m.pattern LIKE ? OR v.shop_name LIKE ?)'); const like = `%${q.get('q')}%`; args.push(like, like, like, like); }
        for (const [param, col] of [['category','cat.name'],['colour','m.colour'],['pattern','m.pattern'],['vendor','v.slug'],['collection','c.slug']]) {
          if (q.get(param)) { where.push(`${col}=?`); args.push(q.get(param)); }
        }
        if (q.get('min_price')) { where.push('m.price>=?'); args.push(+q.get('min_price')); }
        if (q.get('max_price')) { where.push('m.price<=?'); args.push(+q.get('max_price')); }
        const sort = { price_asc: 'm.price ASC', price_desc: 'm.price DESC', popular: 'm.views DESC', newest: 'm.id DESC' }[q.get('sort')] || 'm.views DESC';
        const rows = db.prepare(`${MAT_SELECT} WHERE ${where.join(' AND ')} ORDER BY ${sort} LIMIT 100`).all(...args).map(matView);
        return ok(res, rows);
      }
      if (method === 'GET' && seg[1] === 'materials' && seg[2] && seg[3] === 'related') {
        const base = db.prepare(MAT_SELECT + ' WHERE m.id=? OR m.slug=?').get(+seg[2] || -1, seg[2]);
        if (!base) return fail(res, 404, 'Material not found');
        const limit = Math.min(24, Math.max(1, +url.searchParams.get('limit') || 12));
        const offset = Math.max(0, +url.searchParams.get('offset') || 0);
        const pool = db.prepare(MAT_SELECT + " WHERE m.status='active' AND v.status='approved' AND m.id<>? AND m.stock>=m.min_quantity").all(base.id);
        const scored = pool.map(m => {
          let score = Math.min(10, (m.views || 0) / 40); // trending, capped
          if (m.category_id && m.category_id === base.category_id) score += 40;
          if (m.collection_id && m.collection_id === base.collection_id) score += 20;
          if (m.colour && base.colour && m.colour.toLowerCase() === base.colour.toLowerCase()) score += 25;
          if (m.pattern && base.pattern && m.pattern.toLowerCase() === base.pattern.toLowerCase()) score += 20;
          if (m.pattern_type === base.pattern_type) score += 10;
          if (m.vendor_id === base.vendor_id) score += 15;
          return { m, score };
        }).sort((a, b) => b.score - a.score || b.m.views - a.m.views);
        // Vendor diversity: first pass caps any vendor at half the page.
        const cap = Math.max(2, Math.ceil(limit / 2)), picked = [], deferred = [], perVendor = {};
        for (const { m } of scored) {
          if ((perVendor[m.vendor_id] || 0) < cap) { picked.push(m); perVendor[m.vendor_id] = (perVendor[m.vendor_id] || 0) + 1; }
          else deferred.push(m);
        }
        const ordered = [...picked, ...deferred];
        return ok(res, { items: ordered.slice(offset, offset + limit).map(matView), total: ordered.length, limit, offset });
      }
      if (method === 'GET' && seg[1] === 'vendors' && seg[2]) {
        const vendor = db.prepare("SELECT * FROM vendors WHERE slug=? AND status='approved'").get(seg[2]);
        if (!vendor) return fail(res, 404, 'Vendor not found');
        const collections = db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM materials m WHERE m.collection_id=c.id AND m.status='active') material_count,
          (SELECT ma.preview_path FROM materials cm JOIN media_assets ma ON ma.material_id=cm.id AND ma.status='ready'
           WHERE cm.collection_id=c.id AND cm.status='active' ORDER BY ma.id DESC LIMIT 1) cover_photo
          FROM collections c WHERE c.vendor_id=? AND c.status='published' ORDER BY c.featured DESC, c.id DESC`).all(vendor.id);
        const materials = db.prepare(MAT_SELECT + " WHERE m.vendor_id=? AND m.status='active' ORDER BY m.views DESC LIMIT 48").all(vendor.id).map(matView);
        return ok(res, { vendor, collections, materials });
      }
      if (method === 'GET' && seg[1] === 'materials' && seg[2]) {
        const m = db.prepare(MAT_SELECT + ' WHERE m.slug=? OR m.id=?').get(seg[2], +seg[2] || -1);
        if (!m) return fail(res, 404, 'Material not found');
        db.prepare('UPDATE materials SET views=views+1 WHERE id=?').run(m.id);
        event('material_view', { material_id: m.id, vendor_id: m.vendor_id, collection_id: m.collection_id });
        return ok(res, matView(m));
      }
      if (method === 'GET' && p === '/api/categories') return ok(res, db.prepare('SELECT * FROM categories ORDER BY name').all());
      if (method === 'GET' && p === '/api/vendors') return ok(res, db.prepare("SELECT * FROM vendors WHERE status='approved' ORDER BY featured DESC").all());

      const { json, raw: rawBody } = method === 'GET' ? { json: {}, raw: Buffer.alloc(0) } : await bodyJson(req);

      if (method === 'POST' && p === '/api/events') {
        if (['add_to_cart','campaign_click','favourite'].includes(json.type)) {
          event(json.type, json);
          if (json.type === 'campaign_click' && json.campaign_id) db.prepare('UPDATE campaigns SET clicks=clicks+1 WHERE id=?').run(json.campaign_id);
        }
        return ok(res, { recorded: true });
      }

      // ---------- auth ----------
      if (method === 'POST' && p === '/api/auth/register') {
        if (!rateLimit(req, 'auth', 20)) return fail(res, 429, 'Too many attempts, try again shortly');
        const { name, email, phone, password, role, shop_name } = json;
        if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email || '') || !password || password.length < 8)
          return fail(res, 422, 'Name, a valid email and a password of 8+ characters are required');
        if (db.prepare('SELECT id FROM users WHERE email=?').get(email.toLowerCase())) return fail(res, 409, 'Email already registered');
        const userRole = role === 'vendor' ? 'vendor' : 'customer';
        const uid = db.prepare('INSERT INTO users(name,email,phone,password_hash,role) VALUES(?,?,?,?,?)')
          .run(name, email.toLowerCase(), phone || null, hashPassword(password), userRole).lastInsertRowid;
        if (userRole === 'vendor') {
          const shop = shop_name || `${name}'s Textiles`;
          db.prepare('INSERT INTO vendors(user_id,shop_name,slug,status) VALUES(?,?,?,?)')
            .run(uid, shop, slugify(shop) + '-' + uid, 'pending');
        }
        setSession(res, uid);
        return ok(res, publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(uid)), 201);
      }
      if (method === 'POST' && p === '/api/auth/login') {
        if (!rateLimit(req, 'auth', 20)) return fail(res, 429, 'Too many attempts, try again shortly');
        const u = db.prepare('SELECT * FROM users WHERE email=?').get(String(json.email || '').toLowerCase());
        if (!u || !verifyPassword(String(json.password || ''), u.password_hash)) return fail(res, 401, 'Invalid email or password');
        setSession(res, u.id);
        return ok(res, publicUser(u));
      }
      if (method === 'POST' && p === '/api/auth/logout') {
        const cookie = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith('session='));
        if (cookie) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(tokenHash(decodeURIComponent(cookie.slice(8))));
        res.setHeader('Set-Cookie', 'session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
        return ok(res, { logged_out: true });
      }
      if (method === 'GET' && p === '/api/auth/me') return ok(res, publicUser(user));

      // ---------- cart validation + checkout ----------
      function resolveCart(items) {
        if (!Array.isArray(items) || !items.length) throw Object.assign(new Error('Cart is empty'), { status: 422 });
        const resolved = [], errors = [];
        for (const it of consolidateCart(items)) {
          const m = db.prepare(MAT_SELECT + ' WHERE m.id=?').get(+it.material_id);
          if (!m) { errors.push(`Material ${it.material_id} not found`); continue; }
          const errs = validateQuantity(m, +it.quantity);
          if (m.vendor_status && m.vendor_status !== 'approved') errs.push('Vendor is not currently trading');
          if (errs.length) errors.push(`${m.name}: ${errs.join('; ')}`);
          resolved.push({ material: m, quantity: +it.quantity, pricePerUnit: m.price, vendorId: m.vendor_id,
            errors: errs, expectedPrice: it.price != null ? +it.price : null });
        }
        return { resolved, errors };
      }
      function cartPayload(resolved, errors) {
        const s = getSettings(db);
        const totals = cartTotals(resolved.filter(r => !r.errors.length), +s.delivery_fee);
        return { valid: !errors.length && resolved.length > 0, errors, totals,
          delivery_fee: +s.delivery_fee,
          items: resolved.map(r => ({ material_id: r.material.id, slug: r.material.slug, name: r.material.name,
            vendor_id: r.vendorId, vendor_name: r.material.vendor_name, vendor_slug: r.material.vendor_slug,
            colour: r.material.colour, pattern: r.material.pattern, category_name: r.material.category_name,
            price: r.pricePerUnit, unit: r.material.unit, quantity: r.quantity,
            quantity_step: quantityStep(r.material.unit), min_quantity: r.material.min_quantity,
            stock: r.material.stock, availability: availability(r.material),
            line_total: Math.round(r.pricePerUnit * r.quantity),
            price_changed: r.expectedPrice != null && r.expectedPrice !== r.pricePerUnit,
            previous_price: r.expectedPrice, errors: r.errors,
            media: matView(r.material).media })) };
      }
      if (method === 'POST' && p === '/api/cart/validate') {
        const { resolved, errors } = resolveCart(json.items);
        return ok(res, cartPayload(resolved, errors));
      }
      function orderView(order) {
        const items = db.prepare(`SELECT oi.*, v.shop_name vendor_name, v.slug vendor_slug, m.slug material_slug
          FROM order_items oi LEFT JOIN vendor_orders vo ON vo.id=oi.vendor_order_id
          LEFT JOIN vendors v ON v.id=vo.vendor_id LEFT JOIN materials m ON m.id=oi.material_id
          WHERE oi.order_id=? ORDER BY oi.id`).all(order.id);
        const s = getSettings(db);
        return { ...order, idempotency_key: undefined, items,
          bank_details: order.payment_method === 'bank_transfer' ? s.bank_details : undefined };
      }
      if (method === 'GET' && p === '/api/checkout/prefill') {
        if (!user) return ok(res, { customer: null });
        const last = db.prepare('SELECT customer_name,phone,email,address,state,city,instructions FROM orders WHERE user_id=? ORDER BY id DESC LIMIT 1').get(user.id);
        return ok(res, { customer: last ? { name: last.customer_name, phone: last.phone, email: last.email,
          address: last.address, state: last.state, city: last.city, instructions: last.instructions }
          : { name: user.name, phone: user.phone || '', email: user.email } });
      }
      if (method === 'POST' && p === '/api/checkout') {
        if (!rateLimit(req, 'checkout', 20)) return fail(res, 429, 'Too many checkout attempts');
        const c = json.customer || {};
        const idemKey = typeof json.idempotency_key === 'string' && /^[A-Za-z0-9-]{8,80}$/.test(json.idempotency_key)
          ? json.idempotency_key : null;
        if (idemKey) {
          const existing = db.prepare('SELECT * FROM orders WHERE idempotency_key=?').get(idemKey);
          if (existing) {
            if (existing.phone !== c.phone) return fail(res, 409, 'This checkout key was already used for a different order');
            return ok(res, { ...orderView(existing), duplicate: true });
          }
        }
        for (const f of ['name', 'phone', 'address', 'city', 'state'])
          if (!String(c[f] || '').trim()) return fail(res, 422, `${f} is required`);
        if (!/^[+\d][\d\s-]{6,}$/.test(String(c.phone).trim())) return fail(res, 422, 'Enter a valid phone number');
        if (c.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.email)) return fail(res, 422, 'Enter a valid email address');
        const s = getSettings(db);
        const methodPay = json.payment_method;
        const enabled = { bank_transfer: s.payment_bank_transfer === '1', cod: s.payment_cod === '1',
          paystack: s.payment_paystack === '1' && !!process.env.PAYSTACK_SECRET_KEY };
        if (!enabled[methodPay]) return fail(res, 422, 'That payment method is not enabled');
        if (methodPay === 'paystack' && !c.email) return fail(res, 422, 'Email is required for card payment');
        const { resolved, errors } = resolveCart(json.items);
        if (errors.length) return fail(res, 422, 'Cart validation failed', errors);
        const totals = cartTotals(resolved, +s.delivery_fee);
        const reference = 'ASO-' + Date.now().toString(36).toUpperCase() + crypto.randomBytes(3).toString('hex').toUpperCase();
        const commissionPct = +s.commission_percent;
        let orderId;
        db.exec('BEGIN IMMEDIATE');
        try {
          // Re-check stock and price inside the transaction to prevent overselling.
          for (const r of resolved) {
            const fresh = db.prepare('SELECT stock,status,min_quantity,unit,price FROM materials WHERE id=?').get(r.material.id);
            const errs = validateQuantity({ ...fresh }, r.quantity);
            if (errs.length) throw Object.assign(new Error(`${r.material.name}: ${errs.join('; ')}`), { status: 422 });
            if (fresh.price !== r.pricePerUnit)
              throw Object.assign(new Error(`${r.material.name}: price changed, please review your cart`), { status: 409 });
          }
          const status = methodPay === 'cod' ? 'confirmed' : 'pending_payment';
          orderId = db.prepare(`INSERT INTO orders(reference,user_id,customer_name,phone,email,address,state,city,instructions,payment_method,payment_status,status,subtotal,delivery_fee,total,idempotency_key)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(reference, user ? user.id : null, c.name, c.phone, c.email || null,
            c.address, c.state, c.city, c.instructions || null, methodPay, 'unpaid', status,
            totals.subtotal, totals.delivery, totals.total, idemKey).lastInsertRowid;
          const vendorOrderIds = {};
          for (const [vid, sub] of Object.entries(totals.byVendor)) {
            vendorOrderIds[vid] = db.prepare('INSERT INTO vendor_orders(order_id,vendor_id,subtotal,commission) VALUES(?,?,?,?)')
              .run(orderId, +vid, sub, commission(sub, commissionPct)).lastInsertRowid;
          }
          for (const r of resolved) {
            db.prepare('INSERT INTO order_items(order_id,vendor_order_id,material_id,name_snapshot,price_snapshot,unit,quantity,line_total) VALUES(?,?,?,?,?,?,?,?)')
              .run(orderId, vendorOrderIds[r.vendorId], r.material.id, r.material.name, r.pricePerUnit, r.material.unit, r.quantity,
                Math.round(r.pricePerUnit * r.quantity));
            const dec = db.prepare('UPDATE materials SET stock=stock-? WHERE id=? AND stock>=?').run(r.quantity, r.material.id, r.quantity);
            if (!dec.changes) throw Object.assign(new Error(`${r.material.name}: insufficient stock`), { status: 422 });
            event('order', { material_id: r.material.id, vendor_id: r.vendorId });
          }
          db.exec('COMMIT');
        } catch (e) { db.exec('ROLLBACK'); throw e; }
        const order = db.prepare('SELECT * FROM orders WHERE id=?').get(orderId);
        return ok(res, orderView(order), 201);
      }
      if (method === 'GET' && p === '/api/orders') {
        if (!needRole('customer', 'vendor', 'admin')) return;
        const orders = user.role === 'admin'
          ? db.prepare('SELECT * FROM orders ORDER BY id DESC LIMIT 100').all()
          : db.prepare('SELECT * FROM orders WHERE user_id=? ORDER BY id DESC').all(user.id);
        return ok(res, orders.map(orderView));
      }
      if (method === 'GET' && seg[1] === 'orders' && seg[2]) {
        if (!user) return fail(res, 401, 'Sign in required');
        const order = db.prepare('SELECT * FROM orders WHERE reference=?').get(seg[2]);
        if (!order || (user.role !== 'admin' && order.user_id !== user.id)) return fail(res, 404, 'Order not found');
        return ok(res, orderView(order));
      }
      // Paystack: server-side initialize, authoritative verify, signed webhook.
      // Never simulates success; failed/abandoned payments never mark paid.
      const paystackBase = () => process.env.PAYSTACK_API_BASE || 'https://api.paystack.co';
      function markPaid(order, payRef, raw) {
        // Idempotent: safe under duplicate webhooks/callbacks.
        db.exec('BEGIN IMMEDIATE');
        try {
          const fresh = db.prepare('SELECT * FROM orders WHERE id=?').get(order.id);
          if (fresh.payment_status !== 'paid')
            db.prepare("UPDATE orders SET payment_status='paid', status='confirmed' WHERE id=?").run(order.id);
          db.prepare(`INSERT INTO payments(order_id,provider,reference,amount,status,raw) VALUES(?,?,?,?,?,?)
            ON CONFLICT(reference) DO UPDATE SET status='success', raw=excluded.raw`)
            .run(order.id, 'paystack', payRef, fresh.total, 'success', JSON.stringify(raw || {}));
          db.exec('COMMIT');
        } catch (e) { db.exec('ROLLBACK'); throw e; }
        return db.prepare('SELECT * FROM orders WHERE id=?').get(order.id);
      }
      function orderForPaymentRef(ref) {
        const pay = db.prepare('SELECT * FROM payments WHERE reference=?').get(ref);
        if (pay) return db.prepare('SELECT * FROM orders WHERE id=?').get(pay.order_id);
        return db.prepare('SELECT * FROM orders WHERE reference=?').get(ref);
      }
      if (method === 'POST' && p === '/api/payments/paystack/initialize') {
        if (!process.env.PAYSTACK_SECRET_KEY) return fail(res, 503, 'Paystack is not configured (set PAYSTACK_SECRET_KEY)');
        const order = db.prepare('SELECT * FROM orders WHERE reference=?').get(json.reference);
        if (!order) return fail(res, 404, 'Order not found');
        if (order.payment_status === 'paid') return fail(res, 409, 'Order is already paid');
        if (!order.email) return fail(res, 422, 'Order has no email for card payment');
        const payRef = order.reference + '-' + Date.now().toString(36).toUpperCase() + crypto.randomBytes(2).toString('hex').toUpperCase();
        const r = await fetch(paystackBase() + '/transaction/initialize', {
          method: 'POST', headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: order.email, amount: order.total * 100, currency: 'NGN', reference: payRef,
            callback_url: (process.env.BASE_URL || '') + '/#order/' + order.reference,
            metadata: { order_reference: order.reference } }) });
        const data = await r.json().catch(() => ({}));
        if (!r.ok || !data.status) return fail(res, 502, 'Paystack initialization failed');
        db.prepare('INSERT OR IGNORE INTO payments(order_id,provider,reference,amount,status) VALUES(?,?,?,?,?)')
          .run(order.id, 'paystack', payRef, order.total, 'pending');
        return ok(res, { authorization_url: data.data.authorization_url, reference: order.reference, payment_reference: payRef });
      }
      if (method === 'POST' && p === '/api/payments/paystack/verify') {
        if (!process.env.PAYSTACK_SECRET_KEY) return fail(res, 503, 'Paystack is not configured (set PAYSTACK_SECRET_KEY)');
        const order = db.prepare('SELECT * FROM orders WHERE reference=?').get(json.reference);
        if (!order) return fail(res, 404, 'Order not found');
        if (order.payment_status === 'paid') return ok(res, orderView(order));
        const pay = db.prepare("SELECT * FROM payments WHERE order_id=? AND provider='paystack' ORDER BY id DESC LIMIT 1").get(order.id);
        if (!pay) return fail(res, 422, 'No card payment was started for this order');
        const r = await fetch(paystackBase() + '/transaction/verify/' + encodeURIComponent(pay.reference),
          { headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}` } });
        const data = await r.json().catch(() => ({}));
        const tx = data && data.data;
        if (!r.ok || !tx) return fail(res, 502, 'Payment verification failed, please try again');
        if (tx.status === 'success' && tx.amount === order.total * 100 && tx.currency === 'NGN')
          return ok(res, orderView(markPaid(order, pay.reference, tx)));
        db.prepare("UPDATE payments SET status=? WHERE reference=? AND status<>'success'")
          .run(tx.status === 'failed' ? 'failed' : 'pending', pay.reference);
        return ok(res, orderView(order));
      }
      if (method === 'POST' && p === '/api/payments/paystack/webhook') {
        const secret = process.env.PAYSTACK_SECRET_KEY;
        if (!secret) return fail(res, 503, 'Paystack is not configured');
        const sig = String(req.headers['x-paystack-signature'] || '');
        const expected = crypto.createHmac('sha512', secret).update(rawBody).digest('hex');
        const sigBuf = Buffer.from(sig), expBuf = Buffer.from(expected);
        if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf))
          return fail(res, 401, 'Invalid signature');
        const data = json.data || {};
        if (json.event === 'charge.success') {
          const order = orderForPaymentRef(data.reference);
          if (order && data.amount === order.total * 100 && (!data.currency || data.currency === 'NGN'))
            markPaid(order, data.reference, data);
        } else if (json.event === 'charge.failed') {
          db.prepare("UPDATE payments SET status='failed' WHERE reference=? AND status<>'success'").run(data.reference);
        }
        return ok(res, { received: true });
      }

      // ---------- vendor ----------
      if (p.startsWith('/api/vendor/')) {
        if (!needRole('vendor')) return;
        const vendor = vendorOf(user);
        if (!vendor) return fail(res, 404, 'Vendor profile not found');
        if (method === 'GET' && p === '/api/vendor/profile') return ok(res, vendor);
        if (method === 'PUT' && p === '/api/vendor/profile') {
          db.prepare('UPDATE vendors SET shop_name=?,speciality=?,description=?,location=?,phone=? WHERE id=?')
            .run(json.shop_name || vendor.shop_name, json.speciality ?? vendor.speciality, json.description ?? vendor.description,
              json.location ?? vendor.location, json.phone ?? vendor.phone, vendor.id);
          return ok(res, vendorOf(user));
        }
        if (method === 'GET' && p === '/api/vendor/collections')
          return ok(res, db.prepare('SELECT * FROM collections WHERE vendor_id=? ORDER BY id DESC').all(vendor.id));
        if (method === 'POST' && p === '/api/vendor/collections') {
          if (!json.title) return fail(res, 422, 'Title required');
          const id = db.prepare('INSERT INTO collections(vendor_id,category_id,title,slug,description,season,status) VALUES(?,?,?,?,?,?,?)')
            .run(vendor.id, json.category_id || null, json.title, slugify(json.title) + '-' + Date.now().toString(36),
              json.description || '', json.season || '', json.status === 'draft' ? 'draft' : 'published').lastInsertRowid;
          return ok(res, db.prepare('SELECT * FROM collections WHERE id=?').get(id), 201);
        }
        if ((method === 'PUT' || method === 'DELETE') && seg[2] === 'collections' && seg[3]) {
          const col = db.prepare('SELECT * FROM collections WHERE id=? AND vendor_id=?').get(+seg[3], vendor.id);
          if (!col) return fail(res, 404, 'Collection not found or not yours');
          if (method === 'DELETE') { db.prepare('DELETE FROM collections WHERE id=?').run(col.id); return ok(res, { deleted: true }); }
          db.prepare('UPDATE collections SET title=?,description=?,season=?,status=?,category_id=? WHERE id=?')
            .run(json.title || col.title, json.description ?? col.description, json.season ?? col.season,
              ['draft','published'].includes(json.status) ? json.status : col.status, json.category_id ?? col.category_id, col.id);
          return ok(res, db.prepare('SELECT * FROM collections WHERE id=?').get(col.id));
        }
        if (method === 'GET' && p === '/api/vendor/materials')
          return ok(res, db.prepare(MAT_SELECT + ' WHERE m.vendor_id=? ORDER BY m.id DESC').all(vendor.id).map(matView));
        if (method === 'POST' && p === '/api/vendor/materials') {
          if (!json.name || !(+json.price > 0)) return fail(res, 422, 'Name and a positive price are required');
          if (json.collection_id && !db.prepare('SELECT id FROM collections WHERE id=? AND vendor_id=?').get(+json.collection_id, vendor.id))
            return fail(res, 403, 'That collection is not yours');
          const id = db.prepare(`INSERT INTO materials(vendor_id,collection_id,category_id,name,slug,description,colour,pattern,pattern_type,palette,price,unit,min_quantity,stock)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(vendor.id, json.collection_id || null, json.category_id || null, json.name,
            slugify(json.name) + '-' + Date.now().toString(36), json.description || '', json.colour || '', json.pattern || '',
            json.pattern_type || 'ankara', JSON.stringify(Array.isArray(json.palette) && json.palette.length ? json.palette : ['#7d3c98','#f5b041','#148f77']),
            Math.round(+json.price), json.unit || 'yard', +json.min_quantity || 1, +json.stock || 0).lastInsertRowid;
          return ok(res, matView(db.prepare(MAT_SELECT + ' WHERE m.id=?').get(id)), 201);
        }
        if ((method === 'PUT' || method === 'DELETE') && seg[2] === 'materials' && seg[3] && !seg[4]) {
          const m = db.prepare('SELECT * FROM materials WHERE id=? AND vendor_id=?').get(+seg[3], vendor.id);
          if (!m) return fail(res, 404, 'Material not found or not yours');
          if (method === 'DELETE') { db.prepare("UPDATE materials SET status='archived' WHERE id=?").run(m.id); return ok(res, { archived: true }); }
          db.prepare(`UPDATE materials SET name=?,description=?,colour=?,pattern=?,price=?,unit=?,min_quantity=?,stock=?,status=?,collection_id=?,category_id=? WHERE id=?`)
            .run(json.name || m.name, json.description ?? m.description, json.colour ?? m.colour, json.pattern ?? m.pattern,
              json.price != null ? Math.round(+json.price) : m.price, json.unit || m.unit,
              json.min_quantity != null ? +json.min_quantity : m.min_quantity, json.stock != null ? +json.stock : m.stock,
              ['active','archived'].includes(json.status) ? json.status : m.status,
              json.collection_id !== undefined ? json.collection_id : m.collection_id,
              json.category_id !== undefined ? json.category_id : m.category_id, m.id);
          return ok(res, matView(db.prepare(MAT_SELECT + ' WHERE m.id=?').get(m.id)));
        }
        if (method === 'POST' && seg[2] === 'materials' && seg[4] === 'media') {
          const m = db.prepare('SELECT * FROM materials WHERE id=? AND vendor_id=?').get(+seg[3], vendor.id);
          if (!m) return fail(res, 404, 'Material not found or not yours');
          if (!json.data_base64) return fail(res, 422, 'Send { data_base64 } with the GIF/video file');
          const buffer = Buffer.from(json.data_base64, 'base64');
          const asset = await processUpload(db, { materialId: m.id, vendorId: vendor.id, buffer, uploadDir: UPLOADS });
          return ok(res, asset, 201);
        }
        if (method === 'GET' && p === '/api/vendor/orders') {
          const rows = db.prepare(`SELECT vo.*, o.reference, o.customer_name, o.phone, o.address, o.state, o.city, o.payment_method, o.payment_status, o.total order_total
            FROM vendor_orders vo JOIN orders o ON o.id=vo.order_id WHERE vo.vendor_id=? ORDER BY vo.id DESC`).all(vendor.id);
          return ok(res, rows.map(r => ({ ...r, items: db.prepare('SELECT * FROM order_items WHERE vendor_order_id=?').all(r.id) })));
        }
        if (method === 'PATCH' && seg[2] === 'vendor-orders' && seg[3]) {
          const vo = db.prepare('SELECT * FROM vendor_orders WHERE id=? AND vendor_id=?').get(+seg[3], vendor.id);
          if (!vo) return fail(res, 404, 'Vendor order not found or not yours');
          if (!['new','confirmed','dispatched','delivered','cancelled'].includes(json.status)) return fail(res, 422, 'Invalid status');
          db.prepare('UPDATE vendor_orders SET status=? WHERE id=?').run(json.status, vo.id);
          return ok(res, db.prepare('SELECT * FROM vendor_orders WHERE id=?').get(vo.id));
        }
        if (method === 'GET' && p === '/api/vendor/analytics') {
          const q = (sql, ...a) => db.prepare(sql).get(...a).c;
          return ok(res, {
            collection_views: q("SELECT COUNT(*) c FROM events WHERE type='collection_view' AND vendor_id=?", vendor.id),
            material_views: q("SELECT COUNT(*) c FROM events WHERE type='material_view' AND vendor_id=?", vendor.id),
            add_to_cart: q("SELECT COUNT(*) c FROM events WHERE type='add_to_cart' AND vendor_id=?", vendor.id),
            orders: q('SELECT COUNT(*) c FROM vendor_orders WHERE vendor_id=?', vendor.id),
            sales: q('SELECT COALESCE(SUM(subtotal),0) c FROM vendor_orders WHERE vendor_id=?', vendor.id),
            commission_owed: q('SELECT COALESCE(SUM(commission),0) c FROM vendor_orders WHERE vendor_id=?', vendor.id),
          });
        }
        return fail(res, 404, 'Not found');
      }

      // ---------- admin ----------
      if (p.startsWith('/api/admin/')) {
        if (!needRole('admin')) return;
        if (method === 'GET' && p === '/api/admin/vendors') return ok(res, db.prepare('SELECT v.*, u.email FROM vendors v LEFT JOIN users u ON u.id=v.user_id ORDER BY v.id').all());
        if (method === 'PATCH' && seg[2] === 'vendors' && seg[3]) {
          if (!['pending','approved','suspended'].includes(json.status)) return fail(res, 422, 'Invalid status');
          db.prepare('UPDATE vendors SET status=?, featured=? WHERE id=?').run(json.status, json.featured ? 1 : 0, +seg[3]);
          audit(user.id, 'vendor_status', `vendor ${seg[3]} -> ${json.status}`);
          return ok(res, db.prepare('SELECT * FROM vendors WHERE id=?').get(+seg[3]));
        }
        if (method === 'POST' && p === '/api/admin/categories') {
          if (!json.name) return fail(res, 422, 'Name required');
          const id = db.prepare('INSERT INTO categories(name,slug) VALUES(?,?)').run(json.name, slugify(json.name)).lastInsertRowid;
          audit(user.id, 'category_create', json.name);
          return ok(res, db.prepare('SELECT * FROM categories WHERE id=?').get(id), 201);
        }
        if (method === 'DELETE' && seg[2] === 'categories' && seg[3]) {
          db.prepare('DELETE FROM categories WHERE id=?').run(+seg[3]); audit(user.id, 'category_delete', seg[3]);
          return ok(res, { deleted: true });
        }
        if (method === 'GET' && p === '/api/admin/campaigns') return ok(res, db.prepare('SELECT * FROM campaigns ORDER BY priority DESC').all());
        if (method === 'POST' && p === '/api/admin/campaigns') {
          if (!json.title) return fail(res, 422, 'Title required');
          const id = db.prepare(`INSERT INTO campaigns(title,body,tile_type,vendor_id,collection_id,category_id,sponsored,priority,starts_at,ends_at,status,palette)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(json.title, json.body || '', json.tile_type || 'promo', json.vendor_id || null,
            json.collection_id || null, json.category_id || null, json.sponsored ? 1 : 0, +json.priority || 0,
            json.starts_at || null, json.ends_at || null, json.status || 'active',
            JSON.stringify(json.palette || ['#1c2833','#d4ac6e','#f8f3e7'])).lastInsertRowid;
          audit(user.id, 'campaign_create', json.title);
          return ok(res, db.prepare('SELECT * FROM campaigns WHERE id=?').get(id), 201);
        }
        if ((method === 'PUT' || method === 'DELETE') && seg[2] === 'campaigns' && seg[3]) {
          const c = db.prepare('SELECT * FROM campaigns WHERE id=?').get(+seg[3]);
          if (!c) return fail(res, 404, 'Campaign not found');
          if (method === 'DELETE') { db.prepare('DELETE FROM campaigns WHERE id=?').run(c.id); audit(user.id, 'campaign_delete', c.title); return ok(res, { deleted: true }); }
          db.prepare('UPDATE campaigns SET title=?,body=?,tile_type=?,sponsored=?,priority=?,starts_at=?,ends_at=?,status=? WHERE id=?')
            .run(json.title || c.title, json.body ?? c.body, json.tile_type || c.tile_type, json.sponsored ? 1 : 0,
              json.priority != null ? +json.priority : c.priority, json.starts_at ?? c.starts_at, json.ends_at ?? c.ends_at,
              json.status || c.status, c.id);
          audit(user.id, 'campaign_update', c.title);
          return ok(res, db.prepare('SELECT * FROM campaigns WHERE id=?').get(c.id));
        }
        if (method === 'GET' && p === '/api/admin/settings') return ok(res, getSettings(db));
        if (method === 'PUT' && p === '/api/admin/settings') {
          const allowed = ['commission_percent','delivery_fee','payment_bank_transfer','payment_cod','payment_paystack','bank_details'];
          for (const k of allowed) if (json[k] !== undefined)
            db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(json[k]));
          audit(user.id, 'settings_update', Object.keys(json).join(','));
          return ok(res, getSettings(db));
        }
        if (method === 'GET' && p === '/api/admin/orders')
          return ok(res, db.prepare('SELECT * FROM orders ORDER BY id DESC LIMIT 100').all()
            .map(o => ({ ...o, items: db.prepare('SELECT * FROM order_items WHERE order_id=?').all(o.id) })));
        if (method === 'PATCH' && seg[2] === 'orders' && seg[3]) {
          const o = db.prepare('SELECT * FROM orders WHERE id=?').get(+seg[3]);
          if (!o) return fail(res, 404, 'Order not found');
          db.prepare('UPDATE orders SET status=?, payment_status=? WHERE id=?')
            .run(json.status || o.status, json.payment_status || o.payment_status, o.id);
          audit(user.id, 'order_update', `${o.reference} status=${json.status || o.status} payment=${json.payment_status || o.payment_status}`);
          return ok(res, db.prepare('SELECT * FROM orders WHERE id=?').get(o.id));
        }
        if (method === 'GET' && p === '/api/admin/audit') return ok(res, db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 100').all());
        if (method === 'GET' && p === '/api/admin/analytics') {
          const q = sql => db.prepare(sql).get().c;
          return ok(res, { vendors: q('SELECT COUNT(*) c FROM vendors'), materials: q("SELECT COUNT(*) c FROM materials WHERE status='active'"),
            orders: q('SELECT COUNT(*) c FROM orders'), revenue: q('SELECT COALESCE(SUM(total),0) c FROM orders'),
            commission: q('SELECT COALESCE(SUM(commission),0) c FROM vendor_orders') });
        }
        return fail(res, 404, 'Not found');
      }
      return fail(res, 404, 'Not found');
    } catch (e) {
      return fail(res, e.status || 500, e.message || 'Server error');
    }
  }
  const server = http.createServer(handle);
  server.db = db;
  server.handle = handle;
  return server;
}
module.exports = { createApp };
