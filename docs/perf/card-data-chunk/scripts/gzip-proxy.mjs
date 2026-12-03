// Local gzip in front of `vinext start` (which serves uncompressed), like the live host sends gzip.
import http from 'node:http';
import zlib from 'node:zlib';
const [listen, target] = process.argv.slice(2).map(Number);
http.createServer((req, res) => {
  const up = http.request({ host: '127.0.0.1', port: target, path: req.url, method: req.method, headers: { ...req.headers, 'accept-encoding': 'identity', host: `127.0.0.1:${target}` } }, (r) => {
    const type = String(r.headers['content-type'] || '');
    const compress = /gzip/.test(String(req.headers['accept-encoding'] || '')) && /javascript|json|html|css|text|svg/.test(type) && !r.headers['content-encoding'];
    const headers = { ...r.headers };
    if (compress) { delete headers['content-length']; headers['content-encoding'] = 'gzip'; headers.vary = 'accept-encoding'; }
    res.writeHead(r.statusCode || 500, headers);
    if (compress) r.pipe(zlib.createGzip({ level: 6 })).pipe(res); else r.pipe(res);
  });
  up.on('error', () => { res.writeHead(502); res.end(); });
  req.pipe(up);
}).listen(listen, '127.0.0.1');
