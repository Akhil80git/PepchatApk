// Standalone ₹0 Gun.js P2P Relay Server (deploy free on Render / Railway / Koyeb)
// Usage: npm install express gun && node relay-server.js
const express = require('express');
const Gun = require('gun');

const app = express();
const port = process.env.PORT || 8765;

app.use(Gun.serve);
app.get('/', (_req, res) => res.send('PingMesh Gun.js P2P Relay is live.'));

const server = app.listen(port, () => {
  console.log(`PingMesh Gun.js relay listening on port ${port}`);
});

Gun({ web: server, file: 'radata' });
