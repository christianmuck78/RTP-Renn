// Teilen: Bild der Gesamtstrecke mit eigener Position, Text mit Karten-Link, optional die Strecke als GPX.
// Kein Server: alles entsteht auf dem Handy und geht über das Teilen-Menü (WhatsApp, E-Mail …).
const SHARE = (() => {
  const TILE = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/';
  const FONT = "'Barlow Condensed','Arial Narrow',Arial,sans-serif", FONT2 = "Barlow,Arial,sans-serif";
  const W = 1080, HH = 1350, TOP = 190, MAPH = 790, PROFY = TOP + MAPH, PROFH = 230;
  const RED = '#d7193c', DARK = '#1d2125';
  const escX = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);

  // Web-Mercator in Pixel bei Zoom z
  const mx = (lon, z) => (lon + 180) / 360 * 256 * 2 ** z;
  const my = (lat, z) => { const s = Math.sin(lat * Math.PI / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256 * 2 ** z; };

  function loadTile(z, x, y) {
    return new Promise(ok => {
      const n = 2 ** z, im = new Image(); let done = false;
      const fin = v => { if (!done) { done = true; ok(v); } };
      im.crossOrigin = 'anonymous'; im.onload = () => fin(im); im.onerror = () => fin(null);
      setTimeout(() => fin(null), 8000);
      im.src = `${TILE}${z}/${y}/${((x % n) + n) % n}`;
    });
  }

  function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
  function fit(g, text, max, size, weight, font) { let s = size; do { g.font = `${weight} ${s}px ${font}`; s -= 2; } while (g.measureText(text).width > max && s > 18); return text; }

  // o: { title, big, sub, foot, pts:[[lat,lon]], ele:[], total, kmStep, km (oder null), pos:[lat,lon]|null, stops:[{lat,lon,km,name}], tiles:true }
  async function draw(o, tiles) {
    try { await Promise.all([`700 60px ${FONT}`, `600 30px ${FONT}`, `500 28px ${FONT2}`].map(f => document.fonts.load(f))); } catch (e) {}
    const cv = document.createElement('canvas'); cv.width = W; cv.height = HH;
    const g = cv.getContext('2d');
    g.fillStyle = DARK; g.fillRect(0, 0, W, HH);

    // Kopf
    g.fillStyle = '#fff'; g.textBaseline = 'alphabetic';
    fit(g, o.title, W - 80, 54, 700, FONT); g.fillText(o.title, 40, 70);
    g.fillStyle = '#ff5370'; fit(g, o.big, W - 80, 64, 700, FONT); g.fillText(o.big, 40, 140);
    g.fillStyle = '#c9cdd1'; g.font = `500 26px ${FONT2}`; g.fillText(o.sub || '', 40, 176);

    // Karte
    const pts = o.pts, extra = o.pos ? [o.pos] : [];
    let la0 = 90, la1 = -90, lo0 = 180, lo1 = -180;
    pts.concat(extra).forEach(([a, b]) => { la0 = Math.min(la0, a); la1 = Math.max(la1, a); lo0 = Math.min(lo0, b); lo1 = Math.max(lo1, b); });
    const pad = 70, aw = W - 2 * pad, ah = MAPH - 2 * pad;
    let z = 13; while (z > 1 && (mx(lo1, z) - mx(lo0, z) > aw || my(la0, z) - my(la1, z) > ah)) z--;
    // Zoomstufe z mit Vergrößerung sc (1…2), damit die Strecke die Fläche füllt
    const sc = Math.max(1, Math.min(2, aw / Math.max(1, mx(lo1, z) - mx(lo0, z)), ah / Math.max(1, my(la0, z) - my(la1, z))));
    const cx = (mx(lo0, z) + mx(lo1, z)) / 2, cy = (my(la0, z) + my(la1, z)) / 2;
    const px = (lat, lon) => [W / 2 + (mx(lon, z) - cx) * sc, TOP + MAPH / 2 + (my(lat, z) - cy) * sc];
    g.save(); g.beginPath(); g.rect(0, TOP, W, MAPH); g.clip();
    g.fillStyle = '#e8e4da'; g.fillRect(0, TOP, W, MAPH);
    let tileOk = false;
    if (tiles) {
      const x0 = Math.floor((cx - W / 2 / sc) / 256), x1 = Math.floor((cx + W / 2 / sc) / 256);
      const y0 = Math.max(0, Math.floor((cy - MAPH / 2 / sc) / 256)), y1 = Math.min(2 ** z - 1, Math.floor((cy + MAPH / 2 / sc) / 256));
      const jobs = [];
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) jobs.push(loadTile(z, x, y).then(im => ({ im, x, y })));
      const res = await Promise.all(jobs);
      res.forEach(({ im, x, y }) => { if (!im) return; tileOk = true; g.drawImage(im, W / 2 + (x * 256 - cx) * sc, TOP + MAPH / 2 + (y * 256 - cy) * sc, 256 * sc + 1, 256 * sc + 1); });
    }
    const line = (a, w, col) => { g.beginPath(); a.forEach(([la, lo], i) => { const [x, y] = px(la, lo); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.lineWidth = w; g.strokeStyle = col; g.lineJoin = g.lineCap = 'round'; g.stroke(); };
    const iKm = o.km == null ? 0 : Math.max(0, Math.min(pts.length - 1, Math.round(o.km / o.kmStep)));
    const done = pts.slice(0, iKm + 1), ahead = pts.slice(iKm);
    line(pts, 11, 'rgba(255,255,255,.9)');
    line(ahead, 6, RED);
    if (done.length > 1) line(done, 6, '#5b636b');
    // Start, Ziel, Schlafstopps
    const dot = (lat, lon, r, fill, stroke) => { const [x, y] = px(lat, lon); g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = fill; g.fill(); g.lineWidth = 4; g.strokeStyle = stroke; g.stroke(); return [x, y]; };
    const label = (x, y, txt, col, bg, size = 24) => { g.font = `600 ${size}px ${FONT}`; const w = g.measureText(txt).width + 16, lx = Math.max(6, Math.min(W - w - 6, x - w / 2)), ly = Math.max(TOP + 6, Math.min(TOP + MAPH - size - 18, y));
      roundRect(g, lx, ly, w, size + 10, 6); g.fillStyle = bg; g.fill(); g.fillStyle = col; g.fillText(txt, lx + 8, ly + size + 1); };
    (o.stops || []).forEach(s => { const [x, y] = dot(s.lat, s.lon, 9, '#fff', DARK); label(x, y + 14, s.name, '#fff', 'rgba(29,33,37,.78)', 22); });
    const [sx, sy] = dot(pts[0][0], pts[0][1], 11, '#1f8f4e', '#fff');
    const [fx, fy] = dot(pts[pts.length - 1][0], pts[pts.length - 1][1], 11, '#111', '#fff');
    if (Math.hypot(sx - fx, sy - fy) > 40) { label(sx, sy - 52, 'Start', '#fff', '#1f8f4e'); label(fx, fy - 52, 'Ziel', '#fff', '#111'); }
    else label(sx, sy - 52, 'Start / Ziel', '#fff', '#111');
    // eigene Position
    if (o.pos) {
      const [x, y] = px(o.pos[0], o.pos[1]);
      g.beginPath(); g.arc(x, y, 34, 0, 7); g.fillStyle = 'rgba(47,127,216,.22)'; g.fill();
      g.beginPath(); g.arc(x, y, 15, 0, 7); g.fillStyle = '#2f7fd8'; g.fill(); g.lineWidth = 5; g.strokeStyle = '#fff'; g.stroke();
      if (o.posLabel) label(x, y - 76, o.posLabel, '#fff', '#2f7fd8', 30);
    }
    g.restore();
    g.font = `500 17px ${FONT2}`; g.fillStyle = 'rgba(29,33,37,.75)'; g.textAlign = 'right';
    g.fillText(tileOk ? 'Karte © Esri, HERE, Garmin, © OpenStreetMap' : 'Strecke © OpenStreetMap-Mitwirkende', W - 12, TOP + MAPH - 10); g.textAlign = 'left';

    // Höhenprofil
    const ele = o.ele, n = ele.length, es = o.eleStep || o.kmStep, top = PROFY + 46, bot = PROFY + PROFH - 34, L0 = 40, L1 = W - 40;
    let e0 = 1e9, e1 = -1e9; ele.forEach(e => { e0 = Math.min(e0, e); e1 = Math.max(e1, e); }); e0 = Math.max(0, e0 - 50); if (e1 - e0 < 100) e1 = e0 + 100;
    const X = km => L0 + km / o.total * (L1 - L0), Y = e => top + (bot - top) * (1 - (e - e0) / (e1 - e0));
    g.fillStyle = '#c9cdd1'; g.font = `600 26px ${FONT}`; g.fillText('Höhenprofil', L0, PROFY + 32);
    const st = Math.max(1, Math.floor(n / 1500));
    const prof = () => { g.beginPath(); g.moveTo(L0, bot); for (let i = 0; i < n; i += st) g.lineTo(X(i * es), Y(ele[i])); g.lineTo(X(o.total), Y(ele[n - 1])); g.lineTo(L1, bot); g.closePath(); };
    prof(); g.fillStyle = '#3a4046'; g.fill();
    if (o.km != null) { g.save(); g.beginPath(); g.rect(L0, top - 10, X(o.km) - L0, bot - top + 10); g.clip(); prof(); g.fillStyle = RED; g.fill(); g.restore(); }
    g.setLineDash([3, 5]); g.strokeStyle = 'rgba(255,255,255,.45)'; g.lineWidth = 2;
    (o.stops || []).forEach(s => { g.beginPath(); g.moveTo(X(s.km), top - 6); g.lineTo(X(s.km), bot); g.stroke(); });
    g.setLineDash([]);
    if (o.km != null) { const x = X(o.km), ei = ele[Math.min(n - 1, Math.round(o.km / es))];
      g.strokeStyle = '#fff'; g.lineWidth = 3; g.beginPath(); g.moveTo(x, top - 8); g.lineTo(x, bot); g.stroke();
      g.beginPath(); g.arc(x, Y(ei), 9, 0, 7); g.fillStyle = '#fff'; g.fill(); }
    g.fillStyle = '#aab0b6'; g.font = `500 22px ${FONT2}`; g.fillText('0', L0, bot + 28);
    g.textAlign = 'right'; g.fillText(o.profRight || '', L1, bot + 28); g.textAlign = 'left';

    // Fuß
    const fy0 = PROFY + PROFH;
    g.fillStyle = '#2a2f34'; g.fillRect(0, fy0, W, HH - fy0);
    g.fillStyle = '#fff'; g.font = `500 28px ${FONT2}`;
    (o.foot || []).slice(0, 3).forEach((t, i) => { fit(g, t, W - 80, 28, 500, FONT2); g.fillText(t, 40, fy0 + 44 + i * 38); });
    return cv;
  }

  const toBlob = cv => new Promise((ok, bad) => { try { cv.toBlob(b => b ? ok(b) : bad(new Error('Bild leer')), 'image/png'); } catch (e) { bad(e); } });
  async function image(o) {
    if (o.tiles !== false && navigator.onLine !== false) { try { return await toBlob(await draw(o, true)); } catch (e) { /* Kartenbilder nicht nutzbar: ohne Karte */ } }
    return toBlob(await draw(o, false));
  }

  // GPX der Gesamtstrecke (Punkte [lat, lon, ele])
  function gpx(name, pts) {
    const t = pts.map(([la, lo, e]) => `<trkpt lat="${la.toFixed(6)}" lon="${lo.toFixed(6)}">${e != null ? `<ele>${Math.round(e)}</ele>` : ''}</trkpt>`).join('\n');
    return new Blob([`<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="${escX(cur && cur.creator || "Ultracycling Buddy")}" xmlns="http://www.topografix.com/GPX/1/1">\n<trk><name>${escX(name)}</name><trkseg>\n${t}\n</trkseg></trk>\n</gpx>\n`], { type: 'application/gpx+xml' });
  }
  const fileName = s => (String(s || 'Strecke').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'Strecke');

  // ---------- Dialog ----------
  let box = null, cur = null, url = null;
  function css() {
    if (document.getElementById('shareCss')) return;
    const s = document.createElement('style'); s.id = 'shareCss';
    s.textContent = `#shareDlg{position:fixed;inset:0;z-index:3000;background:rgba(0,0,0,.6);display:flex;align-items:flex-end;justify-content:center}
#shareDlg[hidden]{display:none}
#shareDlg .sh{background:#1d2125;color:#fff;width:100%;max-width:560px;max-height:94vh;overflow:auto;border-radius:16px 16px 0 0;padding:16px 16px calc(16px + env(safe-area-inset-bottom))}
#shareDlg h2{margin:0 0 10px;font-size:22px;display:flex;justify-content:space-between;align-items:center}
#shareDlg .x{background:none;border:0;color:#fff;font-size:30px;min-height:44px;min-width:44px;cursor:pointer}
#shareDlg img{width:100%;border-radius:8px;display:block;background:#2a2f34;aspect-ratio:4/5}
#shareDlg .ph{aspect-ratio:4/5;border-radius:8px;background:#2a2f34;display:flex;align-items:center;justify-content:center;color:#aab0b6}
#shareDlg textarea{width:100%;box-sizing:border-box;margin-top:10px;min-height:150px;font:15px/1.4 inherit;font-family:inherit;background:#2a2f34;color:#fff;border:1px solid #3a4046;border-radius:8px;padding:10px}
#shareDlg label{display:flex;gap:10px;align-items:center;margin-top:10px;font-size:16px}
#shareDlg label input{width:22px;height:22px}
#shareDlg .btns{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
#shareDlg .btns button,#shareDlg .btns a{flex:1 1 auto;min-height:48px;border-radius:10px;border:0;background:#3a4046;color:#fff;font:600 17px inherit;font-family:inherit;padding:0 14px;display:flex;align-items:center;justify-content:center;text-decoration:none;cursor:pointer}
#shareDlg .btns .main{background:${RED}}
#shareDlg .hint{color:#aab0b6;font-size:14px;margin:10px 0 0}`;
    document.head.appendChild(s);
  }
  function el() {
    if (box) return box; css();
    box = document.createElement('div'); box.id = 'shareDlg'; box.hidden = true; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-labelledby', 'shT');
    box.innerHTML = `<div class="sh"><h2><span id="shT">Standort teilen</span><button type="button" class="x" id="shX" aria-label="Schließen">×</button></h2>
<div id="shImg" class="ph">Bild der Strecke entsteht …</div>
<textarea id="shTxt" aria-label="Text zum Teilen"></textarea>
<label><input type="checkbox" id="shPic" checked> Bild der Gesamtstrecke mit Position</label>
<label><input type="checkbox" id="shGpx"> Strecke als GPX-Datei (zum Öffnen in komoot, Garmin …)</label>
<div class="btns" id="shBtns"></div>
<p class="hint" id="shHint"></p></div>`;
    document.body.appendChild(box);
    box.addEventListener('click', e => { if (e.target === box || e.target.id === 'shX') close(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !box.hidden) close(); });
    return box;
  }
  function close() { if (box) box.hidden = true; }
  const $ = id => document.getElementById(id);
  const files = () => { const f = []; if ($('shPic').checked && cur.png) f.push(new File([cur.png], cur.base + '.png', { type: 'image/png' })); if ($('shGpx').checked) f.push(new File([cur.gpx()], cur.gbase + '.gpx', { type: 'application/gpx+xml' })); return f; };
  function save(blob, name) { const a = document.createElement('a'), u = URL.createObjectURL(blob); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 5000); }
  async function doShare(withFiles) {
    const text = $('shTxt').value, can = f => f.length && navigator.canShare && navigator.canShare({ files: f });
    let f = withFiles ? files() : [], note = '';
    if (f.length && !can(f)) { const img = f.filter(x => x.type === 'image/png'); if (img.length < f.length) note = 'Die GPX-Datei lässt sich auf diesem Handy nicht über das Teilen-Menü schicken. Mit „Speichern“ sichern und selbst anhängen.'; f = can(img) ? img : []; }
    if (withFiles && !f.length && $('shPic').checked) note = note || 'Dieses Gerät kann hier keine Bilder teilen. Mit „Speichern“ sichern und selbst anhängen.';
    $('shHint').textContent = note || $('shHint').textContent;
    try { await navigator.share(f.length ? { files: f, text, title: cur.title } : { text, title: cur.title }); }
    catch (e) { if (e && e.name !== 'AbortError') $('shHint').textContent = 'Teilen ging nicht: ' + (e.message || e); }
  }
  function buttons() {
    const b = $('shBtns'), canShare = !!navigator.share, t = encodeURIComponent($('shTxt').value);
    b.innerHTML = canShare
      ? `<button type="button" class="main" id="shGo">Teilen …</button><button type="button" id="shText">Nur Text</button><button type="button" id="shCopy">Kopieren</button><button type="button" id="shSave">Speichern</button>`
      : `<a class="main" id="shWa" href="https://wa.me/?text=${t}" target="_blank" rel="noopener">WhatsApp</a><a id="shMail" href="mailto:?subject=${encodeURIComponent(cur.title)}&body=${t}">E-Mail</a><button type="button" id="shCopy">Kopieren</button><button type="button" id="shSave">Speichern</button>`;
    if (canShare) { $('shGo').onclick = () => doShare(true); $('shText').onclick = () => doShare(false); }
    $('shCopy').onclick = async () => { try { await navigator.clipboard.writeText($('shTxt').value); $('shHint').textContent = 'Text kopiert.'; } catch (e) { $('shTxt').select(); $('shHint').textContent = 'Text markiert, jetzt kopieren.'; } };
    $('shSave').onclick = () => { if (cur.png && $('shPic').checked) save(cur.png, cur.base + '.png'); if ($('shGpx').checked) save(cur.gpx(), cur.gbase + '.gpx'); };
  }
  // o: { title, text, img: {…für image()}, gpxName, gpxPts: () => [[lat,lon,ele]] }
  async function open(o) {
    el(); cur = { title: o.title, base: fileName(o.title), gbase: fileName(o.gpxName || o.title), creator: o.creator, png: null, gpx: () => gpx(o.gpxName || o.title, o.gpxPts()) };
    $('shTxt').value = o.text; $('shHint').textContent = navigator.share ? 'Ein Schnappschuss von jetzt. Für einen neuen Stand einfach nochmal teilen. Kommt bei WhatsApp nur das Bild an, „Nur Text“ für den Karten-Link hinterherschicken.' : 'Ein Schnappschuss von jetzt. Das Bild mit „Speichern“ sichern und anhängen.';
    $('shImg').outerHTML = '<div id="shImg" class="ph">Bild der Strecke entsteht …</div>';
    $('shTxt').oninput = () => { if (!navigator.share) buttons(); };
    buttons(); box.hidden = false;
    const mine = cur;
    try { const png = await image(o.img); if (cur !== mine) return; cur.png = png; if (url) URL.revokeObjectURL(url); url = URL.createObjectURL(png);
      $('shImg').outerHTML = `<img id="shImg" src="${url}" alt="Gesamtstrecke mit Position und Höhenprofil">`; }
    catch (e) { if (cur === mine) { $('shImg').textContent = 'Bild ging nicht, der Text lässt sich trotzdem teilen.'; $('shPic').checked = false; } }
  }
  return { open, image, gpx };
})();
