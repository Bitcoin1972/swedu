const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');
const express = require('express');
const {blockCommercialCrawlers, createPublicPageCache} = require('../lib/public-traffic');

async function start(app, t) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return (route, options) => fetch(`http://127.0.0.1:${server.address().port}${route}`, options);
}
const html = text => '<!doctype html><html><body>' + text + '</body></html>';

test('only the named commercial crawlers are denied, before page generation', async t => {
  const app = express();
  let rendered = 0;
  app.use(blockCommercialCrawlers);
  app.get('/robots.txt', (_req, res) => res.sendFile(path.join(__dirname, '../public/robots.txt')));
  app.get('/', (_req, res) => { rendered++; res.send(html('Public')); });
  const get = await start(app,t);
  for (const ua of ['Mozilla/5.0 (compatible; MJ12bot/v1.4.8)', 'SemrushBot/7~bl', 'semrushbot']) {
    assert.equal((await get('/',{headers:{'User-Agent':ua}})).status,403);
  }
  assert.equal(rendered,0);
  for (const ua of ['Googlebot/2.1','bingbot/2.0','Mozilla/5.0']) {
    assert.equal((await get('/',{headers:{'User-Agent':ua}})).status,200);
  }
  const robots = await get('/robots.txt',{headers:{'User-Agent':'MJ12bot'}});
  assert.equal(robots.status,200);
  assert.match(await robots.text(),/User-agent: MJ12bot\s+Disallow: \/\s+User-agent: SemrushBot\s+Disallow: \/\s+User-agent: \*\s+Disallow:/);
  assert.equal(rendered,3);
});

test('cache skips rendering, preserves the exact final HTML and HTTP directives, and separates variants', async t => {
  const app = express();
  const cache = createPublicPageCache({enabled:true});
  let rendered = 0;
  app.use(cache);
  // Mimic the real translation middleware, installed after the early cache.
  app.use((req,res,next) => {
    const send = res.send.bind(res);
    res.send = body => send(typeof body === 'string' ? body.replace('</body>', ' übersetzt</body>') : body);
    next();
  });
  app.get('/programmes/:id', (req,res) => {
    rendered++;
    res.set('Cache-Control','no-cache').send(html(req.query.lang + ':' + req.query.audience));
  });
  const get = await start(app,t);
  const de = await get('/programmes/national?lang=de&audience=governments');
  assert.equal(de.headers.get('x-swe-cache'),'MISS');
  assert.equal(de.headers.get('cache-control'),'no-cache');
  const body = await de.text();
  assert.match(body,/de:governments übersetzt/);
  const hit = await get('/programmes/national?lang=de&audience=governments');
  assert.equal(hit.headers.get('x-swe-cache'),'HIT');
  assert.equal(hit.headers.get('content-type'),de.headers.get('content-type'));
  assert.equal(hit.headers.get('etag'),de.headers.get('etag'));
  assert.equal(hit.headers.get('cache-control'),'no-cache');
  assert.equal(await hit.text(),body);
  assert.equal(rendered,1);
  assert.match(await (await get('/programmes/national?lang=fr&audience=governments')).text(),/fr:governments/);
  assert.match(await (await get('/programmes/national?lang=de&audience=universities')).text(),/de:universities/);
  assert.equal(rendered,3);
  // fetch automatically attaches a no-cache directive to conditional requests;
  // use the native client to verify normal Express conditional handling.
  const conditional = await new Promise((resolve,reject)=>http.get(de.url,{headers:{'If-None-Match':de.headers.get('etag')}},message=>{message.resume();resolve(message.statusCode);}).on('error',reject));
  assert.equal(conditional,304);
});

test('authorization, cookies, unknown query parameters, private responses and non-public endpoints bypass the cache', async t => {
  const app = express();
  const cache = createPublicPageCache({enabled:true});
  app.use(cache);
  app.get('/', (req,res) => res.send(html(req.get('cookie') || req.get('authorization') || 'anonymous')));
  app.get('/about', (_req,res) => res.set('Cache-Control','private, no-store').send(html('private')));
  app.get('/network', (_req,res) => res.set('Set-Cookie','example=1').send(html('session')));
  app.get('/approach', (_req,res) => res.set('Vary','Accept-Language').send(html('variant')));
  app.get('/programmes/missing', (_req,res) => res.status(404).send(html('not found')));
  app.get('/partners', (_req,res) => res.send(html('internal')));
  app.post('/contact', (_req,res) => res.send(html('submitted')));
  const get = await start(app,t);
  assert.equal((await get('/')).headers.get('x-swe-cache'),'MISS');
  for (const opts of [{headers:{Cookie:'session=private'}},{headers:{Authorization:'Basic example'}},{headers:{'Cache-Control':'no-cache'}}]) {
    const r = await get('/',opts);
    assert.equal(r.headers.get('x-swe-cache'),null);
    if (opts.headers.Cookie) assert.match(await r.text(),/session=private/);
  }
  for (const route of ['/?unknown=one','/?lang[]=en','/about','/network','/approach','/programmes/missing','/partners']) {
    assert.equal((await get(route)).headers.get('x-swe-cache'),null);
    assert.equal((await get(route)).headers.get('x-swe-cache'),null);
  }
  assert.equal((await get('/contact',{method:'POST'})).headers.get('x-swe-cache'),null);
  assert.equal(cache.stats().entries,1);
  assert.equal(await (await get('/')).text(),html('anonymous'));
});

test('cache enforces a byte and entry budget, LRU eviction, and expiration', async t => {
  const app = express();
  let clock = Date.UTC(2026, 11, 11, 12);
  const cache = createPublicPageCache({enabled:true, maxBytes:230, maxEntries:2, maxEntryBytes:160,ttlMs:100,now:()=>clock});
  app.use(cache);
  app.get('/', (req,res) => res.send(html(req.query.lang === 'hi' ? 'x'.repeat(200) : 'ü'.repeat(35))));
  const get = await start(app,t);
  assert.equal((await get('/?lang=en')).headers.get('x-swe-cache'),'MISS');
  assert.equal((await get('/?lang=de')).headers.get('x-swe-cache'),'MISS');
  assert.equal((await get('/?lang=en')).headers.get('x-swe-cache'),'HIT');
  assert.equal((await get('/?lang=fr')).headers.get('x-swe-cache'),'MISS');
  assert.equal((await get('/?lang=de')).headers.get('x-swe-cache'),'MISS');
  assert.equal((await get('/?lang=hi')).headers.get('x-swe-cache'),null);
  assert.ok(cache.stats().entries <= 2);
  assert.ok(cache.stats().bytes <= 230);
  clock += 101;
  assert.equal((await get('/?lang=de')).headers.get('x-swe-cache'),'MISS');
  assert.equal(cache.stats().entries,1);
});

test('real SWE production renderer caches fully localized public HTML and never the partner campus', async t => {
  const old = {NODE_ENV:process.env.NODE_ENV,SWE_PUBLIC_WORLD:process.env.SWE_PUBLIC_WORLD};
  process.env.NODE_ENV = 'production';
  process.env.SWE_PUBLIC_WORLD = '1';
  t.after(()=>{for(const [key,value] of Object.entries(old)) {if(value===undefined)delete process.env[key];else process.env[key]=value;}});
  const app = express();
  app.use(blockCommercialCrawlers);
  app.use(createPublicPageCache());
  require('../lib/vision-reader').install(app);
  require('../lib/programme-pages').installProgrammePages(app);
  require('../lib/partner-campus').installPartnerCampus(app);
  const get = await start(app,t);
  for (const lang of ['de','fr']) {
    const route = '/programmes/national?lang='+lang+'&audience=governments';
    const first = await get(route);
    assert.equal(first.status,200);
    assert.equal(first.headers.get('x-swe-cache'),'MISS');
    const body = await first.text();
    assert.match(body,new RegExp('<html[^>]*lang="'+lang+'"'));
    const second = await get(route);
    assert.equal(second.headers.get('x-swe-cache'),'HIT');
    assert.equal(await second.text(),body);
  }
  const partner = await get('/partners');
  assert.equal(partner.status,503);
  assert.equal(partner.headers.get('x-swe-cache'),null);
  assert.match(partner.headers.get('cache-control'),/no-store/);
  const vision = await get('/vision?lang=de');
  assert.equal(vision.headers.get('x-swe-cache'),null);
  await vision.text();
});

test('compressed byte limit is enforced independently of entry count, and the UTC date refreshes cached pricing', async t => {
  const app = express();
  let clock = Date.UTC(2026,11,11,23,59,59);
  const cache = createPublicPageCache({enabled:true,maxBytes:100,maxEntries:64,maxEntryBytes:1000,now:()=>clock});
  app.use(cache);
  const text = 'The programme has a date-gated price.';
  app.get('/programmes', (req,res) => res.send(html(text + req.query.lang)));
  const get = await start(app,t);
  assert.equal((await get('/programmes?lang=en')).headers.get('x-swe-cache'),'MISS');
  assert.equal((await get('/programmes?lang=de')).headers.get('x-swe-cache'),'MISS');
  assert.ok(cache.stats().bytes <= 100);
  assert.equal(cache.stats().entries,1);
  assert.equal((await get('/programmes?lang=de')).headers.get('x-swe-cache'),'HIT');
  clock += 2000;
  assert.equal((await get('/programmes?lang=de')).headers.get('x-swe-cache'),'MISS');
});
