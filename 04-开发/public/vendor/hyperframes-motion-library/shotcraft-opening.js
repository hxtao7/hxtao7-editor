/* Original visuals adapted from the Apache-2.0 Video Shotcraft opening recipes. */
(() => {
  const { box, ease, imageFit, line, radial, ramp, text, serif } = window.hxtaoShotDraw;
  const scenes = window.hxtaoShotFactories;

  scenes['shot-brand-ink'] = (ctx, { t, w, h, portrait, vars }) => {
    const u = Math.min(w, h) / 1080;
    const accent = vars.accent || '#8f5338';
    const p = ease(ramp(t, .03, portrait ? .83 : .72));
    ctx.fillStyle = '#f4f0e7';
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 8 * u) {
      ctx.fillStyle = y % 7 ? '#69472a05' : '#69472a0d';
      ctx.fillRect(0, y, w, u);
    }
    const cx = w / 2;
    const cy = h * .44 - ease(ramp(t, 2.95, 4.05)) * 36 * u;
    const rule = Math.min(w * .33, 460 * u) * p;
    line(ctx, cx - rule, cy - 108 * u, cx + rule, cy - 108 * u, accent, 1.6 * u);
    line(ctx, cx, cy - 108 * u - p * 22 * u, cx, cy - 108 * u + p * 22 * u, accent, 1.6 * u);
    if (portrait) {
      const ink = ramp(t, .46, 1.5);
      const sub = ramp(t, 1.32, 2.5);
      ctx.save();
      ctx.beginPath();
      ctx.rect(w * .08, cy - 81 * u, w * .84 * ink, 174 * u);
      ctx.clip();
      text(ctx, vars.title || '核小桃剪辑', cx + (1 - ink) * 20 * u, cy + 8 * u, 126 * u, '#222523', { align: 'center', width: w * .81, family: serif, weight: 850 });
      ctx.restore();
      const subtitle = Array.from(String(vars.subtitle || '把好想法做成好视频'));
      ctx.save();
      ctx.globalAlpha = ramp(t, 1.2, 1.50);
      text(ctx, subtitle.slice(0, Math.ceil(subtitle.length * sub)).join(''), cx, cy + 135 * u, 33 * u, accent, { align: 'center', width: w * .82, weight: 550 });
      ctx.restore();
      return;
    }
    const titleChars = Array.from(String(vars.title || '核小桃剪辑'));
    const fontFamily = serif || 'serif';
    let fontSize = 172 * u;
    ctx.save();
    ctx.font = `850 ${fontSize}px ${fontFamily}`;
    let totalW = ctx.measureText(titleChars.join('')).width;
    const maxW = w * .81;
    if (totalW > maxW && totalW > 0) {
      fontSize *= maxW / totalW;
      ctx.font = `850 ${fontSize}px ${fontFamily}`;
      totalW = ctx.measureText(titleChars.join('')).width;
    }
    const step = titleChars.length > 1 ? Math.min(.16, .88 / (titleChars.length - 1)) : 0;
    for (let i = 0; i < titleChars.length; i++) {
      const cStart = .52 + i * step;
      const cp = ease(ramp(t, cStart, cStart + .30));
      if (!cp) continue;
      const prevW = i === 0 ? 0 : ctx.measureText(titleChars.slice(0, i).join('')).width;
      const nextW = ctx.measureText(titleChars.slice(0, i + 1).join('')).width;
      const charX = cx - totalW / 2 + (prevW + nextW) / 2;
      const scale = 1 + (1 - cp) * .10;
      const pressY = (1 - cp) * -8 * u;
      ctx.save();
      ctx.translate(charX, cy + 8 * u + pressY);
      ctx.scale(scale, scale);
      ctx.globalAlpha = cp;
      ctx.shadowColor = `rgba(34, 37, 35, ${(0.30 * (1 - cp * 0.65)).toFixed(3)})`;
      ctx.shadowBlur = (1 - cp) * 11 * u + 1.8 * u;
      text(ctx, titleChars[i], 0, 0, fontSize, '#222523', { align: 'center', family: serif, weight: 850 });
      ctx.restore();
    }
    ctx.restore();
    const sub = ramp(t, 1.45, 2.55);
    const subtitle = Array.from(String(vars.subtitle || '把好想法做成好视频'));
    ctx.save();
    ctx.globalAlpha = ramp(t, 1.35, 1.65);
    text(ctx, subtitle.slice(0, Math.ceil(subtitle.length * sub)).join(''), cx, cy + 135 * u, 33 * u, accent, { align: 'center', width: w * .82, weight: 550 });
    ctx.restore();
  };

  scenes['shot-data-landscape'] = (ctx, { t, w, h, portrait, vars }) => {
    const u = Math.min(w, h) / 1080, cx = w * (portrait ? .53 : .58), horizon = h * (portrait ? .47 : .46);
    const accent = vars.accent || '#c1f95c';
    radial(ctx, w, h, cx, horizon, Math.max(w, h) * .57, '#344314', '#080e12');
    for (let i = -7; i < 8; i++) {
      line(ctx, cx, horizon, cx + (i * w / 5), h, i % 2 === 0 ? accent + '36' : accent + '1e', 1.2 * u);
    }
    for (let i = 0; i < 12; i++) {
      const d = ((i / 12 + t / 5) % 1) ** 2.5;
      line(ctx, 0, horizon + d * (h - horizon), w, horizon + d * (h - horizon), accent + '29', (0.7 + d * 3) * u);
    }
    const nodes = ['素材', '编排', '预览', '交付'];
    if (portrait) {
      ctx.beginPath();
      ctx.moveTo(cx, horizon);
      ctx.bezierCurveTo(cx - w * .09, h * .56, cx + w * .17, h * .82, w * .40, h);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 4 * u;
      ctx.shadowBlur = 28 * u;
      ctx.shadowColor = accent;
      ctx.stroke();
      ctx.shadowBlur = 0;
      for (let i = 0; i < nodes.length; i++) {
        const d = ((t / 5 + i * .23) % 1) ** 1.7;
        if (d > .96) continue;
        const x = cx + (i % 2 === 0 ? -1 : 1) * (w * .12 + d * w * .24);
        const y = horizon + (h - horizon) * d;
        const k = .38 + .85 * d;
        line(ctx, x, y - 45 * u * k, x, y + 11 * u, accent + 'b0', 1.8 * u);
        box(ctx, x - 24 * u * k, y - 82 * u * k, 163 * u * k, 48 * u * k, 7 * u * k, '#151e16');
        text(ctx, vars[`word${i + 1}`] || nodes[i], x - 12 * u * k, y - 57 * u * k, 28 * k * u, accent, { width: 149 * u * k });
      }
      ctx.save();
      const a = ease(ramp(t, .22, 1.28));
      ctx.globalAlpha = a;
      text(ctx, vars.title || '从想法到成片', w * .1, h * .235 + (1 - a) * 40 * u, 103 * u, '#f3fae3', { width: w * .8, weight: 850 });
      text(ctx, vars.subtitle || '一条清楚的制作路线', w * .1, h * .316 + (1 - a) * 52 * u, 48 * u, accent, { width: w * .78 });
      ctx.restore();
      return;
    }
    const bez = (p0, p1, p2, p3, s) => {
      const m = 1 - s;
      return m * m * m * p0 + 3 * m * m * s * p1 + 3 * m * s * s * p2 + s * s * s * p3;
    };
    const trunkPts = [cx, horizon, cx - w * .09, h * .56, cx + w * .17, h * .82, w * .40, h];
    const tributaries = [
      { join: .18, c1x: w * .34, c1y: h * .60, c2x: w * .18, c2y: h * .80, endX: w * .04 },
      { join: .34, c1x: w * .42, c1y: h * .66, c2x: w * .28, c2y: h * .84, endX: w * .17 },
      { join: .52, c1x: w * .46, c1y: h * .74, c2x: w * .36, c2y: h * .88, endX: w * .29 },
      { join: .20, c1x: w * .68, c1y: h * .60, c2x: w * .82, c2y: h * .78, endX: w * .95 },
      { join: .38, c1x: w * .66, c1y: h * .67, c2x: w * .74, c2y: h * .84, endX: w * .81 },
      { join: .55, c1x: w * .61, c1y: h * .75, c2x: w * .65, c2y: h * .89, endX: w * .66 },
    ];
    for (let i = 0; i < tributaries.length; i++) {
      const tr = tributaries[i];
      const jx = bez(trunkPts[0], trunkPts[2], trunkPts[4], trunkPts[6], tr.join);
      const jy = bez(trunkPts[1], trunkPts[3], trunkPts[5], trunkPts[7], tr.join);
      ctx.beginPath();
      ctx.moveTo(cx, horizon);
      ctx.quadraticCurveTo(cx + (jx - cx) * .45, horizon + (jy - horizon) * .45, jx, jy);
      ctx.bezierCurveTo(tr.c1x, tr.c1y, tr.c2x, tr.c2y, tr.endX, h);
      ctx.strokeStyle = i % 2 === 0 ? accent + '66' : accent + '48';
      ctx.lineWidth = (1.6 + (i % 3) * .35) * u;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(trunkPts[0], trunkPts[1]);
    ctx.bezierCurveTo(trunkPts[2], trunkPts[3], trunkPts[4], trunkPts[5], trunkPts[6], trunkPts[7]);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 4.2 * u;
    ctx.shadowBlur = 28 * u;
    ctx.shadowColor = accent;
    ctx.stroke();
    ctx.shadowBlur = 0;
    const laneIndices = [1, 4, 2, 5];
    for (let i = 0; i < nodes.length; i++) {
      const raw = (t / 5 + i * .24) % 1;
      const d = raw ** 1.7;
      const fade = ramp(d, .02, .16) * (1 - ramp(d, .86, .99));
      if (fade <= 0) continue;
      const tr = tributaries[laneIndices[i]];
      const jx = bez(trunkPts[0], trunkPts[2], trunkPts[4], trunkPts[6], tr.join);
      const jy = bez(trunkPts[1], trunkPts[3], trunkPts[5], trunkPts[7], tr.join);
      let x, y;
      if (d < tr.join) {
        const ld = d / tr.join;
        x = bez(cx, cx + (jx - cx) * .45, jx, jx, ld);
        y = bez(horizon, horizon + (jy - horizon) * .45, jy, jy, ld);
      } else {
        const ld = (d - tr.join) / (1 - tr.join);
        x = bez(jx, tr.c1x, tr.c2x, tr.endX, ld);
        y = bez(jy, tr.c1y, tr.c2y, h, ld);
      }
      const k = .32 + .92 * d;
      ctx.save();
      ctx.globalAlpha = fade;
      line(ctx, x, y - 45 * u * k, x, y + 8 * u * k, accent + 'c4', 1.8 * u);
      box(ctx, x - 24 * u * k, y - 82 * u * k, 163 * u * k, 48 * u * k, 7 * u * k, '#151e16');
      text(ctx, vars[`word${i + 1}`] || nodes[i], x - 12 * u * k, y - 57 * u * k, 28 * k * u, accent, { width: 149 * u * k });
      ctx.restore();
    }
    const a1 = ease(ramp(t, .18, 1.05));
    const a2 = ease(ramp(t, .62, 1.48));
    ctx.save();
    ctx.globalAlpha = a1;
    text(ctx, vars.title || '从想法到成片', w * .1, h * .235 + (1 - a1) * 40 * u, 118 * u, '#f3fae3', { width: w * .8, weight: 850 });
    ctx.restore();
    ctx.save();
    ctx.globalAlpha = a2;
    text(ctx, vars.subtitle || '一条清楚的制作路线', w * .1, h * .316 + (1 - a2) * 48 * u, 48 * u, accent, { width: w * .78 });
    ctx.restore();
  };

  function glyph(ctx, i, x, y, size, ink) {
    ctx.strokeStyle = ink;
    ctx.fillStyle = ink;
    ctx.lineWidth = size * .085;
    const q = size * .27;
    switch (i % 4) {
      case 0:
        ctx.beginPath(); ctx.arc(x, y, q, 0, Math.PI * 2); ctx.stroke(); break;
      case 1:
        ctx.beginPath(); ctx.moveTo(x - q, y + q); ctx.lineTo(x, y - q); ctx.lineTo(x + q, y + q); ctx.closePath(); ctx.stroke(); break;
      case 2:
        box(ctx, x - q, y - q, q * 2, q * 2, size * .09); ctx.stroke(); break;
      default:
        line(ctx, x - q, y, x + q, y, ink, size * .085);
        line(ctx, x, y - q, x, y + q, ink, size * .085);
    }
  }

  scenes['shot-icon-field'] = (ctx, { t, w, h, portrait, vars, images }) => {
    const accent = vars.accent || '#ffb64c';
    radial(ctx, w, h, w * .48, h * .4, Math.max(w, h) * .7, '#3b2226', '#100e17');
    const cols = portrait ? 10 : 19, rows = portrait ? 20 : 10;
    const gap = Math.min(w / cols, h / (rows + 2)), size = gap * .68;
    const left = (w - (cols - 1) * gap) / 2, top = h * .19;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const i = row * cols + col, d = row / rows;
        const arrival = ease(ramp(t, d * .75 + col / cols * .36, d * .75 + col / cols * .36 + .43));
        if (!arrival) continue;
        const warm = ramp(t, 1.26 + d * 1.1, 1.68 + d * 1.1);
        const cx = left + col * gap, cy = top + row * gap * .78;
        ctx.save();
        ctx.globalAlpha = arrival;
        const s = size * (.35 + .65 * arrival);
        const color = d < .31 ? '#ffdf70' : d < .67 ? accent : '#ff6867';
        box(ctx, cx - s / 2, cy - s / 2, s, s, s * .23, warm > .36 ? color : '#4a4650');
        const image = images[`image${i % 6 + 1}`];
        if (image) imageFit(ctx, image, cx - s * .3, cy - s * .3, s * .6, s * .6);
        else glyph(ctx, i, cx, cy, s, warm > .36 ? '#482023' : '#c9c2c3');
        ctx.restore();
      }
    }
    ctx.save();
    ctx.globalAlpha = ease(ramp(t, .42, 1.04));
    box(ctx, w * .19, h * .065, w * .62, h * .083, Math.min(w, h) * .022, '#211b26');
    text(ctx, vars.title || '工具都就位', w / 2, h * .106, Math.min(w, h) * .064, '#fff4d7', { align: 'center', width: w * .58, weight: 800 });
    ctx.restore();
  };

  scenes['shot-orbit-title'] = (ctx, { t, w, h, portrait, vars, images }) => {
    const u = Math.min(w, h) / 1080, cx = w / 2, cy = h * .52;
    const accent = vars.accent || '#b8f451';
    radial(ctx, w, h, cx, cy, Math.max(w, h) * .62, '#273517', '#070e10');
    const defaults = ['字幕', '录屏', '数据', '节奏', '运镜', '交付'];
    if (portrait) {
      const cards = defaults.map((value, i) => {
        const a = i * Math.PI * 2 / 6 + t * .46;
        return { index: i, a, depth: Math.cos(a), label: vars[`word${i + 1}`] || value };
      }).sort((left, right) => left.depth - right.depth);
      for (const card of cards) {
        const d = card.depth, s = .74 + .24 * (d + 1);
        const x = cx + Math.sin(card.a) * w * .31;
        const y = cy + d * h * .27;
        const cw = 224 * u * s, ch = 125 * u * s;
        const opacity = ease(ramp(t, .13 + card.index * .07, .65 + card.index * .07));
        ctx.save();
        ctx.globalAlpha = opacity * (.77 + d * .20);
        box(ctx, x - cw / 2, y - ch / 2, cw, ch, 13 * u, '#18251a');
        ctx.strokeStyle = accent + '62'; ctx.lineWidth = 1.7 * u; ctx.stroke();
        const image = images[`image${card.index + 1}`];
        if (image) imageFit(ctx, image, x - cw * .43, y - ch * .39, cw * .86, ch * .52, 'cover');
        else {
          for (let bar = 0; bar < 4; bar++) box(ctx, x - cw * .33 + bar * cw * .12, y - ch * .33 + (3 - bar) * ch * .067, cw * .077, ch * (.13 + bar * .07), 2 * u, accent);
        }
        text(ctx, card.label, x, y + ch * .28, 28 * u * s, '#eff7d8', { align: 'center', width: cw * .87 });
        ctx.restore();
      }
      const reveal = ease(ramp(t, .47, 1.42));
      ctx.save();
      ctx.globalAlpha = reveal;
      text(ctx, vars.subtitle || '把想法变成镜头', cx, cy - 90 * u, 45 * u, '#d6e4bf', { align: 'center', width: w * .75, weight: 550 });
      const bw = w * .80, bh = 147 * u;
      box(ctx, cx - bw / 2, cy - bh * .35, bw, bh, 12 * u, accent);
      text(ctx, vars.title || '每一个动效', cx, cy + bh * .16, 114 * u, '#142014', { align: 'center', width: bw * .93, weight: 900 });
      ctx.restore();
      return;
    }
    const ringExpand = ease(ramp(t, .05, .78));
    const chartT = Math.max(0, t - .78);
    const cards = defaults.map((value, i) => {
      const a = i * Math.PI * 2 / 6 + t * .46;
      return { index: i, a, depth: Math.cos(a), label: vars[`word${i + 1}`] || value };
    }).sort((left, right) => left.depth - right.depth);
    for (const card of cards) {
      const d = card.depth, s = (.74 + .24 * (d + 1)) * (.72 + .28 * ringExpand);
      const x = cx + Math.sin(card.a) * w * .34 * (.28 + .72 * ringExpand);
      const y = cy + d * h * .30 * (.28 + .72 * ringExpand);
      const cw = 224 * u * s, ch = 125 * u * s;
      const opacity = ease(ramp(t, .08 + card.index * .06, .52 + card.index * .06));
      ctx.save();
      ctx.globalAlpha = opacity * (.77 + d * .20);
      box(ctx, x - cw / 2, y - ch / 2, cw, ch, 13 * u, '#18251a');
      ctx.strokeStyle = accent + '62'; ctx.lineWidth = 1.7 * u; ctx.stroke();
      const image = images[`image${card.index + 1}`];
      if (image) {
        const ix = x - cw * .43, iy = y - ch * .39, iw = cw * .86, ih = ch * .52;
        const zoom = 1 + .05 * Math.sin(chartT * .9 + card.index * 1.1) * ease(ramp(t, .78, 1.3));
        ctx.save();
        box(ctx, ix, iy, iw, ih, 6 * u * s);
        ctx.clip();
        imageFit(ctx, image, ix - iw * (zoom - 1) / 2, iy - ih * (zoom - 1) / 2, iw * zoom, ih * zoom, 'cover');
        ctx.restore();
      } else {
        const baseBottom = y - ch * .33 + ch * .34;
        for (let bar = 0; bar < 4; bar++) {
          const barIn = ease(ramp(t, .78 + bar * .06, 1.12 + bar * .06));
          const wave = 1 + .20 * Math.sin(chartT * 2.5 + card.index * .9 + bar * .7) * barIn;
          const barH = ch * (.13 + bar * .07) * (.35 + .65 * barIn) * wave;
          box(ctx, x - cw * .33 + bar * cw * .12, baseBottom - barH, cw * .077, barH, 2 * u, accent);
        }
      }
      text(ctx, card.label, x, y + ch * .28, 28 * u * s, '#eff7d8', { align: 'center', width: cw * .87 });
      ctx.restore();
    }
    const subP = ease(ramp(t, .45, 1.05));
    ctx.save();
    ctx.globalAlpha = subP;
    text(ctx, vars.subtitle || '把想法变成镜头', cx, cy - 90 * u + (1 - subP) * 16 * u, 45 * u, '#d6e4bf', { align: 'center', width: w * .75, weight: 550 });
    ctx.restore();
    const bw = w * .55, bh = 147 * u;
    const bx = cx - bw / 2, by = cy - bh * .35;
    const titleChars = Array.from(String(vars.title || '每一个动效'));
    let titleSize = 134 * u;
    ctx.save();
    ctx.font = `900 ${titleSize}px sans-serif`;
    let totalTW = ctx.measureText(titleChars.join('')).width;
    const maxTW = bw * .93;
    if (totalTW > maxTW && totalTW > 0) {
      titleSize *= maxTW / totalTW;
      ctx.font = `900 ${titleSize}px sans-serif`;
      totalTW = ctx.measureText(titleChars.join('')).width;
    }
    const drawTitleChars = (color, useDrop) => {
      const cStep = titleChars.length > 1 ? Math.min(.09, .45 / (titleChars.length - 1)) : 0;
      for (let i = 0; i < titleChars.length; i++) {
        const cp = useDrop ? ease(ramp(t, .62 + i * cStep, .98 + i * cStep)) : 1;
        if (!cp) continue;
        const prevW = i === 0 ? 0 : ctx.measureText(titleChars.slice(0, i).join('')).width;
        const nextW = ctx.measureText(titleChars.slice(0, i + 1).join('')).width;
        const charX = cx - totalTW / 2 + (prevW + nextW) / 2;
        ctx.save();
        if (useDrop) ctx.globalAlpha = cp;
        text(ctx, titleChars[i], charX, cy + bh * .16 + (useDrop ? (1 - cp) * 22 * u : 0), titleSize, color, { align: 'center', weight: 900 });
        ctx.restore();
      }
    };
    drawTitleChars('#eff7d8', true);
    const sweep = ease(ramp(t, 1.15, 1.85));
    if (sweep > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(bx, by, bw * sweep, bh);
      ctx.clip();
      box(ctx, bx, by, bw, bh, 12 * u, accent);
      drawTitleChars('#142014', false);
      ctx.restore();
    }
    ctx.restore();
  };
})();
