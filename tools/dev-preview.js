// Dev preview reachable from outside the machine (a LAN, a cloud sandbox).
// tools/server.js (upstream, untouched) only listens on 127.0.0.1; this starts
// it on a private port and forwards a 0.0.0.0 listener to it, request for
// request (range requests and status codes pass through as they are).
//
//   node tools/dev-preview.js                 # the game,    http://0.0.0.0:8000
//   node tools/dev-preview.js --vesper        # 潮痕 alone,  http://0.0.0.0:8001  (/ is vesper.html)
//   PORT=8080 node tools/dev-preview.js
import http from 'node:http';
import { startServer } from './server.js';

const vesper = process.argv.includes('--vesper');
const port = Number(process.env.PORT || (vesper ? 8001 : 8000));
const { port: inner } = await startServer(0, { infinitePulse: true, cacheAssets: true });   // assets cached: the preview runs over a remote link
// the viewer's baked maps and textures are large and rarely change: let a remote browser keep them a while
const KEEP = /^\/(design\/vesper\/(viewer|source)\/|vendor\/)/;

http.createServer((req, res) => {
  let path = req.url;
  if (vesper && (path === '/' || path.startsWith('/?'))) path = '/vesper.html' + path.slice(1);
  const up = http.request({ host: '127.0.0.1', port: inner, method: req.method, path, headers: { ...req.headers, host: `127.0.0.1:${inner}` } }, (r) => {
    const headers = { ...r.headers };
    if (r.statusCode < 300 && KEEP.test(path)) headers['cache-control'] = 'public, max-age=600';
    res.writeHead(r.statusCode, headers);
    r.pipe(res);
  });
  up.on('error', (e) => { res.writeHead(502); res.end(String(e)); });
  req.pipe(up);
}).listen(port, '0.0.0.0', () => console.log(vesper
  ? `潮痕 Vesper preview → http://0.0.0.0:${port}/  (static server on 127.0.0.1:${inner})`
  : `深空 dev preview → http://0.0.0.0:${port}  ·  潮痕 Vesper viewer → /vesper.html  (static server on 127.0.0.1:${inner})`));
