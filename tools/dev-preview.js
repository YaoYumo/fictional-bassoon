// Dev preview reachable from outside the machine (a LAN, a cloud sandbox).
// tools/server.js (upstream, untouched) only listens on 127.0.0.1; this starts
// it on a private port and forwards a 0.0.0.0 listener to it, request for
// request (range requests and status codes pass through as they are).
//
//   node tools/dev-preview.js            # http://0.0.0.0:8000
//   PORT=8080 node tools/dev-preview.js
import http from 'node:http';
import { startServer } from './server.js';

const port = Number(process.env.PORT || 8000);
const { port: inner } = await startServer(0, { infinitePulse: true, cacheAssets: true });   // assets cached: the preview runs over a remote link

http.createServer((req, res) => {
  const up = http.request({ host: '127.0.0.1', port: inner, method: req.method, path: req.url, headers: { ...req.headers, host: `127.0.0.1:${inner}` } }, (r) => {
    res.writeHead(r.statusCode, r.headers);
    r.pipe(res);
  });
  up.on('error', (e) => { res.writeHead(502); res.end(String(e)); });
  req.pipe(up);
}).listen(port, '0.0.0.0', () => console.log(`深空 dev preview → http://0.0.0.0:${port}  ·  潮痕 Vesper viewer → /vesper.html  (static server on 127.0.0.1:${inner})`));
