# W2 Hurstville walkthrough

Static WebGL walkthrough of W2 Education, Hurstville Level 7.

The site is served by a zero-dependency Node HTTP server from `public/` on
`0.0.0.0:${PORT:-8080}`. Compressed `.bin.gz` files are served as raw gzip
payloads, as required by the browser loader.

Run locally with:

```bash
npm start
```
