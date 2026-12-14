/*
 * Video Shotcraft (Apache-2.0) recipe adaptation.
 * Deterministic canvas runtime & timeline bridge.
 * No upstream brand video assets used.
 */
(function () {
  'use strict';

  var DURATION = 4.2;
  var ALLOWED_IDS = [
    'shot-brand-ink',
    'shot-data-landscape',
    'shot-icon-field',
    'shot-orbit-title',
    'shot-stroke-build',
    'shot-word-roll',
    'shot-riso',
    'shot-spotlight',
    'shot-tilted-page',
    'shot-grazing-camera',
    'shot-file-reveal',
    'shot-focus-lens',
    'shot-spatial-gallery',
    'shot-terminal-sequence'
  ];
  var ALLOWED_ID_SET = new Set(ALLOWED_IDS);
  var IMAGE_KEYS = ['image1', 'image2', 'image3', 'image4', 'image5', 'image6'];
  var SAFE_IMAGE_PATH_RE =
    /^\/api\/images\/[A-Za-z0-9_-]{1,128}(?:\.[A-Za-z0-9_-]{1,16})?$/;

  var canvas = document.getElementById('shotcraft-canvas');
  var ctx = canvas ? canvas.getContext('2d') : null;
  var errorEl = document.getElementById('shotcraft-error');
  var errorTitleEl = document.getElementById('shotcraft-error-title');
  var errorMessageEl = document.getElementById('shotcraft-error-message');

  var params = new URLSearchParams(window.location.search);
  var shotId = (params.get('id') || '').trim();
  var aspectParam = (params.get('aspect') || '').trim().toLowerCase();

  var hasFatalError = false;
  var currentTime = 0;
  var isPaused = false;
  var repeatMode = -1;
  var rafId = 0;
  var lastFrameMs = null;

  var activeWidth = 1920;
  var activeHeight = 1080;
  var isPortrait = false;

  var vars = parseVariables(params.get('variables'));
  var styleId = resolveStyleId(vars, params, shotId);
  var images = createEmptyImagesMap();
  var recording = null;
  var recordingFrameReady = Promise.resolve();

  function loadRecording() {
    if (shotId !== 'shot-focus-lens' || !/^\/api\/recordings\/[A-Za-z0-9_-]{8,64}$/.test(vars.recording || '')) return Promise.resolve();
    return new Promise(function (resolve) {
      var video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.preload = 'auto';
      var timeout = setTimeout(resolve, 4500);
      video.addEventListener('loadeddata', function () {
        clearTimeout(timeout);
        recording = video;
        resolve();
      }, { once: true });
      video.addEventListener('error', function () {
        clearTimeout(timeout);
        resolve();
      }, { once: true });
      video.src = vars.recording;
    });
  }

  function paintRecordingAt(timeSec) {
    if (!recording) return;
    var target = Math.max(0, Math.min(timeSec, recording.duration - .035));
    if (!isFinite(target) || Math.abs(recording.currentTime - target) < .012) return;
    if (recording.seeking && !isPaused) return;
    recordingFrameReady = new Promise(function (resolve) {
      var timeout = setTimeout(finish, 1000);
      function finish() {
        clearTimeout(timeout);
        recording.removeEventListener('seeked', finish);
        renderAt(currentTime, true);
        resolve();
      }
      recording.addEventListener('seeked', finish);
      recording.currentTime = target;
    });
  }

  function createEmptyImagesMap() {
    var map = {};
    for (var i = 0; i < IMAGE_KEYS.length; i += 1) {
      map[IMAGE_KEYS[i]] = null;
    }
    return map;
  }

  function parseVariables(raw) {
    if (!raw) return {};
    try {
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
      return {};
    } catch (_err) {
      return {};
    }
  }

  function resolveStyleId(parsedVars, searchParams, fallbackId) {
    if (typeof parsedVars.styleId === 'string' && parsedVars.styleId.trim()) {
      return parsedVars.styleId.trim();
    }
    var fromQuery = (searchParams.get('styleId') || '').trim();
    if (fromQuery) return fromQuery;
    return fallbackId || 'default';
  }

  function resolveDimensions() {
    var portrait = false;
    if (
      aspectParam === '9:16' ||
      aspectParam === '9/16' ||
      aspectParam === 'portrait' ||
      aspectParam === 'vertical' ||
      aspectParam === '3:4' ||
      aspectParam === '4:5'
    ) {
      portrait = true;
    } else if (
      aspectParam === '16:9' ||
      aspectParam === '16/9' ||
      aspectParam === 'landscape' ||
      aspectParam === 'horizontal'
    ) {
      portrait = false;
    } else {
      portrait = window.innerHeight > window.innerWidth;
    }

    isPortrait = portrait;
    DURATION = shotId === 'shot-terminal-sequence' ? 8.2 : shotId === 'shot-tilted-page' && !portrait ? 4 : 4.2;
    activeWidth = portrait ? 1080 : 1920;
    activeHeight = portrait ? 1920 : 1080;

    if (canvas && (canvas.width !== activeWidth || canvas.height !== activeHeight)) {
      canvas.width = activeWidth;
      canvas.height = activeHeight;
    }
  }

  function sanitizeSameOriginImageUrl(raw) {
    if (typeof raw !== 'string') return null;
    var trimmed = raw.trim();
    if (!trimmed) return null;
    if (
      trimmed.indexOf('..') !== -1 ||
      trimmed.indexOf('?') !== -1 ||
      trimmed.indexOf('#') !== -1 ||
      trimmed.indexOf('\\') !== -1
    ) {
      return null;
    }
    if (!SAFE_IMAGE_PATH_RE.test(trimmed)) {
      return null;
    }
    try {
      var parsed = new URL(trimmed, window.location.origin);
      if (parsed.origin !== window.location.origin) {
        return null;
      }
      if (parsed.pathname !== trimmed) {
        return null;
      }
      return parsed.pathname;
    } catch (_err) {
      return null;
    }
  }

  function loadSingleImage(safeUrl) {
    return new Promise(function (resolve) {
      var img = new Image();
      img.decoding = 'async';
      img.crossOrigin = 'anonymous';

      var settled = false;
      function finish(result) {
        if (settled) return;
        settled = true;
        resolve(result);
      }

      img.onload = function () {
        if (typeof img.decode === 'function') {
          img.decode().then(
            function () {
              finish(img);
            },
            function () {
              finish(img.naturalWidth > 0 ? img : null);
            }
          );
        } else {
          finish(img.naturalWidth > 0 ? img : null);
        }
      };

      img.onerror = function () {
        finish(null);
      };

      img.src = safeUrl;
    });
  }

  function loadAllUserImages() {
    var tasks = [];
    for (var i = 0; i < IMAGE_KEYS.length; i += 1) {
      (function (key) {
        var raw = vars[key];
        var safeUrl = sanitizeSameOriginImageUrl(raw);
        if (!safeUrl) {
          images[key] = null;
          return;
        }
        tasks.push(
          loadSingleImage(safeUrl).then(function (img) {
            images[key] = img;
          })
        );
      })(IMAGE_KEYS[i]);
    }
    return Promise.all(tasks);
  }

  function drawCanvasError(title, detail) {
    if (!ctx || !canvas) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#05070c';
    ctx.fillRect(0, 0, activeWidth, activeHeight);

    var pad = Math.round(Math.min(activeWidth, activeHeight) * 0.08);
    var boxW = activeWidth - pad * 2;
    var boxH = Math.min(360, activeHeight - pad * 2);
    var boxX = pad;
    var boxY = Math.round((activeHeight - boxH) / 2);

    ctx.fillStyle = '#111827';
    ctx.strokeStyle = '#f87171';
    ctx.lineWidth = 3;
    ctx.fillRect(boxX, boxY, boxW, boxH);
    ctx.strokeRect(boxX, boxY, boxW, boxH);

    ctx.fillStyle = '#fca5a5';
    ctx.font = '700 28px system-ui, sans-serif';
    ctx.fillText('SHOTCRAFT SCENE ERROR', boxX + 36, boxY + 64);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 40px system-ui, sans-serif';
    ctx.fillText(String(title || 'Render Error'), boxX + 36, boxY + 128);

    ctx.fillStyle = '#cbd5e1';
    ctx.font = '400 24px system-ui, sans-serif';
    ctx.fillText(String(detail || '').slice(0, 110), boxX + 36, boxY + 186);
    ctx.restore();
  }

  function showError(title, detail) {
    hasFatalError = true;
    stopLoop();
    window.__shotcraftError = { title: title, detail: detail };
    if (errorTitleEl) errorTitleEl.textContent = title;
    if (errorMessageEl) errorMessageEl.textContent = detail;
    if (errorEl) errorEl.hidden = false;
    drawCanvasError(title, detail);
  }

  function clampTime(t) {
    var num = Number(t);
    if (!Number.isFinite(num)) return 0;
    if (num < 0) return 0;
    if (num > DURATION) return DURATION;
    return num;
  }

  function getFactory() {
    var factories = window.hxtaoShotFactories;
    if (!factories || typeof factories !== 'object') return null;
    var fn = factories[shotId];
    return typeof fn === 'function' ? fn : null;
  }

  function renderAt(timeSec, repaintOnly) {
    if (hasFatalError || !ctx || !canvas) return;
    var factory = getFactory();
    if (!factory) {
      showError(
        'Missing Shot Factory',
        'Factory "' + shotId + '" is not registered on window.hxtaoShotFactories.'
      );
      return;
    }

    var t = clampTime(timeSec);
    var progress = DURATION > 0 ? t / DURATION : 0;
    if (!repaintOnly) paintRecordingAt(t);

    try {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, activeWidth, activeHeight);
      factory(ctx, {
        t: t,
        progress: progress,
        w: activeWidth,
        h: activeHeight,
        portrait: isPortrait,
        vars: vars,
        images: images,
        recording: recording,
        styleId: styleId
      });
      ctx.restore();
    } catch (err) {
      try {
        ctx.restore();
      } catch (_restoreErr) {
        // ignore
      }
      showError(
        'Shot Render Failed',
        err && err.message ? err.message : String(err)
      );
    }
  }

  function stopLoop() {
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    lastFrameMs = null;
  }

  function tick(nowMs) {
    if (isPaused || hasFatalError) {
      rafId = 0;
      lastFrameMs = null;
      return;
    }

    if (lastFrameMs === null) {
      lastFrameMs = nowMs;
    }
    var deltaSec = Math.max(0, (nowMs - lastFrameMs) / 1000);
    lastFrameMs = nowMs;

    var nextTime = currentTime + deltaSec;
    if (nextTime >= DURATION) {
      if (repeatMode === -1 || repeatMode === Infinity || repeatMode > 0) {
        if (repeatMode > 0 && repeatMode !== Infinity) repeatMode -= 1;
        currentTime = DURATION > 0 ? nextTime % DURATION : 0;
      } else {
        currentTime = DURATION;
        isPaused = true;
        renderAt(currentTime);
        stopLoop();
        return;
      }
    } else {
      currentTime = nextTime;
    }

    renderAt(currentTime);
    rafId = window.requestAnimationFrame(tick);
  }

  function startLoop() {
    if (isPaused || hasFatalError || rafId) return;
    lastFrameMs = null;
    rafId = window.requestAnimationFrame(tick);
  }

  var mainTimeline = {
    duration: function () {
      return DURATION;
    },
    get currentTime() {
      return currentTime;
    },
    set currentTime(val) {
      currentTime = clampTime(val);
      renderAt(currentTime);
    },
    get paused() {
      return isPaused;
    },
    get progress() {
      return DURATION > 0 ? currentTime / DURATION : 0;
    },
    repeat: function (val) {
      if (arguments.length === 0) return repeatMode;
      repeatMode = val;
      return mainTimeline;
    },
    play: function () {
      isPaused = false;
      startLoop();
      return mainTimeline;
    },
    pause: function () {
      isPaused = true;
      stopLoop();
      renderAt(currentTime);
      return mainTimeline;
    },
    seek: function (timeSec) {
      currentTime = clampTime(timeSec);
      lastFrameMs = null;
      renderAt(currentTime);
      return mainTimeline;
    }
  };

  window.hxtaoShotFactories = window.hxtaoShotFactories || {};
  window.__timelines = window.__timelines || {};
  window.__timelines.main = mainTimeline;

  resolveDimensions();

  function validateSetup() {
    if (!canvas || !ctx) {
      showError('Canvas Unavailable', 'Could not acquire 2D context for #shotcraft-canvas.');
      return false;
    }
    if (!shotId) {
      showError(
        'Missing Shot ID',
        'Query parameter "id" is required. Allowed IDs: ' + ALLOWED_IDS.join(', ')
      );
      return false;
    }
    if (!ALLOWED_ID_SET.has(shotId)) {
      showError(
        'Unsupported Shot ID',
        'Query "id=' + shotId + '" is not in the allowlist: ' + ALLOWED_IDS.join(', ')
      );
      return false;
    }
    if (!getFactory()) {
      showError(
        'Missing Shot Factory',
        'No factory registered at window.hxtaoShotFactories["' + shotId + '"].'
      );
      return false;
    }
    return true;
  }

  var fontsReady =
    document.fonts && document.fonts.ready
      ? document.fonts.ready.catch(function () {})
      : Promise.resolve();

  var mediaReady = Promise.all([loadAllUserImages(), loadRecording(), fontsReady]).then(
    function () {
      if (!validateSetup()) {
        return { ready: false, error: window.__shotcraftError || null };
      }
      renderAt(currentTime);
      if (!isPaused) {
        startLoop();
      }
      return { ready: true, id: shotId, width: activeWidth, height: activeHeight };
    }
  );
  window.__cardSceneMediaReady = async function () {
    var status = await mediaReady;
    await recordingFrameReady;
    if (shotId === 'shot-terminal-sequence') await window.hxtaoTerminalSequenceReady();
    if (shotId === 'shot-tilted-page' && !isPortrait) await window.hxtaoSteepGlideReady();
    return status;
  };

  window.addEventListener('resize', function () {
    resolveDimensions();
    if (hasFatalError && window.__shotcraftError) {
      drawCanvasError(window.__shotcraftError.title, window.__shotcraftError.detail);
      return;
    }
    renderAt(currentTime);
  });
})();
