const captureBtn = document.getElementById('captureBtn');
const cancelBtn = document.getElementById('cancelBtn');
const hideFixedEl = document.getElementById('hideFixed');
const statusEl = document.getElementById('status');
const barEl = document.getElementById('bar');

let cancelled = false;

function setStatus(text, pct = null) {
  statusEl.textContent = text;
  if (pct !== null) barEl.style.width = `${Math.max(0, Math.min(100, pct))}%`;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error('找不到目前分頁。');
  if (!/^https?:|^file:/.test(tab.url || '')) {
    throw new Error('此頁面無法擷取。請在一般網頁、localhost 或 file:// 頁面使用。');
  }
  return tab;
}

async function runInPage(tabId, func, args = []) {
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    func,
    args
  });
  return result;
}

function pageMetrics() {
  const doc = document.documentElement;
  const body = document.body;
  const scrollWidth = Math.max(
    doc.scrollWidth, body?.scrollWidth || 0,
    doc.offsetWidth, body?.offsetWidth || 0,
    doc.clientWidth
  );
  const scrollHeight = Math.max(
    doc.scrollHeight, body?.scrollHeight || 0,
    doc.offsetHeight, body?.offsetHeight || 0,
    doc.clientHeight
  );
  return {
    scrollWidth,
    scrollHeight,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    dpr: window.devicePixelRatio || 1,
    originalX: window.scrollX,
    originalY: window.scrollY,
    title: document.title || location.hostname || 'screenshot'
  };
}

function preparePage(hideFixed) {
  window.__longshot = window.__longshot || {};
  window.__longshot.fixed = [];
  window.__longshot.overflow = document.documentElement.style.scrollBehavior;
  document.documentElement.style.scrollBehavior = 'auto';

  if (hideFixed) {
    const nodes = Array.from(document.querySelectorAll('body *'));
    for (const el of nodes) {
      const style = getComputedStyle(el);
      if (style.position === 'fixed' || style.position === 'sticky') {
        window.__longshot.fixed.push([el, el.style.visibility]);
        el.style.visibility = 'hidden';
      }
    }
  }
}

function restorePage(x, y) {
  if (window.__longshot?.fixed) {
    for (const [el, visibility] of window.__longshot.fixed) {
      el.style.visibility = visibility;
    }
  }
  if (window.__longshot) {
    document.documentElement.style.scrollBehavior = window.__longshot.overflow || '';
  }
  window.scrollTo(x, y);
  delete window.__longshot;
}

function scrollToPosition(x, y) {
  window.scrollTo(x, y);
  return new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      resolve({ x: window.scrollX, y: window.scrollY });
    }));
  });
}

function loadImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('截圖影像載入失敗。'));
    img.src = dataUrl;
  });
}

function safeFilename(name) {
  const cleaned = name.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim();
  return (cleaned || 'full-page-screenshot').slice(0, 80);
}

async function captureFullPage() {
  cancelled = false;
  captureBtn.disabled = true;
  cancelBtn.hidden = false;
  setStatus('正在分析頁面…', 3);

  const tab = await getActiveTab();
  const tabId = tab.id;
  let metrics;

  try {
    metrics = await runInPage(tabId, pageMetrics);
    const dpr = metrics.dpr;
    const canvasWidth = Math.ceil(metrics.scrollWidth * dpr);
    const canvasHeight = Math.ceil(metrics.scrollHeight * dpr);

    // Conservative guard for browser canvas limits and memory usage.
    const maxSide = 32767;
    const maxPixels = 180_000_000;
    if (canvasWidth > maxSide || canvasHeight > maxSide || canvasWidth * canvasHeight > maxPixels) {
      throw new Error(`頁面太大，無法一次合成：${canvasWidth}×${canvasHeight}px。請縮小頁面或分段擷取。`);
    }

    await runInPage(tabId, preparePage, [hideFixedEl.checked]);
    await sleep(150);

    const canvas = document.createElement('canvas');
    canvas.width = canvasWidth;
    canvas.height = canvasHeight;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;

    const steps = [];
    for (let y = 0; y < metrics.scrollHeight; y += metrics.viewportHeight) {
      steps.push(Math.min(y, metrics.scrollHeight - metrics.viewportHeight));
    }
    const uniqueSteps = [...new Set(steps.map(v => Math.max(0, Math.round(v))))];

    for (let i = 0; i < uniqueSteps.length; i++) {
      if (cancelled) throw new Error('已取消擷取。');
      const y = uniqueSteps[i];
      setStatus(`擷取第 ${i + 1} / ${uniqueSteps.length} 段…`, 5 + (i / uniqueSteps.length) * 80);
      const pos = await runInPage(tabId, scrollToPosition, [0, y]);
      await sleep(220);

      const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
      const img = await loadImage(dataUrl);

      const sx = Math.round(pos.x * dpr);
      const sy = Math.round(pos.y * dpr);
      const sw = Math.min(Math.round(metrics.scrollWidth * dpr), img.width - sx);
      const visibleCssHeight = Math.min(metrics.viewportHeight, metrics.scrollHeight - pos.y);
      const sh = Math.min(Math.round(visibleCssHeight * dpr), img.height);

      ctx.drawImage(img, sx, 0, sw, sh, 0, sy, sw, sh);
    }

    setStatus('正在產生 PNG…', 90);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('無法產生 PNG。');
    const url = URL.createObjectURL(blob);
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `${safeFilename(metrics.title)}-${timestamp}.png`;

    await chrome.downloads.download({ url, filename, saveAs: true });
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    setStatus('完成，已建立下載。', 100);
  } finally {
    if (metrics) {
      await runInPage(tabId, restorePage, [metrics.originalX, metrics.originalY]).catch(() => {});
    }
    captureBtn.disabled = false;
    cancelBtn.hidden = true;
  }
}

captureBtn.addEventListener('click', () => {
  captureFullPage().catch(err => {
    console.error(err);
    setStatus(err?.message || '擷取失敗。', 0);
    captureBtn.disabled = false;
    cancelBtn.hidden = true;
  });
});

cancelBtn.addEventListener('click', () => {
  cancelled = true;
  setStatus('正在取消…');
});
