'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const TEMPLATE = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const PORT = Number(process.env.PORT) || 8080;
const DEFAULT_HOST = 'placeholder-ymaqepejqa-de.a.run.app';
const DEFAULT_STEM = 'placeholder-ymaqepejqa-de';
const DEFAULT_TLD = '.a.run.app';

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[ch]);
}

function splitHost(host) {
  const suffix = '.cloud.run';
  if (host.endsWith(suffix) && host.length > suffix.length) {
    return { stem: host.slice(0, -suffix.length), tld: suffix };
  }
  const dot = host.indexOf('.');
  if (dot > 0 && dot < host.length - 1) {
    return { stem: host.slice(0, dot), tld: host.slice(dot) };
  }
  return { stem: host, tld: '' };
}

function renderPage(req) {
  const requestHost = String(req.headers.host || '').split(':')[0].toLowerCase();
  const host = /^[a-z0-9.-]+$/.test(requestHost) && requestHost.length < 254
    ? requestHost
    : DEFAULT_HOST;
  const { stem, tld } = splitHost(host);

  return TEMPLATE
    .replaceAll(DEFAULT_HOST, escapeHtml(host))
    .replace(
      `<span id="stem">${DEFAULT_STEM}</span><span class="tld" id="tld">${DEFAULT_TLD}</span>`,
      `<span id="stem">${escapeHtml(stem)}</span><span class="tld" id="tld">${escapeHtml(tld)}</span>`,
    );
}

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      Allow: 'GET, HEAD',
    });
    return res.end('Method Not Allowed\n');
  }

  let pathname;
  try {
    pathname = new URL(req.url, 'http://localhost').pathname;
  } catch {
    pathname = '';
  }

  if (pathname !== '/') {
    const body = Buffer.from('Not Found\n');
    res.writeHead(404, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
    });
    return res.end(body);
  }

  const page = Buffer.from(renderPage(req));
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': page.length,
    'Cache-Control': 'no-cache',
  });

  if (req.method === 'HEAD') {
    return res.end();
  }
  res.end(page);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Coming-soon placeholder listening on port ${PORT}`);
});

function shutdown() {
  server.close(() => process.exit(0));
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
