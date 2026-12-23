'use strict';
// Media pipeline: validate -> store original -> ffmpeg preview JPG + WebM + MP4
// (360-480px wide, 20-24fps, no audio, max ~4s loop). Status recorded in DB.
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const crypto = require('node:crypto');

const MAX_BYTES = 25 * 1024 * 1024;
const TYPES = { 'image/gif': '.gif', 'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov' };
function sniff(buf) {
  if (buf.subarray(0, 6).toString() === 'GIF89a' || buf.subarray(0, 6).toString() === 'GIF87a') return 'image/gif';
  if (buf.subarray(4, 8).toString() === 'ftyp') return 'video/mp4';
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'video/webm';
  return null;
}
function run(cmd, args) {
  return new Promise((resolve, reject) => execFile(cmd, args, { timeout: 120000 }, (e, stdout, stderr) =>
    e ? reject(new Error(String(stderr).slice(-400) || e.message)) : resolve(stdout)));
}
async function processUpload(db, { materialId, vendorId, buffer, uploadDir }) {
  if (!buffer || buffer.length === 0) throw Object.assign(new Error('Empty upload'), { status: 400 });
  if (buffer.length > MAX_BYTES) throw Object.assign(new Error('File too large (max 25MB)'), { status: 413 });
  const type = sniff(buffer);
  if (!type || !TYPES[type]) throw Object.assign(new Error('Only GIF, MP4, WebM or MOV animations are accepted'), { status: 415 });
  fs.mkdirSync(uploadDir, { recursive: true });
  const id = crypto.randomBytes(8).toString('hex');
  const original = path.join(uploadDir, `${id}-original${TYPES[type]}`);
  fs.writeFileSync(original, buffer);
  const rel = p => '/uploads/' + path.basename(p);
  const assetId = db.prepare('INSERT INTO media_assets(material_id,vendor_id,original_path,status) VALUES(?,?,?,?)')
    .run(materialId, vendorId, rel(original), 'processing').lastInsertRowid;
  const preview = path.join(uploadDir, `${id}-preview.jpg`);
  const webm = path.join(uploadDir, `${id}.webm`);
  const mp4 = path.join(uploadDir, `${id}.mp4`);
  const scale = "scale='min(480,iw)':-2:flags=lanczos,fps=22";
  try {
    await run('ffmpeg', ['-y', '-i', original, '-vf', scale, '-frames:v', '1', '-q:v', '5', preview]);
    await run('ffmpeg', ['-y', '-t', '4', '-i', original, '-vf', scale + ',format=yuv420p', '-an', '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '38', '-deadline', 'good', '-cpu-used', '4', webm]);
    await run('ffmpeg', ['-y', '-t', '4', '-i', original, '-vf', scale + ',format=yuv420p', '-an', '-c:v', 'libx264', '-crf', '28', '-preset', 'medium', '-movflags', '+faststart', mp4]);
    let width = null, height = null;
    try {
      const probe = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', mp4]);
      [width, height] = probe.trim().split(',').map(Number);
    } catch {}
    db.prepare('UPDATE media_assets SET preview_path=?,webm_path=?,mp4_path=?,width=?,height=?,status=? WHERE id=?')
      .run(rel(preview), rel(webm), rel(mp4), width, height, 'ready', assetId);
  } catch (e) {
    db.prepare('UPDATE media_assets SET status=?,error=? WHERE id=?').run('failed', e.message, assetId);
    throw Object.assign(new Error('Media processing failed: ' + e.message), { status: 422 });
  }
  return db.prepare('SELECT * FROM media_assets WHERE id=?').get(assetId);
}
module.exports = { processUpload, sniff, MAX_BYTES };
