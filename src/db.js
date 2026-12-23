'use strict';
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const { hashPassword } = require('./auth');
const { slugify } = require('./logic');

const SCHEMA = `
PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, phone TEXT, password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('customer','vendor','admin')), created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS vendors(id INTEGER PRIMARY KEY, user_id INTEGER UNIQUE REFERENCES users(id), shop_name TEXT NOT NULL, slug TEXT UNIQUE NOT NULL, speciality TEXT, description TEXT, location TEXT, phone TEXT, status TEXT DEFAULT 'approved' CHECK(status IN ('pending','approved','suspended')), featured INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS categories(id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, slug TEXT UNIQUE NOT NULL);
CREATE TABLE IF NOT EXISTS collections(id INTEGER PRIMARY KEY, vendor_id INTEGER NOT NULL REFERENCES vendors(id), category_id INTEGER REFERENCES categories(id), title TEXT NOT NULL, slug TEXT UNIQUE NOT NULL, description TEXT, season TEXT, status TEXT DEFAULT 'published' CHECK(status IN ('draft','published')), featured INTEGER DEFAULT 0, sponsored INTEGER DEFAULT 0, views INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS materials(id INTEGER PRIMARY KEY, vendor_id INTEGER NOT NULL REFERENCES vendors(id), collection_id INTEGER REFERENCES collections(id), category_id INTEGER REFERENCES categories(id), name TEXT NOT NULL, slug TEXT UNIQUE NOT NULL, description TEXT, colour TEXT, pattern TEXT, pattern_type TEXT DEFAULT 'ankara', palette TEXT DEFAULT '[]', price INTEGER NOT NULL, unit TEXT DEFAULT 'yard', min_quantity REAL DEFAULT 1, stock REAL DEFAULT 0, recommended_use TEXT, status TEXT DEFAULT 'active' CHECK(status IN ('active','archived')), views INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS media_assets(id INTEGER PRIMARY KEY, material_id INTEGER REFERENCES materials(id), vendor_id INTEGER REFERENCES vendors(id), original_path TEXT, preview_path TEXT, webm_path TEXT, mp4_path TEXT, width INTEGER, height INTEGER, status TEXT DEFAULT 'pending', error TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS campaigns(id INTEGER PRIMARY KEY, title TEXT NOT NULL, body TEXT, tile_type TEXT DEFAULT 'promo', vendor_id INTEGER REFERENCES vendors(id), collection_id INTEGER REFERENCES collections(id), category_id INTEGER REFERENCES categories(id), sponsored INTEGER DEFAULT 0, priority INTEGER DEFAULT 0, starts_at TEXT, ends_at TEXT, status TEXT DEFAULT 'active', clicks INTEGER DEFAULT 0, palette TEXT DEFAULT '[]', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY, reference TEXT UNIQUE NOT NULL, user_id INTEGER REFERENCES users(id), customer_name TEXT NOT NULL, phone TEXT NOT NULL, email TEXT, address TEXT NOT NULL, state TEXT, city TEXT, instructions TEXT, payment_method TEXT NOT NULL, payment_status TEXT DEFAULT 'unpaid', status TEXT DEFAULT 'pending_payment', subtotal INTEGER NOT NULL, delivery_fee INTEGER NOT NULL, total INTEGER NOT NULL, idempotency_key TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS vendor_orders(id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), vendor_id INTEGER NOT NULL REFERENCES vendors(id), subtotal INTEGER NOT NULL, commission INTEGER NOT NULL, status TEXT DEFAULT 'new', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS order_items(id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), vendor_order_id INTEGER REFERENCES vendor_orders(id), material_id INTEGER REFERENCES materials(id), name_snapshot TEXT, price_snapshot INTEGER, unit TEXT, quantity REAL, line_total INTEGER);
CREATE TABLE IF NOT EXISTS payments(id INTEGER PRIMARY KEY, order_id INTEGER REFERENCES orders(id), provider TEXT, reference TEXT UNIQUE, amount INTEGER, status TEXT, raw TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, type TEXT NOT NULL, material_id INTEGER, collection_id INTEGER, vendor_id INTEGER, campaign_id INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS audit_logs(id INTEGER PRIMARY KEY, actor_id INTEGER, action TEXT NOT NULL, detail TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_materials_search ON materials(name, colour, pattern, category_id, vendor_id, collection_id, price);
CREATE INDEX IF NOT EXISTS idx_collections_vendor ON collections(vendor_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
`;

const PALETTES = {
  ankara: [['#c0392b','#f39c12','#1a5276'],['#7d3c98','#f5b041','#148f77'],['#b03a2e','#f9e79f','#212f3c'],['#e67e22','#922b21','#f7dc6f']],
  lace: [['#f8f3e7','#d4ac6e','#ffffff'],['#f5eef8','#a569bd','#fdfefe'],['#fdedec','#c0392b','#f9ebea'],['#fef9e7','#b7950b','#ffffff']],
  senator: [['#1c2833','#5d6d7e','#aeb6bf'],['#145a32','#82e0aa','#1e8449'],['#4a235a','#af7ac5','#2e4053'],['#7e5109','#f5cba7','#935116']],
  adire: [['#154360','#2e86c1','#aed6f1'],['#1a5276','#85c1e9','#f8f9f9'],['#283747','#5dade2','#d6eaf8'],['#0e4d64','#48c9b0','#eaf2f8']],
  silk: [['#f1948a','#fadbd8','#c0392b'],['#82e0aa','#d5f5e3','#1e8449'],['#f8c471','#fef5e7','#ca6f1e'],['#aeb6bf','#eaeded','#2c3e50']],
};

// Real stock fabric media (Pexels, free licence — see CREDITS.md). Referenced by
// URL, never committed as binaries. Tiles use w=480 (~15-120 KB, avg ~50 KB);
// the inspection drawer rewrites to w=900. Vendor uploads create a newer
// media_assets row and therefore take precedence over these seed rows.
const STOCK_MEDIA = { // material slug -> [photo_url, video_url|null]
  'sunburst-ankara': ['https://images.pexels.com/photos/35633192/pexels-photo-35633192/free-photo-of-colorful-african-fabrics-displayed-at-market.jpeg?auto=compress&cs=tinysrgb&w=480', "https://videos.pexels.com/video-files/8485240/8485240-sd_640_360_25fps.mp4"],
  'royal-peacock-ankara': ['https://images.pexels.com/photos/15458930/pexels-photo-15458930.jpeg?auto=compress&cs=tinysrgb&w=480', "https://videos.pexels.com/video-files/6201013/6201013-sd_360_640_25fps.mp4"],
  'crimson-bloom-ankara': ['https://images.pexels.com/photos/530353/pexels-photo-530353.jpeg?auto=compress&cs=tinysrgb&w=480', "https://videos.pexels.com/video-files/4824109/4824109-sd_640_360_30fps.mp4"],
  'golden-hour-ankara': ['https://images.pexels.com/photos/4566670/pexels-photo-4566670.jpeg?auto=compress&cs=tinysrgb&w=480', "https://videos.pexels.com/video-files/18367134/18367134-sd_640_360_25fps.mp4"],
  'heritage-diamond-ankara': ['https://images.pexels.com/photos/2958618/pexels-photo-2958618.jpeg?auto=compress&cs=tinysrgb&w=480', "https://videos.pexels.com/video-files/5706321/5706321-sd_640_360_30fps.mp4"],
  'indigo-story-ankara': ['https://images.pexels.com/photos/5504550/pexels-photo-5504550.jpeg?auto=compress&cs=tinysrgb&w=480', "https://videos.pexels.com/video-files/7792709/7792709-sd_640_360_30fps.mp4"],
  'festive-stripe-ankara': ['https://images.pexels.com/photos/17609847/pexels-photo-17609847/free-photo-of-kunst-kleurrijk-handgemaakt-versierd.jpeg?auto=compress&cs=tinysrgb&w=480', "https://videos.pexels.com/video-files/4972505/4972505-sd_640_360_30fps.mp4"],
  'terracotta-wave-ankara': ['https://images.pexels.com/photos/34516694/pexels-photo-34516694.jpeg?auto=compress&cs=tinysrgb&w=480', "https://videos.pexels.com/video-files/5452973/5452973-sd_640_360_25fps.mp4"],
  'ivory-cord-lace': ['https://images.pexels.com/photos/35993317/pexels-photo-35993317/free-photo-of-latar-belakang-pola-renda-putih-yang-rumit.jpeg?auto=compress&cs=tinysrgb&w=480', "https://videos.pexels.com/video-files/2527845/2527845-sd_640_360_30fps.mp4"],
  'lilac-french-lace': ['https://images.pexels.com/photos/6571744/pexels-photo-6571744.jpeg?auto=compress&cs=tinysrgb&w=480', "https://videos.pexels.com/video-files/6424082/6424082-sd_640_360_25fps.mp4"],
  'scarlet-voile-lace': ['https://images.pexels.com/photos/7794330/pexels-photo-7794330.jpeg?auto=compress&cs=tinysrgb&w=480', "https://videos.pexels.com/video-files/7677156/7677156-sd_640_360_25fps.mp4"],
  'champagne-beaded-lace': ['https://images.pexels.com/photos/6276032/pexels-photo-6276032.jpeg?auto=compress&cs=tinysrgb&w=480', "https://videos.pexels.com/video-files/7233693/7233693-sd_640_360_30fps.mp4"],
  'blush-aso-ebi-lace': ['https://images.pexels.com/photos/19122005/pexels-photo-19122005/free-photo-of-bride-in-a-lace-wedding-dress.jpeg?auto=compress&cs=tinysrgb&w=480', "https://videos.pexels.com/video-files/15956828/15956828-sd_360_640_24fps.mp4"],
  'pure-white-swiss-voile': ['https://images.pexels.com/photos/12008080/pexels-photo-12008080.jpeg?auto=compress&cs=tinysrgb&w=480', "https://videos.pexels.com/video-files/4110281/4110281-sd_640_360_30fps.mp4"],
  'gold-thread-wedding-lace': ['https://images.pexels.com/photos/7232413/pexels-photo-7232413.jpeg?auto=compress&cs=tinysrgb&w=480', "https://videos.pexels.com/video-files/7430072/7430072-sd_640_360_30fps.mp4"],
  'mint-celebration-lace': ['https://images.pexels.com/photos/33425290/pexels-photo-33425290.jpeg?auto=compress&cs=tinysrgb&w=480', "https://videos.pexels.com/video-files/6424122/6424122-sd_640_360_25fps.mp4"],
  'charcoal-senator-wool': ['https://images.pexels.com/photos/6766383/pexels-photo-6766383.jpeg?auto=compress&cs=tinysrgb&w=480', "https://videos.pexels.com/video-files/7677180/7677180-sd_640_360_25fps.mp4"],
  'emerald-senator-cashmere': ['https://images.pexels.com/photos/7232401/pexels-photo-7232401.jpeg?auto=compress&cs=tinysrgb&w=480', "https://videos.pexels.com/video-files/7677811/7677811-sd_360_640_25fps.mp4"],
  'plum-senator-stripe': ['https://images.pexels.com/photos/7676882/pexels-photo-7676882.jpeg?auto=compress&cs=tinysrgb&w=480', "https://videos.pexels.com/video-files/7677187/7677187-sd_640_360_25fps.mp4"],
  'sand-senator-linen': ['https://images.pexels.com/photos/6843276/pexels-photo-6843276.jpeg?auto=compress&cs=tinysrgb&w=480', "https://videos.pexels.com/video-files/6766758/6766758-sd_640_360_25fps.mp4"],
  'indigo-adire-eleko': ['https://images.pexels.com/photos/6850545/pexels-photo-6850545.jpeg?auto=compress&cs=tinysrgb&w=480', "https://videos.pexels.com/video-files/6843769/6843769-sd_360_640_25fps.mp4"],
  'sky-adire-oniko': ['https://images.pexels.com/photos/6850542/pexels-photo-6850542.jpeg?auto=compress&cs=tinysrgb&w=480', "https://videos.pexels.com/video-files/6843788/6843788-sd_360_640_25fps.mp4"],
  'deep-river-adire': ['https://images.pexels.com/photos/7676883/pexels-photo-7676883.jpeg?auto=compress&cs=tinysrgb&w=480', "https://videos.pexels.com/video-files/6842633/6842633-sd_360_640_25fps.mp4"],
  'teal-adire-batik': ['https://images.pexels.com/photos/32912677/pexels-photo-32912677.jpeg?auto=compress&cs=tinysrgb&w=480', "https://videos.pexels.com/video-files/6842005/6842005-sd_360_640_25fps.mp4"],
  'rose-silk-satin': ['https://images.pexels.com/photos/1184046/pexels-photo-1184046.jpeg?auto=compress&cs=tinysrgb&w=480', "https://videos.pexels.com/video-files/7234135/7234135-sd_360_640_30fps.mp4"],
  'jade-silk-chiffon': ['https://images.pexels.com/photos/35974685/pexels-photo-35974685/free-photo-of-zarif-dokulu-gur-yesil-kadife-kumas.jpeg?auto=compress&cs=tinysrgb&w=480', "https://videos.pexels.com/video-files/7677269/7677269-sd_640_360_25fps.mp4"],
  'amber-satin-glow': ['https://images.pexels.com/photos/4938324/pexels-photo-4938324.jpeg?auto=compress&cs=tinysrgb&w=480', "https://videos.pexels.com/video-files/7677252/7677252-sd_640_360_25fps.mp4"],
  'silver-silk-organza': ['https://images.pexels.com/photos/6920410/pexels-photo-6920410.jpeg?auto=compress&cs=tinysrgb&w=480', "https://videos.pexels.com/video-files/7677260/7677260-sd_640_360_25fps.mp4"],
};
const CAMPAIGN_MEDIA = { // campaign title -> photo_url
  "Wedding Season Edit": 'https://images.pexels.com/photos/11068642/pexels-photo-11068642.jpeg?auto=compress&cs=tinysrgb&w=480',
  "Sponsored: Maison Lace": 'https://images.pexels.com/photos/6276032/pexels-photo-6276032.jpeg?auto=compress&cs=tinysrgb&w=480',
  "How to choose Ankara": 'https://images.pexels.com/photos/530353/pexels-photo-530353.jpeg?auto=compress&cs=tinysrgb&w=480',
  "Meet Kola Ankara House": 'https://images.pexels.com/photos/35633192/pexels-photo-35633192/free-photo-of-colorful-african-fabrics-displayed-at-market.jpeg?auto=compress&cs=tinysrgb&w=480',
  "Christmas Silk Offer": 'https://images.pexels.com/photos/8793882/pexels-photo-8793882.jpeg?auto=compress&cs=tinysrgb&w=480',
  "Style inspiration: senator sets": 'https://images.pexels.com/photos/6766383/pexels-photo-6766383.jpeg?auto=compress&cs=tinysrgb&w=480',
};
const HERO_IMAGE = 'https://images.pexels.com/photos/35633192/pexels-photo-35633192/free-photo-of-colorful-african-fabrics-displayed-at-market.jpeg?auto=compress&cs=tinysrgb&w=480'; // African wax-print fabrics at market (Pexels 35633192)

function seedStockMedia(db) {
  // Migration-safe: add campaigns.image_url to pre-existing databases.
  const cols = db.prepare('PRAGMA table_info(campaigns)').all().map(c => c.name);
  if (!cols.includes('image_url')) db.exec('ALTER TABLE campaigns ADD COLUMN image_url TEXT');
  const ins = db.prepare(`INSERT INTO media_assets(material_id,vendor_id,original_path,preview_path,webm_path,mp4_path,status)
    VALUES(?,?,'seed:pexels-stock',?,NULL,?,'ready')`);
  for (const [slug, [photo, video]] of Object.entries(STOCK_MEDIA)) {
    const mat = db.prepare('SELECT id,vendor_id FROM materials WHERE slug=?').get(slug);
    if (!mat) continue;
    // Refresh our own seed row so catalogue updates reach existing databases;
    // vendor-uploaded rows are never touched and still take precedence.
    const seedRow = db.prepare("SELECT id FROM media_assets WHERE material_id=? AND original_path='seed:pexels-stock' ORDER BY id DESC").get(mat.id);
    if (seedRow) {
      db.prepare("UPDATE media_assets SET preview_path=?, mp4_path=?, status='ready' WHERE id=?").run(photo, video, seedRow.id);
      continue;
    }
    if (db.prepare('SELECT COUNT(*) c FROM media_assets WHERE material_id=?').get(mat.id).c > 0) continue;
    ins.run(mat.id, mat.vendor_id, photo, video);
  }
  for (const [title, url] of Object.entries(CAMPAIGN_MEDIA))
    db.prepare('UPDATE campaigns SET image_url=? WHERE title=? AND (image_url IS NULL OR image_url=\'\')').run(url, title);
}

function seed(db) {
  if (db.prepare('SELECT COUNT(*) c FROM users').get().c > 0) return;
  const insUser = db.prepare('INSERT INTO users(name,email,phone,password_hash,role) VALUES(?,?,?,?,?)');
  const adminId = insUser.run('Platform Admin','admin@aso.example','08030000001',hashPassword((process.env.ATM_ADMIN_PASSWORD || process.env.SEED_ADMIN_PASSWORD) || 'Admin123!'),'admin').lastInsertRowid;
  const custId = insUser.run('Adaeze Customer','customer@aso.example','08030000002',hashPassword((process.env.ATM_CUSTOMER_PASSWORD || process.env.SEED_CUSTOMER_PASSWORD) || 'Customer123!'),'customer').lastInsertRowid;
  const cats = ['Ankara','Lace','Senator','Adire','Silk & Satin','Chiffon','Velvet','Wedding'];
  const catId = {};
  for (const c of cats) catId[c] = db.prepare('INSERT INTO categories(name,slug) VALUES(?,?)').run(c, slugify(c)).lastInsertRowid;

  const vendorDefs = [
    ['Kola Ankara House','Ankara','Bold premium Ankara from Lagos Island markets.','Lagos Island, Lagos',1,'vendor@aso.example','Kola Vendor'],
    ['Maison Lace Atelier','Lace','Swiss voile and French lace for owambe and weddings.','Abuja FCT',1,'lace@aso.example','Funmi Lace'],
    ['Northern Senator Co.','Senator','Fine senator and cashmere suiting materials.','Kano',0,'senator@aso.example','Yusuf Senator'],
    ['Adire & Silk Studio','Adire','Hand-dyed adire, silk and satin from Abeokuta artisans.','Abeokuta, Ogun',1,'adire@aso.example','Bisi Adire'],
  ];
  const vendors = [];
  for (const [shop,spec,desc,loc,feat,email,name] of vendorDefs) {
    const uid = insUser.run(name,email,'08030000010',hashPassword((process.env.ATM_VENDOR_PASSWORD || process.env.SEED_VENDOR_PASSWORD) || 'Vendor123!'),'vendor').lastInsertRowid;
    const vid = db.prepare('INSERT INTO vendors(user_id,shop_name,slug,speciality,description,location,phone,featured) VALUES(?,?,?,?,?,?,?,?)')
      .run(uid,shop,slugify(shop),spec,desc,loc,'08030000010',feat).lastInsertRowid;
    vendors.push({ id: vid, shop, spec });
  }
  const colDefs = [
    [0,'Premium Ankara Collection','Ankara','Statement prints, rich wax finish.',1,0,'All year'],
    [0,'Traditional Patterns','Ankara','Heritage motifs reissued in deep colour.',0,0,'Festive'],
    [1,'Luxury Lace Collection','Lace','Cord lace and voile for grand occasions.',1,1,'Wedding season'],
    [1,'Wedding Materials','Wedding','Aso-ebi whites, golds and blush tones.',0,0,'Wedding season'],
    [2,'Premium Senator Collection','Senator','Structured senator fabrics with a soft hand.',1,0,'All year'],
    [3,'Adire Indigo Edit','Adire','Hand-dyed indigo patterns, no two alike.',1,0,'Summer'],
    [3,'Silk & Satin Flow','Silk & Satin','Fluid silk and satin for evening wear.',0,1,'Christmas'],
  ];
  const cols = [];
  for (const [vi,title,cat,desc,feat,spon,season] of colDefs) {
    const id = db.prepare('INSERT INTO collections(vendor_id,category_id,title,slug,description,featured,sponsored,season) VALUES(?,?,?,?,?,?,?,?)')
      .run(vendors[vi].id, catId[cat], title, slugify(title), desc, feat, spon, season).lastInsertRowid;
    cols.push({ id, vendor: vendors[vi], cat });
  }
  // 28 materials: [collectionIdx, name, colour, pattern, price, unit, min, stock]
  const mats = [
    [0,'Sunburst Ankara','Orange','Sunburst circles',4500,'yard',2,120],[0,'Royal Peacock Ankara','Purple','Peacock feather',5200,'yard',2,80],
    [0,'Crimson Bloom Ankara','Red','Floral bloom',4800,'yard',2,95],[0,'Golden Hour Ankara','Gold','Geometric fan',6100,'yard',3,60],
    [1,'Heritage Diamond Ankara','Brown','Diamond lattice',3900,'yard',2,140],[1,'Indigo Story Ankara','Indigo','Story motif',4200,'yard',2,110],
    [1,'Festive Stripe Ankara','Green','Bold stripe',3600,'yard',2,200],[1,'Terracotta Wave Ankara','Terracotta','Wave',4400,'yard',2,75],
    [2,'Ivory Cord Lace','Ivory','Cord floral',18500,'yard',5,40],[2,'Lilac French Lace','Lilac','French floral',22000,'yard',5,30],
    [2,'Scarlet Voile Lace','Red','Voile embroidery',15800,'yard',5,55],[2,'Champagne Beaded Lace','Champagne','Beaded vine',27500,'yard',5,22],
    [3,'Blush Aso-Ebi Lace','Blush','Soft floral',13200,'yard',5,70],[3,'Pure White Swiss Voile','White','Swiss voile',9800,'yard',5,90],
    [3,'Gold Thread Wedding Lace','Gold','Gold thread',24000,'yard',5,28],[3,'Mint Celebration Lace','Mint','Celebration motif',11900,'yard',5,64],
    [4,'Charcoal Senator Wool','Charcoal','Plain weave',8500,'yard',4,85],[4,'Emerald Senator Cashmere','Green','Cashmere plain',11200,'yard',4,50],
    [4,'Plum Senator Stripe','Plum','Pinstripe',9200,'yard',4,66],[4,'Sand Senator Linen','Sand','Linen weave',7800,'yard',4,100],
    [5,'Indigo Adire Eleko','Indigo','Eleko starch resist',6500,'yard',2,88],[5,'Sky Adire Oniko','Sky blue','Oniko tie-dye',5900,'yard',2,92],
    [5,'Deep River Adire','Navy','River waves',7100,'yard',2,47],[5,'Teal Adire Batik','Teal','Batik leaf',6800,'yard',2,58],
    [6,'Rose Silk Satin','Rose','Plain satin',7400,'metre',2,130],[6,'Jade Silk Chiffon','Jade','Plain chiffon',5600,'metre',2,150],
    [6,'Amber Satin Glow','Amber','Satin sheen',6900,'metre',2,84],[6,'Silver Silk Organza','Silver','Organza sheen',8200,'metre',2,44],
  ];
  const insMat = db.prepare(`INSERT INTO materials(vendor_id,collection_id,category_id,name,slug,description,colour,pattern,pattern_type,palette,price,unit,min_quantity,stock,views)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  mats.forEach((m, i) => {
    const col = cols[m[0]];
    const type = col.cat === 'Ankara' ? 'ankara' : col.cat === 'Lace' || col.cat === 'Wedding' ? 'lace'
      : col.cat === 'Senator' ? 'senator' : col.cat === 'Adire' ? 'adire' : 'silk';
    const palette = PALETTES[type][i % 4];
    insMat.run(col.vendor.id, col.id, catId[col.cat], m[1], slugify(m[1]),
      `${m[1]} — ${m[3].toLowerCase()} in ${m[2].toLowerCase()}. Rich hand-feel, colourfast, cut to your measure.`,
      m[2], m[3], type, JSON.stringify(palette), m[4], m[5], m[6], m[7], 40 + (i * 37) % 400);
  });
  const camps = [
    ['Wedding Season Edit','Aso-ebi lace and gold thread, curated for the season.','seasonal',vendors[1].id,null,catId['Wedding'],0,10],
    ['Sponsored: Maison Lace','Premium cord lace, now with same-week dispatch in Abuja.','sponsored',vendors[1].id,cols[2].id,null,1,20],
    ['How to choose Ankara','Check the wax finish, the drape, and the reverse side.','editorial',null,null,catId['Ankara'],0,5],
    ['Meet Kola Ankara House','Three generations of Lagos Island textile trade.','featured_vendor',vendors[0].id,cols[0].id,null,0,8],
    ['Christmas Silk Offer','Up to 15% off silk and satin this festive season.','promo',vendors[3].id,cols[6].id,null,0,15],
    ['Style inspiration: senator sets','Tailored two-piece sets from premium senator cloth.','inspiration',vendors[2].id,cols[4].id,null,0,6],
  ];
  const insCamp = db.prepare('INSERT INTO campaigns(title,body,tile_type,vendor_id,collection_id,category_id,sponsored,priority,palette) VALUES(?,?,?,?,?,?,?,?,?)');
  camps.forEach((c,i)=>insCamp.run(c[0],c[1],c[2],c[3],c[4],c[5],c[6],c[7],JSON.stringify(PALETTES.ankara[i%4])));
  const settings = { commission_percent:'8', delivery_fee:'2500', payment_bank_transfer:'1', payment_cod:'1', payment_paystack:'0', bank_details:'Aso Marketplace Ltd — GTBank 0123456789 (demo)' };
  for (const [k,v] of Object.entries(settings)) db.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run(k,v);
}

const RECOMMENDED_USE = {
  ankara: 'Agbada, dresses, shirts, headwraps and statement occasion wear',
  lace: 'Owambe outfits, aso-ebi, bridal and celebration wear',
  senator: 'Senator suits, kaftans and tailored two-piece sets',
  adire: 'Bubu gowns, shirts, dresses and artisan casual wear',
  silk: 'Evening dresses, blouses, scarves and flowing occasion wear',
};
function migrate(db) {
  // Migration-safe column additions for databases created before these fields.
  const add = (table, col, ddl) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
    if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  };
  add('materials', 'recommended_use', 'recommended_use TEXT');
  add('orders', 'idempotency_key', 'idempotency_key TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_idempotency ON orders(idempotency_key) WHERE idempotency_key IS NOT NULL');
  for (const [type, use] of Object.entries(RECOMMENDED_USE))
    db.prepare("UPDATE materials SET recommended_use=? WHERE pattern_type=? AND (recommended_use IS NULL OR recommended_use='')").run(use, type);
}

function openDb(file) {
  const dbPath = file || process.env.DB_PATH || path.join(__dirname, '..', 'data', 'marketplace.db');
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(SCHEMA);
  migrate(db);
  seed(db);
  migrate(db); // backfill recommended_use for freshly seeded rows
  seedStockMedia(db);
  // Env-provided seed passwords always win, so rotating them in the host
  // settings takes effect on redeploy even with a persisted database.
  const syncPw = db.prepare('UPDATE users SET password_hash=? WHERE email=?');
  if ((process.env.ATM_ADMIN_PASSWORD || process.env.SEED_ADMIN_PASSWORD)) syncPw.run(hashPassword((process.env.ATM_ADMIN_PASSWORD || process.env.SEED_ADMIN_PASSWORD)), 'admin@aso.example');
  if ((process.env.ATM_CUSTOMER_PASSWORD || process.env.SEED_CUSTOMER_PASSWORD)) syncPw.run(hashPassword((process.env.ATM_CUSTOMER_PASSWORD || process.env.SEED_CUSTOMER_PASSWORD)), 'customer@aso.example');
  if ((process.env.ATM_VENDOR_PASSWORD || process.env.SEED_VENDOR_PASSWORD)) {
    const upd = db.prepare("UPDATE users SET password_hash=? WHERE role='vendor'");
    upd.run(hashPassword((process.env.ATM_VENDOR_PASSWORD || process.env.SEED_VENDOR_PASSWORD)));
  }
  return db;
}
function getSettings(db) {
  const out = {};
  for (const r of db.prepare('SELECT key,value FROM settings').all()) out[r.key] = r.value;
  return out;
}
module.exports = { openDb, getSettings, STOCK_MEDIA, HERO_IMAGE };
