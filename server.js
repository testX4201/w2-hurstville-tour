'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PUBLIC_DIR = path.resolve(__dirname, 'public');
const PORT = Number(process.env.PORT) || 8080;

const MIME_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.map', 'application/json; charset=utf-8'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.xml', 'application/xml; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.avif', 'image/avif'],
  ['.ico', 'image/x-icon'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
  ['.wasm', 'application/wasm'],
  ['.gz', 'application/gzip'],
  ['.bin', 'application/octet-stream'],
  ['.mp4', 'video/mp4'],
  ['.webm', 'video/webm'],
  ['.mp3', 'audio/mpeg'],
  ['.ogg', 'audio/ogg'],
  ['.webmanifest', 'application/manifest+json'],
]);

function contentType(filePath) {
  const name = filePath.toLowerCase();
  const ext = name.endsWith('.bin.gz') ? '.gz' : path.extname(name);
  return MIME_TYPES.get(ext) || 'application/octet-stream';
}

function cacheControl(pathname, searchParams) {
  if (pathname.startsWith('/assets/') && searchParams.has('v')) {
    return 'private, max-age=31536000, immutable';
  }
  return 'no-cache';
}

function sendStatus(res, status, message, extraHeaders = {}) {
  const body = Buffer.from(message + '\n');
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}

function handleRequest(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return sendStatus(res, 405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
  }

  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch {
    return sendStatus(res, 400, 'Bad Request');
  }

  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return sendStatus(res, 400, 'Bad Request');
  }

  if (pathname.includes('\0')) {
    return sendStatus(res, 400, 'Bad Request');
  }

  let filePath = path.resolve(PUBLIC_DIR, pathname.replace(/^\/+/, ''));
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    return sendStatus(res, 404, 'Not Found');
  }

  let stat;
  try {
    stat = fs.statSync(filePath);
    if (stat.isDirectory()) {
      filePath = path.join(filePath, 'index.html');
      stat = fs.statSync(filePath);
    }
  } catch {
    return sendStatus(res, 404, 'Not Found');
  }

  if (!stat.isFile()) {
    return sendStatus(res, 404, 'Not Found');
  }

  const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  const cache = cacheControl(pathname, url.searchParams);
  const headers = {
    'Content-Type': contentType(filePath),
    'Cache-Control': cache,
    ETag: etag,
    'Last-Modified': stat.mtime.toUTCString(),
    'X-Content-Type-Options': 'nosniff',
  };

  if (req.headers['if-none-match']?.split(/\s*,\s*/).includes(etag)) {
    res.writeHead(304, headers);
    return res.end();
  }

  headers['Content-Length'] = stat.size;
  res.writeHead(200, headers);

  if (req.method === 'HEAD') {
    return res.end();
  }

  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) {
      return sendStatus(res, 500, 'Internal Server Error');
    }
    res.destroy();
  });
  stream.pipe(res);
}

const server = http.createServer(handleRequest);
server.listen(PORT, '0.0.0.0', () => {
  console.log(`W2 Hurstville tour listening on port ${PORT}`);
});

function shutdown() {
  server.close(() => process.exit(0));
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
