/* Original page surfaces. Camera choreography adapted from Video Shotcraft (Apache-2.0). */
(() => {
  const { box, text, line, ease, ramp, radial, imageFit } = window.hxtaoShotDraw;
  const scenes = window.hxtaoShotFactories;
  const SW = 1280;
  const SH = 780;
  const SURFACE_DPR = 2;
  const surface = document.createElement('canvas');
  surface.width = SW * SURFACE_DPR;
  surface.height = SH * SURFACE_DPR;
  const draw = surface.getContext('2d');
  let lastTitle, lastImage;
  let surfaceVersion = 0;

  function createSurface(title, image) {
    if (lastTitle === title && lastImage === image) return;
    lastTitle = title;
    lastImage = image;
    surfaceVersion++;
    draw.save();
    draw.setTransform(SURFACE_DPR, 0, 0, SURFACE_DPR, 0, 0);
    draw.imageSmoothingEnabled = true;
    draw.imageSmoothingQuality = 'high';
    draw.fillStyle = '#e9ebf3';
    draw.fillRect(0, 0, SW, SH);
    if (image) {
      imageFit(draw, image, 0, 0, SW, SH);
      draw.restore();
      return;
    }
    draw.fillStyle = '#fbfbfe';
    draw.fillRect(0, 0, 1280, 68);
    for (let i = 0; i < 3; i++) box(draw, 25 + i * 20, 24, 11, 11, 5, ['#e76980', '#f9c16c', '#78cbbb'][i]);
    box(draw, 94, 18, 520, 29, 9, '#eef0f8');
    draw.fillStyle = '#e9ecf7';
    draw.fillRect(0, 69, 276, 711);
    text(draw, '项目空间', 34, 123, 27, '#394465', { weight: 850 });
    for (let i = 0; i < 5; i++) {
      box(draw, 25, 166 + i * 64, 225, 45, 9, i === 1 ? '#d7dfff' : '#f1f2fa');
      box(draw, 45, 182 + i * 64, 15, 14, 4, '#8393df');
      text(draw, ['概览', '本期项目', '素材', '时间轴', '导出记录'][i], 73, 189 + i * 64, 18, '#505e82');
    }
    text(draw, title, 326, 146, 55, '#202a46', { width: 890, weight: 850 });
    box(draw, 326, 209, 864, 46, 12, '#e9edf7');
    text(draw, '查找你的项目', 347, 232, 21, '#7481a0');
    for (let i = 0; i < 3; i++) {
      const x = 326 + i * 291;
      box(draw, x, 299, 271, 209, 13, '#f9faff');
      box(draw, x + 13, 313, 245, 118, 9, ['#cfddfc', '#e0d4ff', '#c9e7ea'][i]);
      for (let bar = 0; bar < 4; bar++) box(draw, x + 45 + bar * 45, 340 + (3 - bar) * 12, 30, 20 + bar * 12, 3, ['#7895db', '#a581dc', '#69a9ad'][i]);
      text(draw, ['已导入素材', '编辑初稿', '成片预览'][i], x + 17, 468, 25, '#354365', { width: 230 });
    }
    for (let i = 0; i < 3; i++) {
      box(draw, 326, 551 + i * 60, 864, 45, 8, '#f4f6fc');
      line(draw, 352, 573 + i * 60, 650 + i * 80, 573 + i * 60, '#b7c3e5', 4);
    }
    draw.restore();
  }

  function roundedRectPath(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }

  function drawSurfaceAffine(ctx, {
    screenX, screenY, focusX, focusY, scaleX, scaleY, rot, skewX, skewY,
    radius = 18, shadowBlur = 44, lightPos = null, accent = '#6f91f6', borderAlpha = 0.2
  }) {
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(screenX, screenY);
    ctx.rotate(rot);
    ctx.transform(scaleX, skewY, skewX, scaleY, 0, 0);
    ctx.translate(-focusX, -focusY);

    // Single clean drop shadow (no multi-pass ghosting)
    ctx.save();
    roundedRectPath(ctx, 0, 0, SW, SH, radius);
    ctx.shadowColor = 'rgba(4, 8, 24, 0.56)';
    ctx.shadowBlur = shadowBlur;
    ctx.shadowOffsetX = -14;
    ctx.shadowOffsetY = 22;
    ctx.fillStyle = '#0c1224';
    ctx.fill();
    ctx.restore();

    // Clipped single continuous drawImage for anti-aliased slanted edges & crisp text
    ctx.save();
    roundedRectPath(ctx, 0, 0, SW, SH, radius);
    ctx.clip();
    ctx.drawImage(surface, 0, 0, surface.width, surface.height, 0, 0, SW, SH);

    if (lightPos !== null) {
      const bandW = SW * 0.42;
      const cx = lightPos * SW;
      const sheen = ctx.createLinearGradient(cx - bandW, 0, cx + bandW, SH * 0.85);
      sheen.addColorStop(0, 'rgba(255, 255, 255, 0)');
      sheen.addColorStop(0.38, accent + '16');
      sheen.addColorStop(0.5, 'rgba(255, 255, 255, 0.20)');
      sheen.addColorStop(0.62, accent + '18');
      sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = sheen;
      ctx.fillRect(0, 0, SW, SH);
    }
    ctx.restore();

    // Smooth anti-aliased outer edge stroke
    ctx.save();
    roundedRectPath(ctx, 0, 0, SW, SH, radius);
    ctx.strokeStyle = `rgba(220, 232, 255, ${borderAlpha})`;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }

  let blurCanvas = null;
  let blurCtx = null;

  function drawEdgeDefocus(ctx, w, h, screenX, screenY, {
    focusX, focusY, scaleX, scaleY, rot, skewX, skewY, radius, lightPos, accent, borderAlpha
  }) {
    const bw = Math.max(240, Math.round(w * 0.25));
    const bh = Math.max(135, Math.round(h * 0.25));
    if (!blurCanvas) {
      blurCanvas = document.createElement('canvas');
      blurCtx = blurCanvas.getContext('2d');
    }
    if (!blurCtx) return;
    if (blurCanvas.width !== bw || blurCanvas.height !== bh) {
      blurCanvas.width = bw;
      blurCanvas.height = bh;
    }
    const sx = bw / w;
    const sy = bh / h;
    blurCtx.save();
    blurCtx.globalCompositeOperation = 'source-over';
    blurCtx.clearRect(0, 0, bw, bh);
    blurCtx.filter = 'blur(3.5px)';
    blurCtx.scale(sx, sy);
    drawSurfaceAffine(blurCtx, {
      screenX, screenY, focusX, focusY, scaleX, scaleY, rot, skewX, skewY,
      radius, shadowBlur: 0, lightPos, accent, borderAlpha
    });
    blurCtx.restore();

    blurCtx.save();
    blurCtx.globalCompositeOperation = 'destination-in';
    const cx = screenX * sx;
    const cy = screenY * sy;
    const mask = blurCtx.createRadialGradient(cx, cy, bw * 0.26, cx, cy, bw * 0.72);
    mask.addColorStop(0, 'rgba(0, 0, 0, 0)');
    mask.addColorStop(0.55, 'rgba(0, 0, 0, 0.35)');
    mask.addColorStop(1, 'rgba(0, 0, 0, 0.78)');
    blurCtx.fillStyle = mask;
    blurCtx.fillRect(0, 0, bw, bh);
    blurCtx.restore();

    ctx.drawImage(blurCanvas, 0, 0, bw, bh, 0, 0, w, h);
  }

  function drawLandingBeat(ctx, t, start, end, label, x, y, u, accent, isPrimary) {
    const raw = ramp(t, start, end);
    if (raw <= 0) return;
    // Accelerates into impact as it drops onto the surface
    const land = Math.pow(raw, 2.2);
    const lift = 1 - land;
    const alpha = Math.min(1, raw / 0.22);
    const scale = 1 + 0.28 * lift;
    const dx = x - 34 * lift * u;
    const dy = y - 48 * lift * u;
    const fontSize = (isPrimary ? 34 : 23) * u;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(dx, dy);
    ctx.scale(scale, scale);

    ctx.font = `${isPrimary ? 800 : 650} ${fontSize}px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif`;
    const padX = (isPrimary ? 22 : 16) * u;
    const padY = (isPrimary ? 12 : 9) * u;
    const tw = Math.min(460 * u, ctx.measureText(label).width);
    const pw = tw + padX * 2;
    const ph = fontSize + padY * 2;

    // Soft shadow that tightens as the keyword lands on the page
    ctx.save();
    roundedRectPath(ctx, -pw * 0.5, -ph * 0.5, pw, ph, 12 * u);
    ctx.shadowColor = `rgba(6, 10, 26, ${(0.44 - 0.14 * lift).toFixed(3)})`;
    ctx.shadowBlur = (8 + 34 * lift) * u;
    ctx.shadowOffsetX = (4 + 26 * lift) * u;
    ctx.shadowOffsetY = (7 + 32 * lift) * u;
    ctx.fillStyle = isPrimary ? 'rgba(18, 25, 48, 0.90)' : 'rgba(248, 250, 255, 0.94)';
    ctx.fill();
    ctx.lineWidth = 1.2 * u;
    ctx.strokeStyle = isPrimary ? accent + '99' : 'rgba(120, 140, 210, 0.45)';
    ctx.stroke();
    ctx.restore();

    text(ctx, label, -tw * 0.5, 0, fontSize, isPrimary ? '#f4f7ff' : '#243154', {
      width: 460 * u,
      weight: isPrimary ? 800 : 650
    });
    ctx.restore();
  }

  function pagePerspective(ctx, x, y, w, h, tilt, slope, opacity = 1) {
    const pieces = 48;
    ctx.save();
    ctx.globalAlpha = opacity;
    for (let i = 0; i < pieces; i++) {
      const p = i / pieces, d = .16 + tilt * (1 - p);
      const stripHeight = h * (1 - d);
      const projectedX = w * (p * (.8 + .2 * p));
      const next = (i + 1) / pieces;
      const stripWidth = w * (next * (.8 + .2 * next)) - projectedX + 1;
      ctx.drawImage(surface, p * surface.width, 0, surface.width / pieces, surface.height,
        x + projectedX, y + (h - stripHeight) / 2 + (p - .5) * h * slope, stripWidth, stripHeight);
    }
    ctx.restore();
  }

  function render(ctx, { t, w, h, portrait, vars, images }, graze) {
    if (!portrait && !graze) {
      window.hxtaoRenderSteepGlide(ctx.canvas.parentElement, t, vars, images.image1);
      return;
    }
    window.hxtaoHideSteepGlide();
    const u = Math.min(w, h) / 1080;
    const accent = vars.accent || (graze ? '#ae8cf6' : '#6f91f6');
    const title = vars.title || (graze ? '从细节开始' : '看见工作流程');
    createSurface(title, images.image1);
    const p = ease(ramp(t, .14, 3.36));

    if (portrait) {
      radial(ctx, w, h, w * .44, h * .49, Math.max(w, h) * .65, graze ? '#261c47' : '#19284f', '#080b18');
      const y0 = h * .25;
      const pageW = w * 1.25;
      const pageH = h * .49;
      const x0 = w * (graze ? .12 - .26 * p : .29 - .39 * p);
      const y = y0 + (graze ? (1 - p) * h * .17 : 0);
      const tilt = graze ? .53 - .31 * p : .65 - .29 * p;
      const slope = graze ? -.29 + .16 * p : -.43 + .2 * p;
      const light = ctx.createLinearGradient(x0, y, x0 + pageW, y + pageH);
      light.addColorStop(0, accent + '75');
      light.addColorStop(1, accent + '00');
      for (let pass = 3; pass > 0; pass--) {
        pagePerspective(ctx, x0 - pass * 19 * u, y + pass * 8 * u, pageW, pageH, tilt, slope, .10);
      }
      ctx.save();
      ctx.shadowColor = accent;
      ctx.shadowBlur = 33 * u;
      box(ctx, w * .13, y + pageH * .34, w * .68, 1.2 * u, 1, light);
      ctx.restore();
      pagePerspective(ctx, x0, y, pageW, pageH, tilt, slope);
    } else {
      // Landscape: 镜头贴面掠过 — close-up grazing camera (sidebar -> top bar -> result cards, settling locally)
      radial(ctx, w, h, w * .48, h * .44, Math.max(w, h) * .65, '#221740', '#060813');
      const pg = ease(ramp(t, .14, 3.08));
      const focusX = 210 + 550 * pg;
      const focusY = 230 - 135 * Math.sin(pg * Math.PI) + 175 * pg;
      const baseScale = w / SW;
      const zoom = 1.48 + .64 * pg;
      const scaleX = baseScale * zoom;
      const scaleY = scaleX * (.86 + .08 * pg);
      const screenX = w * (.44 + .08 * pg);
      const screenY = h * (.47 - .02 * pg);
      const rot = -.125 + .075 * pg;
      const skewX = .14 - .075 * pg;
      const skewY = -.022 + .012 * pg;
      const lightPos = -.25 + 1.45 * pg;

      const surfaceOpts = {
        screenX, screenY,
        focusX, focusY,
        scaleX, scaleY, rot, skewX, skewY,
        radius: 22, shadowBlur: 52 * u,
        lightPos, accent, borderAlpha: .24
      };
      drawSurfaceAffine(ctx, surfaceOpts);
      drawEdgeDefocus(ctx, w, h, screenX, screenY, surfaceOpts);

      // Editable keyword landing beats (title / subtitle) dropping onto the grazed surface
      const subText = vars.subtitle || '从素材到成片';
      ctx.save();
      ctx.translate(screenX, screenY);
      ctx.rotate(rot);
      ctx.transform(scaleX, skewY, skewX, scaleY, 0, 0);
      ctx.translate(-focusX, -focusY);
      drawLandingBeat(ctx, t, .48, 1.08, title, 480, 195, 1 / baseScale, accent, true);
      drawLandingBeat(ctx, t, 1.38, 1.98, subText, 760, 395, 1 / baseScale, accent, false);
      ctx.restore();

      // Focus falloff vignette + subtle supporting purple point glow
      const vig = ctx.createRadialGradient(screenX, screenY, w * .22, screenX, screenY, w * .72);
      vig.addColorStop(0, 'rgba(7, 9, 20, 0)');
      vig.addColorStop(.65, `rgba(7, 9, 20, ${(.22 + .18 * pg).toFixed(3)})`);
      vig.addColorStop(1, `rgba(7, 9, 20, ${(.48 + .14 * pg).toFixed(3)})`);
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, w, h);

      const spotX = screenX + w * (.06 - .03 * pg);
      const spotY = screenY - h * .04;
      const pointGlow = ctx.createRadialGradient(spotX, spotY, 10 * u, spotX, spotY, w * .34);
      pointGlow.addColorStop(0, accent + '22');
      pointGlow.addColorStop(1, accent + '00');
      ctx.fillStyle = pointGlow;
      ctx.fillRect(0, 0, w, h);
    }

    const titleBand = h * (portrait ? .79 : .86);
    const band = ctx.createLinearGradient(0, titleBand - h * .18, 0, h);
    band.addColorStop(0, '#0a0e1800');
    band.addColorStop(.55, '#0a0e18e6');
    band.addColorStop(1, '#0a0e18');
    ctx.fillStyle = band;
    ctx.fillRect(0, titleBand - h * .18, w, h);
    const titleReveal = ramp(t, .55, 1.44);
    ctx.save();
    ctx.globalAlpha = titleReveal;
    line(ctx, w * .095, titleBand - 60 * u, w * .17, titleBand - 60 * u, accent, 3.5 * u);
    text(ctx, title, w * .095, titleBand, 79 * u, '#f0f4ff', { width: w * .79, weight: 820 });
    text(ctx, vars.subtitle || '从素材到成片', w * .097, titleBand + 68 * u, 34 * u, '#b2c7fa', { width: w * .79, weight: 500 });
    ctx.restore();
  }
  scenes['shot-tilted-page'] = (ctx, state) => render(ctx, state, false);
  scenes['shot-grazing-camera'] = (ctx, state) => render(ctx, state, true);
})();

