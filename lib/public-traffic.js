'use strict';

const { gzipSync, gunzipSync } = require('node:zlib');

// Block only the two commercial crawler families; search-engine indexing is unchanged.
const blockedCrawler = /\b(?:MJ12bot|SemrushBot)\b/i;

function blockCommercialCrawlers(req, res, next) {
  if (req.path === '/robots.txt' || !blockedCrawler.test(req.get('user-agent') || '')) return next();
  return res.status(403).set('Cache-Control', 'no-store').type('text/plain').send('Forbidden');
}

// Explicitly allow only anonymous, published HTML routes. Never cache contact submissions,
// partner access, preview endpoints, downloads, media or other API responses.
const publicPage = /^(?:\/|\/index\.html|\/world\/(?:society|school|academy|economy|institutions|governance|national)|\/(?:programmes|audiences|education)(?:\/[a-z0-9-]{1,64})?|\/(?:capability-model|approach|who-we-serve|capability-careers|national-capability|network|about|privacy(?:\.html)?))$/;
const publicQuery = new Set(['lang', 'introLang', 'stage', 'perspective', 'zone', 'scenario',
  'focus', 'room', 'layer', 'audience', 'capability', 'country', 'worldDocument',
  'skipIntro', 'intro', 'category', 'from']);

function eligible(req) {
  if (req.method !== 'GET' || !publicPage.test(req.path)) return false;
  if (req.get('authorization') || req.get('cookie') || req.get('range')) return false;
  if (/\b(?:no-cache|no-store|max-age\s*=\s*0)\b/i.test(req.get('cache-control') || '') ||
      /\bno-cache\b/i.test(req.get('pragma') || '')) return false;
  if (Buffer.byteLength(req.originalUrl, 'utf8') > 512) return false;
  const pairs = Object.entries(req.query || {});
  return pairs.length <= 12 && pairs.every(([name, value]) => publicQuery.has(name) &&
    typeof value === 'string' && /^[a-zA-Z0-9_-]{0,64}$/.test(value));
}

function cacheableResponse(res, body) {
  if (res.statusCode !== 200 || typeof body !== 'string' || !/^\s*<!doctype html>/i.test(body)) return false;
  const type = res.get('Content-Type');
  return (!type || /^text\/html(?:;|$)/i.test(type)) &&
    !/\b(?:private|no-store)\b/i.test(res.get('Cache-Control') || '') &&
    !res.get('Set-Cookie') && !res.get('Vary') && !res.get('X-Robots-Tag');
}

// Keep the actual stored compressed payloads within a fixed budget instead of allowing
// an unbounded cache of language/context variations. Deployment restarts clear it.
// Keep any route's existing HTTP cache directives; this is server-side memoization.
function createPublicPageCache({
  enabled = process.env.NODE_ENV === 'production',
  maxBytes = 16 * 1024 * 1024,
  maxEntries = 64,
  maxEntryBytes = 3 * 1024 * 1024,
  ttlMs = 5 * 60 * 1000,
  now = Date.now
} = {}) {
  const entries = new Map();
  let bytes = 0;

  function remove(key) {
    const entry = entries.get(key);
    if (entry) {
      bytes -= entry.body.length;
      entries.delete(key);
    }
  }

  function prune(at) {
    for (const [key, entry] of entries) if (entry.expires <= at) remove(key);
  }

  function middleware(req, res, next) {
    if (!enabled || !eligible(req)) return next();
    const at = now();
    prune(at);
    // Preserve the precise URL: language, context, filters and URL ordering can
    // affect the rendered document. Include the UTC day for date-gated prices.
    const key = new Date(at).toISOString().slice(0, 10) + ' ' + req.originalUrl;
    const hit = entries.get(key);
    if (hit) {
      let body;
      try {
        body = gunzipSync(hit.body, { maxOutputLength: maxEntryBytes });
      } catch {
        // A cache failure must not take the public page offline.
        remove(key);
      }
      if (body) {
        entries.delete(key);
        entries.set(key, hit);
        res.set(hit.headers).set('X-SWE-Cache', 'HIT');
        return res.send(body);
      }
    }

    // Install before page routes/i18n so their final, fully translated HTML
    // arrives here. A hit skips both the route handler and all transformations.
    const send = res.send.bind(res);
    res.send = body => {
      if (!cacheableResponse(res, body)) return send(body);
      const uncompressedSize = Buffer.byteLength(body, 'utf8');
      if (uncompressedSize > maxEntryBytes || maxEntries < 1) return send(body);
      // Fast compression keeps a useful number of large multilingual HTML
      // variants resident without increasing the on-wire response or heap limit.
      let stored;
      try {
        stored = gzipSync(body, { level: 1 });
      } catch {
        return send(body);
      }
      const size = stored.length;
      if (size > maxBytes) return send(body);

      res.set('X-SWE-Cache', 'MISS');
      const result = send(body);
      // Express may turn a conditional request into a 304. Do not cache that.
      if (res.statusCode === 200) {
        const headers = { ...res.getHeaders() };
        delete headers['x-swe-cache'];
        // Only these known public routes are admitted. Preserve response headers
        // except per-connection metadata, which belongs to the next response.
        for (const name of ['connection', 'keep-alive', 'transfer-encoding', 'date']) delete headers[name];
        remove(key);
        while (entries.size >= maxEntries || bytes + size > maxBytes) {
          remove(entries.keys().next().value);
        }
        entries.set(key, { body: stored, headers, expires: now() + ttlMs });
        bytes += stored.length;
      }
      return result;
    };
    next();
  }

  // Useful for bounded-cache regression checks; not exposed via an HTTP route.
  middleware.stats = () => ({ entries: entries.size, bytes });
  return middleware;
}

module.exports = { blockCommercialCrawlers, createPublicPageCache };
