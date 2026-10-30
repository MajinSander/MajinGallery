'use strict';
// Genera build/icon.png (1024 px): marco como el de MajinEngine, objetivo de cámara
// con diafragma en lugar del engranaje y la M de neón recortada del icono original.
// Uso: npx electron build/icon-src/render-icon.js
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const M_SRC = path.join(__dirname, 'majin-m.png');
const OUT = path.join(__dirname, '..', 'icon.png');

const draw = (mDataUrl) => `(async () => {
  const S = 1024, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const cx = S / 2, cy = S / 2;
  const rr = (x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); };

  // Fondo oscuro y marco redondeado en dos tonos, como el de MajinEngine.
  g.fillStyle = '#1b1a1f'; g.fillRect(0, 0, S, S);
  rr(26, 26, S - 52, S - 52, 190);
  let gr = g.createLinearGradient(0, 0, 0, S);
  gr.addColorStop(0, '#5e5c62'); gr.addColorStop(1, '#3a393e');
  g.fillStyle = gr; g.fill();
  rr(62, 62, S - 124, S - 124, 160);
  gr = g.createLinearGradient(0, 62, 0, S - 62);
  gr.addColorStop(0, '#d2d0cd'); gr.addColorStop(1, '#a3a19f');
  g.fillStyle = gr; g.fill();

  // Sombra del objetivo sobre la placa.
  g.save();
  g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = 50; g.shadowOffsetY = 18;
  g.beginPath(); g.arc(cx, cy, 420, 0, Math.PI * 2); g.fillStyle = '#3b393f'; g.fill();
  g.restore();

  // Aro exterior con estrías (el "engranaje" de la cámara).
  gr = g.createLinearGradient(0, cy - 420, 0, cy + 420);
  gr.addColorStop(0, '#55535a'); gr.addColorStop(1, '#2c2b30');
  g.beginPath(); g.arc(cx, cy, 420, 0, Math.PI * 2); g.fillStyle = gr; g.fill();
  g.save(); g.translate(cx, cy);
  for (let i = 0; i < 72; i++) {
    g.rotate(Math.PI * 2 / 72);
    g.fillStyle = i % 2 ? 'rgba(0,0,0,.35)' : 'rgba(255,255,255,.06)';
    g.fillRect(-7, -418, 14, 46);
  }
  g.restore();
  g.lineWidth = 6; g.strokeStyle = 'rgba(255,255,255,.10)';
  g.beginPath(); g.arc(cx, cy, 366, 0, Math.PI * 2); g.stroke();

  // Anillo interior y láminas del diafragma.
  g.beginPath(); g.arc(cx, cy, 352, 0, Math.PI * 2); g.fillStyle = '#26252a'; g.fill();
  const blades = 7, R = 340, hole = 262;
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * Math.PI * 2;
    const a2 = a + (Math.PI * 2) / blades;
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
    g.arc(cx, cy, R, a, a2 + 0.25);
    g.lineTo(cx + Math.cos(a2 + 0.9) * hole, cy + Math.sin(a2 + 0.9) * hole);
    g.closePath();
    gr = g.createLinearGradient(cx + Math.cos(a) * R, cy + Math.sin(a) * R, cx, cy);
    gr.addColorStop(0, i % 2 ? '#3a383f' : '#433f48'); gr.addColorStop(1, '#2a282e');
    g.fillStyle = gr; g.fill();
    g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,.45)'; g.stroke();
  }

  // Centro: la M de MajinEngine con su brillo, en un círculo oscuro.
  g.save();
  g.shadowColor = 'rgba(255,80,200,.45)'; g.shadowBlur = 40;
  g.beginPath(); g.arc(cx, cy, 262, 0, Math.PI * 2); g.fillStyle = '#211f27'; g.fill();
  g.restore();
  const m = new Image(); m.src = '${mDataUrl}'; await m.decode();
  g.save();
  g.beginPath(); g.arc(cx, cy, 258, 0, Math.PI * 2); g.clip();
  g.drawImage(m, cx - 258, cy - 258, 516, 516);
  g.restore();
  g.lineWidth = 5; g.strokeStyle = 'rgba(0,0,0,.6)';
  g.beginPath(); g.arc(cx, cy, 260, 0, Math.PI * 2); g.stroke();

  // Reflejo del cristal.
  g.save();
  g.beginPath(); g.arc(cx, cy, 258, 0, Math.PI * 2); g.clip();
  gr = g.createRadialGradient(cx - 110, cy - 150, 10, cx - 110, cy - 150, 230);
  gr.addColorStop(0, 'rgba(255,255,255,.16)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, S, S);
  g.restore();

  return c.toDataURL('image/png');
})()`;

app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await w.loadURL('about:blank');
  const m = `data:image/png;base64,${fs.readFileSync(M_SRC).toString('base64')}`;
  const url = await w.webContents.executeJavaScript(draw(m));
  fs.writeFileSync(OUT, Buffer.from(url.split(',')[1], 'base64'));
  console.log('icono generado:', OUT);
  app.quit();
});
