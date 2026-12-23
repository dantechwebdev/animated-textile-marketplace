'use strict';
const { createApp } = require('./src/app');
const port = process.env.PORT || 3000;
createApp().listen(port, () => console.log(`Animated Textile Marketplace listening on http://localhost:${port}`));
