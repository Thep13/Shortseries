const express = require('express');
const axios = require('axios');
const cheerio = require('cheerio');
const cors = require('cors');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.static(path.join(__dirname, 'public')));

const BASE_URL = 'https://rongyok.com';
const UA = 'Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';

// ---------------- Cache ----------------
const cache = new Map();
const CACHE_TTL = 5 * 60 * 1000;
function getCache(k){ const i = cache.get(k); if(!i) return null; if(Date.now()>i.expires){cache.delete(k);return null;} return i.data; }
function setCache(k, d, ttl=CACHE_TTL){ cache.set(k, {data:d, expires:Date.now()+ttl}); }

// ---------------- Cookie Jar ----------------
let cookieJar = '';
function saveCookies(setCookie){
  if (!setCookie) return;
  const arr = Array.isArray(setCookie) ? setCookie : [setCookie];
  const map = new Map();
  cookieJar.split('; ').filter(Boolean).forEach(c => {
    const i = c.indexOf('='); if (i > 0) map.set(c.slice(0, i), c.slice(i + 1));
  });
  arr.forEach(c => {
    const part = c.split(';')[0]; const i = part.indexOf('=');
    if (i > 0) map.set(part.slice(0, i), part.slice(i + 1));
  });
  cookieJar = Array.from(map.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
}

// ---------------- HTTP ----------------
async function fetchHtml(url){
  const headers = {
    'User-Agent': UA,
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'th-TH,th;q=0.9,en;q=0.8',
    'Referer': BASE_URL + '/',
    'Cookie': cookieJar
  };
  try {
    const res = await axios.get(url, { headers, timeout: 20000, maxRedirects: 5, validateStatus: () => true });
    saveCookies(res.headers && res.headers['set-cookie']);
    return typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
  } catch (e) {
    console.log('[fetch err]', url, e.message);
    return '';
  }
}

async function fetchJson(url, referer){
  const headers = {
    'User-Agent': UA,
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'th-TH,th;q=0.9,en;q=0.8',
    'Referer': referer || (BASE_URL + '/'),
    'X-Requested-With': 'XMLHttpRequest',
    'Cookie': cookieJar
  };
  try {
    const res = await axios.get(url, { headers, timeout: 20000, maxRedirects: 5, validateStatus: () => true });
    saveCookies(res.headers && res.headers['set-cookie']);
    return res.data;
  } catch (e) {
    console.log('[fetchJson err]', url, e.message);
    return null;
  }
}

// ---------------- Image Proxy ----------------
app.get('/proxy-img', async (req, res) => {
  try {
    let target = req.query.url;
    if (!target) return res.status(400).send('missing url');
    if (target.startsWith('/')) target = BASE_URL + target;
    if (target.startsWith('//')) target = 'https:' + target;

    const imgKey = 'img:' + target;
    const cachedImg = getCache(imgKey);
    if (cachedImg) {
      res.setHeader('Content-Type', cachedImg.ct);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      return res.send(cachedImg.buf);
    }

    const r = await axios.get(target, {
      responseType: 'arraybuffer',
      headers: {
        'User-Agent': UA,
        'Referer': BASE_URL + '/',
        'Origin': BASE_URL,
        'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        'Accept-Language': 'th-TH,th;q=0.9,en;q=0.8'
      },
      timeout: 20000, maxRedirects: 5, validateStatus: () => true
    });

    const ct = r.headers['content-type'] || 'image/webp';
    const buf = Buffer.from(r.data);
    setCache(imgKey, { ct, buf }, 10 * 60 * 1000);
    res.setHeader('Content-Type', ct);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.send(buf);
  } catch (e) {
    res.status(500).send('img proxy error: ' + e.message);
  }
});

// ---------------- Catalog API ----------------
const CAT_MAP = {
  '/category/all/': '/category/all/',
  '/category/thai/': '/category/thai/',
  '/category/sub/': '/category/sub/',
  '/category/new/': '/category/new/',
  '/category/popular/': '/category/popular/'
};

app.get('/api/catalog', async (req, res) => {
  try {
    const cat = CAT_MAP[req.query.cat] || '/category/all/';
    const page = parseInt(req.query.page, 10) || 1;
    const cacheKey = 'catalog:' + cat + ':' + page;
    const cached = getCache(cacheKey);
    if (cached) return res.json(cached);

    const url = page > 1 ? BASE_URL + cat + 'page/' + page + '/' : BASE_URL + cat;
    const html = await fetchHtml(url);
    const $ = cheerio.load(html);
    const metas = [];
    const seen = new Set();

    $('.movie-card').each((_, el) => {
      const $el = $(el);
      const a = $el.find('a[href^="/series/"]').first();
      const href = a.attr('href');
      if (!href) return;
      const slug = href.split('/').filter(Boolean).pop();
      if (!slug || seen.has(slug)) return;
      seen.add(slug);

      const imgTag = $el.find('img').first();
      let poster = imgTag.attr('src') || '';
      if (poster.startsWith('/')) poster = BASE_URL + poster;

      const name = $el.find('.movie-tag').text().trim() || imgTag.attr('alt') || slug;
      const langText = $el.find('.lang-badge').text().trim();
      let lang = '';
      if (langText.includes('พากย์')) lang = 'dub';
      else if (langText.includes('ซับ')) lang = 'sub';

      metas.push({ slug: slug, name: name, poster: poster, lang: lang });
    });

    const hasNext = $('nav.cat-pager a[rel="next"]').length > 0;
    const result = { metas: metas, page: page, hasNext: hasNext, cat: cat };
    setCache(cacheKey, result);
    res.json(result);
  } catch (e) {
    res.json({ metas: [], page: 1, hasNext: false, error: e.message });
  }
});

// ---------------- Meta API ----------------
app.get('/api/meta/:slug', async (req, res) => {
  try {
    const slug = req.params.slug;
    const cacheKey = 'meta:' + slug;
    const cached = getCache(cacheKey);
    if (cached) return res.json(cached);

    const html = await fetchHtml(BASE_URL + '/watch/?series_id=' + slug);
    const m = html.match(/const\s+seriesData\s*=\s*(\{[\s\S]*?\});/);
    if (!m) return res.json({ episodes: [], total: 0, error: 'seriesData not found' });

    let seriesData;
    try { seriesData = JSON.parse(m[1]); } catch (e) {
      return res.json({ episodes: [], total: 0, error: 'parse error: ' + e.message });
    }

    let displayTitle = seriesData.title || slug;
    if (displayTitle.toLowerCase().endsWith('th')) displayTitle = displayTitle.slice(0, -2).trim() + ' พากย์ไทย';
    else if (displayTitle.toLowerCase().endsWith('sub')) displayTitle = displayTitle.slice(0, -3).trim() + ' ซับไทย';

    const episodes = (seriesData.episodes || []).map(function(ep){
      return { ep: String(ep.episode_number), id: String(ep.id), title: 'ตอนที่ ' + ep.episode_number };
    });

    let poster = seriesData.poster_url || seriesData.jpg_url || '';
    if (poster && !poster.startsWith('http')) poster = BASE_URL + '/' + poster.replace(/^\/+/, '');

    const result = { slug: slug, name: displayTitle, poster: poster, total: episodes.length, episodes: episodes };
    setCache(cacheKey, result);
    res.json(result);
  } catch (e) {
    res.json({ episodes: [], total: 0, error: e.message });
  }
});

// ---------------- Stream API ----------------
app.get('/api/stream/:slug/:ep', async (req, res) => {
  try {
    const slug = req.params.slug;
    const ep = req.params.ep;
    const cacheKey = 'stream:' + slug + ':' + ep;
    const cached = getCache(cacheKey);
    if (cached) return res.json(cached);

    const pageUrl = BASE_URL + '/watch/?series_id=' + slug + '&ep=' + ep;
    const url = BASE_URL + '/watch/playseries.php?series_id=' + encodeURIComponent(slug) + '&ep=' + encodeURIComponent(ep);
    const data = await fetchJson(url, pageUrl);

    if (data && data.ok && data.video_url) {
      const result = { url: data.video_url, referer: pageUrl };
      setCache(cacheKey, result, 2 * 60 * 1000);
      return res.json(result);
    }

    res.json({ url: '', error: (data && data.error) || 'no video_url', raw: data });
  } catch (e) {
    res.json({ url: '', error: e.message });
  }
});

// ---------------- Proxy (mp4/m3u8 + Range + Content-Type) ----------------
app.get('/proxy', async (req, res) => {
  try {
    const target = req.query.url;
    const ref = req.query.ref || (BASE_URL + '/');
    if (!target) return res.status(400).send('missing url');

    const headers = {
      'User-Agent': UA,
      'Referer': ref,
      'Origin': BASE_URL,
      'Accept': '*/*',
      'Accept-Language': 'th-TH,th;q=0.9,en;q=0.8',
      'Cookie': cookieJar
    };
    if (req.headers.range) headers['Range'] = req.headers.range;

    const r = await axios.get(target, {
      responseType: 'stream',
      headers: headers,
      timeout: 30000,
      maxRedirects: 5,
      validateStatus: () => true
    });

    const ct = (r.headers['content-type'] || '').toLowerCase();
    const isM3u8 = target.includes('.m3u8') || ct.includes('mpegurl') || ct.includes('m3u8');

    if (isM3u8) {
      const chunks = [];
      for await (const c of r.data) chunks.push(c);
      const text = Buffer.concat(chunks).toString('utf8');
      const base = new URL(target);
      const rewrite = (line) => {
        line = line.trim();
        if (!line) return line;
        if (line.startsWith('#EXT-X-KEY') || line.startsWith('#EXT-X-MAP')) {
          return line.replace(/URI="([^"]+)"/g, (_, u) => {
            const abs = new URL(u, base).toString();
            return 'URI="/proxy?url=' + encodeURIComponent(abs) + '&ref=' + encodeURIComponent(ref) + '"';
          });
        }
        if (line.startsWith('#')) return line;
        const abs = new URL(line, base).toString();
        return '/proxy?url=' + encodeURIComponent(abs) + '&ref=' + encodeURIComponent(ref);
      };
      const rewritten = text.split('\n').map(rewrite).join('\n');
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'no-cache');
      return res.send(rewritten);
    }

    let outCt = ct;
    if (!outCt || outCt.includes('octet-stream') || outCt.includes('binary')) {
      if (target.includes('.mp4')) outCt = 'video/mp4';
      else if (target.includes('.webm')) outCt = 'video/webm';
      else if (target.includes('.mkv')) outCt = 'video/x-matroska';
      else if (target.includes('.ts')) outCt = 'video/mp2t';
      else outCt = 'video/mp4';
    }

    res.status(r.status === 206 ? 206 : 200);
    res.setHeader('Content-Type', outCt);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=3600');

    if (r.headers['content-length']) res.setHeader('Content-Length', r.headers['content-length']);
    if (r.headers['content-range']) res.setHeader('Content-Range', r.headers['content-range']);
    if (r.headers['accept-ranges']) res.setHeader('Accept-Ranges', r.headers['accept-ranges']);

    r.data.pipe(res);
  } catch (e) {
    res.status(500).send('proxy error: ' + e.message);
  }
});

// ---------------- Search API ----------------
app.get('/api/search', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    if (!q) return res.json({ metas: [] });
    const cacheKey = 'search:' + q;
    const cached = getCache(cacheKey);
    if (cached) return res.json(cached);

    const html = await fetchHtml(BASE_URL + '/search?q=' + encodeURIComponent(q));
    const $ = cheerio.load(html);
    const metas = [];
    const seen = new Set();

    $('.movie-card').each((_, el) => {
      const $el = $(el);
      const a = $el.find('a[href^="/series/"]').first();
      const href = a.attr('href');
      if (!href) return;
      const slug = href.split('/').filter(Boolean).pop();
      if (!slug || seen.has(slug)) return;
      seen.add(slug);

      const imgTag = $el.find('img').first();
      let poster = imgTag.attr('src') || '';
      if (poster.startsWith('/')) poster = BASE_URL + poster;
      const name = $el.find('.movie-tag').text().trim() || imgTag.attr('alt') || slug;
      const langText = $el.find('.lang-badge').text().trim();
      let lang = '';
      if (langText.includes('พากย์')) lang = 'dub';
      else if (langText.includes('ซับ')) lang = 'sub';

      metas.push({ slug: slug, name: name, poster: poster, lang: lang });
    });

    const result = { metas: metas };
    setCache(cacheKey, result);
    res.json(result);
  } catch (e) {
    res.json({ metas: [], error: e.message });
  }
});

// ---------------- Serve Web UI ----------------
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ---------------- Start ----------------
const PORT = process.env.PORT || 8080;
app.listen(PORT, () => {
  console.log('Shortseries Web TV running on http://localhost:' + PORT);
});
