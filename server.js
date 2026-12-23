'use strict';
// On Vercel (read-only FS) the database and uploads live in /tmp and the
// handler is exported; elsewhere this runs as a normal long-lived server.
if (process.env.VERCEL && !process.env.UPLOAD_DIR) process.env.UPLOAD_DIR = '/tmp/uploads';
const { createApp } = require('./src/app');
const app = createApp(process.env.DB_PATH || (process.env.VERCEL ? '/tmp/marketplace.db' : undefined));
if (process.env.VERCEL) {
  module.exports = (req, res) => app.handle(req, res);
} else {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`Animated Textile Marketplace listening on http://localhost:${port}`));
}
