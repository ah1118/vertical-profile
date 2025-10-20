// profile.js — improved Vertical Volume Profile
// Changes: right-aligned price labels, bars start from LEFT and extend to the right (both buy & sell)
// fixed canvas resize (use boundingClientRect) to avoid white column, pointer drag zoom works even when tooltip visible

const canvas = document.getElementById('profileCanvas');
const ctx = canvas.getContext('2d');
const symbolInput = document.getElementById('symbol');
const connectBtn = document.getElementById('connectBtn');
const pauseBtn = document.getElementById('pauseBtn');
const bucketInput = document.getElementById('bucket');
const autoConnectCheckbox = document.getElementById('autoConnect');
const tooltip = document.getElementById('tooltip');
let wsDepth = null; let paused = false;

// raw book
const bids = new Map();
const asks = new Map();
let buckets = new Map();

// zoom state
let zoomFactor = 1.0;
let isDragging = false; let dragStartY = 0; let dragStartZoom = 1.0;

function resize(){
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  // if canvas has 0 width (not yet in layout) use fallback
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

function rebuildBuckets(){
  buckets = new Map();
  const bucketSize = parseFloat(bucketInput.value) || 0.5;
  for(const [pStr, q] of bids){
    const p = parseFloat(pStr);
    const key = roundToBucket(p, bucketSize).toFixed(8);
    const cur = buckets.get(key) || {bid:0, ask:0, price:parseFloat(key)};
    cur.bid += q;
    buckets.set(key, cur);
  }
  for(const [pStr, q] of asks){
    const p = parseFloat(pStr);
    const key = roundToBucket(p, bucketSize).toFixed(8);
    const cur = buckets.get(key) || {bid:0, ask:0, price:parseFloat(key)};
    cur.ask += q;
    buckets.set(key, cur);
  }
}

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
  };
}

connectBtn.addEventListener('click', ()=>{ connect(symbolInput.value.trim() || 'BTCUSDT'); });
pauseBtn.addEventListener('click', ()=>{ paused = !paused; pauseBtn.textContent = paused ? 'Resume' : 'Pause'; });
if(autoConnectCheckbox && autoConnectCheckbox.checked){ setTimeout(()=>connect(symbolInput.value.trim() || 'BTCUSDT'), 150); }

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
  const padTop = 20, padBottom = 20, padLeft = 12, padRight = 80; // reserve right area for price text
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

    // price label on the right
    ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.fillText(b.price.toFixed(2), w - 12, y - rowH*0.25);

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
  tooltip.innerHTML = `<strong>${b.price.toFixed(8)}</strong><br>Bid: ${b.bid}<br>Ask: ${b.ask}`;
});
canvas.addEventListener('mouseleave', ()=>{ if(!isDragging) tooltip.style.display='none'; });

bucketInput.addEventListener('change', rebuildBuckets);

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
