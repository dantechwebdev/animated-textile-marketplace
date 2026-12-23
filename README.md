# Aṣọ — The Animated Textile Marketplace

Pinterest meets an animated fashion editorial meets a textile marketplace.
Customers discover Ankara, lace, senator, adire and silk by exploring curated
vendor collections in a living masonry gallery — built mobile-first and light
on Nigerian mobile data.

## Stack & architecture

Zero npm dependencies, by design (speed, zero install, low data):

- **Runtime:** Node 24 (`node:http`, `node:sqlite`, `node:crypto`, `node:test`)
- **Backend:** `server.js` → `src/app.js` (router + JSON API), `src/db.js`
  (SQLite schema, migrations-in-code, seed), `src/auth.js` (scrypt hashing,
  cookie sessions), `src/media.js` (ffmpeg pipeline), `src/logic.js`
  (pricing / commission / inventory / gallery composition — unit tested)
- **Frontend:** vanilla HTML/CSS/JS SPA in `public/`, no build step, system
  fonts, inline SVG icons, real stock fabric photography (Pexels) with
  CSS-gradient patterns as fallback (seed tiles
  download no images at all)
- **Database:** SQLite (WAL, foreign keys, indexes, transactions for orders)
  with users, vendors, categories, collections, materials, media assets,
  campaigns, orders, vendor_orders, order_items, payments, events, audit
  logs, settings, sessions

## Run it

```sh
node server.js          # http://localhost:3000
node --test             # 8 tests: pricing, commission, inventory, gallery
                        # composition, auth, checkout, vendor isolation, admin
```

Requires Node ≥ 24 and `ffmpeg` on PATH for vendor media uploads.
The database and seed data are created automatically on first boot
(`data/marketplace.db`).

### Demo accounts (seeded — change/remove before production)

| Role | Email | Password |
|---|---|---|
| Admin | admin@aso.example | Admin123! |
| Vendor (Kola Ankara House) | vendor@aso.example | Vendor123! |
| Vendor (lace / senator / adire) | lace@ / senator@ / adire@aso.example | Vendor123! |
| Customer | customer@aso.example | Customer123! |

Seed catalogue: 4 specialist vendors, 7 collections, 28 materials with
naira price per yard/metre, stock, minimum quantities and pattern palettes.

## Features

- **Homepage:** editorial hero, category chips, collection discovery,
  featured vendors, trending + new-arrival masonry, editorial/seasonal tiles
- **Collections:** identity, vendor attribution, material count, Pinterest
  masonry (CSS columns, varied aspect ratios) mixing fabric, featured-vendor,
  inspiration, seasonal, promo, editorial and clearly-labelled sponsored
  tiles. Composition rules: first promo after ≥4 fabrics, ≥4 fabrics between
  promos, never consecutive, promos ≤ ~20% of tiles
- **Animated tiles:** IntersectionObserver — static first, animate only
  in/near viewport, pause off-screen, simultaneous-animation caps
  (Data Saver 2 / Balanced 5 / Full 10), `prefers-reduced-motion` respected,
  manual data-mode control + `navigator.connection` awareness, Data Saver
  is the default
- **Inspection drawer:** animated preview, price/unit/minimum/stock,
  half-unit quantity selector with live totals, keyboard accessible
- **Cart & checkout:** one multi-vendor cart with vendor grouping, stock
  validation, delivery fee, server-recalculated totals; checkout collects
  name/phone/email/address/state/city/instructions; orders persist, split
  into vendor orders with configurable commission, inventory decrements
  transactionally; customers track orders
- **Payments:** bank transfer and cash-on-delivery (admin-toggleable);
  Paystack initialize + webhook with HMAC-SHA512 signature verification and
  amount check (needs env keys + admin toggle; success is never simulated —
  orders stay `pending_payment`/`unpaid` until verified, COD starts confirmed)
- **Vendor dashboard:** profile, collection CRUD + publish/unpublish,
  material CRUD + inventory/price/unit/minimum/archive, GIF/video upload
  with processing status, order fulfilment, analytics (views, add-to-cart,
  orders, sales, commission) — vendor isolation enforced server-side
- **Admin dashboard:** vendor approve/suspend/feature, categories, campaign
  CRUD with scheduling/priority/sponsored flag, commission + delivery fee +
  payment-method settings, orders, audit log, platform analytics
- **Search:** name/category/colour/pattern/vendor/collection/price range,
  sort by price/new/popular; SEO meta/OG, `/sitemap.xml`, `/robots.txt`,
  semantic HTML, aria labels, focus states
- **Security:** parameterized SQL only, scrypt password hashing, httpOnly
  SameSite session cookies (Secure in production), rate limiting on
  auth/checkout, upload type sniffing + 25 MB cap, no secrets in frontend

## Media pipeline

`POST /api/vendor/materials/:id/media` with JSON `{ "data_base64": "…" }`
(GIF/MP4/WebM/MOV, max 25 MB). The original is stored under
`data/uploads/`; ffmpeg generates a static preview JPG, an optimized WebM
(VP9) and an MP4 fallback (H.264), each ≤480px wide, 22fps, max 4s, no
audio. Processing status and asset paths are recorded in `media_assets`;
tiles lazy-load the WebM only when animated. Measured on a test GIF:
preview 14 KB, WebM 87 KB, MP4 72 KB (targets: preview 10–30 KB,
animation 100–250 KB).

Initial homepage payload (HTML+CSS+JS, gzipped): **≈14.6 KB** — far under
the ~1 MB showroom target. Photos are lazy-loaded per tile as they near the
viewport, so they never block first paint.

## Real fabric media (seed catalogue)

All 28 seed materials carry a **real fabric photo** (28 distinct Pexels
images, free licence — full provenance in [CREDITS.md](CREDITS.md)),
referenced by CDN URL rather than committed binaries. Tiles serve `w=480`
photos (~15–120 KB each, ≈50 KB average, verified by Content-Length) with
`loading=lazy`; when a tile becomes active it gets a slow Ken Burns
pan/zoom under the same Data Saver caps and reduced-motion rules as the
pattern animation, and the CSS pattern remains underneath as an automatic
fallback if a photo fails to load. Every material also has its own real
looping SD MP4 (28 distinct fabric videos: Ankara/market and sewing clips,
lace and bridal, senator tailoring and plain cloth, adire tie-dye, coloured
silk/satin) with `preload=none`, so it only downloads when the tile is
hovered/active. The homepage hero, collection covers and
campaign/editorial tiles use real photos too; the inspection drawer shows
the photo at `w=900` or the video. Seed media rows are marked
`original_path='seed:pexels-stock'` and are backfilled into existing
databases on boot; a vendor's own upload creates a newer asset row and
takes precedence automatically (vendors see "Stock photo → Replace" in
their dashboard).

## API overview

```
GET  /api/home  /api/collections  /api/collections/:slug
GET  /api/materials?q=&category=&colour=&pattern=&vendor=&collection=&min_price=&max_price=&sort=
GET  /api/materials/:slug  /api/categories  /api/vendors
POST /api/auth/register|login|logout   GET /api/auth/me
POST /api/cart/validate  /api/checkout  /api/events
GET  /api/orders
POST /api/payments/paystack/initialize  /api/payments/paystack/webhook
GET|PUT /api/vendor/profile
GET|POST|PUT|DELETE /api/vendor/collections[/:id]
GET|POST|PUT|DELETE /api/vendor/materials[/:id]   POST /api/vendor/materials/:id/media
GET  /api/vendor/orders   PATCH /api/vendor/vendor-orders/:id   GET /api/vendor/analytics
GET|PATCH /api/admin/vendors[/:id]   POST|DELETE /api/admin/categories[/:id]
GET|POST|PUT|DELETE /api/admin/campaigns[/:id]
GET|PUT /api/admin/settings   GET|PATCH /api/admin/orders[/:id]
GET  /api/admin/audit  /api/admin/analytics
```

Responses are `{ ok: true, data }` or `{ ok: false, error: { message } }`.

## Deployment

Docker (includes ffmpeg):

```sh
docker build -t aso-marketplace .
docker run -p 3000:3000 -v aso-data:/app/data \
  -e BASE_URL=https://your-domain.example \
  -e PAYSTACK_PUBLIC_KEY=pk_live_xxx -e PAYSTACK_SECRET_KEY=sk_live_xxx \
  aso-marketplace
```

Or any Node 24 host: set `PORT`, `NODE_ENV=production`, `DB_PATH` and
`UPLOAD_DIR` on a persistent volume, run `node server.js` behind HTTPS.
Back up the `data/` volume (SQLite DB + uploads). Point the Paystack webhook
to `https://your-domain.example/api/payments/paystack/webhook`, then enable
Paystack in Admin → Platform settings. Change/remove demo accounts and the
demo bank details before taking real orders.

## Acceptance checklist

- [x] Browse collections; dynamic masonry; animated tiles activate on
      scroll and pause off-screen; static previews first; Data Saver works
- [x] Inspect fabrics; multi-vendor cart; functional checkout; orders
      persist; inventory decrements; vendor order fulfilment
- [x] Vendors manage collections/inventory/media; admin manages vendors,
      campaigns, commission, settings; sponsored/editorial tiles integrated
      and labelled; vendor data isolated; mobile-first; media optimized
- [x] Automated tests pass (8/8); production config via env + Docker
- [ ] **Partial:** Paystack needs live keys to transact (code complete,
      untested against the real API); voice/notifications/reviews and
      collection cover uploads are not implemented (covers derive from
      material photos); not yet
      deployed to a public URL
