'use strict';
const $ = s => document.querySelector(s);
const app = $('#app');
const naira = n => '₦' + Number(n).toLocaleString('en-NG');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let me = null, homeCache = null;
let cart = JSON.parse(localStorage.getItem('aso-cart') || '[]');
let favourites = new Set(JSON.parse(localStorage.getItem('aso-fav') || '[]'));

// ---- data modes + animation engine ----
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
let mode = localStorage.getItem('aso-mode') || 'saver';
if (!localStorage.getItem('aso-mode') && navigator.connection) {
  const c = navigator.connection;
  if (c.saveData || /2g/.test(c.effectiveType || '')) mode = 'saver';
  else if (c.effectiveType === '4g' && !c.saveData) mode = 'balanced';
}
const modeSel = $('#data-mode'); modeSel.value = mode;
modeSel.addEventListener('change', () => { mode = modeSel.value; localStorage.setItem('aso-mode', mode); refreshAnimations(); toast('Data mode: ' + modeSel.selectedOptions[0].text); });
// Gallery playback is intent-driven: mouse hover on desktop, deliberate
// horizontal swipe on touch screens. Vertical swipes remain normal page scroll.
const activeTiles = new Set();
let suppressTileClickUntil = 0;
function setTileActive(tile, on) {
  if (!tile) return;
  if (on) {
    activeTiles.forEach(t => { if (t !== tile) t.classList.remove('hovered'); });
    activeTiles.clear();
    activeTiles.add(tile);
  } else activeTiles.delete(tile);
  tile.classList.toggle('hovered', on);
  refreshAnimations();
}
document.addEventListener('pointermove', e => {
  if (e.pointerType !== 'mouse' || !e.isPrimary) return;
  const tile = e.target.closest && e.target.closest('.tile[data-material]');
  if (tile && !activeTiles.has(tile)) setTileActive(tile, true);
}, { passive: true });
document.addEventListener('pointerout', e => {
  if (e.pointerType !== 'mouse') return;
  const tile = e.target.closest && e.target.closest('.tile[data-material]');
  if (tile && !(e.relatedTarget && tile.contains(e.relatedTarget))) setTileActive(tile, false);
});
document.addEventListener('mouseleave', () => {
  [...activeTiles].forEach(t => { t.classList.remove('hovered'); });
  activeTiles.clear();
  refreshAnimations();
});
let touchStart = null;
document.addEventListener('pointerdown', e => {
  if (e.pointerType !== 'touch' || !e.isPrimary) return;
  const tile = e.target.closest && e.target.closest('.tile[data-material]');
  if (!tile) { touchStart = null; return; }
  touchStart = { x: e.clientX, y: e.clientY, tile, id: e.pointerId };
}, { passive: true });
document.addEventListener('pointerup', e => {
  if (!touchStart || e.pointerType !== 'touch' || e.pointerId !== touchStart.id) return;
  const start = touchStart;
  touchStart = null;
  const dx = e.clientX - start.x, dy = e.clientY - start.y;
  if (Math.abs(dx) < 42 || Math.abs(dx) < Math.abs(dy) * 1.25) return;
  // Only a horizontal swipe that begins and ends on the same material tile
  // activates playback. Either direction works; normal vertical scrolling is untouched.
  const endTile = e.target.closest && e.target.closest('.tile[data-material]');
  if (endTile !== start.tile || reducedMotion) return;
  setTileActive(start.tile, true);
  suppressTileClickUntil = Date.now() + 650;
}, { passive: true });
document.addEventListener('pointercancel', e => {
  if (touchStart && e.pointerId === touchStart.id) touchStart = null;
}, { passive: true });
function refreshAnimations() {
  document.querySelectorAll('.tile video').forEach(el => {
    const tile = el.closest('.tile');
    if (tile && activeTiles.has(tile) && !reducedMotion) {
      if (!el.src && el.dataset.src) el.src = el.dataset.src;
      el.loop = true;
      if (el.paused) el.play().catch(() => {});
    } else {
      if (!el.paused) el.pause();
      if (el.currentTime > 0) { try { el.currentTime = 0; } catch (_) {} }
    }
  });
}
function observeTiles() { /* playback is driven by mouse hover or horizontal touch swipe */ }
// Rich fabric pattern from palette + type, pure CSS gradients (no image download).
function patternStyle(m) {
  const [a, b, c] = m.palette && m.palette.length ? m.palette : ['#7d3c98', '#f5b041', '#148f77'];
  const layers = {
    ankara: `radial-gradient(circle at 30% 30%, ${b} 0 18%, transparent 19%), radial-gradient(circle at 75% 70%, ${c} 0 14%, transparent 15%), repeating-linear-gradient(45deg, ${a} 0 26px, ${b} 26px 30px, ${a} 30px 56px)`,
    lace: `radial-gradient(circle at 50% 50%, transparent 0 34%, ${b} 35% 38%, transparent 39%), radial-gradient(circle at 20% 20%, ${c} 0 10%, transparent 11%), linear-gradient(160deg, ${a}, ${c})`,
    senator: `repeating-linear-gradient(90deg, ${a} 0 34px, ${b} 34px 36px, ${a} 36px 70px), linear-gradient(180deg, ${a}, ${c})`,
    adire: `repeating-radial-gradient(circle at 20% 30%, ${b} 0 6px, transparent 7px 22px), repeating-linear-gradient(115deg, ${a} 0 40px, ${c} 40px 46px, ${a} 46px 86px)`,
    silk: `linear-gradient(115deg, ${a} 0%, ${b} 38%, ${c} 55%, ${b} 72%, ${a} 100%)`,
  };
  return `background-image:${layers[m.pattern_type] || layers.ankara};background-color:${a}`;
}
const RATIOS = ['ratio-tall', 'ratio-med', 'ratio-square', 'ratio-med', 'ratio-tall', 'ratio-wide'];
// Real stock/vendor media: photo is the static preview (lazy, ~480px), Ken Burns
// pan/zoom runs only while the tile is active (same caps as pattern animation),
// a real video plays instead when one exists. CSS pattern stays underneath as
// the fallback if a photo fails to load.
const sized = (url, w) => url && url.includes('images.pexels.com') ? url.replace(/([?&])w=\d+/, '$1w=' + w) : url;
const videoSrc = m => m.media && (m.media.mp4_path || m.media.webm_path);
const photoImg = (m, w, cls = 'fabric-photo') => m.media && m.media.preview_path
  ? `<img class="${cls}" src="${esc(sized(m.media.preview_path, w))}" alt="${esc(m.name)} — ${esc(m.colour)} ${esc(m.pattern)} material" loading="lazy" decoding="async" onerror="this.remove()">` : '';
function fabricTile(m, i = 0) {
  const ratio = RATIOS[i % RATIOS.length];
  const inner = videoSrc(m)
    ? `<video muted loop playsinline preload="none" data-src="${esc(videoSrc(m))}" poster="${esc(sized(m.media.preview_path, 480) || '')}" aria-label="${esc(m.name)} video preview — hover or swipe horizontally to play"></video>`
    : `<div class="fabric-pattern" style="${patternStyle(m)}" role="img" aria-label="${esc(m.name)} ${esc(m.colour)} ${esc(m.pattern)} material"></div>${photoImg(m, 480)}`;
  return `<article class="tile" data-material="${m.id}" data-slug="${esc(m.slug)}" tabindex="0" role="button" aria-label="Inspect ${esc(m.name)}">
    <button class="fav" data-fav="${m.id}" aria-pressed="${favourites.has(m.id)}" aria-label="Favourite ${esc(m.name)}">
      <svg viewBox="0 0 24 24"><path d="M12 21s-7-4.6-9.5-9C.9 8.9 2.6 5 6.2 5c2.2 0 3.9 1.2 5.8 3.4C13.9 6.2 15.6 5 17.8 5c3.6 0 5.3 3.9 3.7 7C19 16.4 12 21 12 21z"/></svg>
    </button>
    <div class="fabric ${ratio}">${inner}</div>
    <div class="info"><h3>${esc(m.name)}</h3>
      <div class="meta">${esc(m.colour)} · ${esc(m.pattern)} · ${esc(m.vendor_name || '')}</div>
      <div class="price">${naira(m.price)} <small>per ${esc(m.unit)} · min ${m.min_quantity} · ${m.stock > 0 ? m.stock + ' ' + esc(m.unit) + ' available' : 'out of stock'}</small></div>
    </div></article>`;
}
function promoTile(c) {
  const label = c.sponsored ? '<span class="tag sponsored">Sponsored</span>' : `<span class="tag">${esc(c.tile_type.replace('_', ' '))}</span>`;
  return `<article class="tile promo-tile" data-campaign="${c.id}">
    <div class="fabric"><div class="fabric-pattern" style="${patternStyle({ palette: c.palette, pattern_type: 'ankara' })}"></div>${c.image_url ? `<img class="fabric-photo" src="${esc(sized(c.image_url, 480))}" alt="" loading="lazy" decoding="async" onerror="this.remove()">` : ''}</div>
    <div class="info">${label}<h3>${esc(c.title)}</h3><p class="meta">${esc(c.body || '')}</p></div></article>`;
}
async function api(path, opts = {}) {
  const r = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data.error && data.error.message) || 'Request failed');
  return data.data;
}
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; setTimeout(() => t.hidden = true, 3200); }
function saveCart() { localStorage.setItem('aso-cart', JSON.stringify(cart)); updateCartBadge(); }
const qtyStep = m => m.quantity_step || (['yard','metre','meter','m²','square metre'].includes(String(m.unit || '').toLowerCase()) ? 0.5 : 1);
const availLabel = m => m.availability === 'out_of_stock' || m.stock < m.min_quantity ? ['Out of stock', 'out']
  : m.availability === 'limited_stock' ? ['Limited stock', 'limited'] : ['In stock', 'in'];
const initials = name => String(name || '?').split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase();
// Add (or consolidate) a material into the cart without losing other items.
function addToCart(m, quantity) {
  const existing = cart.find(i => i.material_id === m.id);
  const next = existing ? Math.round((existing.quantity + quantity) * 100) / 100 : quantity;
  if (next > m.stock) return { ok: false, error: `Only ${m.stock} ${m.unit} in stock — your bag already holds ${existing ? existing.quantity : 0} ${m.unit}` };
  if (existing) { existing.quantity = next; existing.price = m.price; }
  else cart.push({ material_id: m.id, quantity, price: m.price });
  saveCart();
  api('/api/events', { method: 'POST', body: { type: 'add_to_cart', material_id: m.id, vendor_id: m.vendor_id } }).catch(() => {});
  return { ok: true, quantity: next };
}
function updateCartBadge() {
  const n = cart.length, b = $('#cart-count');
  b.hidden = !n; b.textContent = n;
  $('#cart-btn').setAttribute('aria-label',
    n ? `Open shopping bag, ${n} item${n === 1 ? '' : 's'}` : 'Open shopping bag, empty');
}
async function loadMe() {
  me = await api('/api/auth/me').catch(() => null);
  $('#account-label').textContent = me ? me.name.split(' ')[0] : 'Sign in';
}

// ---------- views ----------
async function viewHome() {
  const d = homeCache || (homeCache = await api('/api/home'));
  const cats = await api('/api/categories');
  app.innerHTML = `
  <section class="hero" ${d.hero_image ? `style="background-image:linear-gradient(100deg,rgba(23,21,18,.92) 30%,rgba(23,21,18,.45)),url('${esc(sized(d.hero_image, 1200))}');background-size:cover;background-position:center"` : ''}><p class="eyebrow">The visual materials marketplace</p>
    <h1>Materials, in motion. Worlds to explore.</h1>
    <p>Explore distinctive materials from specialist vendors — textiles, leather, rugs, upholstery and more — in a living visual showroom, designed to be light on your data.</p>
    <div class="chips">${cats.map(c => `<button class="chip" data-cat="${esc(c.name)}">${esc(c.name)}</button>`).join('')}</div>
  </section>
  <h2>Collections to explore</h2><p class="sub">Trending, new and sponsored collections from our vendors.</p>
  <section class="collections">${d.collections.map(c => `
    <a class="collection-card" href="#collection/${esc(c.slug)}">
      <div class="cover"><div class="fabric-pattern" style="${patternStyle({ palette: ['#211d18','#c49a3f','#b5502a'], pattern_type: 'ankara' })}"></div>${c.cover_photo ? `<img class="fabric-photo" src="${esc(sized(c.cover_photo, 480))}" alt="${esc(c.title)} materials" loading="lazy" decoding="async" onerror="this.remove()">` : ''}</div>
      <div class="body">${c.sponsored ? '<span class="tag sponsored">Sponsored</span>' : c.featured ? '<span class="tag">Featured</span>' : '<span class="tag tag-placeholder" aria-hidden="true">Featured</span>'}
      <h3>${esc(c.title)}</h3><div class="meta">by ${esc(c.vendor_name)} · ${c.material_count} materials · ${esc(c.season || '')}</div>
      <p>${esc(c.description || '')}</p></div></a>`).join('')}
    <a class="collection-card collection-more" href="#search">
      <div class="cover collection-more-cover"><span class="eyebrow">The full showroom</span>
      <span class="collection-more-title">Explore every collection</span></div>
      <div class="body"><span class="tag tag-placeholder" aria-hidden="true">Featured</span>
      <h3>Browse all materials →</h3><div class="meta">Every vendor · every texture</div>
      <p>Search and filter the complete marketplace by colour, pattern, price and use.</p></div></a></section>
  <h2>Featured vendors</h2><p class="sub">Specialists, not generalists.</p>
  <section class="vendors">${d.vendors.map(v => `<a class="vendor-card vendor-link" href="#shop/${esc(v.slug)}">
    ${v.featured ? '<span class="tag">Featured</span>' : '<span class="tag tag-placeholder" aria-hidden="true">Featured</span>'}<h3>${esc(v.shop_name)}</h3>
    <div class="meta">${esc(v.speciality || '')} · ${esc(v.location || '')}</div><p>${esc(v.description || '')}</p>
    <span class="meta">Visit shop →</span></a>`).join('')}</section>
  <h2>Trending materials</h2><p class="sub">Hover over a material on desktop, or swipe left/right across a material on your phone to preview its motion.</p>
  <section class="masonry">${d.trending.map((m, i) => fabricTile(m, i)).join('')}</section>
  <h2>New arrivals</h2>
  <section class="masonry">${d.fresh.map((m, i) => fabricTile(m, i + 2)).join('')}</section>
  <h2>Editorial & seasonal</h2>
  <section class="masonry">${d.campaigns.map(promoTile).join('')}</section>`;
  app.querySelectorAll('[data-cat]').forEach(b => b.onclick = () => location.hash = '#search?category=' + encodeURIComponent(b.dataset.cat));
  bindTiles(); observeTiles(app);
}
async function viewCollection(slug) {
  const d = await api('/api/collections/' + encodeURIComponent(slug));
  const c = d.collection;
  document.title = c.title + ' — Aṣọ';
  app.innerHTML = `<p><a href="#/">← All collections</a></p>
    <p class="eyebrow">${esc(c.category_name || '')} · ${esc(c.season || '')}</p>
    <h2 style="margin-top:.2rem">${esc(c.title)}</h2>
    <p class="sub">by <a href="#shop/${esc(c.vendor_slug)}"><strong>${esc(c.vendor_name)}</strong></a> · ${c.material_count} materials</p>
    <p>${esc(c.description || '')}</p>
    ${c.cover_photo ? `<div class="collection-banner"><img src="${esc(sized(c.cover_photo, 900))}" alt="${esc(c.title)} fabrics" loading="lazy" decoding="async" onerror="this.parentElement.remove()"></div>` : ''}
    <section class="masonry" aria-label="${esc(c.title)} gallery">
      ${d.tiles.map((t, i) => t.type === 'fabric' ? fabricTile(t.material, i) : promoTile(t.campaign)).join('')}
    </section>`;
  bindTiles(); observeTiles(app);
  app.querySelectorAll('[data-campaign]').forEach(el => el.addEventListener('click', () =>
    api('/api/events', { method: 'POST', body: { type: 'campaign_click', campaign_id: +el.dataset.campaign } }).catch(()=>{})));
}
async function viewSearch(params) {
  const cats = await api('/api/categories');
  app.innerHTML = `<h2>Search & filter</h2>
  <form class="filters" id="filters">
    <label>Search<input name="q" value="${esc(params.get('q') || '')}" placeholder="Name, colour, pattern, vendor"></label>
    <label>Category<select name="category"><option value="">All</option>${cats.map(c => `<option ${params.get('category') === c.name ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
    <label>Colour<input name="colour" value="${esc(params.get('colour') || '')}"></label>
    <label>Min ₦<input name="min_price" type="number" min="0" value="${esc(params.get('min_price') || '')}"></label>
    <label>Max ₦<input name="max_price" type="number" min="0" value="${esc(params.get('max_price') || '')}"></label>
    <label>Sort<select name="sort">
      ${[['popular','Most popular'],['newest','Newest'],['price_asc','Price: low to high'],['price_desc','Price: high to low']]
        .map(([v, l]) => `<option value="${v}" ${params.get('sort') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <button class="btn" type="submit">Apply</button>
  </form><section class="masonry" id="results"><p class="loading">Searching…</p></section>`;
  $('#filters').onsubmit = e => {
    e.preventDefault();
    const fd = new FormData(e.target), qs = new URLSearchParams();
    for (const [k, v] of fd) if (v) qs.set(k, v);
    location.hash = '#search?' + qs;
  };
  const rows = await api('/api/materials?' + params.toString());
  $('#results').innerHTML = rows.length ? rows.map((m, i) => fabricTile(m, i)).join('') : '<p>No materials match. Try widening the filters.</p>';
  bindTiles(); observeTiles(app);
}
function bindTiles() {
  app.querySelectorAll('.tile[data-material]').forEach(t => {
    const go = () => { location.hash = '#material/' + encodeURIComponent(t.dataset.slug); };
    t.addEventListener('click', e => {
      if (Date.now() < suppressTileClickUntil) { e.preventDefault(); e.stopPropagation(); return; }
      if (!e.target.closest('.fav')) go();
    });
    t.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
  });
  app.querySelectorAll('[data-fav]').forEach(b => b.onclick = e => {
    e.stopPropagation();
    const id = +b.dataset.fav;
    favourites.has(id) ? favourites.delete(id) : favourites.add(id);
    b.setAttribute('aria-pressed', favourites.has(id));
    localStorage.setItem('aso-fav', JSON.stringify([...favourites]));
    api('/api/events', { method: 'POST', body: { type: 'favourite', material_id: id } }).catch(()=>{});
  });
}
// ---------- product inspection page ----------
function qtyControl(m, idPrefix) {
  const step = qtyStep(m);
  return `<div class="qty" role="group" aria-label="Quantity in ${esc(m.unit)}">
    <button type="button" id="${idPrefix}-minus" aria-label="Decrease quantity">−</button>
    <input id="${idPrefix}" type="number" inputmode="decimal" step="${step}" min="${m.min_quantity}" max="${m.stock}"
      value="${m.min_quantity}" aria-label="Quantity in ${esc(m.unit)}">
    <button type="button" id="${idPrefix}-plus" aria-label="Increase quantity">+</button>
    <span class="qty-unit">${esc(m.unit)}</span></div>
  <p class="qty-msg" id="${idPrefix}-msg" role="alert" hidden></p>`;
}
// Wires a quantity selector: steppers + direct input, min/max/step validation
// with clear messages; calls onChange(validQuantity|null) on every change.
function wireQty(m, idPrefix, onChange) {
  const input = document.getElementById(idPrefix), msg = document.getElementById(idPrefix + '-msg');
  const step = qtyStep(m);
  const out = m.stock < m.min_quantity;
  const check = () => {
    const q = parseFloat(input.value);
    let err = '';
    if (out) err = 'This material is out of stock.';
    else if (!Number.isFinite(q) || q <= 0) err = 'Enter a quantity greater than zero.';
    else if (q < m.min_quantity) err = `Minimum order is ${m.min_quantity} ${m.unit}.`;
    else if (q > m.stock) err = `Only ${m.stock} ${m.unit} available.`;
    else if (Math.abs(q / step - Math.round(q / step)) > 1e-9)
      err = step === 1 ? `Sold in whole ${m.unit} only.` : 'Use half-unit steps (e.g. 2.5).';
    msg.hidden = !err; msg.textContent = err;
    input.setAttribute('aria-invalid', err ? 'true' : 'false');
    onChange(err ? null : q);
    return err ? null : q;
  };
  const bump = dir => {
    const q = parseFloat(input.value);
    const base = Number.isFinite(q) ? q : m.min_quantity;
    input.value = Math.min(m.stock, Math.max(m.min_quantity, Math.round((base + dir * step) * 100) / 100));
    check();
  };
  document.getElementById(idPrefix + '-minus').onclick = () => bump(-1);
  document.getElementById(idPrefix + '-plus').onclick = () => bump(1);
  input.addEventListener('input', check);
  input.addEventListener('change', () => { const q = parseFloat(input.value); if (Number.isFinite(q)) input.value = Math.round(q / step) * step; check(); });
  check();
  return { get: check, input };
}

async function viewMaterial(slug) {
  const m = await api('/api/materials/' + encodeURIComponent(slug));
  document.title = m.name + ' — Aṣọ';
  const [availText, availCls] = availLabel(m);
  const out = availCls === 'out';
  const video = videoSrc(m);
  const media = video
    ? `<video id="inspect-video" muted loop playsinline preload="none" data-src="${esc(video)}"
         poster="${esc(sized(m.media.preview_path, 1200) || '')}" aria-label="${esc(m.name)} material video preview"></video>`
    : `<div class="fabric-pattern" style="${patternStyle(m)}" role="img" aria-label="${esc(m.name)} material pattern"></div>${photoImg(m, 1200)}`;
  const angleImages = (m.gallery || []).filter(x => x.preview_path && (!m.media || x.preview_path !== m.media.preview_path)).slice(0, 4);
  const angleGallery = angleImages.length ? `<div class="inspect-thumbnails" aria-label="More product views">${angleImages.map((x,i) => `<button class="inspect-thumb" type="button" data-angle-src="${esc(sized(x.preview_path, 640))}" aria-label="View product angle ${i+1}"><img src="${esc(sized(x.preview_path, 240))}" alt="${esc(m.name)} view ${i+1}" loading="lazy"></button>`).join('')}</div>` : '';
  app.innerHTML = `
  <p class="crumbs"><a href="#/">Marketplace</a> ${m.collection_slug ? `· <a href="#collection/${esc(m.collection_slug)}">${esc(m.collection_title)}</a>` : ''} · ${esc(m.category_name || '')}</p>
  <section class="inspect">
    <div class="inspect-media">
      <div class="fabric inspect-fabric" id="inspect-fabric">${media}</div>
      ${angleGallery}
      ${m.media && m.media.preview_path ? `<p class="inspect-hires"><span>Material preview</span><a href="${esc(sized(m.media.preview_path, 1600))}" target="_blank" rel="noopener">Higher-resolution photo ↗</a></p>` : ''}
    </div>
    <div class="inspect-panel">
      <p class="eyebrow">${esc(m.category_name || 'Material')}</p>
      <h1 class="inspect-title">${esc(m.name)}</h1>
      <a class="vendor-chip" href="#shop/${esc(m.vendor_slug)}">
        <span class="avatar" aria-hidden="true">${esc(initials(m.vendor_name))}</span>
        <span><strong>${esc(m.vendor_name)}</strong><br><span class="meta">${esc(m.vendor_speciality || '')}${m.vendor_location ? ' · ' + esc(m.vendor_location) : ''}</span></span>
        <span class="meta">Visit shop →</span></a>
      <p>${esc(m.description || '')}</p>
      <dl class="specs">
        <div><dt>Colour</dt><dd>${esc(m.colour || '—')}</dd></div>
        <div><dt>Pattern</dt><dd>${esc(m.pattern || '—')}</dd></div>
        <div><dt>Texture / type</dt><dd>${esc(m.category_name || m.pattern_type || '—')}</dd></div>
        <div><dt>Recommended use</dt><dd>${esc(m.recommended_use || 'Fashion, interiors and specialist applications')}</dd></div>
      </dl>
      <p class="availability ${availCls}"><span class="dot" aria-hidden="true"></span>${availText}
        ${out ? '' : `<span class="meta">· ${m.stock} ${esc(m.unit)} available</span>`}</p>
      <p class="inspect-price">${naira(m.price)} <small>per ${esc(m.unit)}</small></p>
      <p class="meta">Minimum order ${m.min_quantity} ${esc(m.unit)}${qtyStep(m) === 0.5 ? ' · half-unit cuts available' : ' · sold in whole units'}</p>
      ${qtyControl(m, 'inspect-qty')}
      <p class="inspect-subtotal">Subtotal <strong id="inspect-total"></strong></p>
      <div class="buy-actions">
        <button class="btn gold" id="inspect-add" ${out ? 'disabled' : ''}>Add to Cart</button>
        <button class="btn" id="inspect-buy" ${out ? 'disabled' : ''}>Buy Now</button>
      </div>
      <p class="buy-note">Buy Now adds this to your existing bag — nothing already in it is removed — and takes you straight to checkout.</p>
    </div>
  </section>
  <div class="sticky-buy" id="sticky-buy">
    <div class="sticky-total"><span class="meta" id="sticky-qty"></span><strong id="sticky-total"></strong></div>
    <button class="btn gold" id="sticky-add" ${out ? 'disabled' : ''}>Add to Cart</button>
    <button class="btn" id="sticky-buy-now" ${out ? 'disabled' : ''}>Buy Now</button>
  </div>
  <h2 class="related-heading">Explore materials with a similar feel</h2>
  <p class="sub">Similar colours, patterns and collections. Move your mouse over a tile to preview its motion.</p>
  <section class="masonry" id="related"><p class="loading">Finding related materials…</p></section>
  <p class="load-more"><button class="btn ghost" id="related-more" hidden>Load more materials</button></p>`;

  // Inspection playback is deliberately control-free: hover on desktop,
  // horizontal swipe on touch. Vertical page scrolling remains untouched.
  const vid = $('#inspect-video');
  const inspectMedia = $('#inspect-fabric');
  let inspectTouch = null;
  const playInspect = () => { if (vid && !reducedMotion) { if (!vid.src && vid.dataset.src) vid.src = vid.dataset.src; vid.play().catch(() => {}); } };
  const pauseInspect = () => { if (vid) { vid.pause(); try { vid.currentTime = 0; } catch (_) {} } };
  if (vid) {
    if (window.matchMedia('(hover:hover) and (pointer:fine)').matches) {
      inspectMedia.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') playInspect(); });
      inspectMedia.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') pauseInspect(); });
    }
    inspectMedia.addEventListener('pointerdown', e => {
      if (e.pointerType === 'touch') inspectTouch = {x:e.clientX,y:e.clientY,id:e.pointerId};
    }, {passive:true});
    inspectMedia.addEventListener('pointerup', e => {
      if (!inspectTouch || e.pointerType !== 'touch' || e.pointerId !== inspectTouch.id) return;
      const dx=e.clientX-inspectTouch.x, dy=e.clientY-inspectTouch.y; inspectTouch=null;
      if (Math.abs(dx)>=42 && Math.abs(dx)>=Math.abs(dy)*1.25) {
        if (vid.paused) playInspect(); else pauseInspect();
      }
    }, {passive:true});
    inspectMedia.addEventListener('pointercancel', () => { inspectTouch=null; }, {passive:true});
  }
  app.querySelectorAll('[data-angle-src]').forEach(btn => btn.addEventListener('click', () => {
    const src=btn.dataset.angleSrc;
    if (vid) { pauseInspect(); vid.poster=src; }
    else {
      const image=inspectMedia.querySelector('img.fabric-photo');
      if (image) image.src=src;
    }
    app.querySelectorAll('.inspect-thumb').forEach(b => b.classList.toggle('selected', b===btn));
  }));

  let chosenQty = null;
  const addBtns = [$('#inspect-add'), $('#sticky-add')], buyBtns = [$('#inspect-buy'), $('#sticky-buy-now')];
  const sync = q => {
    chosenQty = q;
    const total = q ? naira(Math.round(m.price * q)) : '—';
    $('#inspect-total').textContent = total;
    $('#sticky-total').textContent = total;
    $('#sticky-qty').textContent = q ? `${q} ${m.unit} · ` : '';
    [...addBtns, ...buyBtns].forEach(b => b.disabled = out || !q);
  };
  wireQty(m, 'inspect-qty', sync);
  const doAdd = () => {
    if (!chosenQty) return toast('Choose a valid quantity first');
    const r = addToCart(m, chosenQty);
    if (!r.ok) return toast(r.error);
    toast(`${m.name} added — ${r.quantity} ${m.unit} in your bag`);
    return true;
  };
  addBtns.forEach(b => b.onclick = () => { if (doAdd()) openCart(); });
  buyBtns.forEach(b => b.onclick = () => { if (doAdd()) location.hash = '#checkout'; });

  // Related masonry with load-more (12 at a time).
  let offset = 0; const pageSize = 12;
  const loadRelated = async () => {
    const d = await api(`/api/materials/${m.id}/related?limit=${pageSize}&offset=${offset}`);
    const box = $('#related');
    if (offset === 0) box.innerHTML = d.items.length ? '' : '<p>No related materials yet.</p>';
    box.insertAdjacentHTML('beforeend', d.items.map((r, i) => fabricTile(r, offset + i)).join(''));
    offset += d.items.length;
    $('#related-more').hidden = offset >= d.total;
    bindTiles();
  };
  $('#related-more').onclick = () => loadRelated().catch(e => toast(e.message));
  loadRelated().catch(e => { $('#related').innerHTML = `<p class="error">${esc(e.message)}</p>`; });
}

async function viewShop(slug) {
  const d = await api('/api/vendors/' + encodeURIComponent(slug));
  const v = d.vendor;
  document.title = v.shop_name + ' — Aṣọ';
  app.innerHTML = `
  <p class="crumbs"><a href="#/">Marketplace</a> · Vendor storefront</p>
  <section class="shop-head">
    <span class="avatar large" aria-hidden="true">${esc(initials(v.shop_name))}</span>
    <div><h1 class="inspect-title">${esc(v.shop_name)}</h1>
    <p class="meta">${esc(v.speciality || '')}${v.location ? ' · ' + esc(v.location) : ''}${v.featured ? ' · Featured vendor' : ''}</p>
    <p>${esc(v.description || '')}</p></div>
  </section>
  ${d.collections.length ? `<h2>Collections</h2><section class="collections">${d.collections.map(c => `
    <a class="collection-card" href="#collection/${esc(c.slug)}">
      <div class="cover"><div class="fabric-pattern" style="${patternStyle({ palette: ['#211d18','#c49a3f','#b5502a'], pattern_type: 'ankara' })}"></div>${c.cover_photo ? `<img class="fabric-photo" src="${esc(sized(c.cover_photo, 480))}" alt="${esc(c.title)} fabrics" loading="lazy" decoding="async" onerror="this.remove()">` : ''}</div>
      <div class="body"><h3>${esc(c.title)}</h3><div class="meta">${c.material_count} materials · ${esc(c.season || '')}</div>
      <p>${esc(c.description || '')}</p></div></a>`).join('')}</section>` : ''}
  <h2>Materials from ${esc(v.shop_name)}</h2>
  <p class="sub">Move your mouse over a material to preview its motion. No scroll-triggered playback.</p>
  <section class="masonry">${d.materials.map((m, i) => fabricTile(m, i)).join('') || '<p>No materials listed yet.</p>'}</section>`;
  bindTiles();
}

// ---------- cart + checkout ----------
async function openCart() {
  $('#cart-panel').hidden = false; $('#cart-backdrop').hidden = false;
  const box = $('#cart-content');
  if (!cart.length) {
    box.innerHTML = `<h2>Your bag</h2><p>Your bag is empty.</p>
      <p><a class="btn gold" href="#/" id="cart-continue">Continue shopping</a></p>`;
    $('#cart-continue').onclick = closeCart;
    return;
  }
  box.innerHTML = '<h2>Your bag</h2><p class="loading">Checking stock and prices…</p>';
  let v;
  try { v = await api('/api/cart/validate', { method: 'POST', body: { items: cart } }); }
  catch (e) { box.innerHTML = `<h2>Your bag</h2><p class="error">${esc(e.message)}</p>`; return; }
  // Surface price changes and adopt current server prices.
  const changed = v.items.filter(i => i.price_changed);
  v.items.forEach(i => { const c = cart.find(x => x.material_id === i.material_id); if (c) c.price = i.price; });
  if (changed.length) saveCart();
  const groups = {};
  v.items.forEach(i => (groups[i.vendor_name] = groups[i.vendor_name] || []).push(i));
  const totalQty = v.items.reduce((n, i) => n + i.quantity, 0);
  box.innerHTML = `<h2>Your bag</h2>
    ${changed.length ? `<p class="notice">Price updated since you added: ${changed.map(i => `${esc(i.name)} ${naira(i.previous_price)} → ${naira(i.price)} per ${esc(i.unit)}`).join('; ')}</p>` : ''}
    ${Object.entries(groups).map(([vendor, items]) => `
      <div class="cart-vendor"><h3>${esc(vendor)}</h3>
      ${items.map(i => { const [availText, availCls] = availLabel(i); return `
      <div class="cart-line">
        ${i.media && i.media.preview_path ? `<img class="cart-thumb" src="${esc(sized(i.media.preview_path, 160))}" alt="" loading="lazy" decoding="async" onerror="this.remove()">` : '<span class="cart-thumb"></span>'}
        <div class="cart-line-main">
          <a href="#material/${esc(i.slug)}" data-cart-view><strong>${esc(i.name)}</strong></a>
          <div class="meta">${esc(i.colour || '')}${i.pattern ? ' · ' + esc(i.pattern) : ''} · ${naira(i.price)} per ${esc(i.unit)}</div>
          <div class="availability ${availCls}"><span class="dot" aria-hidden="true"></span>${availText}<span class="meta"> · ${i.stock} ${esc(i.unit)} available · min ${i.min_quantity}</span></div>
          <div class="qty">
            <button data-dec="${i.material_id}" aria-label="Decrease ${esc(i.name)}">−</button>
            <input data-qty="${i.material_id}" type="number" inputmode="decimal" step="${i.quantity_step}" min="${i.min_quantity}" value="${i.quantity}" aria-label="Quantity of ${esc(i.name)} in ${esc(i.unit)}">
            <button data-inc="${i.material_id}" aria-label="Increase ${esc(i.name)}">+</button>
            <span class="qty-unit">${esc(i.unit)}</span>
            <button class="btn ghost small" data-remove="${i.material_id}">Remove</button>
          </div>
          ${i.errors.length ? `<p class="qty-msg">${i.errors.map(esc).join('<br>')}</p>` : ''}
        </div>
        <strong>${naira(i.line_total)}</strong>
      </div>`; }).join('')}
      <p class="cart-vendor-subtotal">${esc(vendor)} subtotal <strong>${naira(items.reduce((n, i) => n + i.line_total, 0))}</strong></p>
      </div>`).join('')}
    <dl class="summary">
      <div><dt>Items</dt><dd>${v.items.length} material${v.items.length === 1 ? '' : 's'} · ${totalQty} total quantity</dd></div>
      <div><dt>Product subtotal</dt><dd>${naira(v.totals.subtotal)}</dd></div>
      <div><dt>Delivery charge</dt><dd>${naira(v.totals.delivery)}</dd></div>
      <div class="grand"><dt>Grand total</dt><dd>${naira(v.totals.total)}</dd></div>
    </dl>
    <p class="meta">One delivery charge for the whole order, confirmed at checkout. Vendors fulfil their own items separately.</p>
    ${v.valid ? '' : '<p class="error">Fix the highlighted quantities to continue to checkout.</p>'}
    <div class="buy-actions">
      <button class="btn gold" id="go-checkout" ${v.valid ? '' : 'disabled'}>Proceed to Checkout</button>
      <button class="btn ghost" id="cart-continue">Continue shopping</button>
    </div>`;
  const stepOf = id => (v.items.find(i => i.material_id === id) || {}).quantity_step || 0.5;
  const setQty = (id, q) => {
    const it = cart.find(i => i.material_id === id);
    if (it) it.quantity = Math.round(q * 100) / 100;
    saveCart(); openCart();
  };
  box.querySelectorAll('[data-dec]').forEach(b => b.onclick = () => { const it = cart.find(i => i.material_id == b.dataset.dec); setQty(it.material_id, it.quantity - stepOf(it.material_id)); });
  box.querySelectorAll('[data-inc]').forEach(b => b.onclick = () => { const it = cart.find(i => i.material_id == b.dataset.inc); setQty(it.material_id, it.quantity + stepOf(it.material_id)); });
  box.querySelectorAll('[data-qty]').forEach(inp => inp.onchange = () => setQty(+inp.dataset.qty, parseFloat(inp.value)));
  box.querySelectorAll('[data-remove]').forEach(b => b.onclick = () => { cart = cart.filter(i => i.material_id != b.dataset.remove); saveCart(); openCart(); });
  box.querySelectorAll('[data-cart-view]').forEach(a => a.onclick = closeCart);
  $('#cart-continue').onclick = closeCart;
  const go = $('#go-checkout');
  if (go) go.onclick = () => { closeCart(); location.hash = '#checkout'; };
}
function closeCart() { $('#cart-panel').hidden = true; $('#cart-backdrop').hidden = true; }
$('#cart-btn').onclick = openCart;
$('#cart-close').onclick = closeCart;
$('#cart-backdrop').onclick = closeCart;
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeCart(); closeModal(); } });

async function viewCheckout() {
  if (!cart.length) {
    app.innerHTML = `<h2>Checkout</h2><p>Your bag is empty.</p><p><a class="btn gold" href="#/">Continue shopping</a></p>`;
    return;
  }
  const home = homeCache || (homeCache = await api('/api/home'));
  const s = home.settings;
  const [v, prefill] = await Promise.all([
    api('/api/cart/validate', { method: 'POST', body: { items: cart } }),
    api('/api/checkout/prefill').catch(() => ({ customer: null }))]);
  const c = prefill.customer || {};
  const groups = {};
  v.items.forEach(i => (groups[i.vendor_name] = groups[i.vendor_name] || []).push(i));
  app.innerHTML = `<p class="crumbs"><a href="#/">Marketplace</a> · Checkout</p>
  <h2 style="margin-top:.2rem">Checkout</h2>
  <p class="sub">One checkout for every vendor in your bag. Prices and stock are rechecked on the server before your order is created.</p>
  ${v.valid ? '' : `<p class="error">Some items need attention before checkout: ${v.errors.map(esc).join('; ')} <a href="#" id="fix-cart">Review your bag</a></p>`}
  <section class="checkout-grid">
  <form class="stack" id="checkout-form" novalidate>
    <h3>Delivery information</h3>
    <label>Recipient name<input name="name" required autocomplete="name" value="${esc(c.name || '')}"></label>
    <label>Phone number<input name="phone" required type="tel" autocomplete="tel" value="${esc(c.phone || '')}"></label>
    <label>Email<input name="email" type="email" autocomplete="email" value="${esc(c.email || '')}"></label>
    <label>Delivery address<textarea name="address" required rows="2" autocomplete="street-address">${esc(c.address || '')}</textarea></label>
    <div class="form-row">
      <label>City / locality<input name="city" required value="${esc(c.city || '')}"></label>
      <label>State<input name="state" required value="${esc(c.state || '')}"></label>
    </div>
    <label>Delivery instructions (optional)<textarea name="instructions" rows="2">${esc(c.instructions || '')}</textarea></label>
    <h3>Delivery</h3>
    <p class="notice">Standard delivery — ${naira(v.totals.delivery)} for the whole order.
      Each vendor prepares and dispatches their own items; you will be contacted to confirm dispatch.
      No delivery timeline is promised until the vendor confirms.</p>
    <h3>Payment</h3>
    <fieldset class="pay-methods"><legend class="sr-only">Payment method</legend>
      ${s.payment_bank_transfer ? '<label><input type="radio" name="payment_method" value="bank_transfer" checked> Bank transfer <span class="meta">— order confirmed once payment is verified</span></label>' : ''}
      ${s.payment_cod ? '<label><input type="radio" name="payment_method" value="cod"> Cash on delivery</label>' : ''}
      ${s.payment_paystack ? '<label><input type="radio" name="payment_method" value="paystack"> Card via Paystack <span class="meta">— secure hosted payment</span></label>' : ''}
    </fieldset>
    <p class="error" id="checkout-error" hidden></p>
    <button class="btn gold big" type="submit" id="place-order" ${v.valid ? '' : 'disabled'}>Place order · ${naira(v.totals.total)}</button>
    <p class="meta">By placing this order you agree to pay the final amount shown. Card payments are verified with Paystack on our server — never on the browser's word alone.</p>
  </form>
  <aside class="order-review">
    <h3>Order review</h3>
    ${Object.entries(groups).map(([vendor, items]) => `
      <div class="cart-vendor"><h4>${esc(vendor)}</h4>
      ${items.map(i => `<div class="review-line">
        ${i.media && i.media.preview_path ? `<img class="cart-thumb" src="${esc(sized(i.media.preview_path, 160))}" alt="" loading="lazy" decoding="async" onerror="this.remove()">` : '<span class="cart-thumb"></span>'}
        <div><strong>${esc(i.name)}</strong><div class="meta">${i.quantity} ${esc(i.unit)} × ${naira(i.price)} per ${esc(i.unit)}</div>
        ${i.errors.length ? `<p class="qty-msg">${i.errors.map(esc).join('<br>')}</p>` : ''}</div>
        <strong>${naira(i.line_total)}</strong></div>`).join('')}
      <p class="cart-vendor-subtotal">${esc(vendor)} subtotal <strong>${naira(items.reduce((n, i) => n + i.line_total, 0))}</strong></p></div>`).join('')}
    <dl class="summary">
      <div><dt>Product subtotal</dt><dd>${naira(v.totals.subtotal)}</dd></div>
      <div><dt>Delivery charge</dt><dd>${naira(v.totals.delivery)}</dd></div>
      <div class="grand"><dt>Final payable</dt><dd>${naira(v.totals.total)}</dd></div>
    </dl>
    <p><a href="#" id="back-to-cart">← Back to bag to make changes</a></p>
  </aside>
  </section>`;
  const fix = $('#fix-cart'); if (fix) fix.onclick = e => { e.preventDefault(); openCart(); };
  $('#back-to-cart').onclick = e => { e.preventDefault(); openCart(); };
  // One idempotency key per checkout attempt: double-taps/retries create one order.
  let idemKey = sessionStorage.getItem('aso-checkout-key');
  if (!idemKey) {
    idemKey = 'chk-' + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2));
    sessionStorage.setItem('aso-checkout-key', idemKey);
  }
  $('#checkout-form').onsubmit = async e => {
    e.preventDefault();
    const btn = $('#place-order'), err = $('#checkout-error');
    const fd = new FormData(e.target);
    const customer = Object.fromEntries(['name','phone','email','address','state','city','instructions'].map(k => [k, String(fd.get(k) || '').trim()]));
    const problems = [];
    for (const f of ['name','phone','address','city','state']) if (!customer[f]) problems.push(f + ' is required');
    if (customer.phone && !/^[+\d][\d\s-]{6,}$/.test(customer.phone)) problems.push('enter a valid phone number');
    if (customer.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(customer.email)) problems.push('enter a valid email address');
    if (fd.get('payment_method') === 'paystack' && !customer.email) problems.push('email is required for card payment');
    if (problems.length) { err.hidden = false; err.textContent = 'Please fix: ' + problems.join('; ') + '.'; return; }
    btn.disabled = true; btn.textContent = 'Placing your order…'; err.hidden = true;
    try {
      const order = await api('/api/checkout', { method: 'POST',
        body: { items: cart, customer, payment_method: fd.get('payment_method'), idempotency_key: idemKey } });
      sessionStorage.removeItem('aso-checkout-key');
      sessionStorage.setItem('aso-last-order', JSON.stringify(order));
      cart = []; saveCart();
      if (order.payment_method === 'paystack' && order.payment_status !== 'paid') {
        btn.textContent = 'Opening secure card payment…';
        const init = await api('/api/payments/paystack/initialize', { method: 'POST', body: { reference: order.reference } });
        location.href = init.authorization_url; return;
      }
      location.hash = '#order/' + order.reference;
    } catch (ex) {
      err.hidden = false; err.textContent = ex.message;
      btn.disabled = false; btn.textContent = 'Place order · ' + naira(v.totals.total);
    }
  };
}

// ---------- order confirmation ----------
async function viewOrder(reference) {
  let order = null;
  try { order = await api('/api/orders/' + encodeURIComponent(reference)); } catch (_) {}
  if (!order) {
    try {
      const saved = JSON.parse(sessionStorage.getItem('aso-last-order') || 'null');
      if (saved && saved.reference === reference) order = saved;
    } catch (_) {}
  }
  if (!order) {
    app.innerHTML = `<h2>Order ${esc(reference)}</h2>
      <p>Sign in with the account used at checkout to view this order, or check your order history.</p>
      <p><a class="btn gold" href="#account">My orders</a></p>`;
    return;
  }
  // Returning from Paystack: verify on the server before claiming payment.
  if (order.payment_method === 'paystack' && order.payment_status !== 'paid') {
    try {
      order = await api('/api/payments/paystack/verify', { method: 'POST', body: { reference } });
      sessionStorage.setItem('aso-last-order', JSON.stringify(order));
    } catch (_) { /* stay honest: payment not yet verified */ }
  }
  const paid = order.payment_status === 'paid';
  const groups = {};
  (order.items || []).forEach(i => (groups[i.vendor_name || 'Vendor'] = groups[i.vendor_name || 'Vendor'] || []).push(i));
  app.innerHTML = `<p class="crumbs"><a href="#/">Marketplace</a> · Order confirmation</p>
  <section class="confirm">
    <p class="eyebrow">${paid ? 'Payment verified' : order.payment_method === 'cod' ? 'Order confirmed' : 'Order received'}</p>
    <h1 class="inspect-title">${paid ? 'Thank you — payment confirmed.' : order.payment_method === 'cod' ? 'Thank you — your order is confirmed.' : 'Thank you — your order is reserved.'}</h1>
    <p>Order reference <strong>${esc(order.reference)}</strong> · Order status <strong>${esc(String(order.status).replace(/_/g, ' '))}</strong>
       · Payment <strong>${esc(order.payment_method.replace(/_/g, ' '))} — ${esc(order.payment_status)}</strong></p>
    ${!paid && order.payment_method === 'bank_transfer' ? `<p class="notice">Pay <strong>${naira(order.total)}</strong> by bank transfer to:<br>
      <strong>${esc(order.bank_details || 'Bank details will be sent to you')}</strong><br>
      Use <strong>${esc(order.reference)}</strong> as the narration. Your order is confirmed once we verify payment — it is not paid yet.</p>` : ''}
    ${!paid && order.payment_method === 'paystack' ? `<p class="notice">Card payment is <strong>not yet verified</strong>.
      If you completed payment, refresh this page in a moment; if you abandoned it, your order stays unpaid and stock is held only while the vendor confirms.</p>` : ''}
    ${order.payment_method === 'cod' ? `<p class="notice">Pay <strong>${naira(order.total)}</strong> in cash when your order arrives.</p>` : ''}
    ${Object.entries(groups).map(([vendor, items]) => `
      <div class="cart-vendor"><h3>${esc(vendor)}</h3>
      ${items.map(i => `<div class="review-line"><div><strong>${esc(i.name_snapshot)}</strong>
        <div class="meta">${i.quantity} ${esc(i.unit)} × ${naira(i.price_snapshot)} per ${esc(i.unit)}</div></div>
        <strong>${naira(i.line_total)}</strong></div>`).join('')}</div>`).join('')}
    <dl class="summary">
      <div><dt>Product subtotal</dt><dd>${naira(order.subtotal)}</dd></div>
      <div><dt>Delivery charge</dt><dd>${naira(order.delivery_fee)}</dd></div>
      <div class="grand"><dt>${paid ? 'Paid' : 'Total payable'}</dt><dd>${naira(order.total)}</dd></div>
    </dl>
    <h3>Delivery</h3>
    <p>${esc(order.customer_name)} · ${esc(order.phone)}<br>${esc(order.address)}, ${esc(order.city || '')}, ${esc(order.state || '')}
    ${order.instructions ? '<br>' + esc(order.instructions) : ''}</p>
    <div class="buy-actions">
      <a class="btn gold" href="#account">View my orders</a>
      <a class="btn ghost" href="#/">Continue discovering</a>
    </div>
  </section>`;
}
// ---------- auth / account ----------
function openModal(html) { $('#modal-content').innerHTML = html; $('#modal').hidden = false; }
function closeModal() { $('#modal').hidden = true; }
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });
function authModal() {
  openModal(`<h2>Welcome to Aṣọ</h2>
  <form class="stack" id="login-form"><label>Email<input name="email" type="email" required></label>
  <label>Password<input name="password" type="password" required></label>
  <button class="btn gold">Sign in</button></form>
  <hr><h3>Create account</h3>
  <form class="stack" id="register-form"><label>Name<input name="name" required></label>
  <label>Email<input name="email" type="email" required></label>
  <label>Phone<input name="phone" type="tel"></label>
  <label>Password (8+ characters)<input name="password" type="password" required minlength="8"></label>
  <label>I am a<select name="role"><option value="customer">Customer</option><option value="vendor">Vendor</option></select></label>
  <label>Shop name (vendors)<input name="shop_name"></label>
  <button class="btn">Register</button></form>
  <p class="meta">Demo: admin@aso.example / Admin123! · vendor@aso.example / Vendor123! · customer@aso.example / Customer123!</p>`);
  $('#login-form').onsubmit = async e => { e.preventDefault(); const fd = new FormData(e.target);
    try { me = await api('/api/auth/login', { method: 'POST', body: Object.fromEntries(fd) }); await loadMe(); closeModal(); toast('Welcome back, ' + me.name); route(); }
    catch (err) { toast(err.message); } };
  $('#register-form').onsubmit = async e => { e.preventDefault(); const fd = new FormData(e.target);
    try { me = await api('/api/auth/register', { method: 'POST', body: Object.fromEntries(fd) }); await loadMe(); closeModal(); toast('Account created'); route(); }
    catch (err) { toast(err.message); } };
}
$('#account-btn').onclick = () => me ? location.hash = '#account' : authModal();
async function viewAccount() {
  if (!me) return authModal();
  const orders = me.role === 'customer' ? await api('/api/orders') : [];
  app.innerHTML = `<h2>${esc(me.name)}</h2><p class="sub">${esc(me.email)} · ${esc(me.role)}</p>
    <div class="tabs">
      ${me.role === 'vendor' ? '<a class="btn gold" href="#vendor">Vendor dashboard</a>' : ''}
      ${me.role === 'admin' ? '<a class="btn gold" href="#admin">Admin dashboard</a>' : ''}
      <button class="btn ghost" id="logout">Sign out</button></div>
    ${me.role === 'customer' ? `<h2>My orders</h2>${orders.length ? orders.map(o => `
      <article class="vendor-card" style="margin-bottom:1rem"><strong>${esc(o.reference)}</strong>
      <span class="tag">${esc(o.status.replace(/_/g, ' '))}</span> <span class="meta">${esc(o.payment_method)} · ${esc(o.payment_status)}</span>
      <div>${o.items.map(i => `${esc(i.name_snapshot)} × ${i.quantity} ${esc(i.unit)} — ${naira(i.line_total)}`).join('<br>')}</div>
      <p>Total <strong>${naira(o.total)}</strong> (delivery ${naira(o.delivery_fee)})</p></article>`).join('') : '<p>No orders yet.</p>'}` : ''}`;
  $('#logout').onclick = async () => { await api('/api/auth/logout', { method: 'POST', body: {} }); me = null; await loadMe(); location.hash = '#/'; };
}
// ---------- vendor dashboard ----------
async function viewVendor() {
  if (!me || me.role !== 'vendor') { app.innerHTML = '<p class="error">Vendor sign-in required.</p>'; return; }
  const [profile, cols, mats, orders, stats, cats] = await Promise.all([
    api('/api/vendor/profile'), api('/api/vendor/collections'), api('/api/vendor/materials'),
    api('/api/vendor/orders'), api('/api/vendor/analytics'), api('/api/categories')]);
  app.innerHTML = `<h2>${esc(profile.shop_name)}</h2><p class="sub">Vendor dashboard · status: ${esc(profile.status)}</p>
  <section class="stats">
    ${[['Collection views', stats.collection_views], ['Material views', stats.material_views], ['Add to bag', stats.add_to_cart],
       ['Orders', stats.orders], ['Sales', naira(stats.sales)], ['Commission owed', naira(stats.commission_owed)]]
      .map(([l, v]) => `<div class="stat"><b>${v}</b>${l}</div>`).join('')}
  </section>
  <h2>Shop profile</h2>
  <form class="stack" id="profile-form" style="max-width:560px">
    <label>Shop name<input name="shop_name" value="${esc(profile.shop_name)}"></label>
    <label>Speciality<input name="speciality" value="${esc(profile.speciality || '')}"></label>
    <label>Description<textarea name="description">${esc(profile.description || '')}</textarea></label>
    <label>Location<input name="location" value="${esc(profile.location || '')}"></label>
    <label>Phone<input name="phone" value="${esc(profile.phone || '')}"></label>
    <button class="btn">Save profile</button></form>
  <h2>Collections</h2>
  <form class="stack" id="col-form" style="max-width:560px">
    <label>Title<input name="title" required></label>
    <label>Category<select name="category_id">${cats.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></label>
    <label>Description<textarea name="description"></textarea></label>
    <button class="btn gold">Create collection</button></form>
  <table><tr><th>Title</th><th>Status</th><th>Views</th><th>Action</th></tr>
  ${cols.map(c => `<tr><td>${esc(c.title)}</td><td>${esc(c.status)}</td><td>${c.views}</td>
    <td><button class="btn ghost" data-toggle-col="${c.id}" data-status="${c.status}">${c.status === 'published' ? 'Unpublish' : 'Publish'}</button>
    <button class="btn ghost" data-del-col="${c.id}">Delete</button></td></tr>`).join('')}</table>
  <h2>Materials</h2>
  <form class="stack" id="mat-form" style="max-width:560px">
    <label>Name<input name="name" required></label>
    <label>Collection<select name="collection_id"><option value="">None</option>${cols.map(c => `<option value="${c.id}">${esc(c.title)}</option>`).join('')}</select></label>
    <label>Category<select name="category_id">${cats.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></label>
    <label>Colour<input name="colour"></label><label>Pattern<input name="pattern"></label>
    <label>Pattern style<select name="pattern_type">${['ankara','lace','senator','adire','silk'].map(t => `<option>${t}</option>`).join('')}</select></label>
    <label>Price per unit (₦)<input name="price" type="number" min="1" required></label>
    <label>Unit<select name="unit"><option>yard</option><option>metre</option></select></label>
    <label>Minimum quantity<input name="min_quantity" type="number" step="0.5" value="2"></label>
    <label>Stock<input name="stock" type="number" step="0.5" value="50"></label>
    <label>Description<textarea name="description"></textarea></label>
    <button class="btn gold">Add material</button></form>
  <table><tr><th>Material</th><th>Price</th><th>Stock</th><th>Status</th><th>Media</th><th>Actions</th></tr>
  ${mats.map(m => `<tr><td>${esc(m.name)}</td><td>${naira(m.price)}/${esc(m.unit)}</td>
    <td><input type="number" step="0.5" value="${m.stock}" data-stock="${m.id}" style="width:80px" aria-label="Stock for ${esc(m.name)}"></td>
    <td>${esc(m.status)}</td>
    <td>${m.media ? (m.media.original_path === 'seed:pexels-stock' ? 'Stock photo' : 'Your media') : 'Pattern only'} <label class="btn ghost">${m.media ? 'Replace' : 'Upload GIF/video'}<input type="file" accept="image/gif,video/*" data-upload="${m.id}" hidden></label></td>
    <td><button class="btn ghost" data-save-stock="${m.id}">Save stock</button>
    <button class="btn ghost" data-archive="${m.id}">Archive</button></td></tr>`).join('')}</table>
  <h2>Orders</h2>
  ${orders.length ? orders.map(o => `<article class="vendor-card" style="margin-bottom:1rem">
    <strong>${esc(o.reference)}</strong> · ${esc(o.customer_name)} · ${esc(o.phone)} · ${esc(o.city || '')}, ${esc(o.state || '')}
    <div>${o.items.map(i => `${esc(i.name_snapshot)} × ${i.quantity} ${esc(i.unit)}`).join('<br>')}</div>
    <p>Your subtotal ${naira(o.subtotal)} · commission ${naira(o.commission)} · payment ${esc(o.payment_status)}</p>
    <label>Fulfilment <select data-fulfil="${o.id}">${['new','confirmed','dispatched','delivered','cancelled']
      .map(s => `<option ${o.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label></article>`).join('') : '<p>No orders yet.</p>'}`;
  $('#profile-form').onsubmit = async e => { e.preventDefault(); await api('/api/vendor/profile', { method: 'PUT', body: Object.fromEntries(new FormData(e.target)) }); toast('Profile saved'); };
  $('#col-form').onsubmit = async e => { e.preventDefault(); const b = Object.fromEntries(new FormData(e.target)); b.category_id = +b.category_id;
    await api('/api/vendor/collections', { method: 'POST', body: b }); toast('Collection created'); viewVendor(); };
  $('#mat-form').onsubmit = async e => { e.preventDefault(); const b = Object.fromEntries(new FormData(e.target));
    b.category_id = +b.category_id; b.collection_id = b.collection_id ? +b.collection_id : null;
    b.price = +b.price; b.min_quantity = +b.min_quantity; b.stock = +b.stock;
    await api('/api/vendor/materials', { method: 'POST', body: b }); toast('Material added'); viewVendor(); };
  app.querySelectorAll('[data-toggle-col]').forEach(b => b.onclick = async () => {
    await api('/api/vendor/collections/' + b.dataset.toggleCol, { method: 'PUT', body: { status: b.dataset.status === 'published' ? 'draft' : 'published' } }); viewVendor(); });
  app.querySelectorAll('[data-del-col]').forEach(b => b.onclick = async () => { await api('/api/vendor/collections/' + b.dataset.delCol, { method: 'DELETE' }); viewVendor(); });
  app.querySelectorAll('[data-save-stock]').forEach(b => b.onclick = async () => {
    const input = app.querySelector(`[data-stock="${b.dataset.saveStock}"]`);
    await api('/api/vendor/materials/' + b.dataset.saveStock, { method: 'PUT', body: { stock: +input.value } }); toast('Stock updated'); });
  app.querySelectorAll('[data-archive]').forEach(b => b.onclick = async () => { await api('/api/vendor/materials/' + b.dataset.archive, { method: 'DELETE' }); viewVendor(); });
  app.querySelectorAll('[data-fulfil]').forEach(sel => sel.onchange = async () => {
    await api('/api/vendor/vendor-orders/' + sel.dataset.fulfil, { method: 'PATCH', body: { status: sel.value } }); toast('Order updated'); });
  app.querySelectorAll('[data-upload]').forEach(inp => inp.onchange = async () => {
    const file = inp.files[0]; if (!file) return;
    toast('Uploading and processing media…');
    const buf = await file.arrayBuffer();
    let binary = ''; const bytes = new Uint8Array(buf);
    for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
    try {
      const asset = await api(`/api/vendor/materials/${inp.dataset.upload}/media`, { method: 'POST', body: { data_base64: btoa(binary) } });
      toast('Media ready: ' + asset.status); viewVendor();
    } catch (err) { toast(err.message); }
  });
}
// ---------- admin dashboard ----------
async function viewAdmin() {
  if (!me || me.role !== 'admin') { app.innerHTML = '<p class="error">Admin sign-in required.</p>'; return; }
  const [vendors, campaigns, settings, orders, audit, stats, cats] = await Promise.all([
    api('/api/admin/vendors'), api('/api/admin/campaigns'), api('/api/admin/settings'),
    api('/api/admin/orders'), api('/api/admin/audit'), api('/api/admin/analytics'), api('/api/categories')]);
  app.innerHTML = `<h2>Marketplace admin</h2>
  <section class="stats">${[['Vendors', stats.vendors], ['Active materials', stats.materials], ['Orders', stats.orders],
    ['Revenue', naira(stats.revenue)], ['Commission', naira(stats.commission)]]
    .map(([l, v]) => `<div class="stat"><b>${v}</b>${l}</div>`).join('')}</section>
  <h2>Vendors</h2><table><tr><th>Shop</th><th>Speciality</th><th>Status</th><th>Featured</th><th>Action</th></tr>
  ${vendors.map(v => `<tr><td>${esc(v.shop_name)}<br><span class="meta">${esc(v.email || '')}</span></td><td>${esc(v.speciality || '')}</td>
    <td>${esc(v.status)}</td><td>${v.featured ? 'Yes' : 'No'}</td>
    <td><select data-vendor-status="${v.id}">${['pending','approved','suspended'].map(s => `<option ${v.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
    <label><input type="checkbox" data-vendor-featured="${v.id}" ${v.featured ? 'checked' : ''}> featured</label>
    <button class="btn ghost" data-vendor-save="${v.id}">Save</button></td></tr>`).join('')}</table>
  <h2>Categories</h2><p>${cats.map(c => `<span class="chip">${esc(c.name)} <button data-del-cat="${c.id}" aria-label="Delete ${esc(c.name)}">✕</button></span>`).join(' ')}</p>
  <form class="stack" id="cat-form" style="max-width:420px"><label>New category<input name="name" required></label><button class="btn">Add category</button></form>
  <h2>Campaigns & sponsored tiles</h2>
  <form class="stack" id="camp-form" style="max-width:560px">
    <label>Title<input name="title" required></label><label>Body<textarea name="body"></textarea></label>
    <label>Type<select name="tile_type">${['promo','sponsored','editorial','seasonal','inspiration','featured_vendor'].map(t => `<option>${t}</option>`).join('')}</select></label>
    <label>Priority<input name="priority" type="number" value="10"></label>
    <label>Starts<input name="starts_at" type="datetime-local"></label>
    <label>Ends<input name="ends_at" type="datetime-local"></label>
    <label><input type="checkbox" name="sponsored"> Sponsored placement</label>
    <button class="btn gold">Create campaign</button></form>
  <table><tr><th>Title</th><th>Type</th><th>Sponsored</th><th>Priority</th><th>Clicks</th><th>Status</th><th></th></tr>
  ${campaigns.map(c => `<tr><td>${esc(c.title)}</td><td>${esc(c.tile_type)}</td><td>${c.sponsored ? 'Yes' : 'No'}</td>
    <td>${c.priority}</td><td>${c.clicks}</td><td>${esc(c.status)}</td>
    <td><button class="btn ghost" data-del-camp="${c.id}">Delete</button></td></tr>`).join('')}</table>
  <h2>Platform settings</h2>
  <form class="stack" id="settings-form" style="max-width:560px">
    <label>Commission %<input name="commission_percent" type="number" step="0.5" value="${esc(settings.commission_percent)}"></label>
    <label>Delivery fee (₦)<input name="delivery_fee" type="number" value="${esc(settings.delivery_fee)}"></label>
    <label>Bank details<input name="bank_details" value="${esc(settings.bank_details || '')}"></label>
    <label><input type="checkbox" name="payment_bank_transfer" ${settings.payment_bank_transfer === '1' ? 'checked' : ''}> Bank transfer enabled</label>
    <label><input type="checkbox" name="payment_cod" ${settings.payment_cod === '1' ? 'checked' : ''}> Cash on delivery enabled</label>
    <label><input type="checkbox" name="payment_paystack" ${settings.payment_paystack === '1' ? 'checked' : ''}> Paystack enabled (needs env keys)</label>
    <button class="btn gold">Save settings</button></form>
  <h2>Orders</h2>
  ${orders.map(o => `<article class="vendor-card" style="margin-bottom:1rem"><strong>${esc(o.reference)}</strong>
    ${esc(o.customer_name)} · ${naira(o.total)} · ${esc(o.payment_method)} / ${esc(o.payment_status)} / ${esc(o.status)}
    <div>${o.items.map(i => esc(i.name_snapshot) + ' × ' + i.quantity).join('<br>')}</div>
    <label>Status <select data-order-status="${o.id}">${['pending_payment','confirmed','dispatched','delivered','cancelled']
      .map(s => `<option ${o.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
    <label>Payment <select data-order-pay="${o.id}">${['unpaid','paid','refunded']
      .map(s => `<option ${o.payment_status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
    <button class="btn ghost" data-order-save="${o.id}">Save</button></article>`).join('') || '<p>No orders yet.</p>'}
  <h2>Audit log</h2><table><tr><th>When</th><th>Action</th><th>Detail</th></tr>
  ${audit.map(a => `<tr><td>${esc(a.created_at)}</td><td>${esc(a.action)}</td><td>${esc(a.detail || '')}</td></tr>`).join('')}</table>`;
  app.querySelectorAll('[data-vendor-save]').forEach(b => b.onclick = async () => {
    const id = b.dataset.vendorSave;
    await api('/api/admin/vendors/' + id, { method: 'PATCH', body: {
      status: app.querySelector(`[data-vendor-status="${id}"]`).value,
      featured: app.querySelector(`[data-vendor-featured="${id}"]`).checked } });
    toast('Vendor updated'); viewAdmin(); });
  $('#cat-form').onsubmit = async e => { e.preventDefault(); await api('/api/admin/categories', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }); viewAdmin(); };
  app.querySelectorAll('[data-del-cat]').forEach(b => b.onclick = async () => { await api('/api/admin/categories/' + b.dataset.delCat, { method: 'DELETE' }); viewAdmin(); });
  $('#camp-form').onsubmit = async e => { e.preventDefault(); const b = Object.fromEntries(new FormData(e.target));
    b.priority = +b.priority; b.sponsored = !!b.sponsored;
    await api('/api/admin/campaigns', { method: 'POST', body: b }); toast('Campaign created'); viewAdmin(); };
  app.querySelectorAll('[data-del-camp]').forEach(b => b.onclick = async () => { await api('/api/admin/campaigns/' + b.dataset.delCamp, { method: 'DELETE' }); viewAdmin(); });
  $('#settings-form').onsubmit = async e => { e.preventDefault(); const fd = new FormData(e.target);
    await api('/api/admin/settings', { method: 'PUT', body: {
      commission_percent: fd.get('commission_percent'), delivery_fee: fd.get('delivery_fee'), bank_details: fd.get('bank_details'),
      payment_bank_transfer: fd.get('payment_bank_transfer') ? '1' : '0',
      payment_cod: fd.get('payment_cod') ? '1' : '0',
      payment_paystack: fd.get('payment_paystack') ? '1' : '0' } });
    homeCache = null; toast('Settings saved'); };
  app.querySelectorAll('[data-order-save]').forEach(b => b.onclick = async () => {
    const id = b.dataset.orderSave;
    await api('/api/admin/orders/' + id, { method: 'PATCH', body: {
      status: app.querySelector(`[data-order-status="${id}"]`).value,
      payment_status: app.querySelector(`[data-order-pay="${id}"]`).value } });
    toast('Order updated'); });
}
// ---------- router ----------
async function route() {
  [...activeTiles].forEach(t => t.classList.remove('hovered'));
  activeTiles.clear();
  refreshAnimations();
  const hash = location.hash || '#/';
  try {
    if (hash === '#/' || hash === '#') await viewHome();
    else if (hash.startsWith('#collection/')) await viewCollection(decodeURIComponent(hash.slice(12)));
    else if (hash.startsWith('#search')) await viewSearch(new URLSearchParams(hash.split('?')[1] || ''));
    else if (hash === '#checkout') await viewCheckout();
    else if (hash.startsWith('#material/')) await viewMaterial(decodeURIComponent(hash.slice(10)));
    else if (hash.startsWith('#shop/')) await viewShop(decodeURIComponent(hash.slice(6)));
    else if (hash.startsWith('#order/')) await viewOrder(decodeURIComponent(hash.slice(7)));
    else if (hash === '#account') await viewAccount();
    else if (hash === '#vendor') await viewVendor();
    else if (hash === '#admin') await viewAdmin();
    else await viewHome();
  } catch (e) { app.innerHTML = `<p class="error">${esc(e.message)}</p>`; }
  window.scrollTo(0, 0);
}
$('#search-form').onsubmit = e => {
  e.preventDefault();
  location.hash = '#search?q=' + encodeURIComponent($('#search-input').value.trim());
};
window.addEventListener('hashchange', route);
if ('serviceWorker' in navigator && mode !== 'saver') navigator.serviceWorker.register('/sw.js').catch(()=>{});
loadMe().then(route);
updateCartBadge();
