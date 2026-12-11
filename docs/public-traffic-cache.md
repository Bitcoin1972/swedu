# Public traffic and rendered-page cache

The server denies MJ12bot and SemrushBot before page generation or static-file
delivery. Both crawlers are also excluded through robots.txt; other search engines
and regular visitors are not excluded.

Production uses an in-process, bounded cache for explicitly allowed public HTML
routes. The exact URL (including language and context) and UTC date identify a
rendered variant. A cache hit bypasses route rendering and translation. Cache
entries expire after five minutes; the least recently used variants are evicted
at 64 entries or 16 MiB of compressed payload. Responses larger than 3 MiB
uncompressed are not cached. Restarting or deploying clears the cache.

The cache never stores authenticated requests, cookie-bearing requests, preview
or partner routes, contact submissions, media, non-200 responses, or responses
with private/no-store, Set-Cookie, Vary, or X-Robots-Tag headers. Existing HTTP
cache headers are preserved. The illustrated vision reader's no-store policy is
unchanged. Requests with explicit revalidation/no-cache directives bypass the
server-side cache.

For a supported, anonymous public page, the X-SWE-Cache response header reports
MISS when generated and HIT when served from the cache. The absence of this
header means the response bypassed the cache.

Run `npm test` to verify the crawler policy, localized response equivalence,
bounded eviction and expiry, and the existing release/access controls. After
deployment, monitor RAM, CPU, request counts and error status in Render.
