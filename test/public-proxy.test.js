'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const proxy = require('../api/proxy');
const config = require('../vercel.json');

function call(url, method = 'GET', headers = {}) {
  const res = {
    headers: {},
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    status(code) { this.statusCode = code; return this; },
    end(body) { this.body = body; },
    json(body) { this.body = body; },
  };
  return proxy({ url, method, headers }, res).then(() => res);
}

test('تُرفض مسارات الحساب والملفات والكتابة وأي مسار مستقبلي قبل طلب المصدر', async t => {
  const fetch = t.mock.method(global, 'fetch', () => { throw new Error('اتصال غير متوقع'); });
  for (const path of ['/v1/me/support', '/v1/upload/image/demo', '/v1/media-capabilities',
    '/v1/sealed-lesson-audio/demo', '/v1/future', '/admin/media/raw', '/api/proxy.js',
    '/media/user/demo', '/v1/transcripts/.', '/v1/lessons/..', '/v1/lessons/demo/extra']) {
    const res = await call(path);
    assert.equal(res.statusCode, 404, path);
    assert.equal(res.headers['cache-control'], 'private, no-store');
  }
  assert.equal((await call('/v1/catalog', 'POST')).statusCode, 405);
  assert.equal((await call('/v1/catalog', 'OPTIONS')).statusCode, 204);
  assert.equal(fetch.mock.callCount(), 0);
});

test('تبقى نقاط القراءة العامة ومعاملاتها المعلنة وترويسة التحقق من النسخة صالحة', async t => {
  const fetch = t.mock.method(global, 'fetch', () => Response.json({ ok: true }, {
    headers: { 'cache-control': 'public, max-age=60', etag: '"fixture"' },
  }));
  const secret = { authorization: 'fixture', cookie: 'fixture', 'x-device-id': 'fixture',
    'x-install-proof': 'fixture', 'if-none-match': '"before"' };
  const paths = ['/v1/catalog', '/v1/probe', '/v1/pulse', '/v1/delta?since=1&categoriesSince=2&subcategoriesSince=3&deletedSince=4',
    '/v1/lessons/fixture-1', '/v1/config/android', '/v1/config/admin_android', '/v1/notifications?since=1&limit=3',
    '/v1/transcripts', '/v1/transcripts/fixture-1', '/v1/transcripts/search?q=example&limit=4'];
  for (const path of paths) {
    const res = await call(path + (path.includes('?') ? '&' : '?') + 'unrelated=fixture', 'GET', secret);
    const [url, options] = fetch.mock.calls.at(-1).arguments;
    assert.equal(url.pathname + url.search, path);
    assert.deepEqual(options.headers, { 'User-Agent': 'menbar-site', Accept: 'application/json', 'If-None-Match': '"before"' });
    assert.equal(options.redirect, 'error');
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers.etag, '"fixture"');
    assert.equal(res.headers['cache-control'], path.startsWith('/v1/transcripts/') ? 'private, no-store' : 'public, max-age=60');
    assert.deepEqual(JSON.parse(res.body), { ok: true });
  }
});

test('يظل رابط الصورة المنشورة مرجعياً، ولا تعمل مسارات الوسائط في الموقع كمرآة للملفات', async t => {
  const key = 'images/published/' + 'a'.repeat(64);
  const url = 'https://minbar-api.mushafak.workers.dev/media/' + key;
  const document = { lessonId: 'fixture', images: [{ path: key, url }] };
  t.mock.method(global, 'fetch', () => Response.json(document));
  const res = await call('/v1/transcripts/fixture');
  assert.deepEqual(JSON.parse(res.body), document);
  assert.equal(res.headers['cache-control'], 'private, no-store');
  for (const path of ['/media/' + key, '/media/user/demo', '/media/support/demo', '/media/originals/demo']) {
    const route = config.routes.find(r => r.src && new RegExp(r.src).test(path));
    assert.equal(route.status, 404);
    assert.equal(route.dest, undefined);
    assert.equal(route.headers['Cache-Control'], 'private, no-store');
  }
});

test('تُمنع وسائط المصدر وأجسام أخطائه ولا يتحول غياب توجيه الكاش إلى تخزين عام', async t => {
  const fetch = t.mock.method(global, 'fetch', () => Response.json({ ok: true }));
  const noCache = await call('/v1/catalog');
  assert.equal(noCache.headers['cache-control'], 'private, no-store');
  fetch.mock.mockImplementation(() => new Response('fixture', { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=60' } }));
  const unexpected = await call('/v1/catalog');
  assert.equal(unexpected.statusCode, 502);
  assert.equal(unexpected.headers['cache-control'], 'private, no-store');
  assert.doesNotMatch(JSON.stringify(unexpected.body), /fixture/);
  fetch.mock.mockImplementation(() => new Response('fixture', { status: 404, headers: { 'cache-control': 'public, max-age=60' } }));
  const error = await call('/v1/transcripts/missing');
  assert.equal(error.statusCode, 404);
  assert.equal(error.headers['cache-control'], 'private, no-store');
  assert.doesNotMatch(JSON.stringify(error.body), /fixture/);
  fetch.mock.mockImplementation(() => new Response(null, { status: 304, headers: { etag: '"fixture"', 'cache-control': 'public, max-age=60' } }));
  const unchanged = await call('/v1/catalog');
  assert.equal(unchanged.statusCode, 304);
  assert.equal(unchanged.headers.etag, '"fixture"');
  assert.equal(unchanged.body, undefined);
});
