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
const MAX_ANIM = () => reducedMotion ? 0 : mode === 'saver' ? 2 : mode === 'balanced' ? 5 : 10;
const visibleTiles = new Set();
// Tiles under the mouse (or keyboard-focused) animate immediately and keep
// animating for as long as the pointer stays on them — including while the
// page scrolls beneath a stationary mouse — ahead of scroll-triggered tiles
// and regardless of the simultaneous-animation cap. Reduced-motion still wins.
const hoveredTiles = new Set();
const io = new IntersectionObserver(entries => {
  for (const e of entries) {
    if (e.isIntersecting) visibleTiles.add(e.target); else visibleTiles.delete(e.target);
  }
  refreshAnimations();
}, { rootMargin: mode === 'saver' ? '0px' : '200px', threshold: 0.35 });
function setHovered(tile, on) {
  if (!tile) return;
  if (on) hoveredTiles.add(tile); else hoveredTiles.delete(tile);
  tile.classList.toggle('hovered', on);
  refreshAnimations();
}
document.addEventListener('pointerover', e => {
  if (e.pointerType === 'touch') return;
  const tile = e.target.closest && e.target.closest('.tile');
  if (tile && !hoveredTiles.has(tile)) setHovered(tile, true);
});
document.addEventListener('pointerout', e => {
  if (e.pointerType === 'touch') return;
  const tile = e.target.closest && e.target.closest('.tile');
  if (tile && !(e.relatedTarget && tile.contains(e.relatedTarget))) setHovered(tile, false);
});
document.addEventListener('focusin', e => { const t = e.target.closest && e.target.closest('.tile'); if (t) setHovered(t, true); });
document.addEventListener('focusout', e => {
  const t = e.target.closest && e.target.closest('.tile');
  if (t && !(e.relatedTarget && t.contains(e.relatedTarget)) && !t.matches(':hover')) setHovered(t, false);
});
document.addEventListener('mouseleave', () => { hoveredTiles.forEach(t => t.classList.remove('hovered')); hoveredTiles.clear(); refreshAnimations(); });
function refreshAnimations() {
  let playing = 0;
  const els = [...document.querySelectorAll('.fabric-pattern, .fabric-photo, .tile video')];
  // Hovered/focused tiles first so they always win a slot.
  els.sort((a, b) => {
    const ha = hoveredTiles.has(a.closest('.tile')) ? 0 : 1;
    const hb = hoveredTiles.has(b.closest('.tile')) ? 0 : 1;
    return ha - hb;
  });
  els.forEach(el => {
    const tile = el.closest('.tile, #drawer');
    const hovered = tile && hoveredTiles.has(tile);
    const should = tile && !reducedMotion && (hovered || (visibleTiles.has(tile) && playing < MAX_ANIM()));
    if (el.tagName === 'VIDEO') {
      if (should) { if (!el.src && el.dataset.src) el.src = el.dataset.src; el.play().catch(()=>{}); playing++; }
      else el.pause();
    } else {
      el.classList.toggle('animating', !!should);
      if (should) playing++;
    }
  });
}
function observeTiles(root = document) {
  root.querySelectorAll('.tile, #drawer').forEach(t => io.observe(t));
}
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
  ? `<img class="${cls}" src="${esc(sized(m.media.preview_path, w))}" alt="${esc(m.name)} — ${esc(m.colour)} ${esc(m.pattern)} fabric" loading="lazy" decoding="async" onerror="this.remove()">` : '';
function fabricTile(m, i = 0) {
  const ratio = RATIOS[i % RATIOS.length];
  const inner = videoSrc(m)
    ? `<video muted loop playsinline preload="none" data-src="${esc(videoSrc(m))}" poster="${esc(m.media.preview_path || '')}" aria-label="${esc(m.name)} animated preview"></video>`
    : `<div class="fabric-pattern" style="${patternStyle(m)}" role="img" aria-label="${esc(m.name)} ${esc(m.colour)} ${esc(m.pattern)} fabric"></div>${photoImg(m, 480)}`;
  return `<article class="tile" data-material="${m.id}" tabindex="0" role="button" aria-label="Inspect ${esc(m.name)}">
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
function updateCartBadge() {
  const n = cart.length, b = $('#cart-count');
  b.hidden = !n; b.textContent = n;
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
  <section class="hero" ${d.hero_image ? `style="background-image:linear-gradient(100deg,rgba(23,21,18,.92) 30%,rgba(23,21,18,.45)),url('${esc(sized(d.hero_image, 1200))}');background-size:cover;background-position:center"` : ''}><p class="eyebrow">The animated textile marketplace</p>
    <h1>Fabric, in motion. Collections, alive.</h1>
    <p>Browse curated collections from specialist Nigerian vendors — Ankara, lace, senator, adire and silk — as a living editorial showroom, light on your data.</p>
    <div class="chips">${cats.map(c => `<button class="chip" data-cat="${esc(c.name)}">${esc(c.name)}</button>`).join('')}</div>
  </section>
  <h2>Collections to explore</h2><p class="sub">Trending, new and sponsored collections from our vendors.</p>
  <section class="collections">${d.collections.map(c => `
    <a class="collection-card" href="#collection/${esc(c.slug)}">
      <div class="cover"><div class="fabric-pattern" style="${patternStyle({ palette: ['#211d18','#c49a3f','#b5502a'], pattern_type: 'ankara' })}"></div>${c.cover_photo ? `<img class="fabric-photo" src="${esc(sized(c.cover_photo, 480))}" alt="${esc(c.title)} fabrics" loading="lazy" decoding="async" onerror="this.remove()">` : ''}</div>
      <div class="body">${c.sponsored ? '<span class="tag sponsored">Sponsored</span>' : c.featured ? '<span class="tag">Featured</span>' : ''}
      <h3>${esc(c.title)}</h3><div class="meta">by ${esc(c.vendor_name)} · ${c.material_count} materials · ${esc(c.season || '')}</div>
      <p>${esc(c.description || '')}</p></div></a>`).join('')}</section>
  <h2>Featured vendors</h2><p class="sub">Specialists, not generalists.</p>
  <section class="vendors">${d.vendors.map(v => `<article class="vendor-card">
    ${v.featured ? '<span class="tag">Featured</span>' : ''}<h3>${esc(v.shop_name)}</h3>
    <div class="meta">${esc(v.speciality || '')} · ${esc(v.location || '')}</div><p>${esc(v.description || '')}</p></article>`).join('')}</section>
  <h2>Trending materials</h2><p class="sub">Animations play only while a tile is on screen. Data Saver is on by default.</p>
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
    <p class="sub">by <strong>${esc(c.vendor_name)}</strong> · ${c.material_count} materials</p>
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
    t.addEventListener('click', e => { if (!e.target.closest('.fav')) openMaterial(+t.dataset.material); });
    t.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openMaterial(+t.dataset.material); } });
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
// ---------- material drawer ----------
let drawerMaterial = null, lastFocus = null;
async function openMaterial(id) {
  const m = await api('/api/materials/' + id);
  drawerMaterial = m; lastFocus = document.activeElement;
  const media = videoSrc(m)
    ? `<video muted loop playsinline autoplay data-src="${esc(videoSrc(m))}" src="${esc(videoSrc(m))}" poster="${esc(m.media.preview_path || '')}"></video>`
    : `<div class="fabric-pattern animating" style="${patternStyle(m)}" role="img" aria-label="${esc(m.name)} fabric pattern"></div>${photoImg(m, 900, 'fabric-photo animating')}`;
  $('#drawer-content').innerHTML = `
    <div class="fabric">${media}</div>
    <h2>${esc(m.name)}</h2>
    <p class="meta">${esc(m.category_name || '')} · ${esc(m.colour)} · ${esc(m.pattern)} · by ${esc(m.vendor_name)}</p>
    <p>${esc(m.description || '')}</p>
    <p class="price" style="font-size:1.3rem">${naira(m.price)} <small>per ${esc(m.unit)}</small></p>
    <p class="meta">Minimum ${m.min_quantity} ${esc(m.unit)} · ${m.stock} ${esc(m.unit)} in stock</p>
    <div class="qty"><button id="qty-minus" aria-label="Decrease quantity">−</button>
      <input id="qty" type="number" step="0.5" min="${m.min_quantity}" max="${m.stock}" value="${m.min_quantity}" aria-label="Quantity in ${esc(m.unit)}">
      <button id="qty-plus" aria-label="Increase quantity">+</button><span>${esc(m.unit)}</span></div>
    <p>Total: <strong id="line-total"></strong></p>
    <button class="btn gold" id="add-cart" ${m.stock < m.min_quantity ? 'disabled' : ''}>Add to bag</button>`;
  const qty = $('#qty'), total = $('#line-total');
  const update = () => total.textContent = naira(Math.round(m.price * (+qty.value || 0)));
  qty.oninput = update; update();
  $('#qty-minus').onclick = () => { qty.value = Math.max(m.min_quantity, (+qty.value || 0) - 0.5); update(); };
  $('#qty-plus').onclick = () => { qty.value = Math.min(m.stock, (+qty.value || 0) + 0.5); update(); };
  $('#add-cart').onclick = () => {
    const q = +qty.value;
    if (q < m.min_quantity || q > m.stock) return toast(`Choose between ${m.min_quantity} and ${m.stock} ${m.unit}`);
    const existing = cart.find(i => i.material_id === m.id);
    if (existing) existing.quantity = q; else cart.push({ material_id: m.id, quantity: q });
    saveCart();
    api('/api/events', { method: 'POST', body: { type: 'add_to_cart', material_id: m.id, vendor_id: m.vendor_id } }).catch(()=>{});
    toast(m.name + ' added to your bag'); closeDrawer(); openCart();
  };
  $('#drawer').hidden = false; $('#drawer-backdrop').hidden = false;
  observeTiles(document); $('#drawer-close').focus();
}
function closeDrawer() { $('#drawer').hidden = true; $('#drawer-backdrop').hidden = true; if (lastFocus) lastFocus.focus(); }
$('#drawer-close').onclick = closeDrawer;
$('#drawer-backdrop').onclick = () => { closeDrawer(); closeCart(); };
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeDrawer(); closeCart(); closeModal(); } });

// ---------- cart + checkout ----------
async function openCart() {
  $('#cart-panel').hidden = false; $('#drawer-backdrop').hidden = false;
  const box = $('#cart-content');
  if (!cart.length) { box.innerHTML = '<h2>Your bag</h2><p>Your bag is empty. Explore a collection to add fabrics.</p>'; return; }
  const v = await api('/api/cart/validate', { method: 'POST', body: { items: cart } }).catch(e => ({ error: e.message }));
  if (v.error) { box.innerHTML = `<h2>Your bag</h2><p class="error">${esc(v.error)}</p>`; return; }
  const groups = {};
  v.items.forEach(i => (groups[i.vendor_name] = groups[i.vendor_name] || []).push(i));
  box.innerHTML = `<h2>Your bag</h2>
    ${v.errors.length ? `<p class="error">${v.errors.map(esc).join('<br>')}</p>` : ''}
    ${Object.entries(groups).map(([vendor, items]) => `<h3>${esc(vendor)}</h3>` + items.map(i => `
      <div class="cart-line"><div><strong>${esc(i.name)}</strong><br><span class="meta">${naira(i.price)} per ${esc(i.unit)}</span>
      <div class="qty"><button data-dec="${i.material_id}" aria-label="Decrease">−</button>
      <input data-qty="${i.material_id}" type="number" step="0.5" value="${i.quantity}" aria-label="Quantity">
      <button data-inc="${i.material_id}" aria-label="Increase">+</button>
      <button class="btn ghost" data-remove="${i.material_id}">Remove</button></div></div>
      <strong>${naira(Math.round(i.price * i.quantity))}</strong></div>`).join('')).join('')}
    <p>Subtotal: <strong>${naira(v.totals.subtotal)}</strong><br>Delivery: <strong>${naira(v.totals.delivery)}</strong><br>
    Total: <strong style="font-size:1.25rem">${naira(v.totals.total)}</strong></p>
    <button class="btn gold" id="go-checkout" ${v.valid ? '' : 'disabled'}>Checkout</button>`;
  const setQty = (id, q) => { const it = cart.find(i => i.material_id === id); if (it) it.quantity = Math.max(0.5, q); saveCart(); openCart(); };
  box.querySelectorAll('[data-dec]').forEach(b => b.onclick = () => { const it = cart.find(i => i.material_id == b.dataset.dec); setQty(it.material_id, it.quantity - 0.5); });
  box.querySelectorAll('[data-inc]').forEach(b => b.onclick = () => { const it = cart.find(i => i.material_id == b.dataset.inc); setQty(it.material_id, it.quantity + 0.5); });
  box.querySelectorAll('[data-qty]').forEach(inp => inp.onchange = () => setQty(+inp.dataset.qty, +inp.value));
  box.querySelectorAll('[data-remove]').forEach(b => b.onclick = () => { cart = cart.filter(i => i.material_id != b.dataset.remove); saveCart(); openCart(); });
  $('#go-checkout').onclick = () => { closeCart(); location.hash = '#checkout'; };
}
function closeCart() { $('#cart-panel').hidden = true; if ($('#drawer').hidden) $('#drawer-backdrop').hidden = true; }
$('#cart-btn').onclick = openCart;
$('#cart-close').onclick = closeCart;

async function viewCheckout() {
  if (!cart.length) { app.innerHTML = '<h2>Checkout</h2><p>Your bag is empty.</p>'; return; }
  const home = homeCache || (homeCache = await api('/api/home'));
  const s = home.settings;
  const v = await api('/api/cart/validate', { method: 'POST', body: { items: cart } });
  app.innerHTML = `<h2>Checkout</h2><p class="sub">One checkout, every vendor in your bag. Totals are recalculated on the server.</p>
  <form class="stack" id="checkout-form" style="max-width:560px">
    <label>Full name<input name="name" required value="${esc(me ? me.name : '')}"></label>
    <label>Phone<input name="phone" required type="tel" value="${esc(me ? me.phone || '' : '')}"></label>
    <label>Email<input name="email" type="email" value="${esc(me ? me.email : '')}"></label>
    <label>Delivery address<textarea name="address" required rows="2"></textarea></label>
    <label>State<input name="state" required></label>
    <label>City<input name="city" required></label>
    <label>Delivery instructions<textarea name="instructions" rows="2"></textarea></label>
    <fieldset><legend>Payment</legend>
      ${s.payment_bank_transfer ? '<label><input type="radio" name="payment_method" value="bank_transfer" checked> Bank transfer</label>' : ''}
      ${s.payment_cod ? '<label><input type="radio" name="payment_method" value="cod"> Cash on delivery</label>' : ''}
      ${s.payment_paystack ? '<label><input type="radio" name="payment_method" value="paystack"> Card (Paystack)</label>' : ''}
    </fieldset>
    <p>Subtotal ${naira(v.totals.subtotal)} · Delivery ${naira(v.totals.delivery)} · <strong>Total ${naira(v.totals.total)}</strong></p>
    <button class="btn gold" type="submit">Place order</button>
    <p class="error" id="checkout-error" hidden></p>
  </form>`;
  $('#checkout-form').onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const customer = Object.fromEntries(['name','phone','email','address','state','city','instructions'].map(k => [k, fd.get(k)]));
    try {
      const order = await api('/api/checkout', { method: 'POST', body: { items: cart, customer, payment_method: fd.get('payment_method') } });
      cart = []; saveCart();
      if (order.payment_method === 'paystack') {
        const init = await api('/api/payments/paystack/initialize', { method: 'POST', body: { reference: order.reference } });
        location.href = init.authorization_url; return;
      }
      app.innerHTML = `<h2>Order placed</h2><p>Reference <strong>${esc(order.reference)}</strong> · Total <strong>${naira(order.total)}</strong></p>
        ${order.bank_details ? `<p>Pay by bank transfer to:<br><strong>${esc(order.bank_details)}</strong><br>Use your reference as the narration. Your order is confirmed once payment is verified.</p>` : '<p>Pay on delivery. The vendor will confirm your order shortly.</p>'}
        <p><a class="btn" href="#account">View my orders</a></p>`;
    } catch (err) { const el = $('#checkout-error'); el.hidden = false; el.textContent = err.message; }
  };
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
  visibleTiles.clear();
  const hash = location.hash || '#/';
  try {
    if (hash === '#/' || hash === '#') await viewHome();
    else if (hash.startsWith('#collection/')) await viewCollection(decodeURIComponent(hash.slice(12)));
    else if (hash.startsWith('#search')) await viewSearch(new URLSearchParams(hash.split('?')[1] || ''));
    else if (hash === '#checkout') await viewCheckout();
    else if (hash === '#account') await viewAccount();
    else if (hash === '#vendor') await viewVendor();
    else if (hash === '#admin') await viewAdmin();
    else if (hash.startsWith('#material/')) { await viewHome(); const m = await api('/api/materials/' + encodeURIComponent(hash.slice(10))); openMaterial(m.id); }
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
