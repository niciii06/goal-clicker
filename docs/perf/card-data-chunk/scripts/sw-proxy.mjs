// Sites-like front like deploy-proxy.mjs (gzip, `/_next/static/` with `public, max-age=0, must-revalidate` and ETag,
// build switched by GET /__target?port=N), plus the network profile in the proxy itself: with an active service
// worker, CDP throttling on the page does not reach the worker's own requests, so latency and bandwidth are applied
// here, to every response, and the bytes sent are counted here.
//   GET /__throttle?on=1|0   150 ms before each response starts, 1.6 Mbit/s shared by all responses
//   GET /__stats             {bytes, requests, notModified, static} since the last /__stats, then reset
import http from 'node:http';
import zlib from 'node:zlib';
import { Transform } from 'node:stream';

const listen = Number(process.argv[2]); let target = Number(process.argv[3]);
const RATE = 1.6 * 1024 * 1024 / 8, LATENCY = 150, SLICE = 4096;
let throttle = false, stats = { bytes: 0, requests: 0, notModified: 0, static: 0, paths: {} };
// One shared budget: each slice waits until the link is free again.
let linkFreeAt = 0;
const take = (n) => { const now = Date.now(); linkFreeAt = Math.max(now, linkFreeAt) + (n / RATE) * 1000; return linkFreeAt - now; };
const shaper = (path) => new Transform({
  transform(chunk, _enc, done) {
    stats.bytes += chunk.length; stats.paths[path] = (stats.paths[path] || 0) + chunk.length;
    if (!throttle) { done(null, chunk); return; }
    const parts = []; for (let i = 0; i < chunk.length; i += SLICE) parts.push(chunk.subarray(i, i + SLICE));
    const next = () => { const part = parts.shift(); if (!part) { done(); return; } setTimeout(() => { this.push(part); next(); }, take(part.length)); };
    next();
  },
});

http.createServer((req, res) => {
  if (req.url.startsWith('/__throttle')) { throttle = new URL(req.url, 'http://x').searchParams.get('on') === '1'; linkFreeAt = 0; res.end(String(throttle)); return; }
  if (req.url.startsWith('/__stats')) { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(stats)); stats = { bytes: 0, requests: 0, notModified: 0, static: 0, paths: {} }; return; }
  if (req.url.startsWith('/__target')) { target = Number(new URL(req.url, 'http://x').searchParams.get('port')); res.end(String(target)); return; }
  stats.requests++; if (req.url.startsWith('/_next/static/')) stats.static++;
  const start = () => {
    const up = http.request({ host: '127.0.0.1', port: target, path: req.url, method: req.method, headers: { ...req.headers, 'accept-encoding': 'identity', host: `127.0.0.1:${target}` } }, (r) => {
      if (r.statusCode === 304) stats.notModified++;
      const type = String(r.headers['content-type'] || '');
      const compress = r.statusCode === 200 && /gzip/.test(String(req.headers['accept-encoding'] || '')) && /javascript|json|html|css|text|svg/.test(type) && !r.headers['content-encoding'];
      const headers = { ...r.headers };
      if (req.url.startsWith('/_next/static/')) headers['cache-control'] = 'public, max-age=0, must-revalidate';
      delete headers['content-length'];
      if (compress) { headers['content-encoding'] = 'gzip'; headers.vary = 'accept-encoding'; }
      res.writeHead(r.statusCode || 500, headers);
      (compress ? r.pipe(zlib.createGzip({ level: 6 })) : r).pipe(shaper(req.url.split('?')[0])).pipe(res);
    });
    up.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(up);
  };
  if (throttle) setTimeout(start, LATENCY); else start();
}).listen(listen, '127.0.0.1');
