// Sites-like front for the "returning after a deploy" runs: gzip like the live host, hashed files with
// `cache-control: public, max-age=0, must-revalidate` and ETag (the live headers), and the upstream build is
// switched per request through GET /__target?port=N, so the browser cache sees one origin across two releases.
import http from 'node:http';
import zlib from 'node:zlib';
const listen = Number(process.argv[2]); let target = Number(process.argv[3]);
http.createServer((req, res) => {
  if (req.url.startsWith('/__target')) { target = Number(new URL(req.url, 'http://x').searchParams.get('port')); res.end(String(target)); return; }
  const up = http.request({ host: '127.0.0.1', port: target, path: req.url, method: req.method, headers: { ...req.headers, 'accept-encoding': 'identity', host: `127.0.0.1:${target}` } }, (r) => {
    const type = String(r.headers['content-type'] || '');
    const compress = r.statusCode === 200 && /gzip/.test(String(req.headers['accept-encoding'] || '')) && /javascript|json|html|css|text|svg/.test(type) && !r.headers['content-encoding'];
    const headers = { ...r.headers };
    if (req.url.startsWith('/_next/static/')) headers['cache-control'] = 'public, max-age=0, must-revalidate';
    if (compress) { delete headers['content-length']; headers['content-encoding'] = 'gzip'; headers.vary = 'accept-encoding'; }
    res.writeHead(r.statusCode || 500, headers);
    if (compress) r.pipe(zlib.createGzip({ level: 6 })).pipe(res); else r.pipe(res);
  });
  up.on('error', () => { res.writeHead(502); res.end(); });
  req.pipe(up);
}).listen(listen, '127.0.0.1');
