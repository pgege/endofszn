#!/usr/bin/env node
// Lets dev's E2B sandboxes reach two things on this laptop and nothing else, through a Cloudflare quick tunnel:
//   /shop-api           local commerce's Shop API (a design's production check pre-renders with the store's data)
//   /_studio/sandbox/   the local studio's route for the `studio` program inside sandboxes (short-lived tokens)
// The Admin API, the dashboard and every other path answer 404.
//   node shop-api-proxy.mjs <listen port> <commerce url> [studio url]
import http from 'node:http';

const port = Number(process.argv[2] ?? 13101);
const commerce = new URL(process.argv[3] ?? 'http://localhost:3101');
const studio = new URL(process.argv[4] ?? 'http://localhost:3105');
const routes = [
  { path: /^\/shop-api(\/|\?|$)/, upstream: commerce, methods: ['GET', 'POST', 'OPTIONS'] },
  { path: /^\/_studio\/sandbox\//, upstream: studio, methods: ['POST'] },
];

http
  .createServer((req, res) => {
    const url = req.url ?? '/';
    const route = routes.find(entry => entry.path.test(url));
    const upstream = route?.upstream;
    if (!route || !route.methods.includes(req.method ?? '')) {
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
      res.end(`${upstream.origin} didn't answer: ${error.message}\n`);
    });
    req.pipe(forward);
  })
  .listen(port, '127.0.0.1', () => console.log(`Sandbox proxy on 127.0.0.1:${port}: /shop-api -> ${commerce.origin}, /_studio/sandbox/ -> ${studio.origin}`));
