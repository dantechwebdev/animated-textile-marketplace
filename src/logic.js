'use strict';
// Pure business logic — unit tested.
function lineTotal(pricePerUnit, quantity) {
  if (!(pricePerUnit >= 0) || !(quantity > 0)) throw new Error('invalid price or quantity');
  return Math.round(pricePerUnit * quantity);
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
    // half-unit steps
    if (Math.abs(quantity * 2 - Math.round(quantity * 2)) > 1e-9) errors.push('Quantity must be in half-unit steps');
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
module.exports = { lineTotal, cartTotals, commission, validateQuantity, composeGallery, slugify, esc };
