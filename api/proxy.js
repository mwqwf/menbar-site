'use strict';
const { MINBAR_API } = require('./_lib');

// تطبيق المستمع يستعمل المرآة لقراءة المكتبة فقط. صور النصوص تبقى على رابط
// الخادم المرجعي ليتحقق من أن الدرس ما زال منشوراً عند كل قراءة للصورة.
const publicQueries = new Map([
  ['/v1/catalog', []], ['/v1/probe', []], ['/v1/pulse', []],
  ['/v1/config/android', []], ['/v1/config/admin_android', []],
  ['/v1/delta', ['since', 'categoriesSince', 'subcategoriesSince', 'deletedSince']],
  ['/v1/notifications', ['since', 'limit']],
  ['/v1/transcripts', []], ['/v1/transcripts/search', ['q', 'limit']],
]);
const publicDocument = /^\/v1\/(?:lessons|transcripts)\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'private, no-store');
  const raw = String(req.url || '');
  const queryAt = raw.indexOf('?');
  const path = queryAt < 0 ? raw : raw.slice(0, queryAt);
  const allowedParams = publicQueries.get(path) || (publicDocument.test(path) ? [] : null);
  if (!allowedParams) return res.status(404).json({ error: 'مسار غير موجود' });
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET, OPTIONS');
    return res.status(405).json({ error: 'GET only' });
  }

  const target = new URL(path, MINBAR_API);
  const query = new URLSearchParams(queryAt < 0 ? '' : raw.slice(queryAt + 1));
  for (const name of allowedParams) {
    if (query.has(name)) target.searchParams.set(name, query.get(name));
  }
  const headers = { 'User-Agent': 'menbar-site', Accept: 'application/json' };
  if (req.headers['if-none-match']) headers['If-None-Match'] = req.headers['if-none-match'];
  try {
    const up = await fetch(target, { headers, redirect: 'error' });
    if (up.status !== 200 && up.status !== 304) {
      return res.status(up.status >= 400 ? up.status : 502).json({ error: 'المحتوى غير متاح' });
    }
    const type = up.headers.get('content-type') || '';
    if (up.status !== 304 && !/^application\/json(?:\s*;|$)/i.test(type)) {
      return res.status(502).json({ error: 'استجابة غير صالحة من خادم المكتبة' });
    }
    const body = up.status === 304 ? undefined : Buffer.from(await up.arrayBuffer());
    const cache = up.headers.get('cache-control');
    // نصوص الدروس تحوي روابط قابلة للسحب، والبحث يحوي عبارة كتبها المستخدم.
    if (!path.startsWith('/v1/transcripts/') && cache) res.setHeader('Cache-Control', cache);
    if (type) res.setHeader('Content-Type', type);
    const etag = up.headers.get('etag');
    if (etag) res.setHeader('ETag', etag);
    return res.status(up.status).end(body);
  } catch {
    return res.status(502).json({ error: 'minbar-api غير متاح مؤقتاً' });
  }
};
