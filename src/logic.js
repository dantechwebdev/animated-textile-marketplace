'use strict';
// Pure business logic — unit tested.
// Money is calculated in integer kobo to avoid floating-point drift; prices
// are stored as whole naira, so a line total rounds to the nearest kobo and
// is returned in naira (whole, since price x half-unit steps stays integral
// for even prices and rounds deterministically otherwise).
function lineTotalKobo(pricePerUnit, quantity) {
  if (!(pricePerUnit >= 0) || !(quantity > 0)) throw new Error('invalid price or quantity');
  return Math.round(pricePerUnit * 100 * quantity);
}
function lineTotal(pricePerUnit, quantity) {
  return Math.round(lineTotalKobo(pricePerUnit, quantity) / 100);
}
// Units sold by length/area allow half-unit steps; discrete units are whole.
const FRACTIONAL_UNITS = ['yard', 'yards', 'metre', 'metres', 'meter', 'meters', 'm', 'm²', 'm2', 'sqm', 'square metre', 'square metres', 'square meter', 'square meters'];
function quantityStep(unit) {
  return FRACTIONAL_UNITS.includes(String(unit || '').trim().toLowerCase()) ? 0.5 : 1;
}
function availability(material) {
  if (!material || material.status !== 'active' || !(material.stock >= material.min_quantity)) return 'out_of_stock';
  if (material.stock <= Math.max(10, material.min_quantity * 2)) return 'limited_stock';
  return 'in_stock';
}
// Merge duplicate cart lines for the same material into one line.
function consolidateCart(items) {
  const byId = new Map();
  for (const it of items || []) {
    const id = +it.material_id;
    if (!Number.isInteger(id) || id <= 0) { byId.set('bad:' + it.material_id, { ...it }); continue; }
    if (byId.has(id)) byId.get(id).quantity = Math.round((byId.get(id).quantity + (+it.quantity || 0)) * 100) / 100;
    else byId.set(id, { ...it, material_id: id, quantity: +it.quantity });
  }
  return [...byId.values()];
}
function cartTotals(items, deliveryFee) {
  // items: [{pricePerUnit, quantity, vendorId}]
  const byVendor = {};
  let subtotal = 0;
  for (const it of items) {
    const lt = lineTotal(it.pricePerUnit, it.quantity);
    subtotal += lt;
    byVendor[it.vendorId] = (byVendor[it.vendorId] || 0) + lt;
  }
  const delivery = items.length ? deliveryFee : 0;
  return { subtotal, delivery, total: subtotal + delivery, byVendor };
}
function commission(amount, percent) {
  if (!(percent >= 0 && percent <= 100)) throw new Error('invalid commission percent');
  return Math.round(amount * percent / 100);
}
function validateQuantity(material, quantity) {
  const errors = [];
  if (!Number.isFinite(quantity) || quantity <= 0) errors.push('Quantity must be greater than zero');
  else {
    if (quantity < material.min_quantity) errors.push(`Minimum order is ${material.min_quantity} ${material.unit}`);
    if (quantity > material.stock) errors.push(`Only ${material.stock} ${material.unit} in stock`);
    const step = quantityStep(material.unit);
    if (Math.abs(quantity / step - Math.round(quantity / step)) > 1e-9)
      errors.push(step === 1 ? `Quantity must be a whole number of ${material.unit}` : 'Quantity must be in half-unit steps');
  }
  if (material.status !== 'active') errors.push('Material is not available');
  return errors;
}
// Masonry composition: interleave promo/editorial tiles with frequency rules.
// Rules: first promo after >=4 fabrics, at least 4 fabrics between promos,
// never two promos consecutively, promos <= 20% of tiles.
function composeGallery(materials, promos) {
  const tiles = [];
  const queue = [...promos].sort((a, b) => (b.priority || 0) - (a.priority || 0));
  let sincePromo = 0, promoCount = 0;
  const maxPromos = Math.max(0, Math.floor(materials.length / 4));
  materials.forEach((m, i) => {
    tiles.push({ type: 'fabric', material: m });
    sincePromo++;
    const remaining = materials.length - i - 1;
    if (queue.length && promoCount < maxPromos && sincePromo >= 4 && remaining >= 2) {
      tiles.push({ type: queue[0].tile_type || 'promo', campaign: queue.shift() });
      promoCount++; sincePromo = 0;
    }
  });
  return tiles;
}
function slugify(s) {
  return String(s).toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'item';
}
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
module.exports = { lineTotal, lineTotalKobo, cartTotals, commission, validateQuantity, quantityStep, availability, consolidateCart, composeGallery, slugify, esc };
