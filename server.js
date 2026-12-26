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

// ---------------- Meta API ----------------
app.get('/api/meta/:slug', async (req, res) => {
  try {
    const slug = req.params.slug;
    const cacheKey = `meta:${slug}`;
    const cached = getCache(cacheKey);
    if (cached) return res.json(cached);

    const html = await fetchHtml(`${BASE_URL}/watch/?series_id=${slug}`);
    const m = html.match(/const\s+seriesData\s*=\s*(\{[\s\S]*?\});/);
    if (!m) return res.json({ episodes: [], total: 0, error: 'seriesData not found' });

    let seriesData;
    try { seriesData = JSON.parse(m[1]); } catch (e) {
      return res.json({ episodes: [], total: 0, error: 'parse error: ' + e.message });
    }

    let displayTitle = seriesData.title || slug;
    if (displayTitle.toLowerCase().endsWith('th')) displayTitle = displayTitle.slice(0, -2).trim() + ' พากย์ไทย';
    else if (displayTitle.toLowerCase().endsWith('sub')) displayTitle = displayTitle.slice(0, -3).trim() + ' ซับไทย';

    const episodes = (seriesData.episodes || []).map(ep => ({
      ep: String(ep.episode_number),
      id: String(ep.id),
      title: 'ตอนที่ ' + ep.episode_number
    }));

    let poster = seriesData.poster_url || seriesData.jpg_url || '';
    if (poster && !poster.startsWith('http')) poster = BASE_URL + '/' + poster.replace(/^\/+/, '');

    const result = { slug, name: displayTitle, poster, total: episodes.length, episodes };
    setCache(cacheKey, result);
    res.json(result);
  } catch (e) {
    res.json({ episodes: [], total: 0, error: e.message });
  }
});

// ---------------- Stream API ----------------
app.get('/api/stream/:slug/:ep', async (req, res) => {
  try {
    const { slug, ep } = req.params;
    const cacheKey = `stream:${slug}:${ep}`;
    const cached = getCache(cacheKey);
    if (cached) return res.json(cached);

    const pageUrl = `${BASE_URL}/watch/?series_id=${slug}&ep=${ep}`;
    const url = `${BASE_URL}/watch/playseries.php?series_id=${encodeURIComponent(slug)}&ep=${encodeURIComponent(ep)}`;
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

// ---------------- Proxy (mp4/m3u8 + Range) 🔧 ----------------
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
    // 🔧 ส่ง Range ต่อ (สำคัญสำหรับ Safari/iOS + seek + Android WebView)
    if (req.headers.range) headers['Range'] = req.headers.range;

    const r = await axios.get(target, {
      responseType: 'stream',
      headers,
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
            return `URI="/proxy?url=${encodeURIComponent(abs)}&ref=${encodeURIComponent(ref)}"`;
          });
        }
        if (line.startsWith('#')) return line;
        const abs = new URL(line, base).toString();
        return `/proxy?url=${encodeURIComponent(abs)}&ref=${encodeURIComponent(ref)}`;
      };
      const rewritten = text.split('\n').map(rewrite).join('\n');
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'no-cache');
      return res.send(rewritten);
    }

    // 🔧 บังคับ Content-Type (กัน octet-stream ทำให้ browser ไม่เล่น)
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

  /* Player */
  #player{position:fixed;inset:0;background:#000;display:none;flex-direction:column;z-index:999}
  #videoWrap{flex:1;background:#000;position:relative;display:flex;align-items:center;justify-content:center}
  #video{width:100%;height:100%;background:#000;outline:none;object-fit:contain}
  #floatingBar{position:absolute;top:14px;left:14px;right:14px;display:flex;justify-content:space-between;align-items:center;gap:10px;z-index:30;pointer-events:none}
  body.is-fullscreen #floatingBar,
  body.is-fullscreen #status,
  body.is-fullscreen #tvControls { display:none !important; }
  #floatingBar button{pointer-events:auto;background:rgba(0,0,0,.75);color:#fff;border:2px solid transparent;padding:10px 16px;border-radius:10px;font-size:14px;font-weight:700;cursor:pointer;backdrop-filter:blur(6px);font-family:inherit}
  #floatingBar button:focus{outline:none;border-color:#fff;background:#6c5ce7;box-shadow:0 0 0 4px rgba(108,92,231,.6);transform:scale(1.08)}
  #btnBackEp{background:rgba(52,152,219,.85) !important}
  #btnHomePlay{background:rgba(108,92,231,.9) !important}
  .pTitle{color:#fff;font-size:14px;font-weight:600;background:rgba(0,0,0,.65);padding:8px 14px;border-radius:10px;max-width:60%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;pointer-events:none}
  #status{position:absolute;top:70px;left:14px;background:rgba(0,0,0,.85);padding:10px 14px;border-radius:8px;font-size:13px;display:none;max-width:85%;z-index:20}
  #bottomPanel{background:#0f1520;border-top:1px solid #1e293b;max-height:34vh;overflow-y:auto}
  #eps{display:flex;flex-wrap:wrap;gap:8px;padding:10px 14px}
  #eps button{background:#1e293b;color:#e8eaf0;border:2px solid transparent;padding:10px 16px;border-radius:8px;font-size:13px;cursor:pointer;font-weight:500;font-family:inherit}
  #eps button:focus{outline:none;border-color:#fff;box-shadow:0 0 0 3px rgba(108,92,231,.6);background:#2a3548;transform:scale(1.05)}
  #eps button.active{background:linear-gradient(135deg,#ff8fb1,#a78bfa);color:#1a1625;font-weight:700}
  #tvControls{display:none;position:absolute;bottom:14px;left:50%;transform:translateX(-50%);background:rgba(0,0,0,.85);padding:8px 14px;border-radius:10px;gap:8px;z-index:25;align-items:center}
  #tvControls button{background:#1e293b;color:#fff;border:2px solid transparent;padding:8px 14px;border-radius:8px;font-size:15px;cursor:pointer;font-family:inherit}
  #tvControls button:focus{outline:none;border-color:#fff;background:#6c5ce7;transform:scale(1.1)}

  /* Auto Fullscreen (Portrait / แนวตั้ง) */
  body.is-fullscreen #videoWrap{position:fixed;inset:0;z-index:9999}
  body.is-fullscreen #video{
    width:100vw;
    height:100vh;
    object-fit:contain;
    max-width:100vw;
    max-height:100vh;
  }
  body.is-fullscreen #bottomPanel{display:none !important}
  body.is-fullscreen{padding:0;overflow:hidden}

  /* EP Select Mode */
  body.in-ep-select #videoWrap{ flex: 0 0 40%; height: 40vh; position: static; }
  body.in-ep-select #video{ width:100%; height:100%; object-fit:contain; }
  body.in-ep-select #bottomPanel{ max-height: 60vh; flex: 1; display:block !important; }
</style>
<script src="https://cdn.jsdelivr.net/npm/hls.js@1.5.17"></script>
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

<div id="player">
  <div id="videoWrap">
    <div id="floatingBar">
      <button id="btnBackEp" tabindex="0">⬅ กลับไปเลือกตอน</button>
      <div class="pTitle" id="pTitle">กำลังเล่น</div>
      <button id="btnHomePlay" tabindex="0">🏠 HOME</button>
    </div>
    <video id="video" controls playsinline preload="metadata" crossorigin="anonymous" tabindex="0"
           controlsList="nodownload nofullscreen noremoteplayback"></video>
    <div id="status"></div>
    <div id="tvControls">
      <button id="btnRew" tabindex="0">⏪ 10s</button>
      <button id="btnPlay" tabindex="0">▶</button>
      <button id="btnFwd" tabindex="0">10s ⏩</button>
      <button id="btnFS" tabindex="0">⛶ เต็มจอ</button>
    </div>
  </div>
  <div id="bottomPanel"><div id="eps"></div></div>
</div>

<script>
let currentSeriesSlug='', currentEpNum=1, currentSeriesName='', currentSeriesPoster='', currentTotalEps=0;
let currentRef='', hls=null;
let currentCat='/category/all/', currentPage=1, loading=false;
let lastFocusedCard = null;

const grid=document.getElementById('grid'), player=document.getElementById('player'),
      video=document.getElementById('video'), epsBox=document.getElementById('eps'),
      statusBox=document.getElementById('status'),
      pTitle=document.getElementById('pTitle'), qInput=document.getElementById('q'),
      tvControls=document.getElementById('tvControls'),
      btnPlay=document.getElementById('btnPlay'), btnRew=document.getElementById('btnRew'),
      btnFwd=document.getElementById('btnFwd'), btnFS=document.getElementById('btnFS'),
      btnBackEp=document.getElementById('btnBackEp'), btnHomePlay=document.getElementById('btnHomePlay');

function showStatus(m){ if(!m){statusBox.style.display='none';return;} statusBox.textContent=m; statusBox.style.display='block'; }
function hideNativeControls(){ video.controls = false; }
function showNativeControls(){ video.controls = true; }

// 🔧 ตรวจ iOS/Safari + native HLS
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const canNativeHls = video.canPlayType('application/vnd.apple.mpegurl') !== '';

// 🔧 ล็อกหน้าจอแนวตั้ง (Portrait) สำหรับซีรี่ย์แนวตั้ง
async function autoFullscreen(){
  try {
    if(document.fullscreenElement) return;
    const el = document.documentElement;
    if(el.requestFullscreen){ await el.requestFullscreen({ navigationUI: 'hide' }).catch(()=>{}); }
    if(!document.fullscreenElement && video.webkitEnterFullscreen){ video.webkitEnterFullscreen(); }
    if(screen.orientation && screen.orientation.lock){
      screen.orientation.lock('portrait').catch(()=>{});
    }
    document.body.classList.add('is-fullscreen');
  } catch(_) {}
}
async function enterFullscreen(){ await autoFullscreen(); }
function exitFullscreen(){
  if(document.fullscreenElement) document.exitFullscreen().catch(()=>{});
  if(screen.orientation && screen.orientation.unlock) screen.orientation.unlock();
  document.body.classList.remove('is-fullscreen');
  showNativeControls();
}

function renderCard(m, append, i){
  const d = document.createElement('div');
  d.className = 'card'; d.tabIndex = 0;
  let badges = '';
  if (m.lang === 'dub') badges += '<span class="lang-badge dub">พากย์ไทย</span>';
  else if (m.lang === 'sub') badges += '<span class="lang-badge sub">ซับไทย</span>';
  const proxiedPoster = m.poster ? '/proxy-img?url=' + encodeURIComponent(m.poster) : '';
  const imgHtml = proxiedPoster ? '<img src="'+proxiedPoster+'" loading="lazy" onerror="this.style.display=\\'none\\'">' : '';
  d.innerHTML = '<div class="poster">'+badges+imgHtml+'</div><div class="t">'+m.name+'</div>';
  d.onclick = ()=> openMeta(m.slug, 1, m.name, m.poster);
  d.onkeydown = (e)=>{ if(e.key==='Enter'){ e.preventDefault(); openMeta(m.slug, 1, m.name, m.poster); } };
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
  try { video.pause(); } catch(_) {}
  if(hls){ hls.destroy(); hls=null; }
  video.removeAttribute('src');
  player.style.display='none'; tvControls.style.display='none';
  exitFullscreen();
  setTimeout(()=>{
    window.scrollTo({top:0, behavior:'instant'});
    const firstCard = lastFocusedCard || grid.querySelector('.card');
    if(firstCard) firstCard.focus();
  }, 150);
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

async function openMeta(slug, startEp=1, seriesName='', poster=''){
  currentSeriesSlug = slug;
  currentRef = 'https://rongyok.com/watch/?series_id=' + slug;
  currentSeriesName = seriesName || slug;
  currentSeriesPoster = poster || '';
  epsBox.innerHTML = 'กำลังโหลดตอน...';
  player.style.display = 'flex';
  pTitle.textContent = currentSeriesName;
  document.body.classList.remove('in-ep-select');
  try { video.pause(); } catch(_) {}
  video.removeAttribute('src');
  video.style.display = '';
  if(hls){ hls.destroy(); hls=null; }
  try {
    const res = await fetch('/api/meta/' + encodeURIComponent(slug)).then(r => r.json());
    currentTotalEps = res.total || 0;
    epsBox.innerHTML = '';
    if (!res.episodes || !res.episodes.length) {
      epsBox.innerHTML = '<span style="color:#8b7fa3">ไม่พบตอน</span>';
      return;
    }
    let targetBtn = null;
    res.episodes.forEach((ep) => {
      const b = document.createElement('button');
      b.textContent = ep.title; b.dataset.epNum = ep.ep; b.tabIndex = 0;
      b.onclick = () => {
        document.querySelectorAll('#eps button').forEach(x => x.classList.remove('active'));
        b.classList.add('active');
        document.body.classList.remove('in-ep-select');
        playEp(slug, ep.ep, ep.title);
      };
      epsBox.appendChild(b);
      if (String(ep.ep) === String(startEp)) targetBtn = b;
    });
    if (targetBtn) { targetBtn.classList.add('active'); targetBtn.focus(); playEp(slug, targetBtn.dataset.epNum, targetBtn.textContent); }
    else if (epsBox.querySelector('button')) { const first = epsBox.querySelector('button'); first.focus(); playEp(slug, first.dataset.epNum, first.textContent); }
  } catch(e) {
    epsBox.innerHTML = '<span style="color:#e74c3c">Error: '+e.message+'</span>';
  }
}

function backToEpisodes(){
  if (document.fullscreenElement) document.exitFullscreen();
  document.body.classList.add('in-ep-select');
  video.style.display = '';
  showNativeControls();
  showStatus('เลือกตอนที่ต้องการเล่นด้านล่าง');
  const active = epsBox.querySelector('button.active') || epsBox.querySelector('button');
  if (active) { active.focus(); active.scrollIntoView({behavior:'smooth', block:'center'}); }
}

// 🔧 playEp: รองรับ iOS native HLS + fallback + แสดง error code ชัดเจน
async function playEp(slug, epNum, epTitle){
  currentEpNum = epNum;
  pTitle.textContent = epTitle || ('ตอนที่ ' + epNum);
  video.style.display = '';
  document.body.classList.remove('in-ep-select');
  showStatus('กำลังดึงลิงก์เล่น...');
  try { video.pause(); } catch(_) {}
  if(hls){ hls.destroy(); hls=null; }
  video.removeAttribute('src');
  try { video.load(); } catch(_) {}

  try {
    const res = await fetch('/api/stream/' + encodeURIComponent(slug) + '/' + encodeURIComponent(epNum)).then(r => r.json());
    if (!res.url) { showStatus('ดึงลิงก์ไม่ได้: ' + (res.error || 'ไม่พบวิดีโอ')); return; }
    const proxied = '/proxy?url=' + encodeURIComponent(res.url) + '&ref=' + encodeURIComponent(res.referer || currentRef);
    const isM3u8 = /\.m3u8(\?|$)/i.test(res.url);
    showStatus('กำลังเล่น...');

    const onReady = async () => {
      showStatus('');
      try { await video.play(); } catch(_) {}
      await autoFullscreen();
      setTimeout(()=>{ try{video.focus();}catch(_){} }, 300);
    };

    const showErr = () => {
      const err = video.error;
      let detail = 'MIME/format';
      if (err) detail += ' (code=' + err.code + (err.message ? ', ' + err.message : '') + ')';
      showStatus('เล่นวิดีโอไม่ได้: ' + detail + ' — url=' + res.url.slice(0, 80));
    };

    if (isM3u8) {
      // 🔧 iOS/Safari ใช้ native HLS ก่อน
      if (isIOS || (canNativeHls && !Hls.isSupported())) {
        video.src = proxied;
        video.onloadedmetadata = onReady;
        video.onerror = showErr;
      } else if (Hls.isSupported()) {
        hls = new Hls({ xhrSetup: (xhr) => { xhr.withCredentials = false; } });
        hls.loadSource(proxied); hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, onReady);
        hls.on(Hls.Events.ERROR, (_, data) => {
          if (data.fatal) {
            console.warn('HLS fatal:', data.type, data.details);
            try { hls.destroy(); hls=null; } catch(_) {}
            if (canNativeHls) {
              video.src = proxied;
              video.onloadedmetadata = onReady;
              video.onerror = showErr;
            } else {
              showStatus('HLS Error: ' + data.type + ' / ' + data.details);
            }
          }
        });
      } else {
        showStatus('Browser นี้ไม่รองรับ HLS');
      }
    } else {
      // MP4 / อื่นๆ
      video.src = proxied;
      video.onloadedmetadata = onReady;
      video.onerror = showErr;
    }
  } catch(e) { showStatus('Error: ' + e.message); }
}

btnBackEp.onclick = ()=> backToEpisodes();
btnHomePlay.onclick = ()=> goHome();
btnPlay.onclick = ()=>{ if(video.paused) video.play(); else video.pause(); };
btnRew.onclick = ()=>{ video.currentTime = Math.max(0, video.currentTime - 10); };
btnFwd.onclick = ()=>{ video.currentTime = Math.min(video.duration || 1e9, video.currentTime + 10); };
btnFS.onclick = ()=>{ if(document.fullscreenElement) exitFullscreen(); else enterFullscreen(); };

video.addEventListener('play', async ()=>{
  btnPlay.textContent = '⏸';
  if(document.fullscreenElement || document.body.classList.contains('is-fullscreen')) video.controls = false;
  if(!document.fullscreenElement) await autoFullscreen();
});
video.addEventListener('pause', ()=>{ btnPlay.textContent = '▶'; });

document.addEventListener('fullscreenchange', ()=>{
  if(document.fullscreenElement){ document.body.classList.add('is-fullscreen'); hideNativeControls(); }
  else { document.body.classList.remove('is-fullscreen'); showNativeControls(); }
});

document.addEventListener('keydown', (e)=>{
  if(e.key==='Home' || e.keyCode===3){ e.preventDefault(); goHome(); return; }
  if(e.key==='Escape' || e.key==='GoBack' || e.key==='Backspace' || e.keyCode===4){
    if(document.fullscreenElement){ e.preventDefault(); exitFullscreen(); return; }
    if(player.style.display==='flex'){
      if(document.body.classList.contains('in-ep-select')){ document.body.classList.remove('in-ep-select'); return; }
      e.preventDefault(); backToEpisodes(); return;
    }
  }
  if(e.key==='MediaPlayPause'){ e.preventDefault(); if(video.paused) video.play(); else video.pause(); return; }
  if(e.key==='MediaRewind'){ e.preventDefault(); video.currentTime = Math.max(0, video.currentTime - 10); return; }
  if(e.key==='MediaFastForward'){ e.preventDefault(); video.currentTime = Math.min(video.duration||1e9, video.currentTime + 10); return; }
  if(document.activeElement===qInput && e.key==='Enter'){ e.preventDefault(); doSearch(); return; }
  if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)){
    const el = document.activeElement;
    if(el && el.classList && el.classList.contains('card')) lastFocusedCard = el;
  }
});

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
