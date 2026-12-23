'use strict';
// Vercel serverless entry: one warm app instance per function container.
// SQLite lives in /tmp (ephemeral) — suitable for a live demo; use a
// persistent host/disk or Postgres for production order history.
process.env.UPLOAD_DIR = process.env.UPLOAD_DIR || '/tmp/uploads';
const { createApp } = require('../src/app');
const app = createApp(process.env.DB_PATH || '/tmp/marketplace.db');
module.exports = (req, res) => app.handle(req, res);
