'use strict';

const fs = require('node:fs');
const path = require('node:path');
const dns = require('node:dns').promises;
const net = require('node:net');

function fail(code, message) {
  process.stdout.write(JSON.stringify({ ok: false, error: code, message }) + '\n');
  process.exit(1);
}

function isGDrivePath(p) {
  if (typeof p !== 'string' || !p.trim()) return false;
  const resolved = path.resolve(p);
  return /^g:\\/i.test(resolved) && !resolved.startsWith('\\\\');
}

function isPrivateIPv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 169 && b === 254) return true; // link-local
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // IETF / TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return true; // 6to4 relay
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // multicast & reserved (224.0.0.0/4, 240.0.0.0/4)
  return false;
}

function isPrivateIPv6(ip) {
  const norm = ip.toLowerCase().split('%')[0];
  if (norm === '::' || norm === '::1') return true;
  if (norm.startsWith('::ffff:')) {
    const v4 = norm.slice(7);
    if (net.isIPv4(v4)) return isPrivateIPv4(v4);
    return true;
  }
  if (norm.startsWith('fc') || norm.startsWith('fd')) return true; // fc00::/7 ULA
  if (/^fe[89ab]/.test(norm)) return true; // fe80::/10 link-local
  if (norm.startsWith('ff')) return true; // ff00::/8 multicast
  if (norm.startsWith('2001:db8:') || norm === '2001:db8') return true; // documentation
  if (norm.startsWith('2001:10:') || norm.startsWith('2001:20:')) return true; // ORCHID
  if (norm.startsWith('100::')) return true; // discard prefix
  if (norm.startsWith('64:ff9b:')) return true; // NAT64
  return false;
}

function isDisallowedIp(ip) {
  const ver = net.isIP(ip);
  if (ver === 4) return isPrivateIPv4(ip);
  if (ver === 6) return isPrivateIPv6(ip);
  return true;
}

function isStrictFakeIpV4(ip) {
  if (net.isIP(ip) !== 4) return false;
  const p = ip.split('.').map(Number);
  return p.length === 4 && p.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) && p[0] === 198 && (p[1] === 18 || p[1] === 19);
}

// Only used when the OS resolver returned exclusively 198.18.0.0/15 (proxy Fake-IP).
async function assertPublicViaDoh(host) {
  let found = 0;
  for (const type of ['A', 'AAAA']) {
    const url = 'https://dns.google/resolve?' + new URLSearchParams({ name: host, type }).toString();
    let json;
    try {
      const res = await fetch(url, {
        redirect: 'error',
        headers: { accept: 'application/dns-json' },
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) throw new Error('bad status');
      json = await res.json();
    } catch {
      throw new Error('DoH verification failed');
    }
    if (!json || typeof json !== 'object' || json.Status !== 0 || !Array.isArray(json.Answer)) {
      throw new Error('DoH returned error or empty answer');
    }
    const want = type === 'A' ? 1 : 28;
    for (const ans of json.Answer) {
      if (!ans || typeof ans !== 'object') throw new Error('DoH malformed answer');
      if (ans.type === 5) continue; // CNAME chain
      if (ans.type !== want || typeof ans.data !== 'string') throw new Error('DoH unexpected record');
      const ver = net.isIP(ans.data);
      if ((type === 'A' && ver !== 4) || (type === 'AAAA' && ver !== 6) || isDisallowedIp(ans.data)) {
        throw new Error('DoH returned non-public address');
      }
      found++;
    }
  }
  if (found < 1) throw new Error('DoH returned no public address');
}

async function assertPublicHost(hostname) {
  const host = hostname.replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Blocked non-public hostname');
  }
  if (net.isIP(host)) {
    if (isDisallowedIp(host)) throw new Error('Blocked private or reserved IP literal');
    return;
  }
  const records = await dns.lookup(host, { all: true, verbatim: true });
  if (!records || records.length === 0) throw new Error('DNS resolution returned no records');
  if (records.every((rec) => rec && rec.family === 4 && isStrictFakeIpV4(rec.address))) {
    await assertPublicViaDoh(host);
    return;
  }
  for (const rec of records) {
    if (!rec || !rec.address || isDisallowedIp(rec.address)) {
      throw new Error('Blocked private or reserved DNS address');
    }
  }
}

function validateJob(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Invalid job payload');
  }
  const { playwrightPath, chromePath, url, steps = [], outputPath, width = 1280, height = 720, durationSec = 5 } = raw;

  if (
    typeof playwrightPath !== 'string' ||
    !playwrightPath.trim() ||
    !path.isAbsolute(playwrightPath) ||
    !/^[a-z]:\\/i.test(path.resolve(playwrightPath)) ||
    !fs.existsSync(path.resolve(playwrightPath))
  ) {
    throw new Error('Invalid playwrightPath');
  }
  if (chromePath !== undefined && chromePath !== null && chromePath !== '' && !isGDrivePath(chromePath) && !/^[a-z]:\\/i.test(path.resolve(String(chromePath)))) {
    throw new Error('Invalid chromePath');
  }
  if (!isGDrivePath(outputPath) || !String(outputPath).toLowerCase().endsWith('.webm')) {
    throw new Error('Invalid outputPath');
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(String(url));
  } catch {
    throw new Error('Invalid target URL');
  }
  if (parsedUrl.protocol !== 'https:' || parsedUrl.username || parsedUrl.password) {
    throw new Error('Only credential-free HTTPS URLs are allowed');
  }

  const w = Number(width);
  const h = Number(height);
  const dur = Number(durationSec);
  if (!Number.isInteger(w) || w < 160 || w > 3840) throw new Error('Invalid width');
  if (!Number.isInteger(h) || h < 160 || h > 2160) throw new Error('Invalid height');
  if (!Number.isFinite(dur) || dur < 0.5 || dur > 120) throw new Error('Invalid durationSec');

  if (!Array.isArray(steps) || steps.length > 30) throw new Error('Invalid steps list');
  const validRoles = new Set(['button', 'tab', 'link']);
  const cleanSteps = steps.map((s) => {
    if (!s || typeof s !== 'object') throw new Error('Invalid step item');
    if (s.action === 'click') {
      if (!validRoles.has(s.role) || typeof s.name !== 'string' || !s.name.trim() || s.name.length > 200) {
        throw new Error('Invalid click step');
      }
      return { action: 'click', role: s.role, name: s.name };
    }
    if (s.action === 'scroll') {
      const px = Number(s.pixels);
      if (!Number.isFinite(px) || Math.abs(px) > 20000) throw new Error('Invalid scroll step');
      return { action: 'scroll', pixels: Math.trunc(px) };
    }
    if (s.action === 'wait') {
      const ms = Number(s.ms);
      if (!Number.isFinite(ms) || ms < 0 || ms > 5000) throw new Error('Invalid wait step');
      return { action: 'wait', ms: Math.trunc(ms) };
    }
    throw new Error('Unsupported step action');
  });

  return {
    playwrightPath: path.resolve(playwrightPath),
    chromePath: chromePath ? path.resolve(String(chromePath)) : undefined,
    targetUrl: parsedUrl.toString(),
    allowedOrigin: parsedUrl.origin,
    hostname: parsedUrl.hostname,
    steps: cleanSteps,
    outputPath: path.resolve(outputPath),
    width: w,
    height: h,
    durationSec: dur,
  };
}

async function main() {
  const jobArg = process.argv[2];
  if (!jobArg || !isGDrivePath(jobArg)) {
    fail('INVALID_JOB_PATH', 'Job file must be a controlled G: path');
  }
  const jobPath = path.resolve(jobArg);
  if (path.extname(jobPath).toLowerCase() !== '.json') {
    fail('INVALID_JOB_EXT', 'Job file must be .json');
  }

  let job;
  try {
    const stat = fs.statSync(jobPath);
    if (!stat.isFile() || stat.size > 65536) throw new Error('Job file missing or too large');
    job = validateJob(JSON.parse(fs.readFileSync(jobPath, 'utf8')));
  } catch (err) {
    fail('INVALID_JOB', err && err.message ? String(err.message).slice(0, 120) : 'Invalid job specification');
  }

  try {
    await assertPublicHost(job.hostname);
  } catch (err) {
    fail('BLOCKED_HOST', err && err.message ? String(err.message).slice(0, 120) : 'Host rejected by DNS check');
  }

  fs.mkdirSync(path.dirname(job.outputPath), { recursive: true });
  try {
    if (fs.existsSync(job.outputPath)) fs.unlinkSync(job.outputPath);
  } catch {
    fail('OUTPUT_PREP_FAILED', 'Cannot prepare output path');
  }

  let playwright;
  try {
    playwright = require(job.playwrightPath);
    if (!playwright || !playwright.chromium) throw new Error('Chromium unavailable');
  } catch {
    fail('PLAYWRIGHT_LOAD_FAILED', 'Cannot load Playwright module');
  }

  let browser;
  let context;
  let page;
  let screencastStarted = false;

  try {
    const launchOpts = {
      headless: true,
      timeout: 15000,
      args: [
        '--disable-extensions',
        '--disable-component-extensions-with-background-pages',
        '--disable-background-networking',
        '--disable-sync',
        '--no-first-run',
        '--mute-audio',
      ],
    };
    if (job.chromePath) launchOpts.executablePath = job.chromePath;

    browser = await playwright.chromium.launch(launchOpts);
    context = await browser.newContext({
      viewport: { width: job.width, height: job.height },
      acceptDownloads: false,
      serviceWorkers: 'block',
      bypassCSP: false,
      ignoreHTTPSErrors: false,
      permissions: [],
    });
    context.setDefaultNavigationTimeout(12000);
    context.setDefaultTimeout(5000);

    if (typeof context.routeWebSocket === 'function') {
      await context.routeWebSocket(/.*/, (ws) => ws.close());
    }

    await context.route('**/*', async (route) => {
      const req = route.request();
      const method = req.method().toUpperCase();
      if (method !== 'GET' && method !== 'HEAD') {
        return route.abort('blockedbyclient');
      }
      if (req.resourceType() === 'websocket') {
        return route.abort('blockedbyclient');
      }
      let reqUrl;
      try {
        reqUrl = new URL(req.url());
      } catch {
        return route.abort('blockedbyclient');
      }
      if (reqUrl.protocol !== 'https:' || reqUrl.origin !== job.allowedOrigin || reqUrl.username || reqUrl.password) {
        return route.abort('blockedbyclient');
      }
      let resp;
      try {
        resp = await route.fetch({ maxRedirects: 0, timeout: 10000 });
      } catch {
        return route.abort('failed');
      }
      const status = resp.status();
      if (status >= 300 && status < 400) {
        await resp.dispose().catch(() => {});
        return route.abort('blockedbyclient');
      }
      const disp = (resp.headers()['content-disposition'] || '').toLowerCase();
      if (disp.includes('attachment')) {
        await resp.dispose().catch(() => {});
        return route.abort('blockedbyclient');
      }
      await route.fulfill({ response: resp });
    });

    page = await context.newPage();
    page.on('dialog', (d) => d.dismiss().catch(() => {}));
    page.on('popup', (p) => p.close().catch(() => {}));
    page.on('download', (dl) => dl.cancel().catch(() => {}));

    await page.goto(job.targetUrl, { waitUntil: 'domcontentloaded', timeout: 12000 });
    if (new URL(page.url()).origin !== job.allowedOrigin) {
      throw new Error('Unexpected navigation origin');
    }

    if (!page.screencast || typeof page.screencast.start !== 'function') {
      throw new Error('page.screencast API unavailable');
    }

    const recordStartMs = Date.now();
    await page.screencast.start({
      path: job.outputPath,
      size: { width: job.width, height: job.height },
    });
    screencastStarted = true;

    if (typeof page.screencast.showActions === 'function') {
      await page.screencast.showActions().catch(() => {});
    }

    for (const step of job.steps) {
      if (step.action === 'click') {
        await page.getByRole(step.role, { name: step.name, exact: true }).first().click({ timeout: 5000 });
      } else if (step.action === 'scroll') {
        await page.mouse.wheel(0, step.pixels);
      } else if (step.action === 'wait') {
        await page.waitForTimeout(step.ms);
      }
    }

    const targetMs = Math.round(job.durationSec * 1000);
    const remainingMs = targetMs - (Date.now() - recordStartMs);
    if (remainingMs > 0) {
      await page.waitForTimeout(remainingMs);
    }

    const duration = Number(((Date.now() - recordStartMs) / 1000).toFixed(3));
    await page.screencast.stop();
    screencastStarted = false;

    await page.close();
    page = null;
    await context.close();
    context = null;
    await browser.close();
    browser = null;

    const outStat = fs.statSync(job.outputPath);
    if (!outStat.isFile() || outStat.size <= 0) {
      fail('EMPTY_OUTPUT', 'Recorded WebM file is empty');
    }

    process.stdout.write(JSON.stringify({ duration, bytes: outStat.size }) + '\n');
    process.exit(0);
  } catch (err) {
    if (screencastStarted && page && page.screencast) {
      await page.screencast.stop().catch(() => {});
    }
    if (page) await page.close().catch(() => {});
    if (context) await context.close().catch(() => {});
    if (browser) await browser.close().catch(() => {});
    const msg = err && err.message ? String(err.message).replace(/\s+/g, ' ').slice(0, 120) : 'Recording failed';
    fail('RECORD_FAILED', msg);
  }
}

main();
