/* Video Shotcraft (Apache-2.0) motion recipe adaptations; original graphics. */
(() => {
  const draw = window.hxtaoShotDraw;
  const scenes = window.hxtaoShotFactories;
  const { box, ease, line, radial, ramp, serif, sans, text } = draw;

  scenes['shot-stroke-build'] = (ctx, { w, h, t, portrait, vars }) => {
    const u = Math.min(w, h) / 1080;
    const str = vars.title || '开拍';
    const accent = vars.accent || '#ff68a7';
    radial(ctx, w, h, w / 2, h * .49, Math.max(w, h) * .64, '#2b1236', '#080813');
    const glow = ctx.createLinearGradient(0, h * .66, 0, h * .85);
    glow.addColorStop(0, '#691c5730');
    glow.addColorStop(1, 'transparent');
    ctx.fillStyle = glow;
    ctx.fillRect(w * .11, h * .65, w * .78, h * .2);
    const size = (portrait ? 240 : 285) * u;
    const y = h * .49;
    const zoneX = w * .055, zoneW = w * .89;
    if (portrait) {
      const cols = 19, rows = 6;
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          const start = ((col * 7 + row * 13) % (cols + rows)) / (cols + rows) * 1.82;
          const lit = ease(ramp(t, start, start + .28));
          if (!lit) continue;
          ctx.save();
          ctx.beginPath();
          const dx = col * zoneW / cols;
          const dy = row * size * 1.28 / rows;
          ctx.rect(zoneX + dx, y - size * .64 + dy, zoneW / cols + 1, size * 1.28 / rows + 1);
          ctx.clip();
          ctx.globalAlpha = lit;
          ctx.shadowBlur = (24 + 13 * lit) * u;
          ctx.shadowColor = accent;
          const opts = { align: 'center', width: w * .83, weight: 550 };
          text(ctx, str, w / 2, y, size, accent, opts);
          ctx.globalAlpha = lit * .78;
          ctx.shadowBlur = 0;
          text(ctx, str, w / 2, y, size, '#ffd9ef', opts);
          ctx.restore();
        }
      }
    } else {
      const cols = 24, rows = 8;
      let fontSize = size;
      ctx.save();
      ctx.font = `550 ${fontSize}px ${sans}`;
      const maxW = w * .83;
      const measured = ctx.measureText(str).width;
      if (measured > maxW && measured > 0) {
        fontSize = fontSize * (maxW / measured);
      }
      ctx.restore();
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          const hVal = ((col * 37 + row * 73 + col * row * 11) % 97) / 97;
          const isEarly = hVal < 0.28;
          const start = isEarly
            ? 0.40 + (hVal / 0.28) * 1.05
            : 2.15 + ((hVal - 0.28) / 0.72) * 0.70;
          const dur = isEarly ? 0.25 : 0.20;
          const lit = ease(ramp(t, start, start + dur));
          if (!lit) continue;
          ctx.save();
          ctx.beginPath();
          const dx = col * zoneW / cols;
          const dy = row * size * 1.28 / rows;
          ctx.rect(zoneX + dx, y - size * .64 + dy, zoneW / cols + 1, size * 1.28 / rows + 1);
          ctx.clip();
          ctx.font = `550 ${fontSize}px ${sans}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.lineJoin = 'round';
          ctx.lineCap = 'round';
          ctx.globalAlpha = lit;
          ctx.shadowBlur = (20 + 12 * lit) * u;
          ctx.shadowColor = accent;
          ctx.strokeStyle = accent;
          ctx.lineWidth = 4.2 * u;
          ctx.strokeText(str, w / 2, y);
          ctx.globalAlpha = lit * .92;
          ctx.shadowBlur = 0;
          ctx.strokeStyle = '#ffe6f4';
          ctx.lineWidth = 1.6 * u;
          ctx.strokeText(str, w / 2, y);
          ctx.restore();
        }
      }
    }
    line(ctx, w * .36, h * .67, w * .64, h * .67, '#ff79bc52', u);
  };

  scenes['shot-word-roll'] = (ctx, { w, h, t, portrait, vars, styleId }) => {
    const u = Math.min(w, h) / 1080;
    const accent = vars.accent || '#64f3ba';
    const tinted = styleId === 'bold-geometry';
    const background = tinted ? '#171513' : '#050e17';
    const surface = tinted ? background : '#0c1f1c';
    const ink = tinted ? '#fff5e2' : '#f1faf5';
    const onAccent = tinted ? background : '#082920';
    const inactive = tinted ? '#6a5a40' : '#294741';
    const defaults = ['清楚', '有力', '直接', '鲜活', '好记', '好懂'];
    const words = defaults.map((value, i) => vars[`word${i + 1}`] ?? value).filter(Boolean);
    if (!words.length) words.push('清楚');
    if (portrait) {
      radial(ctx, w, h, w * .55, h * .50, Math.max(w, h) * .7, tinted ? surface : '#102824', background);
      const beat = Math.min(words.length - 1, t / .64);
      const turn = Math.floor(beat);
      const move = turn + ease(ramp(beat - turn, .12, .82));
      const cx = w * .5;
      const y = h * .55;
      const spacing = 132 * u;
      text(ctx, vars.title || '让表达更', w * .5, h * .35, 77 * u, ink, { align: 'center', width: w * .82, weight: 550 });
      const pill = Math.min(420 * u, w * .52);
      radialOverlay(ctx, cx, y, pill * .9, accent);
      for (let i = 0; i < words.length; i++) {
        const distance = i - move;
        if (Math.abs(distance) > 2.45) continue;
        const strength = Math.pow(1 - Math.min(1, Math.abs(distance) / 2.5), 2);
        ctx.save();
        ctx.globalAlpha = strength;
        if (Math.abs(distance) < .53) {
          ctx.shadowBlur = 34 * u;
          ctx.shadowColor = accent;
          box(ctx, cx - pill / 2, y + distance * spacing - 51 * u, pill, 102 * u, 51 * u, accent);
          ctx.shadowBlur = 0;
        }
        text(ctx, words[i], cx, y + distance * spacing, (75 + strength * 18) * u, Math.abs(distance) < .53 ? onAccent : tinted ? '#c9b9a0' : '#a6d6cb', { align: 'center', width: pill * .88, weight: 850 });
        ctx.restore();
      }
      for (let i = 0; i < words.length; i++) {
        ctx.fillStyle = i === Math.round(move) ? accent : inactive;
        ctx.beginPath();
        ctx.arc(w / 2 + (i - (words.length - 1) / 2) * 28 * u, h * .83, 4 * u, 0, 2 * Math.PI);
        ctx.fill();
      }
      return;
    }

    radial(ctx, w, h, w * .55, h * .50, Math.max(w, h) * .7, surface, background);
    const bgTint = ctx.createRadialGradient(w * .55, h * .50, 0, w * .55, h * .50, Math.max(w, h) * .68);
    bgTint.addColorStop(0, accent + '26');
    bgTint.addColorStop(1, 'transparent');
    ctx.fillStyle = bgTint;
    ctx.fillRect(0, 0, w, h);

    const beatDur = .58;
    const rawBeat = Math.min(words.length - 1, t / beatDur);
    const turn = Math.floor(rawBeat);
    const enter = turn < words.length - 1 ? ease(ramp(rawBeat - turn, 0, .42)) : 0;
    const activeIdx = Math.min(words.length - 1, Math.round(turn + enter));

    const cx = w * .64;
    const y = h * .50;
    text(ctx, vars.title || '让表达更', w * .43, y, 77 * u, ink, { align: 'right', width: w * .34, weight: 550 });

    const pill = Math.min(420 * u, w * .52);
    const pillH = 104 * u;
    radialOverlay(ctx, cx, y, pill * .95, accent);
    ctx.save();
    ctx.shadowBlur = 34 * u;
    ctx.shadowColor = accent;
    box(ctx, cx - pill / 2, y - pillH / 2, pill, pillH, pillH / 2, accent);
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.rect(cx - pill / 2, y - pillH / 2, pill, pillH);
    ctx.clip();
    const slideDist = 58 * u;
    if (enter > 0 && turn + 1 < words.length) {
      ctx.globalAlpha = 1 - enter;
      text(ctx, words[turn], cx, y - enter * slideDist, 92 * u, onAccent, { align: 'center', width: pill * .86, weight: 850 });
      ctx.globalAlpha = enter;
      text(ctx, words[turn + 1], cx, y + (1 - enter) * slideDist, 92 * u, onAccent, { align: 'center', width: pill * .86, weight: 850 });
    } else {
      ctx.globalAlpha = 1;
      text(ctx, words[turn], cx, y, 92 * u, onAccent, { align: 'center', width: pill * .86, weight: 850 });
    }
    ctx.restore();

    for (let i = 0; i < words.length; i++) {
      ctx.fillStyle = i === activeIdx ? accent : inactive;
      ctx.beginPath();
      ctx.arc(w / 2 + (i - (words.length - 1) / 2) * 28 * u, h * .83, 4 * u, 0, 2 * Math.PI);
      ctx.fill();
    }
  };

  function radialOverlay(ctx, x, y, radius, color) {
    const light = ctx.createRadialGradient(x, y, 0, x, y, radius);
    light.addColorStop(0, color + '35');
    light.addColorStop(1, 'transparent');
    ctx.fillStyle = light;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }

  scenes['shot-riso'] = (ctx, { w, h, t, portrait, vars }) => {
    const u = Math.min(w, h) / 1080;
    const pop = ease(ramp(t, .16, .8));
    const accent = vars.accent || '#ed436d';
    const navy = '#193c69';
    ctx.fillStyle = '#f4ede0';
    ctx.fillRect(0, 0, w, h);
    const edge = w * .07;
    box(ctx, edge, h * .105, w - 2 * edge, h * .79, 6 * u);
    ctx.strokeStyle = '#193c69b0';
    ctx.lineWidth = 1.7 * u;
    ctx.stroke();
    ctx.save();
    const sx = w * .72, sy = h * .43;
    const ring = Math.min(w * .37, h * .37) * (0.75 + pop * .25);
    for (let a = -ring; a <= ring; a += 12 * u) {
      for (let b = -ring; b <= ring; b += 12 * u) {
        const strength = 1 - Math.hypot(a, b) / ring;
        if (strength <= 0) continue;
        ctx.fillStyle = accent + 'b0';
        ctx.beginPath();
        ctx.arc(sx + a, sy + b, (.5 + strength * 4.3) * u, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = pop;
    const y = h * .45 + (1 - pop) * 66 * u;
    const opts = { width: w * .78, weight: 950 };
    if (portrait) {
      const dx = (12 + (1 - pop) * 54 * Math.cos(t * 24)) * u;
      text(ctx, vars.title || '大胆表达', edge + 39 * u + dx, y + 10 * u, 155 * u, accent, opts);
      text(ctx, vars.title || '大胆表达', edge + 39 * u, y, 155 * u, navy, opts);
    } else {
      const popIn = ease(ramp(t, .14, .52));
      const settle = ease(ramp(t, .52, 1.05));
      const shakeAmp = (1 - settle) * popIn;
      const phase = (t - .50) * Math.PI * 8;
      const dx = (2.2 + (1 - popIn) * 44 + 26 * Math.sin(phase) * shakeAmp) * u;
      const dy = (1.8 + (1 - popIn) * 14 + 10 * Math.cos(phase) * shakeAmp) * u;
      ctx.globalAlpha = popIn;
      const yLand = h * .45 + (1 - popIn) * 66 * u;
      text(ctx, vars.title || '大胆表达', edge + 39 * u + dx, yLand + dy, 205 * u, accent, opts);
      text(ctx, vars.title || '大胆表达', edge + 39 * u, yLand, 205 * u, navy, opts);
    }
    ctx.restore();
    line(ctx, edge + 36 * u, h * .74, w - edge - 36 * u, h * .74, navy, 2 * u);
    text(ctx, vars.subtitle || '从一句话开始', edge + 38 * u, h * .802, 40 * u, navy, { width: w * .75 });
  };

  scenes['shot-spotlight'] = (ctx, { w, h, t, portrait, vars }) => {
    const u = Math.min(w, h) / 1080;
    const y = h * .51;
    const accent = vars.accent || '#efba87';
    let cx, beamHalf, rx, ry;
    if (portrait) {
      const sweep = ease(ramp(t, .15, 2.65));
      cx = w * (.15 + .7 * sweep);
      beamHalf = w * .21;
      rx = w * .26;
      ry = h * .30;
    } else {
      if (t < 1.10) {
        cx = w * (.14 + .72 * ease(ramp(t, .15, 1.10)));
      } else if (t < 1.95) {
        cx = w * (.86 - .68 * ease(ramp(t, 1.10, 1.95)));
      } else {
        cx = w * (.18 + .32 * ease(ramp(t, 1.95, 2.45)));
      }
      const reveal = ease(ramp(t, 2.15, 2.65));
      beamHalf = w * (.14 + .51 * reveal);
      rx = w * (.15 + .45 * reveal);
      ry = h * (.24 + .20 * reveal);
    }
    radial(ctx, w, h, cx, h * .42, Math.max(w, h) * .52, '#411a1e', '#0b070e');
    for (let i = 0; i < 18; i++) {
      const strip = w / 17 * i;
      const dark = ctx.createLinearGradient(strip, 0, strip + w * .045, 0);
      dark.addColorStop(0, '#09050a00');
      dark.addColorStop(.5, '#09050a62');
      dark.addColorStop(1, '#09050a00');
      ctx.fillStyle = dark;
      ctx.fillRect(strip, 0, w * .045, h);
    }
    ctx.save();
    const beam = ctx.createLinearGradient(w * .49, 0, cx, h * .84);
    beam.addColorStop(0, accent + '98');
    beam.addColorStop(1, accent + '00');
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(w * .49, -20);
    ctx.lineTo(cx - beamHalf, h * .89);
    ctx.lineTo(cx + beamHalf, h * .89);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    const opts = { align: 'center', width: w * .86, family: serif, weight: 750 };
    const title = vars.title || '让想法上场';
    const size = (portrait ? 152 : 180) * u;
    text(ctx, title, w / 2, y, size, '#65423e', opts);
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx, y, rx, ry, -.2, 0, Math.PI * 2);
    ctx.clip();
    ctx.shadowColor = accent;
    ctx.shadowBlur = 32 * u;
    text(ctx, title, w / 2, y, size, '#f9e7d3', opts);
    ctx.restore();
    text(ctx, vars.subtitle || '灯光亮起之前', w / 2, h * .66, 39 * u, '#d7b6a5', { align: 'center', width: w * .75, family: sans, weight: 500 });
  };
})();
