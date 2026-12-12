// Regenerates build/icon.png (transparent) and the DMG background images.
// Run: npm run assets
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const buildDir = path.join(__dirname, '..', 'build');

const page = `<!DOCTYPE html><html><body><canvas id="c"></canvas><script>
async function svgToPng(svg, w, h) {
  const img = new Image();
  img.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svg)));
  await img.decode();
  const c = document.getElementById('c'); c.width = w; c.height = h;
  const x = c.getContext('2d'); x.clearRect(0, 0, w, h); x.drawImage(img, 0, 0, w, h);
  return c.toDataURL('image/png');
}
function dmgBackground(scale) {
  const W = 660, H = 420;
  const c = document.getElementById('c'); c.width = W * scale; c.height = H * scale;
  const x = c.getContext('2d'); x.scale(scale, scale);
  // deep teal gradient
  const g = x.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#0b2a2a'); g.addColorStop(0.55, '#0d3b36'); g.addColorStop(1, '#06231f');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  // soft glows
  const glow = (cx, cy, r, col) => { const rg = x.createRadialGradient(cx, cy, 0, cx, cy, r);
    rg.addColorStop(0, col); rg.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = rg; x.fillRect(0, 0, W, H); };
  glow(110, 60, 320, 'rgba(37,208,166,0.28)');
  glow(600, 400, 300, 'rgba(0,168,132,0.22)');
  // floating chat bubbles
  const bubble = (bx, by, w, h, out, a) => {
    x.save(); x.globalAlpha = a; x.fillStyle = out ? '#25d0a6' : '#ffffff';
    x.beginPath(); x.roundRect(bx, by, w, h, h / 2.4); x.fill();
    x.beginPath();
    if (out) { x.moveTo(bx + w - 10, by + h - 2); x.lineTo(bx + w + 8, by + h + 6); x.lineTo(bx + w - 22, by + h - 2); }
    else { x.moveTo(bx + 10, by + h - 2); x.lineTo(bx - 8, by + h + 6); x.lineTo(bx + 22, by + h - 2); }
    x.fill(); x.restore();
  };
  bubble(28, 300, 120, 30, false, 0.07); bubble(70, 345, 80, 26, true, 0.09);
  bubble(520, 40, 110, 30, true, 0.08); bubble(560, 84, 70, 24, false, 0.06);
  bubble(470, 330, 140, 30, false, 0.05); bubble(300, 370, 70, 22, true, 0.06);
  bubble(18, 120, 64, 22, true, 0.05);
  // dotted texture
  x.fillStyle = 'rgba(255,255,255,0.035)';
  for (let yy = 8; yy < H; yy += 18) for (let xx = (yy / 18) % 2 ? 8 : 17; xx < W; xx += 18) { x.beginPath(); x.arc(xx, yy, 1, 0, 7); x.fill(); }
  // title
  x.textAlign = 'center';
  x.fillStyle = '#ffffff';
  x.font = '600 30px -apple-system, "SF Pro Display", "Helvetica Neue", sans-serif';
  x.fillText('Backchat', W / 2, 64);
  x.fillStyle = 'rgba(255,255,255,0.6)';
  x.font = '400 14px -apple-system, "SF Pro Text", "Helvetica Neue", sans-serif';
  x.fillText('Your WhatsApp exports, back in the chat.', W / 2, 90);
  // dashed arrow between the two icon slots (icons sit at y=215, x=180 / 480)
  x.strokeStyle = 'rgba(255,255,255,0.55)'; x.lineWidth = 3; x.lineCap = 'round';
  x.setLineDash([2, 9]);
  x.beginPath(); x.moveTo(265, 212); x.quadraticCurveTo(330, 180, 392, 212); x.stroke();
  x.setLineDash([]);
  x.beginPath(); x.moveTo(380, 199); x.lineTo(395, 214); x.lineTo(376, 220); x.stroke();
  // light pills behind the Finder icon labels (Finder always draws them in dark text)
  x.fillStyle = 'rgba(255,255,255,0.82)';
  x.beginPath(); x.roundRect(180 - 52, 276, 104, 21, 10.5); x.fill();
  x.beginPath(); x.roundRect(480 - 58, 276, 116, 21, 10.5); x.fill();
  // hint
  x.fillStyle = 'rgba(255,255,255,0.75)';
  x.font = '500 13px -apple-system, "SF Pro Text", "Helvetica Neue", sans-serif';
  x.fillText('Drag Backchat into Applications to install', W / 2, 345);
  x.fillStyle = 'rgba(255,255,255,0.38)';
  x.font = '400 11.5px -apple-system, "SF Pro Text", "Helvetica Neue", sans-serif';
  x.fillText('First launch: right-click the app and choose Open', W / 2, 368);
  return c.toDataURL('image/png');
}
</script></body></html>`;

app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await w.loadURL('data:text/html;base64,' + Buffer.from(page).toString('base64'));
  const save = (name, dataUrl) => fs.writeFileSync(path.join(buildDir, name), Buffer.from(dataUrl.split(',')[1], 'base64'));
  const svg = fs.readFileSync(path.join(buildDir, 'icon.svg'), 'utf8');
  save('icon.png', await w.webContents.executeJavaScript(`svgToPng(${JSON.stringify(svg)}, 1024, 1024)`));
  save('background.png', await w.webContents.executeJavaScript('dmgBackground(1)'));
  save('background@2x.png', await w.webContents.executeJavaScript('dmgBackground(2)'));
  console.log('assets written to', buildDir);
  app.quit();
});
