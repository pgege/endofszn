#!/usr/bin/env node
// Lets dev's E2B sandboxes reach this laptop's Shop API (a design's production check pre-renders with the store's
// data) and nothing else: a Cloudflare quick tunnel points here, and only /shop-api is forwarded to local commerce.
// The Admin API, the dashboard and every other path answer 404.
//   node shop-api-proxy.mjs <listen port> <commerce url>
import http from 'node:http';

const port = Number(process.argv[2] ?? 13101);
const upstream = new URL(process.argv[3] ?? 'http://localhost:3101');

http
  .createServer((req, res) => {
    const url = req.url ?? '/';
    if (!/^\/shop-api(\/|\?|$)/.test(url) || !['GET', 'POST', 'OPTIONS'].includes(req.method ?? '')) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('not found\n');
      return;
    }
    const headers = { ...req.headers, host: upstream.host };
    delete headers.cookie;
    const forward = http.request({ hostname: upstream.hostname, port: upstream.port, path: url, method: req.method, headers }, answer => {
      const out = { ...answer.headers };
      delete out['set-cookie'];
      res.writeHead(answer.statusCode ?? 502, out);
      answer.pipe(res);
    });
    forward.on('error', error => {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' });
      res.end(`commerce didn't answer: ${error.message}\n`);
    });
    req.pipe(forward);
  })
  .listen(port, '127.0.0.1', () => console.log(`Shop API proxy on 127.0.0.1:${port} -> ${upstream.origin}/shop-api`));
