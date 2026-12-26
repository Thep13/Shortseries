const express = require('express');
const axios = require('axios');
const cheerio = require('cheerio');
const cors = require('cors');

const app = express();
app.use(cors());

const BASE_URL = 'https://rongyok.com';
const UA = 'Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';

let cookieJar = '';

function saveCookies(setCookie) {
  if (!setCookie) return;
  const arr = Array.isArray(setCookie) ? setCookie : [setCookie];
  const map = new Map();
  cookieJar.split('; ').filter(Boolean).forEach(c => {
    const i = c.indexOf('=');
    if (i > 0) map.set(c.slice(0, i), c.slice(i + 1));
  });
  arr.forEach(c => {
    const part = c.split(';')[0];
    const i = part.indexOf('=');
    if (i > 0) map.set(part.slice(0, i), part.slice(i + 1));
  });
  cookieJar = Array.from(map.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
}

async function fetchHtml(url, referer = BASE_URL + '/') {
  const headers = {
    'User-Agent': UA,
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'th-TH,th;q=0.9,en;q=0.8',
    'Referer': referer,
    'Cookie': cookieJar
  };
  const res = await axios.get(url, { headers, timeout: 30000, maxRedirects: 5, validateStatus: () => true });
  saveCookies(res.headers && res.headers['set-cookie']);
  return typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
}

async function fetchJson(url, referer = BASE_URL + '/') {
  const headers = {
    'User-Agent': UA,
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'th-TH,th;q=0.9,en;q=0.8',
    'Referer': referer,
    'X-Requested-With': 'XMLHttpRequest',
    'Cookie': cookieJar
  };
  const res = await axios.get(url, { headers, timeout: 25000, maxRedirects: 5, validateStatus: () => true });
  saveCookies(res.headers && res.headers['set-cookie']);
  return res.data;
}

function cleanText(t) {
  return (t || '').replace(/\\\//g, '/').replace(/\\u0026/g, '&').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
}

app.get('/', (req, res) => {
  res.send(`<!DOCTYPE html>
<html lang="th">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<title>RongYok TV</title>
<link href="https://vjs.zencdn.net/8.10.0/video-js.css" rel="stylesheet">
<script src="https://vjs.zencdn.net/8.10.0/video.min.js"></script>
<style>
  *{box-sizing:border-box}
  html,body{margin:0;padding:0}
  body{background:#0f0f12;color:#eee;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;padding:14px;outline:none;overflow-x:hidden}
  h1{font-size:22px;margin:6px 0 14px;display:flex;align-items:center;gap:10px;flex-wrap:wrap}
  .top-btn{background:#6c5ce7;color:#fff;border:2px solid transparent;padding:8px 16px;border-radius:8px;font-weight:700;cursor:pointer;font-size:14px}
  .top-btn:focus{outline:none;border-color:#fff;box-shadow:0 0 0 4px rgba(108,92,231,.6);transform:scale(1.06)}
  .hist-btn{background:#e84393 !important}
  .hist-btn:focus{box-shadow:0 0 0 4px rgba(232,67,147,.6) !important}
  .search{display:flex;gap:8px;margin-bottom:12px}
  .search input{flex:1;padding:10px;border-radius:8px;border:2px solid #333;background:#1a1a1f;color:#fff;font-size:14px}
  .search input:focus{outline:none;border-color:#6c5ce7}
  .search button{padding:10px 14px;border-radius:8px;border:2px solid transparent;background:#6c5ce7;color:#fff;font-weight:600;cursor:pointer}
  .search button:focus{outline:none;border-color:#fff}

  #catTabs{display:flex;gap:8px;margin-bottom:14px;flex-wrap:wrap}
  .cat-tab{background:#2a2a33;color:#eee;border:2px solid transparent;padding:8px 14px;border-radius:8px;font-size:13px;font-weight:600;cursor:pointer}
  .cat-tab:focus{outline:none;border-color:#fff;background:#3b3b46;transform:scale(1.05)}
  .cat-tab.active{background:#6c5ce7;color:#fff}

  .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:12px}
  .card{background:#1b1b20;border-radius:10px;overflow:hidden;cursor:pointer;border:3px solid transparent;transition:transform .15s,border-color .15s}
  .card:focus{outline:none;border-color:#6c5ce7;transform:scale(1.05);box-shadow:0 0 0 4px rgba(108,92,231,.4);z-index:1}
  .card .poster{width:100%;aspect-ratio:2/3;background:#26262e;display:flex;align-items:center;justify-content:center;color:#555;font-size:12px;position:relative;overflow:hidden}
  .card img{width:100%;height:100%;object-fit:cover;display:block}
  .card .t{padding:8px;font-size:13px;line-height:1.3}
  .card .lang-badge{position:absolute;top:6px;right:6px;padding:3px 8px;border-radius:6px;font-size:11px;font-weight:700;color:#fff;z-index:2;box-shadow:0 2px 6px rgba(0,0,0,.4)}
  .card .lang-badge.dub{background:#1e88e5}
  .card .lang-badge.sub{background:#10b981}

  #player{position:fixed;inset:0;background:#000;display:none;flex-direction:column;z-index:999}
  #videoWrap{flex:1;background:#000;position:relative;display:flex;align-items:center;justify-content:center;min-height:0}
  #video{width:100%;height:100%;background:#000;outline:none;object-fit:contain}

  #floatingBar{position:absolute;top:14px;left:14px;right:14px;display:flex;justify-content:space-between;align-items:center;gap:10px;z-index:30;pointer-events:none;flex-wrap:wrap}
  body.is-fullscreen #floatingBar, body.is-fullscreen #tvControls, body.is-fullscreen #status { display:none !important; }
  #floatingBar button{pointer-events:auto;background:rgba(0,0,0,.75);color:#fff;border:2px solid transparent;padding:10px 16px;border-radius:10px;font-size:14px;font-weight:700;cursor:pointer;backdrop-filter:blur(6px)}
  #floatingBar button:focus{outline:none;border-color:#fff;background:#6c5ce7;box-shadow:0 0 0 4px rgba(108,92,231,.6);transform:scale(1.08)}
  #btnBackEp{background:rgba(52,152,219,.85) !important}
  #btnHomePlay{background:rgba(108,92,231,.9) !important}
  #btnWiseplay{background:rgba(16,185,129,.9) !important}
  #btnCopyM3u8{background:rgba(139,92,246,.9) !important}
  .pTitle{color:#fff;font-size:14px;font-weight:600;background:rgba(0,0,0,.65);padding:8px 14px;border-radius:10px;max-width:60%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;pointer-events:none}
  #status{position:absolute;top:70px;left:14px;background:rgba(0,0,0,.85);padding:10px 14px;border-radius:8px;font-size:13px;display:none;max-width:85%;z-index:20}

  #bottomPanel{background:#111;border-top:1px solid #222;max-height:34vh;overflow-y:auto;transition:max-height .3s}
  #eps{display:flex;flex-wrap:wrap;gap:8px;padding:10px 14px}
  #eps button{background:#2a2a33;color:#eee;border:2px solid transparent;padding:10px 16px;border-radius:6px;font-size:13px;cursor:pointer;font-weight:500}
  #eps button:focus{outline:none;border-color:#fff;box-shadow:0 0 0 3px rgba(108,92,231,.6);background:#3b3b46;transform:scale(1.05)}
  #eps button.active{background:#6c5ce7;color:#fff;font-weight:700}

  #tvControls{display:none;position:absolute;bottom:14px;left:50%;transform:translateX(-50%);background:rgba(0,0,0,.85);padding:8px 14px;border-radius:10px;gap:8px;z-index:25;align-items:center}
  #tvControls button{background:#2a2a33;color:#fff;border:2px solid transparent;padding:8px 14px;border-radius:8px;font-size:15px;cursor:pointer}
  #tvControls button:focus{outline:none;border-color:#fff;background:#6c5ce7;transform:scale(1.1)}

  #loadMoreBtn{grid-column:1/-1;padding:12px;border-radius:8px;border:2px solid transparent;background:#6c5ce7;color:#fff;font-size:14px;font-weight:600;margin-top:10px;cursor:pointer}
  #loadMoreBtn:focus{outline:none;border-color:#fff;box-shadow:0 0 0 3px rgba(108,92,231,.5)}

  body.in-ep-select #videoWrap{flex:0 0 40%; height:40vh}
  body.in-ep-select #bottomPanel{max-height:60vh;flex:1}
  body.in-ep-select #floatingBar{top:8px}

  #historyModal{position:fixed;inset:0;background:rgba(0,0,0,.9);display:none;z-index:2000;flex-direction:column;padding:14px;overflow-y:auto}
  .hist-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;gap:10px;flex-wrap:wrap}
  .hist-head h2{margin:0;font-size:20px}
  .hist-head button{background:#2a2a33;color:#fff;border:2px solid transparent;padding:8px 14px;border-radius:8px;cursor:pointer;font-weight:600}
  .hist-head button:focus{outline:none;border-color:#fff;background:#6c5ce7}
  .hist-head .clear-all{background:#e74c3c}
  .hist-list{display:flex;flex-direction:column;gap:10px}
  .hist-item{background:#1b1b20;border:2px solid transparent;border-radius:10px;padding:10px;display:flex;gap:12px;align-items:center;cursor:pointer}
  .hist-item:focus{outline:none;border-color:#e84393;box-shadow:0 0 0 4px rgba(232,67,147,.4);transform:scale(1.02)}
  .hist-item img{width:60px;height:80px;object-fit:cover;border-radius:6px;flex-shrink:0}
  .hist-info{flex:1;min-width:0}
  .hist-info h3{margin:0 0 4px;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .hist-meta{font-size:12px;color:#aaa;display:flex;gap:8px;flex-wrap:wrap;margin-bottom:6px}
  .hist-badge{background:#e84393;color:#fff;padding:2px 8px;border-radius:6px;font-size:11px;font-weight:700}
  .hist-prog{height:4px;background:#333;border-radius:2px;overflow:hidden}
  .hist-prog > div{height:100%;background:linear-gradient(90deg,#e84393,#ff6b9d)}
  .hist-empty{text-align:center;color:#777;padding:40px 20px;font-size:14px}
</style>
</head>
<body>
<h1>
  <button class="top-btn" onclick="goHome()" tabindex="0">🏠 HOME</button>
  <button class="top-btn hist-btn" onclick="openHistory()" tabindex="0">📜 ประวัติการดู</button>
  RongYok TV
</h1>
<div class="search">
  <input id="q" placeholder="ค้นหาหนังสั้นจีน..." tabindex="0" />
  <button onclick="doSearch()" tabindex="0">ค้นหา</button>
</div>
<div id="catTabs">
  <button class="cat-tab" data-cat="all" tabindex="0">ทั้งหมด</button>
  <button class="cat-tab" data-cat="new" tabindex="0">มาใหม่</button>
  <button class="cat-tab" data-cat="popular" tabindex="0">ยอดนิยม</button>
  <button class="cat-tab" data-cat="thai" tabindex="0">พากย์ไทย</button>
  <button class="cat-tab" data-cat="sub" tabindex="0">ซับไทย</button>
</div>
<div id="grid" class="grid">กำลังโหลด...</div>

<div id="player">
  <div id="videoWrap">
    <div id="floatingBar">
      <button id="btnBackEp" tabindex="0">⬅ กลับไปเลือกตอน</button>
      <div class="pTitle" id="pTitle">กำลังเล่น</div>
      <button id="btnWiseplay" tabindex="0">📺 เปิด Wiseplay</button>
      <button id="btnCopyM3u8" tabindex="0">📋 Copy m3u8</button>
      <button id="btnHomePlay" tabindex="0">🏠 HOME</button>
    </div>
    <video id="video" class="video-js vjs-default-skin" controls playsinline preload="auto" width="100%" height="100%"></video>
    <div id="status"></div>
    <div id="tvControls">
      <button id="btnRew" tabindex="0">⏪ 10s</button>
      <button id="btnPlay" tabindex="0">▶</button>
      <button id="btnFwd" tabindex="0">10s ⏩</button>
      <button id="btnFS" tabindex="0">⛶ เต็มจอ</button>
    </div>
  </div>
  <div id="bottomPanel">
    <div id="eps"></div>
  </div>
</div>

<div id="historyModal">
  <div class="hist-head">
    <h2>📜 ประวัติการดู</h2>
    <div style="display:flex;gap:8px">
      <button class="clear-all" onclick="clearHistory()" tabindex="0">🗑 ล้างประวัติ</button>
      <button onclick="closeHistory()" tabindex="0">✕ ปิด</button>
    </div>
  </div>
  <div id="historyList" class="hist-list"></div>
</div>

<script>
let currentSeriesId='', currentEpNum=1, currentSeriesName='', currentSeriesPoster='', currentTotalEps=0;
let currentRef='', hls=null, currentM3u8='';
let currentSearch='', currentPage=1, currentCat='all', loading=false;
let lastFocusedCard = null;

const grid=document.getElementById('grid'), player=document.getElementById('player'),
      video=document.getElementById('video'), epsBox=document.getElementById('eps'),
      statusBox=document.getElementById('status'),
      pTitle=document.getElementById('pTitle'), qInput=document.getElementById('q'),
      tvControls=document.getElementById('tvControls'),
      btnPlay=document.getElementById('btnPlay'), btnRew=document.getElementById('btnRew'),
      btnFwd=document.getElementById('btnFwd'), btnFS=document.getElementById('btnFS'),
      btnBackEp=document.getElementById('btnBackEp'), btnHomePlay=document.getElementById('btnHomePlay'),
      btnWiseplay=document.getElementById('btnWiseplay'), btnCopyM3u8=document.getElementById('btnCopyM3u8'),
      historyModal=document.getElementById('historyModal'), historyList=document.getElementById('historyList');

function showStatus(m){ if(!m){statusBox.style.display='none';return;} statusBox.textContent=m; statusBox.style.display='block'; }
function isTV(){ return /TV|Android TV|SmartTV|BRAVIA|Web0S/i.test(navigator.userAgent) || window.innerWidth > 1200; }

const HIST_KEY = 'rongyok_history_v1';
function getHistory(){ try { return JSON.parse(localStorage.getItem(HIST_KEY) || '[]'); } catch(_) { return []; } }
function saveHistory(list){ try { localStorage.setItem(HIST_KEY, JSON.stringify(list)); } catch(_) {} }
function recordHistory(seriesId, seriesName, poster, epNum, totalEps){
  const list = getHistory();
  const idx = list.findIndex(h => h.seriesId === String(seriesId));
  const item = { seriesId: String(seriesId), name: seriesName || ('ซีรี่ย์ #'+seriesId), poster: poster || '', ep: epNum, total: totalEps || 0, time: Date.now() };
  if (idx >= 0) list.splice(idx, 1);
  list.unshift(item);
  if (list.length > 20) list.length = 20;
  saveHistory(list);
}
function formatTimeAgo(ts){
  const diff = Date.now() - ts;
  const min = Math.floor(diff/60000);
  if (min < 1) return 'เมื่อสักครู่';
  if (min < 60) return min + ' นาทีที่แล้ว';
  const hr = Math.floor(min/60);
  if (hr < 24) return hr + ' ชั่วโมงที่แล้ว';
  return Math.floor(hr/24) + ' วันที่แล้ว';
}
function openHistory(){
  const list = getHistory();
  historyList.innerHTML = '';
  if (!list.length){
    historyList.innerHTML = '<div class="hist-empty">ยังไม่มีประวัติการดู<br>กดเล่นตอนใดตอนหนึ่งเพื่อบันทึกอัตโนมัติ</div>';
  } else {
    list.forEach(h => {
      const pct = h.total > 0 ? Math.min(100, Math.round((h.ep / h.total) * 100)) : 0;
      const d = document.createElement('div');
      d.className = 'hist-item'; d.tabIndex = 0;
      const posterHtml = h.poster ? '<img src="'+h.poster+'" onerror="this.style.display=\\'none\\'">' : '<div style="width:60px;height:80px;background:#333;border-radius:6px"></div>';
      d.innerHTML = posterHtml +
        '<div class="hist-info">' +
          '<h3>'+h.name+'</h3>' +
          '<div class="hist-meta">' +
            '<span class="hist-badge">ตอนที่ '+h.ep+'</span>' +
            (h.total ? '<span>ทั้งหมด '+h.total+' ตอน</span>' : '') +
            '<span>'+formatTimeAgo(h.time)+'</span>' +
          '</div>' +
          '<div class="hist-prog"><div style="width:'+pct+'%"></div></div>' +
        '</div>';
      d.onclick = ()=>{ closeHistory(); openMeta(h.seriesId, h.ep, h.name, h.poster); };
      d.onkeydown = (e)=>{ if(e.key==='Enter'){ e.preventDefault(); closeHistory(); openMeta(h.seriesId, h.ep, h.name, h.poster); } };
      historyList.appendChild(d);
    });
  }
  historyModal.style.display = 'flex';
}
function closeHistory(){ historyModal.style.display = 'none'; }
function clearHistory(){ if (confirm('ล้างประวัติการดูทั้งหมด?')){ saveHistory([]); openHistory(); } }

function loadCatalog(search, append=false){
  if(loading) return;
  loading=true;
  if(!append){ currentSearch=search||''; currentPage=1; grid.innerHTML='กำลังโหลด...'; }
  const params=new URLSearchParams();
  if(currentSearch) params.set('search', currentSearch);
  params.set('cat', currentCat);
  params.set('page', currentPage);
  fetch('/api/catalog?'+params.toString()).then(r=>r.json()).then(data=>{
    loading=false;
    if(!append) grid.innerHTML='';
    if(!append && (!data.metas||!data.metas.length)){
      grid.innerHTML='<div style="padding:20px;color:#888">ไม่พบรายการ</div>'; return;
    }
    (data.metas||[]).forEach((m, i)=>{
      const d=document.createElement('div'); d.className='card'; d.tabIndex=0;
      let badgeHtml = '';
      if (m.lang === 'dub') badgeHtml = '<span class="lang-badge dub">พากย์ไทย</span>';
      else if (m.lang === 'sub') badgeHtml = '<span class="lang-badge sub">ซับไทย</span>';
      const imgHtml=m.poster?'<img src="'+m.poster+'" onerror="this.style.display=\\'none\\'">':'<div class="poster">ไม่มีปก</div>';
      d.innerHTML='<div class="poster">'+badgeHtml+imgHtml+'</div><div class="t">'+m.name+'</div>';
      d.onclick=()=>openMeta(m.id, 1, m.name, m.poster);
      d.onkeydown=(e)=>{ if(e.key==='Enter'){ e.preventDefault(); openMeta(m.id, 1, m.name, m.poster); } };
      grid.appendChild(d);
      if(append && i===0) d.focus();
    });
    let btn=document.getElementById('loadMoreBtn');
    if(btn) btn.remove();
    if(data.hasNext){
      btn=document.createElement('button'); btn.id='loadMoreBtn'; btn.textContent='โหลดเพิ่มเติม'; btn.tabIndex=0;
      btn.onclick=()=>{ currentPage+=1; loadCatalog(currentSearch, true); };
      grid.appendChild(btn);
    }
  }).catch(e=>{ loading=false; grid.innerHTML='<div style="padding:20px;color:#e74c3c">Error: '+e.message+'</div>'; });
}

function doSearch(){ loadCatalog(qInput.value.trim(), false); }
loadCatalog('', false);

document.querySelectorAll('.cat-tab').forEach(btn=>{
  btn.onclick = ()=>{
    document.querySelectorAll('.cat-tab').forEach(x=>x.classList.remove('active'));
    btn.classList.add('active');
    currentCat = btn.dataset.cat;
    loadCatalog('', false);
  };
});
document.querySelector('.cat-tab[data-cat="all"]').classList.add('active');

function goHome(){
  document.body.classList.remove('in-ep-select');
  try { video.pause(); } catch(_) {}
  if(hls){ hls.destroy(); hls=null; }
  video.removeAttribute('src');
  currentM3u8 = '';
  player.style.display='none'; tvControls.style.display='none';
  closeHistory();
  if(document.fullscreenElement) document.exitFullscreen().catch(()=>{});
  setTimeout(()=>{
    window.scrollTo({top:0, behavior:'instant'});
    const firstCard = lastFocusedCard || grid.querySelector('.card');
    if(firstCard) firstCard.focus();
  }, 150);
}

function backToEpisodes(){
  if(document.fullscreenElement){
    document.exitFullscreen().catch(()=>{});
    document.body.classList.remove('is-fullscreen');
  }
  document.body.classList.add('in-ep-select');
  video.style.display = '';
  showStatus('กำลังเล่นตอนที่ ' + currentEpNum + ' อยู่ด้านบน');
  const active = epsBox.querySelector('button.active') || epsBox.querySelector('button');
  if(active){ active.focus(); active.scrollIntoView({behavior:'smooth', block:'nearest'}); }
}

async function openMeta(seriesId, startEp=1, seriesName='', poster=''){
  document.body.classList.remove('in-ep-select');
  currentSeriesId=seriesId; currentRef='https://rongyok.com/series/'+seriesId+'/';
  currentSeriesName = seriesName || ('ซีรี่ย์ #'+seriesId);
  currentSeriesPoster = poster || '';
  epsBox.innerHTML='กำลังโหลดตอน...';
  player.style.display='flex';
  pTitle.textContent = currentSeriesName;
  try { video.pause(); } catch(_) {}
  video.removeAttribute('src');
  video.style.display = '';
  if(hls){ hls.destroy(); hls=null; }
  try{
    const res=await fetch('/api/meta/'+encodeURIComponent(seriesId)).then(r=>r.json());
    currentTotalEps = res.episodes ? res.episodes.length : 0;
    epsBox.innerHTML='';
    if(!res.episodes||!res.episodes.length){ epsBox.innerHTML='<span style="color:#888">ไม่พบตอน</span>'; return; }
    let targetBtn = null;
    res.episodes.forEach((ep, i)=>{
      const b=document.createElement('button');
      b.textContent=ep.title; b.dataset.epNum=ep.ep; b.tabIndex=0;
      b.onclick=()=>{
        document.querySelectorAll('#eps button').forEach(x=>x.classList.remove('active'));
        b.classList.add('active');
        playEp(seriesId, ep.ep, ep.title);
      };
      epsBox.appendChild(b);
      if (String(ep.ep) === String(startEp)) targetBtn = b;
    });
    if (targetBtn){ targetBtn.classList.add('active'); targetBtn.focus(); playEp(seriesId, targetBtn.dataset.epNum, targetBtn.textContent); }
    else if (epsBox.querySelector('button')) { const first = epsBox.querySelector('button'); first.focus(); playEp(seriesId, first.dataset.epNum, first.textContent); }
  }catch(e){ epsBox.innerHTML='<span style="color:#e74c3c">Error: '+e.message+'</span>'; }
}

async function enterFullscreen(){
  try {
    const el = document.documentElement;
    if(!document.fullscreenElement){
      if(el.requestFullscreen) await el.requestFullscreen();
      else if(video.webkitEnterFullscreen) video.webkitEnterFullscreen();
    }
    document.body.classList.add('is-fullscreen');
  } catch(_) {}
}
function exitFullscreen(){
  if(document.fullscreenElement) document.exitFullscreen().catch(()=>{});
  document.body.classList.remove('is-fullscreen');
}

function playInBrowser(proxied){
  showStatus('กำลังเล่นในเบราว์เซอร์...');
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const canNativeHls = video.canPlayType('application/vnd.apple.mpegurl') !== '';
  if (isIOS || canNativeHls) {
    video.src = proxied;
    video.onloadedmetadata = async ()=>{ showStatus(''); try { await video.play(); } catch(_) {} };
    video.onerror = ()=> {
      if (window.Hls && Hls.isSupported()) {
        hls = new Hls(); hls.loadSource(proxied); hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, ()=>{ video.play().catch(()=>{}); });
      } else showStatus('เล่นวิดีโอไม่ได้ (MIME/format)');
    };
  } else if (window.Hls && Hls.isSupported()) {
    hls = new Hls({ xhrSetup:(xhr)=>{ xhr.withCredentials=false; } });
    hls.loadSource(proxied); hls.attachMedia(video);
    hls.on(Hls.Events.MANIFEST_PARSED, async ()=>{ showStatus(''); try { await video.play(); } catch(_) {} if(isTV()){ await enterFullscreen(); } });
    hls.on(Hls.Events.ERROR,(_,data)=>{ if(data.fatal) showStatus('HLS Error: '+data.type+' / '+data.details); });
  } else {
    video.src = proxied;
    video.onloadedmetadata = async ()=>{ showStatus(''); try { await video.play(); } catch(_) {} };
    video.onerror = ()=> showStatus('เล่นวิดีโอไม่ได้ (MIME/format)');
  }
}

async function playEp(seriesId, epNum, epTitle){
  if (String(seriesId) === String(currentSeriesId) && String(epNum) === String(currentEpNum) && video.src) {
    document.body.classList.remove('in-ep-select');
    video.style.display = '';
    showStatus('');
    return;
  }
  document.body.classList.remove('in-ep-select');
  currentEpNum=epNum; pTitle.textContent=(epTitle||('ตอนที่ '+epNum));
  video.style.display = '';
  showStatus('กำลังดึงลิงก์เล่น...');
  try { video.pause(); } catch(_) {}
  if(hls){ hls.destroy(); hls=null; }
  recordHistory(seriesId, currentSeriesName, currentSeriesPoster, epNum, currentTotalEps);
  try{
    const res=await fetch('/api/stream/'+encodeURIComponent(seriesId)+'/'+encodeURIComponent(epNum)).then(r=>r.json());
    if(!res.url){ showStatus('ดึงลิงก์ไม่ได้: '+(res.error||'ไม่พบวิดีโอ')); return; }
    currentM3u8 = res.url;
    const proxied = '/proxy?url=' + encodeURIComponent(res.url) + '&ref=' + encodeURIComponent(res.referer || currentRef);
    playInBrowser(proxied);
  }catch(e){ showStatus('Error: '+e.message); }
}

btnBackEp.onclick = ()=> backToEpisodes();
btnHomePlay.onclick = ()=> goHome();
btnPlay.onclick = ()=>{ if(video.paused) video.play(); else video.pause(); };
btnRew.onclick = ()=>{ video.currentTime = Math.max(0, video.currentTime - 10); };
btnFwd.onclick = ()=>{ video.currentTime = Math.min(video.duration || 1e9, video.currentTime + 10); };
btnFS.onclick = ()=>{ if(document.fullscreenElement) exitFullscreen(); else enterFullscreen(); };
video.addEventListener('play', ()=>{ btnPlay.textContent='⏸'; });
video.addEventListener('pause', ()=>{ btnPlay.textContent='▶'; });

btnWiseplay.onclick = ()=>{
  if(!currentM3u8){ alert('ยังไม่มีลิงก์'); return; }
  const proxied = window.location.origin + '/proxy?url=' + encodeURIComponent(currentM3u8) + '&ref=' + encodeURIComponent(currentRef);
  const isHttps = proxied.startsWith('https');
  const hostPath = proxied.replace(/^https?:\/\//, '');
  const intentUrl = 'intent://' + hostPath + '#Intent;scheme=' + (isHttps ? 'https' : 'http') + ';package=com.wiseplay.tv;end';
  navigator.clipboard.writeText(proxied).catch(()=>{});
  window.location.href = intentUrl;
};
btnCopyM3u8.onclick = ()=>{
  if(!currentM3u8){ alert('ยังไม่มีลิงก์'); return; }
  const proxied = window.location.origin + '/proxy?url=' + encodeURIComponent(currentM3u8) + '&ref=' + encodeURIComponent(currentRef);
  navigator.clipboard.writeText(proxied).then(()=>alert('📋 คัดลอกแล้ว! เปิด Wiseplay → เพิ่ม URL')).catch(()=>prompt('Copy URL:', proxied));
};

document.addEventListener('fullscreenchange', ()=>{
  if(document.fullscreenElement) document.body.classList.add('is-fullscreen');
  else document.body.classList.remove('is-fullscreen');
});

document.addEventListener('keydown', (e)=>{
  if(e.key==='Home' || e.keyCode===3){ e.preventDefault(); goHome(); return; }
  if(e.key==='Escape' || e.key==='GoBack' || e.key==='Backspace' || e.keyCode===4){
    if(historyModal.style.display==='flex'){ e.preventDefault(); closeHistory(); return; }
    if(document.fullscreenElement){ e.preventDefault(); exitFullscreen(); return; }
    if(document.body.classList.contains('in-ep-select')){ e.preventDefault(); document.body.classList.remove('in-ep-select'); return; }
    if(player.style.display==='flex'){ e.preventDefault(); backToEpisodes(); return; }
  }
  if(e.key==='MediaPlayPause'){ e.preventDefault(); if(video.paused) video.play(); else video.pause(); return; }
  if(e.key==='MediaRewind'){ e.preventDefault(); video.currentTime = Math.max(0, video.currentTime - 10); return; }
  if(e.key==='MediaFastForward'){ e.preventDefault(); video.currentTime = Math.min(video.duration||1e9, video.currentTime + 10); return; }
  if(document.activeElement===qInput && e.key==='Enter'){ e.preventDefault(); doSearch(); return; }
  if(player.style.display==='flex' && !document.activeElement.closest('#floatingBar') && !document.activeElement.closest('#eps') && !document.activeElement.closest('#tvControls')){
    if(e.key==='ArrowLeft'){ e.preventDefault(); video.currentTime = Math.max(0, video.currentTime - 10); return; }
    if(e.key==='ArrowRight'){ e.preventDefault(); video.currentTime = Math.min(video.duration||1e9, video.currentTime + 10); return; }
  }
  if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)){
    const el = document.activeElement;
    if(el && el.classList && el.classList.contains('card')) lastFocusedCard = el;
  }
});
</script>
</body>
</html>`);
});

app.get('/proxy-img', async (req, res) => {
  try {
    let target = req.query.url;
    if (!target) return res.status(400).send('missing url');
    if (target.startsWith('/')) target = BASE_URL + target;
    if (target.startsWith('//')) target = 'https:' + target;
    try { target = new URL(target).toString(); } catch(_) {}

    const r = await axios.get(target, {
      responseType: 'stream',
      headers: {
        'User-Agent': UA, 'Referer': BASE_URL + '/', 'Origin': BASE_URL,
        'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        'Accept-Language': 'th-TH,th;q=0.9,en;q=0.8'
      },
      timeout: 30000, maxRedirects: 5, validateStatus: () => true
    });
    const ct = r.headers['content-type'] || 'image/webp';
    res.setHeader('Content-Type', ct);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('Access-Control-Allow-Origin', '*');
    r.data.pipe(res);
  } catch (e) {
    res.status(500).send('img proxy error: ' + e.message);
  }
});

app.get('/api/catalog', async (req, res) => {
  try {
    const search = req.query.search;
    const cat = req.query.cat || 'all';
    const page = parseInt(req.query.page, 10) || 1;
    const allowedCats = ['new', 'popular', 'all', 'thai', 'sub'];
    const safeCat = allowedCats.includes(cat) ? cat : 'all';

    let url;
    if (search) {
      url = `${BASE_URL}/search?q=${encodeURIComponent(search)}` + (page > 1 ? `&page=${page}` : '');
    } else {
      url = page > 1
        ? `${BASE_URL}/category/${safeCat}/page/${page}/`
        : `${BASE_URL}/category/${safeCat}/`;
    }

    const html = await fetchHtml(url);
    const $ = cheerio.load(html);
    const metas = [];
    const seen = new Set();

    $('.movie-card').each((_, el) => {
      const a = $(el).find('a[href*="/series/"]').first();
      const href = a.attr('href');
      if (!href) return;
      const idMatch = href.match(/\/series\/(\d+)/);
      if (!idMatch) return;
      const id = idMatch[1];
      if (seen.has(id)) return;
      seen.add(id);

      const imgTag = $(el).find('img').first();
      let img = imgTag.attr('src') || '';
      if (img.startsWith('/')) img = BASE_URL + img;
      if (img.startsWith('//')) img = 'https:' + img;
      try { img = new URL(img).toString(); } catch(_) {}

      const title = $(el).find('.movie-tag').text().trim() || imgTag.attr('alt') || ('เรื่อง #' + id);

      const badge = $(el).find('.lang-badge').first();
      let lang = '';
      if (badge.length) {
        const cls = badge.attr('class') || '';
        if (cls.includes('dub')) lang = 'dub';
        else if (cls.includes('sub')) lang = 'sub';
      }

      metas.push({ id, name: title, lang, poster: '/proxy-img?url=' + encodeURIComponent(img) });
    });

    const hasNext = $('.cat-pager a[rel="next"], .cat-pager a[href*="/page/"]').length > 0;
    res.json({ metas, page, hasNext, cat: safeCat });
  } catch (e) {
    res.json({ metas: [], page: 1, hasNext: false, error: e.message });
  }
});

app.get('/api/meta/:seriesId', async (req, res) => {
  try {
    const seriesId = req.params.seriesId;
    const watchUrl = `${BASE_URL}/watch/?series_id=${seriesId}`;
    const seriesUrl = `${BASE_URL}/series/${seriesId}/`;
    const html = await fetchHtml(watchUrl, seriesUrl);

    const m = html.match(/const\s+seriesData\s*=\s*(\{[\s\S]*?\});/);
    let episodes = [];

    if (m) {
      try {
        const data = JSON.parse(m[1]);
        if (data.episodes && data.episodes.length) {
          episodes = data.episodes.map(ep => ({
            ep: String(ep.episode_number),
            title: `ตอนที่ ${ep.episode_number}`
          }));
        }
      } catch(_) {}
    }

    if (!episodes.length) {
      const jsonLdMatch = html.match(/"numberOfEpisodes"\s*:\s*(\d+)/);
      let totalEps = jsonLdMatch ? parseInt(jsonLdMatch[1], 10) : 0;
      if (!totalEps) {
        const mm = html.match(/<strong>(\d+)<\/strong>\s*ตอน/);
        if (mm) totalEps = parseInt(mm[1], 10);
      }
      for (let i = 1; i <= totalEps; i++) {
        episodes.push({ ep: String(i), title: `ตอนที่ ${i}` });
      }
    }

    episodes.sort((a, b) => parseInt(a.ep) - parseInt(b.ep));
    res.json({ episodes, total: episodes.length });
  } catch (e) {
    res.json({ episodes: [], total: 0, error: e.message });
  }
});

app.get('/api/stream/:seriesId/:epNum', async (req, res) => {
  try {
    const { seriesId, epNum } = req.params;
    const watchUrl = `${BASE_URL}/watch/?series_id=${seriesId}&ep=${epNum}`;
    const seriesUrl = `${BASE_URL}/series/${seriesId}/`;

    await fetchHtml(watchUrl, seriesUrl);
    const apiUrl = `${BASE_URL}/watch/playseries.php?series_id=${encodeURIComponent(seriesId)}&ep=${encodeURIComponent(epNum)}`;
    const data = await fetchJson(apiUrl, watchUrl);

    let videoUrl = '';
    if (data && typeof data === 'object') {
      if (data.video_url) videoUrl = data.video_url;
      else if (data.url) videoUrl = data.url;
      else if (data.file) videoUrl = data.file;
    } else if (typeof data === 'string') {
      const m = data.match(/"(?:video_url|url|file)"\s*:\s*"([^"]+)"/i);
      if (m) videoUrl = cleanText(m[1]);
    }

    if (!videoUrl) {
      try {
        const apiUrl2 = `${BASE_URL}/watch/playseries.php?series_id=${encodeURIComponent(seriesId)}&episode=${encodeURIComponent(epNum)}`;
        const data2 = await fetchJson(apiUrl2, watchUrl);
        if (data2 && data2.video_url) videoUrl = data2.video_url;
      } catch(_) {}
    }

    res.json({
      url: videoUrl,
      referer: watchUrl,
      raw: videoUrl ? undefined : data,
      error: videoUrl ? undefined : 'ไม่พบ video_url จาก playseries.php'
    });
  } catch (e) {
    res.json({ url: '', error: e.message });
  }
});

app.get('/proxy', async (req, res) => {
  try {
    const target = req.query.url;
    const ref = req.query.ref || (BASE_URL + '/');
    if (!target) return res.status(400).send('missing url');

    const headers = {
      'User-Agent': UA, 'Referer': ref, 'Origin': BASE_URL,
      'Accept': '*/*', 'Accept-Language': 'th-TH,th;q=0.9,en;q=0.8',
      'Cookie': cookieJar
    };

    const r = await axios.get(target, {
      responseType: 'stream', headers, timeout: 30000, maxRedirects: 5, validateStatus: () => true
    });

    const ct = (r.headers['content-type'] || '').toLowerCase();
    const isM3u8 = target.includes('.m3u8') || ct.includes('mpegurl') || ct.includes('m3u8');
    const isTs = target.includes('.ts') || ct.includes('mp2t') || ct.includes('video');
    const isMp4 = target.includes('.mp4') || ct.includes('mp4');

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

    if (isTs) res.setHeader('Content-Type', 'video/mp2t');
    else if (isMp4) res.setHeader('Content-Type', 'video/mp4');
    else res.setHeader('Content-Type', ct || 'application/octet-stream');

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    r.data.pipe(res);
  } catch (e) {
    res.status(500).send('proxy error: ' + e.message);
  }
});

const PORT = process.env.PORT || 8080;
app.listen(PORT, () => console.log(`RongYok Web TV running on http://localhost:${PORT}`));
