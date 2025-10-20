// profile.js — Vertical Volume Profile with simple persistence (localStorage)

const canvas = document.getElementById('profileCanvas');
const ctx = canvas.getContext('2d');
const symbolInput = document.getElementById('symbol');
const connectBtn = document.getElementById('connectBtn');
const pauseBtn = document.getElementById('pauseBtn');
const bucketInput = document.getElementById('bucket');
const autoConnectCheckbox = document.getElementById('autoConnect');
const tooltip = document.getElementById('tooltip');

let wsDepth = null;
let paused = false;

// raw book
const bids = new Map();
const asks = new Map();
let buckets = new Map();

// zoom state
let zoomFactor = 1.0;
let isDragging = false;
let dragStartY = 0;
let dragStartZoom = 1.0;

// autosave interval (ms)
const AUTOSAVE_MS = 5000; // save every 5s (change if you like)

function resize(){
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const width = rect.width || (window.innerWidth - 40);
  const height = rect.height || (window.innerHeight - 140);
  canvas.style.width = width + 'px';
  canvas.style.height = height + 'px';
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  ctx.setTransform(dpr,0,0,dpr,0,0);
}
window.addEventListener('resize', resize);
resize();

function roundToBucket(price, bucket){
  if(bucket<=0) return price;
  const inv = 1 / bucket;
  return Math.round(price * inv) / inv;
}

// ----- Persistence helpers (localStorage) -----
function storageKeyForSymbol(sym){
  return `profile_snap:${sym.toUpperCase()}`;
}

// Save current aggregated buckets for symbol to localStorage
function saveBucketsToLocalStorage(sym){
  try{
    const key = storageKeyForSymbol(sym);
    // Convert map -> array of {price, bid, ask}
    const arr = Array.from(buckets.values()).map(b => ({ price: b.price, bid: b.bid, ask: b.ask }));
    const payload = { ts: Date.now(), symbol: sym.toUpperCase(), bucketSize: parseFloat(bucketInput.value) || 0.5, data: arr };
    localStorage.setItem(key, JSON.stringify(payload));
    // optional: debug
    // console.log('Saved snapshot', key, arr.length);
  }catch(err){
    console.warn('saveBucketsToLocalStorage error', err);
  }
}

// Load saved snapshot for symbol (returns true if loaded)
function loadBucketsFromLocalStorage(sym){
  try{
    const key = storageKeyForSymbol(sym);
    const raw = localStorage.getItem(key);
    if(!raw) return false;
    const payload = JSON.parse(raw);
    if(!payload || !Array.isArray(payload.data)) return false;

    // rebuild buckets Map from saved data
    buckets = new Map();
    for(const item of payload.data){
      // use price as key (number) to be consistent
      const k = Number(item.price);
      const cur = buckets.get(k) || { bid: 0, ask: 0, price: k };
      cur.bid = (item.bid || 0);
      cur.ask = (item.ask || 0);
      buckets.set(k, cur);
    }
    console.log('Loaded saved snapshot for', sym, 'rows=', buckets.size);
    return true;
  }catch(err){
    console.warn('loadBucketsFromLocalStorage error', err);
    return false;
  }
}

// Remove saved snapshot for symbol
function clearSaved(sym){
  try{
    const key = storageKeyForSymbol(sym);
    localStorage.removeItem(key);
    console.log('Cleared saved snapshot for', sym);
  }catch(e){ console.warn(e); }
}

// Export saved snapshot for current symbol (returns JSON string)
function exportSaved(sym){
  const key = storageKeyForSymbol(sym || symbolInput.value.trim());
  return localStorage.getItem(key);
}

// Import snapshot JSON string for current symbol (overwrites saved)
function importSaved(jsonStr, sym){
  try{
    const payload = JSON.parse(jsonStr);
    const key = storageKeyForSymbol(sym || (payload && payload.symbol) || symbolInput.value.trim());
    localStorage.setItem(key, JSON.stringify(payload));
    // also load into memory immediately
    loadBucketsFromLocalStorage(key.split(':')[1]);
    return true;
  }catch(e){
    console.warn('importSaved failed', e);
    return false;
  }
}

// ----- End persistence helpers -----


// Rebuild aggregated buckets from raw bids/asks
function rebuildBuckets(){
  buckets = new Map();
  const bucketSize = parseFloat(bucketInput.value) || 0.5;
  if(bucketSize <= 0) return;

  // Use numeric bucket key = rounded price (avoid string keys & floating issues)
  for(const [pStr, q] of bids){
    const p = parseFloat(pStr);
    const priceBucket = roundToBucket(p, bucketSize);
    const key = Number(priceBucket);
    const cur = buckets.get(key) || { bid: 0, ask: 0, price: key };
    cur.bid += q;
    buckets.set(key, cur);
  }
  for(const [pStr, q] of asks){
    const p = parseFloat(pStr);
    const priceBucket = roundToBucket(p, bucketSize);
    const key = Number(priceBucket);
    const cur = buckets.get(key) || { bid: 0, ask: 0, price: key };
    cur.ask += q;
    buckets.set(key, cur);
  }
}

// connect to Binance depth
function connect(sym){
  if(wsDepth){ try{ wsDepth.close(); }catch(e){} wsDepth=null; }
  bids.clear(); asks.clear(); buckets.clear();
  const s = sym.toLowerCase();
  try{
    wsDepth = new WebSocket(`wss://stream.binance.com:9443/ws/${s}@depth@100ms`);
  }catch(e){ console.error('WebSocket error', e); return }
  wsDepth.onopen = ()=>console.log('depth connected');
  wsDepth.onerror = (e)=>console.warn('depth err', e);
  wsDepth.onclose = ()=>console.log('depth closed');
  wsDepth.onmessage = (ev)=>{
    if(paused) return;
    const d = JSON.parse(ev.data);
    if(d.b) for(const [price, qty] of d.b){ const q = parseFloat(qty); if(q===0) bids.delete(price); else bids.set(price, q); }
    if(d.a) for(const [price, qty] of d.a){ const q = parseFloat(qty); if(q===0) asks.delete(price); else asks.set(price, q); }
    rebuildBuckets();
    // persist on rebuild (but we also have periodic autosave)
  };
}

// UI wiring
connectBtn.addEventListener('click', ()=>{
  const s = symbolInput.value.trim() || 'BTCUSDT';
  // try to load saved snapshot first (so user sees saved snapshot immediately)
  const loaded = loadBucketsFromLocalStorage(s);
  if(!loaded){
    // if nothing to load, start with empty and connect (so live updates come)
    console.log('No saved snapshot for', s);
  }
  connect(s);
});
pauseBtn.addEventListener('click', ()=>{ paused = !paused; pauseBtn.textContent = paused ? 'Resume' : 'Pause'; });
if(autoConnectCheckbox && autoConnectCheckbox.checked){
  const s = symbolInput.value.trim() || 'BTCUSDT';
  // load any saved
  loadBucketsFromLocalStorage(s);
  setTimeout(()=>connect(s), 150);
}

// draw loop & zoom logic (unchanged main behavior)
function getCenterPrice(){
  const bidPrices = Array.from(bids.keys()).map(p=>parseFloat(p));
  const askPrices = Array.from(asks.keys()).map(p=>parseFloat(p));
  const bestBid = bidPrices.length ? Math.max(...bidPrices) : null;
  const bestAsk = askPrices.length ? Math.min(...askPrices) : null;
  if(bestBid !== null && bestAsk !== null) return (bestBid + bestAsk) / 2;
  if(bestBid !== null) return bestBid; if(bestAsk !== null) return bestAsk;
  const arr = Array.from(buckets.values()); if(arr.length) return arr[Math.floor(arr.length/2)].price; return 0;
}

function draw(){
  resize();
  const w = canvas.clientWidth || parseInt(canvas.style.width);
  const h = canvas.clientHeight || parseInt(canvas.style.height);
  ctx.clearRect(0,0,w,h);
  ctx.fillStyle = 'rgba(255,255,255,0.02)'; ctx.fillRect(0,0,w,h);

  const arrAll = Array.from(buckets.values());
  if(arrAll.length===0){ requestAnimationFrame(draw); return; }
  arrAll.sort((a,b)=>b.price - a.price);

  const fullCount = arrAll.length;
  const visibleCount = Math.max(8, Math.floor(fullCount / zoomFactor));

  const centerPrice = getCenterPrice();
  let centerIndex = 0; let mind = Infinity;
  for(let i=0;i<arrAll.length;i++){ const d = Math.abs(arrAll[i].price - centerPrice); if(d < mind){ mind = d; centerIndex = i; }}

  const half = Math.floor(visibleCount/2);
  let start = Math.max(0, centerIndex - half);
  let end = Math.min(arrAll.length, start + visibleCount);
  if(end - start < visibleCount){ start = Math.max(0, end - visibleCount); }
  const arr = arrAll.slice(start, end);

  // sizing
  const padTop = 20, padBottom = 20, padLeft = 12, padRight = 80;
  const usableH = h - padTop - padBottom;
  const rowH = usableH / arr.length;
  const maxBarW = Math.max(60, w - padLeft - padRight - 20);

  // compute max of visible buckets
  let maxV = 0; for(const b of arr){ maxV = Math.max(maxV, b.bid + b.ask); }
  if(maxV<=0) maxV = 1;

  ctx.font = '12px Arial'; ctx.textAlign = 'right';

  for(let i=0;i<arr.length;i++){
    const b = arr[i];
    const y = padTop + i*rowH + rowH/2;
    // both bars start from left (padLeft)
    const bidW = (b.bid / maxV) * maxBarW;
    const askW = (b.ask / maxV) * maxBarW;

    // draw bid (green) starting at padLeft
    if(b.bid>0){ ctx.fillStyle = 'rgba(16,185,129,0.95)'; ctx.fillRect(padLeft, y - rowH*0.35, bidW, rowH*0.7); }
    // draw ask (red) immediately after bid (so both extend right)
    if(b.ask>0){ ctx.fillStyle = 'rgba(239,68,68,0.95)'; ctx.fillRect(padLeft + bidW + 2, y - rowH*0.35, askW, rowH*0.7); }

    // price label on the right — format decimals according to bucket size
    const decimals = getDecimalsFromBucket(parseFloat(bucketInput.value) || 0.5);
    ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.fillText(b.price.toFixed(decimals), w - 12, y - rowH*0.25);

    // subtle separators
    ctx.fillStyle = 'rgba(255,255,255,0.02)'; ctx.fillRect(0, y + rowH*0.35, w, 1);
  }

  // draw a left vertical axis line
  ctx.strokeStyle = 'rgba(255,255,255,0.04)'; ctx.beginPath(); ctx.moveTo(padLeft, 0); ctx.lineTo(padLeft, h); ctx.stroke();

  // zoom hint
  ctx.fillStyle = 'rgba(255,255,255,0.06)'; ctx.font='11px Arial'; ctx.textAlign='left'; ctx.fillText(`Zoom: ${zoomFactor.toFixed(2)} (drag up/down)`, 12, h - 10);

  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);

// pointer drag to zoom
canvas.addEventListener('pointerdown', (e)=>{
  if(e.button !== 0) return;
  isDragging = true; dragStartY = e.clientY; dragStartZoom = zoomFactor; canvas.setPointerCapture(e.pointerId); canvas.style.cursor='ns-resize';
});
canvas.addEventListener('pointermove', (e)=>{
  if(!isDragging) return;
  const dy = dragStartY - e.clientY; const factor = 1 + (dy / 300);
  zoomFactor = Math.min(8, Math.max(0.2, dragStartZoom * factor));
});
canvas.addEventListener('pointerup', (e)=>{ if(!isDragging) return; isDragging=false; try{ canvas.releasePointerCapture(e.pointerId);}catch(_){} canvas.style.cursor='default'; });
canvas.addEventListener('pointercancel', ()=>{ isDragging=false; canvas.style.cursor='default'; });

// wheel zoom
canvas.addEventListener('wheel', (e)=>{ e.preventDefault(); const delta = -e.deltaY; const step = 1 + (delta / 1000); zoomFactor = Math.min(8, Math.max(0.2, zoomFactor * step)); }, {passive:false});

// tooltip: show price row details; tooltip element has pointer-events:none in CSS so it won't block pointer events
canvas.addEventListener('mousemove', (e)=>{
  if(isDragging) return;
  const rect = canvas.getBoundingClientRect(); const cx = e.clientX - rect.left; const cy = e.clientY - rect.top;
  const arrAll = Array.from(buckets.values()).sort((a,b)=>b.price-a.price);
  if(arrAll.length===0){ tooltip.style.display='none'; return }
  const fullCount = arrAll.length;
  const visibleCount = Math.max(8, Math.floor(fullCount / zoomFactor));
  const centerPrice = getCenterPrice();
  let centerIndex = 0; let mind = Infinity;
  for(let i=0;i<arrAll.length;i++){ const d = Math.abs(arrAll[i].price - centerPrice); if(d < mind){ mind = d; centerIndex = i; }}
  const half = Math.floor(visibleCount/2);
  let start = Math.max(0, centerIndex - half);
  let end = Math.min(arrAll.length, start + visibleCount);
  if(end - start < visibleCount){ start = Math.max(0, end - visibleCount); }
  const arr = arrAll.slice(start, end);
  if(arr.length===0){ tooltip.style.display='none'; return }
  const padTop = 20; const usableH = canvas.clientHeight - padTop - 20; const rowH = usableH / arr.length;
  let idx = Math.floor((cy - padTop) / rowH);
  if(idx<0||idx>=arr.length){ tooltip.style.display='none'; return }
  const b = arr[idx];
  tooltip.style.display='block';
  // if there's not enough room on the right, show tooltip on left
  if(rect.right + 180 < window.innerWidth) tooltip.style.left = (rect.left + rect.width - 180) + 'px'; else tooltip.style.left = (rect.left + 12) + 'px';
  tooltip.style.top = (rect.top + padTop + idx*rowH) + 'px';
  const decimals = getDecimalsFromBucket(parseFloat(bucketInput.value) || 0.5);
  tooltip.innerHTML = `<strong>${b.price.toFixed(decimals)}</strong><br>Bid: ${b.bid}<br>Ask: ${b.ask}`;
});
canvas.addEventListener('mouseleave', ()=>{ if(!isDragging) tooltip.style.display='none'; });

bucketInput.addEventListener('change', () => {
  // rebuild using the new bucket and try to re-persist immediately
  rebuildBuckets();
  const sym = symbolInput.value.trim() || 'BTCUSDT';
  saveBucketsToLocalStorage(sym);
});

// helper reused
function getCenterPrice(){
  const bidPrices = Array.from(bids.keys()).map(p=>parseFloat(p));
  const askPrices = Array.from(asks.keys()).map(p=>parseFloat(p));
  const bestBid = bidPrices.length ? Math.max(...bidPrices) : null;
  const bestAsk = askPrices.length ? Math.min(...askPrices) : null;
  if(bestBid !== null && bestAsk !== null) return (bestBid + bestAsk) / 2;
  if(bestBid !== null) return bestBid; if(bestAsk !== null) return bestAsk;
  const arr = Array.from(buckets.values()); if(arr.length) return arr[Math.floor(arr.length/2)].price; return 0;
}

// double click reset
canvas.addEventListener('dblclick', ()=>{ zoomFactor = 1.0; });

// safety: ensure tooltip never captures pointer events
if(tooltip) tooltip.style.pointerEvents = 'none';

// ---- Decimals helper ----
function getDecimalsFromBucket(bucketSize){
  if (!isFinite(bucketSize) || bucketSize <= 0) return 0;
  const dec = Math.max(0, Math.ceil(-Math.log10(Math.abs(bucketSize))));
  return Math.min(8, dec); // clamp to 8 decimals
}

// ---- Autosave loop ----
let autosaveTimer = null;
function startAutosave(){
  if(autosaveTimer) return;
  autosaveTimer = setInterval(()=>{
    try{
      const sym = (symbolInput.value.trim() || 'BTCUSDT').toUpperCase();
      // save only if there is data
      if(buckets && buckets.size > 0) saveBucketsToLocalStorage(sym);
    }catch(e){
      console.warn('autosave err', e);
    }
  }, AUTOSAVE_MS);
}
function stopAutosave(){
  if(autosaveTimer){ clearInterval(autosaveTimer); autosaveTimer = null; }
}
// start autosave automatically
startAutosave();

// expose helpers for console usage
window.profilePersistence = {
  saveBucketsToLocalStorage,
  loadBucketsFromLocalStorage,
  clearSaved,
  exportSaved,
  importSaved
};
