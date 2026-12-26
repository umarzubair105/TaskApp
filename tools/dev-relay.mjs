// Local Nostr relay (ws://localhost:7777) + Blossom file server (http://localhost:7778).
// For development and testing only: everything is kept in memory.
//   npm run dev:relay
// Then in the app: Settings → Servers → relay ws://localhost:7777, file server http://localhost:7778
import { WebSocketServer } from 'ws';
import http from 'node:http';
import crypto from 'node:crypto';

const events = [];
const subs = new Map(); // socket -> Map(subscriptionId -> filters)
const match = (f, e) =>
  (!f.kinds || f.kinds.includes(e.kind)) && (!f.since || e.created_at >= f.since) &&
  (!f.authors || f.authors.includes(e.pubkey)) && (!f.ids || f.ids.includes(e.id)) &&
  (!f['#p'] || e.tags.some(t => t[0] === 'p' && f['#p'].includes(t[1])));

const wss = new WebSocketServer({ port: 7777 });
wss.on('connection', ws => {
  subs.set(ws, new Map());
  ws.on('message', raw => {
    const [type, ...rest] = JSON.parse(raw);
    if (type === 'EVENT') {
      const e = rest[0];
      if (!events.some(x => x.id === e.id)) {
        events.push(e);
        for (const [c, m] of subs) for (const [id, fs] of m) if (fs.some(f => match(f, e))) c.send(JSON.stringify(['EVENT', id, e]));
      }
      ws.send(JSON.stringify(['OK', e.id, true, '']));
    } else if (type === 'REQ') {
      const [id, ...fs] = rest;
      subs.get(ws).set(id, fs);
      for (const e of events) if (fs.some(f => match(f, e))) ws.send(JSON.stringify(['EVENT', id, e]));
      ws.send(JSON.stringify(['EOSE', id]));
    } else if (type === 'CLOSE') subs.get(ws).delete(rest[0]);
  });
  ws.on('close', () => subs.delete(ws));
});

const blobs = new Map();
http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,PUT,DELETE,OPTIONS');
  if (req.method === 'OPTIONS') return res.end();
  if (req.method === 'PUT' && req.url === '/upload') {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const buf = Buffer.concat(chunks);
      const sha = crypto.createHash('sha256').update(buf).digest('hex');
      blobs.set(sha, buf);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ url: `http://localhost:7778/${sha}`, sha256: sha, size: buf.length }));
    });
    return;
  }
  const sha = req.url.slice(1);
  if (req.method === 'GET' && blobs.has(sha)) return res.end(blobs.get(sha));
  if (req.method === 'DELETE') { blobs.delete(sha); return res.end(); }
  res.statusCode = 404;
  res.end();
}).listen(7778);

console.log('Dev relay on ws://localhost:7777, file server on http://localhost:7778');
