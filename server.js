const express = require('express');
const axios = require('axios');
const cheerio = require('cheerio');
const cors = require('cors');

const app = express();
app.use(cors());

const BASE_URL = 'https://rongyok.com';
const UA = 'Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';

// ---------------- Cache ----------------
const cache = new Map();
const CACHE_TTL = 5 * 60 * 1000;
function getCache(k){ const i = cache.get(k); if(!i) return null; if(Date.now()>i.expires){cache.delete(k);return null;} return i.data; }
function setCache(k, d, ttl=CACHE_TTL){ cache.set(k, {data:d, expires:Date.now()+ttl}); }

// ---------------- Fetch ----------------
async function fetchHtml(url){
  const headers = {
    'User-Agent': UA,
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'th-TH,th;q=0.9,en;q=0.8',
    'Referer': BASE_URL + '/'
  };
  try {
    const res = await axios.get(url, { headers, timeout: 20000, maxRedirects: 5, validateStatus: () => true });
    const html = typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
    console.log('[fetch]', url, 'status=', res.status, 'len=', html.length);
    return html;
  } catch (e) {
    console.log('[fetch err]', url, e.message);
    return '';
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
      timeout: 20000,
      maxRedirects: 5,
      validateStatus: () => true
    });

    const ct = r.headers['content-type'] || 'image/webp';
    const buf = Buffer.from(r.data);
    console.log('[proxy-img]', target, 'status=', r.status, 'ct=', ct, 'size=', buf.length);

    setCache(imgKey, { ct, buf }, 10 * 60 * 1000);
    res.setHeader('Content-Type', ct);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.send(buf);
  } catch (e) {
    res.status(500).send('img proxy error: ' + e.message);
  }
});

// ---------------- Debug Image ----------------
app.get('/api/debug-img', async (req, res) => {
  const url = req.query.url;
  if (!url) return res.status(400).send('missing url');
  try {
    const r = await axios.get(url, {
      responseType: 'arraybuffer',
      headers: {
        'User-Agent': UA,
        'Referer': BASE_URL + '/',
        'Origin': BASE_URL,
        'Accept': 'image/*,*/*;q=0.8'
      },
      timeout: 20000,
      maxRedirects: 5,
      validateStatus: () => true
    });
    res.json({
      url,
      status: r.status,
      contentType: r.headers['content-type'],
      size: r.data ? r.data.length : 0
    });
  } catch (e) {
    res.json({ url, error: e.message });
  }
});

// ---------------- Diag ----------------
app.get('/api/diag', async (req, res) => {
  const results = [];
  for (const path of ['/category/all/', '/category/thai/', '/category/new/', '/category/popular/', '/category/sub/']) {
    try {
      const start = Date.now();
      const html = await fetchHtml(BASE_URL + path);
      const $ = cheerio.load(html);
      results.push({
        path,
        ms: Date.now() - start,
        length: html.length,
        title: $('title').text().slice(0, 80),
        cards: $('.movie-card').length,
        seriesLinks: $('a[href^="/series/"]').length,
        firstTitle: $('.movie-card .movie-tag').first().text().slice(0, 60),
        isCloudflare: html.includes('Just a moment') || html.includes('cf-browser-verification')
      });
    } catch (e) {
      results.push({ path, error: e.message });
    }
  }
  res.json(results);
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
    const cacheKey = `catalog:${cat}:${page}`;
    const cached = getCache(cacheKey);
    if (cached) return res.json(cached);

    const url = page > 1 ? `${BASE_URL}${cat}page/${page}/` : `${BASE_URL}${cat}`;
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

      metas.push({ slug, name, poster, lang });
    });

    const hasNext = $('nav.cat-pager a[rel="next"]').length > 0;
    const result = { metas, page, hasNext, cat };
    setCache(cacheKey, result);
    res.json(result);
  } catch (e) {
    res.json({ metas: [], page: 1, hasNext: false, error: e.message });
  }
});

// ---------------- Search API ----------------
app.get('/api/search', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    if (!q) return res.json({ metas: [] });
    const cacheKey = `search:${q}`;
    const cached = getCache(cacheKey);
    if (cached) return res.json(cached);

    const html = await fetchHtml(`${BASE_URL}/search?q=${encodeURIComponent(q)}`);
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

      metas.push({ slug, name, poster, lang });
    });

    const result = { metas };
    setCache(cacheKey, result);
    res.json(result);
  } catch (e) {
    res.json({ metas: [], error: e.message });
  }
});

// ---------------- Web UI ----------------
app.get('/', (req, res) => {
  res.send(`<!DOCTYPE html>
<html lang="th">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<title>RongYok TV</title>
<link href="https://fonts.googleapis.com/css2?family=Prompt:wght@300;400;500;600;700&display=swap" rel="stylesheet">
<style>
  *{box-sizing:border-box}
  html,body{margin:0;padding:0}
  body{background:#1a1625;color:#fff;font-family:'Prompt',-apple-system,sans-serif;padding:14px;outline:none;overflow-x:hidden}
  h1{font-size:24px;margin:0 0 8px;font-weight:800;background:linear-gradient(135deg,#ff8fb1,#a78bfa);-webkit-background-clip:text;background-clip:text;color:transparent;letter-spacing:.5px}
  .topRow{display:flex;align-items:center;gap:10px;margin-bottom:14px;flex-wrap:wrap}
  .topRow .search{margin-left:auto;display:flex;gap:8px}
  .topRow .search input{width:220px;padding:10px 14px;border-radius:10px;border:2px solid #2a2438;background:#15111e;color:#fff;font-size:14px;font-family:inherit}
  .topRow .search input:focus{outline:none;border-color:#ff8fb1}
  .topRow .search button{padding:10px 16px;border-radius:10px;border:2px solid transparent;background:linear-gradient(135deg,#ff8fb1,#a78bfa);color:#1a1625;font-weight:700;cursor:pointer;font-family:inherit}
  .top-btn{background:linear-gradient(135deg,#ff8fb1,#a78bfa);color:#1a1625;border:2px solid transparent;padding:8px 16px;border-radius:10px;font-weight:700;cursor:pointer;font-size:14px;font-family:inherit}
  .top-btn:focus{outline:none;border-color:#fff;box-shadow:0 0 0 4px rgba(255,143,177,.5);transform:scale(1.06)}
  #catTabs{display:flex;gap:8px;margin-bottom:16px;flex-wrap:wrap}
  .cat-tab{background:#15111e;color:#fff;border:2px solid transparent;padding:8px 14px;border-radius:10px;font-size:13px;font-weight:600;cursor:pointer;font-family:inherit}
  .cat-tab:focus{outline:none;border-color:#fff;background:#2a2438;transform:scale(1.05)}
  .cat-tab.active{background:linear-gradient(135deg,#ff8fb1,#a78bfa);color:#1a1625}
  .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:12px}
  .card{background:#15111e;border-radius:12px;overflow:hidden;cursor:pointer;border:3px solid transparent;transition:transform .2s,border-color .2s;position:relative}
  .card:focus{outline:none;border-color:#ff8fb1;transform:scale(1.05);box-shadow:0 8px 24px rgba(255,143,177,.4);z-index:2}
  .card .poster{width:100%;aspect-ratio:2/3;background:#221c30;position:relative;overflow:hidden}
  .card img{width:100%;height:100%;object-fit:cover;display:block}
  .card .t{padding:10px 8px;font-size:12px;font-weight:600;text-align:center;line-height:1.35}
  .card .lang-badge{position:absolute;top:6px;right:6px;padding:3px 8px;border-radius:6px;font-size:10px;font-weight:700;color:#fff;z-index:2}
  .card .lang-badge.dub{background:#e84393}
  .card .lang-badge.sub{background:#2563EB}
  #loadMore{grid-column:1/-1;padding:12px;border-radius:10px;border:2px solid transparent;background:linear-gradient(135deg,#ff8fb1,#a78bfa);color:#1a1625;font-size:14px;font-weight:700;cursor:pointer;margin-top:10px;font-family:inherit}
  #loadMore:focus{outline:none;border-color:#fff}
  .loading{text-align:center;padding:40px;color:#8b7fa3}
</style>
</head>
<body>
<h1>RongYok TV</h1>
<div class="topRow">
  <button class="top-btn" onclick="goHome()" tabindex="0">🏠 HOME</button>
  <div class="search">
    <input id="q" placeholder="ค้นหาซีรี่ย์..." tabindex="0" />
    <button onclick="doSearch()" tabindex="0">ค้นหา</button>
  </div>
</div>
<div id="catTabs">
  <button class="cat-tab active" data-cat="/category/all/" tabindex="0">ทั้งหมด</button>
  <button class="cat-tab" data-cat="/category/new/" tabindex="0">มาใหม่</button>
  <button class="cat-tab" data-cat="/category/popular/" tabindex="0">ยอดนิยม</button>
  <button class="cat-tab" data-cat="/category/thai/" tabindex="0">พากย์ไทย</button>
  <button class="cat-tab" data-cat="/category/sub/" tabindex="0">ซับไทย</button>
</div>
<div id="grid" class="grid"><div class="loading">กำลังโหลด...</div></div>
<script>
let currentCat = '/category/all/', currentPage = 1, loading = false;
const grid = document.getElementById('grid');
const qInput = document.getElementById('q');

function renderCard(m, append, i){
  const d = document.createElement('div');
  d.className = 'card'; d.tabIndex = 0;
  let badges = '';
  if (m.lang === 'dub') badges += '<span class="lang-badge dub">พากย์ไทย</span>';
  else if (m.lang === 'sub') badges += '<span class="lang-badge sub">ซับไทย</span>';

  const proxiedPoster = m.poster ? '/proxy-img?url=' + encodeURIComponent(m.poster) : '';
  const imgHtml = proxiedPoster
    ? '<img src="'+proxiedPoster+'" loading="lazy" onerror="this.style.display=\\'none\\'">'
    : '';

  d.innerHTML = '<div class="poster">'+badges+imgHtml+'</div><div class="t">'+m.name+'</div>';
  grid.appendChild(d);
  if (append && i === 0) d.focus();
}

function loadCatalog(append){
  if (loading) return;
  loading = true;
  if (!append) { currentPage = 1; grid.innerHTML = '<div class="loading">กำลังโหลด...</div>'; }
  const params = new URLSearchParams();
  params.set('cat', currentCat);
  params.set('page', currentPage);
  fetch('/api/catalog?' + params.toString())
    .then(r => r.json())
    .then(data => {
      loading = false;
      if (!append) grid.innerHTML = '';
      if (!data.metas || !data.metas.length) {
        grid.innerHTML = '<div class="loading">ไม่พบรายการ</div>';
        return;
      }
      data.metas.forEach((m, i) => renderCard(m, append, i));
      const old = document.getElementById('loadMore');
      if (old) old.remove();
      if (data.hasNext) {
        const btn = document.createElement('button');
        btn.id = 'loadMore'; btn.textContent = 'โหลดเพิ่มเติม'; btn.tabIndex = 0;
        btn.onclick = () => { currentPage++; loadCatalog(true); };
        grid.appendChild(btn);
      }
    })
    .catch(e => {
      loading = false;
      grid.innerHTML = '<div class="loading">Error: ' + e.message + '</div>';
    });
}

document.querySelectorAll('.cat-tab').forEach(btn => {
  btn.onclick = () => {
    document.querySelectorAll('.cat-tab').forEach(x => x.classList.remove('active'));
    btn.classList.add('active');
    currentCat = btn.dataset.cat;
    loadCatalog(false);
  };
});

function goHome() {
  window.scrollTo({ top: 0, behavior: 'instant' });
  currentCat = '/category/all/';
  document.querySelectorAll('.cat-tab').forEach(x => x.classList.remove('active'));
  document.querySelector('.cat-tab[data-cat="/category/all/"]').classList.add('active');
  loadCatalog(false);
}

function doSearch() {
  const q = qInput.value.trim();
  if (!q) return;
  grid.innerHTML = '<div class="loading">กำลังค้นหา...</div>';
  fetch('/api/search?q=' + encodeURIComponent(q))
    .then(r => r.json())
    .then(data => {
      grid.innerHTML = '';
      if (!data.metas || !data.metas.length) {
        grid.innerHTML = '<div class="loading">ไม่พบรายการ</div>';
        return;
      }
      data.metas.forEach((m, i) => renderCard(m, false, i));
    })
    .catch(e => {
      grid.innerHTML = '<div class="loading">Error: ' + e.message + '</div>';
    });
}

loadCatalog(false);
</script>
</body>
</html>`);
});

// ---------------- Start ----------------
const PORT = process.env.PORT || 8080;
app.listen(PORT, () => {
  console.log(`Shortseries Web TV running on http://localhost:${PORT}`);
});
