/**
 * Servidor estatico para testar o manifest no Plugin Tester do Nuvio.
 * Uso: node scripts/serve.js  (ou PORT=8080 node scripts/serve.js)
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const root = path.resolve(__dirname, '..');
const port = Number(process.env.PORT) || 3000;
const types = {
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8'
};

http.createServer((req, res) => {
  const pathname = decodeURIComponent(String(req.url || '/').split('?')[0]);
  const relative = pathname === '/' ? 'manifest.json' : pathname.replace(/^\/+/, '');
  const file = path.resolve(root, relative);
  if (file.indexOf(root + path.sep) !== 0) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Access-Control-Allow-Origin': '*' }).end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': types[path.extname(file)] || 'application/octet-stream',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store'
    });
    res.end(data);
  });
}).listen(port, () => {
  console.log('Manifest disponivel em http://localhost:' + port + '/manifest.json');
  Object.keys(os.networkInterfaces()).forEach((name) => {
    (os.networkInterfaces()[name] || []).forEach((iface) => {
      if (iface.family === 'IPv4' && !iface.internal) {
        console.log('  http://' + iface.address + ':' + port + '/manifest.json');
      }
    });
  });
});
