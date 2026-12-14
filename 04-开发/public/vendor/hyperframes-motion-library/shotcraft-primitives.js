/* Original workbench primitives for the selected Video Shotcraft recipes. */
(() => {
  const sans = '"Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
  const serif = '"Noto Serif CJK SC", "SimSun", Georgia, serif';
  const clamp = (n) => Math.max(0, Math.min(1, n));
  const ramp = (n, a, b) => clamp((n - a) / Math.max(0.001, b - a));
  const ease = (n) => 1 - Math.pow(1 - clamp(n), 3);

  function box(ctx, x, y, w, h, r, fill) {
    ctx.beginPath();
    ctx.roundRect(x, y, Math.max(0, w), Math.max(0, h), r);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
  }

  function text(ctx, value, x, y, size, color, options = {}) {
    const { align = 'left', width = Infinity, family = sans, weight = 650 } = options;
    const line = String(value ?? '');
    ctx.font = `${weight} ${size}px ${family}`;
    const measured = ctx.measureText(line).width;
    if (measured > width) ctx.font = `${weight} ${Math.max(10, size * width / measured)}px ${family}`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillText(line, x, y);
  }

  function radial(ctx, w, h, x, y, r, bright, dark) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, bright);
    g.addColorStop(1, dark);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }

  function imageFit(ctx, image, x, y, w, h, fit = 'contain') {
    if (!image?.naturalWidth || !image.naturalHeight) return;
    const [iw, ih] = [image.naturalWidth, image.naturalHeight];
    const scale = (fit === 'cover' ? Math.max : Math.min)(w / iw, h / ih);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.drawImage(image, x + (w - iw * scale) / 2, y + (h - ih * scale) / 2, iw * scale, ih * scale);
    ctx.restore();
  }

  function line(ctx, x1, y1, x2, y2, color, width) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  window.hxtaoShotFactories = window.hxtaoShotFactories || {};
  window.hxtaoShotDraw = { sans, serif, clamp, ramp, ease, box, text, radial, imageFit, line };
})();
