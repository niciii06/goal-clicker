// Bytes of each generated chunk attributed to its source files via the source map (raw minified bytes per source).
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const { SourceMapConsumer } = require(process.argv[2] + '/node_modules/source-map-js');
const file = process.argv[3];
const code = fs.readFileSync(file, 'utf8'); const map = JSON.parse(fs.readFileSync(file + '.map', 'utf8'));
const c = new SourceMapConsumer(map); const lines = code.split('\n'); const per = new Map();
let last = null;
c.eachMapping((m) => { if (last) { const len = last.gl === m.generatedLine ? m.generatedColumn - last.gc : (lines[last.gl - 1].length - last.gc); per.set(last.src, (per.get(last.src) || 0) + Math.max(0, len)); } last = { gl: m.generatedLine, gc: m.generatedColumn, src: m.source || '(none)' }; });
const rows = [...per].sort((a, b) => b[1] - a[1]);
const total = code.length;
console.log(path.basename(file), (total / 1024).toFixed(0), 'KiB raw,', (zlib.gzipSync(code).length / 1024).toFixed(0), 'KiB gz');
const group = (s) => s.replace(/^.*node_modules\//, 'nm:').replace(/^.*\/app\//, 'app/');
for (const [s, n] of rows.slice(0, 28)) console.log('  ', (n / 1024).toFixed(1).padStart(7), 'KiB', group(s));
