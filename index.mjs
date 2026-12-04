#!/usr/bin/env node
/**
 * @file AGY Dock managed entrypoint for haoan33.agy-notify.
 *
 * Lifecycle:
 *  - `--daemon [--cdp-port <port>]` : Singleton background monitor, QQ Bot & remote webhook dispatcher.
 *  - `--stop`                       : Gracefully stops QQ Bot, CDP monitor, and exits.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DEFAULT_SETTINGS, normalizeSettings } from './lib/defaults.mjs';
import {
  isInDndWindow,
  sendWebhooks,
} from './lib/webhooks.mjs';
import { QQBridge, SessionRouter } from './lib/qq-bridge.mjs';
import { CdpMonitor } from './lib/cdp-monitor.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_PATH = path.join(__dirname, 'package.json');
const SETTINGS_FILE = path.join(__dirname, 'settings.json');
const PID_FILE = path.join(__dirname, 'plugin.pid');
const LEGACY_NATIVE_BACKUP_FILE = path.join(__dirname, 'native-backup.json');

const VERSION = (() => {
  try {
    return JSON.parse(fs.readFileSync(PKG_PATH, 'utf8')).version || '1.0.0';
  } catch {
    return '1.0.0';
  }
})();

const DEFAULT_PORT = Number(process.env.AGY_NOTIFY_PORT || 12490);
const SETTINGS_POLL_MS = 2000;

function logInfo(msg) {
  process.stdout.write(`[${new Date().toISOString()}] ${msg}\n`);
}

function logErr(msg) {
  process.stderr.write(`[${new Date().toISOString()}] ${msg}\n`);
}

function parseCliArgs(argv) {
  const out = { daemon: false, stop: false, cdpPort: 0 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i] || '');
    if (arg === '--daemon') out.daemon = true;
    else if (arg === '--stop') out.stop = true;
    else if (arg === '--cdp-port' && argv[i + 1]) {
      out.cdpPort = Number(argv[i + 1]) || 0;
      i += 1;
    } else if (arg.startsWith('--cdp-port=')) {
      out.cdpPort = Number(arg.slice('--cdp-port='.length)) || 0;
    }
  }
  return out;
}

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

function writeJsonAtomic(filePath, obj) {
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, filePath);
}

function removeFileQuiet(filePath) {
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {}
}

function cleanupLegacyNativeBackup() {
  if (!fs.existsSync(LEGACY_NATIVE_BACKUP_FILE)) return;
  try {
    const backup = readJsonSafe(LEGACY_NATIVE_BACKUP_FILE);
    const idePath = backup?.ideSettingsPath;
    if (idePath && fs.existsSync(idePath) && backup?.keys && typeof backup.keys === 'object') {
      const ideObj = readJsonSafe(idePath);
      if (ideObj && typeof ideObj === 'object' && !Array.isArray(ideObj)) {
        for (const [k, rec] of Object.entries(backup.keys)) {
          if (rec && rec.existed) ideObj[k] = rec.value;
          else delete ideObj[k];
        }
        writeJsonAtomic(idePath, ideObj);
      }
    }
  } catch {}
  removeFileQuiet(LEGACY_NATIVE_BACKUP_FILE);
}

function isPidAlive(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return false;
  try {
    process.kill(n, 0);
    return true;
  } catch {
    return false;
  }
}

async function probeHealth(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, {
      signal: AbortSignal.timeout(1000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data && (data.service === 'haoan33.agy-notify' || data.service === 'goodandready.agy-notify')) return data;
  } catch {}
  return null;
}

async function handleStopCommand() {
  const pidInfo = readJsonSafe(PID_FILE);
  const targetPort = Number(pidInfo?.port || DEFAULT_PORT);
  const stopToken = String(pidInfo?.token || '');
  const targetPid = Number(pidInfo?.pid || 0);

  // 1. Try graceful HTTP shutdown first
  if (targetPort > 0) {
    try {
      const headers = stopToken ? { 'X-AGY-Stop-Token': stopToken } : {};
      const res = await fetch(`http://127.0.0.1:${targetPort}/__agy_dock_stop`, {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(4500),
      });
      if (res.ok) {
        const deadline = Date.now() + 3000;
        while (Date.now() < deadline) {
          if (!targetPid || !isPidAlive(targetPid)) break;
          await new Promise((r) => setTimeout(r, 150));
        }
        removeFileQuiet(PID_FILE);
        process.exit(0);
      }
    } catch {}
  }

  // 2. Fallback: signal own tracked daemon PID if still alive
  if (targetPid && targetPid !== process.pid && isPidAlive(targetPid)) {
    try {
      process.kill(targetPid, 'SIGTERM');
    } catch {}
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline && isPidAlive(targetPid)) {
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  // Clean up any leftover native-backup.json from older <=1.6.0 installs
  cleanupLegacyNativeBackup();
  removeFileQuiet(PID_FILE);
  process.exit(0);
}

function loadAndNormalizeSettings() {
  const raw = readJsonSafe(SETTINGS_FILE);
  if (!raw) {
    const initial = normalizeSettings(DEFAULT_SETTINGS);
    return initial;
  }
  return normalizeSettings(raw);
}

function readBodyJson(req, maxBytes = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) {
        req.destroy();
        reject(new Error('Body too large'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function isAllowedCorsOrigin(origin) {
  if (!origin) return false;
  if (origin === 'null') return true;
  if (/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(origin)) return true;
  if (/^(?:tauri|app):\/\//i.test(origin)) return true;
  return false;
}

function sendJson(res, status, payload, extraHeaders = {}) {
  if (res.headersSent) return;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

async function main() {
  const cli = parseCliArgs(process.argv.slice(2));
  if (cli.stop) {
    await handleStopCommand();
    return;
  }

  // Singleton guard: exit cleanly if daemon is already healthy
  const existingHealth = await probeHealth(DEFAULT_PORT);
  if (existingHealth) {
    logInfo(`[agy-notify] Daemon already running on port ${DEFAULT_PORT} (pid ${existingHealth.pid || 'unknown'}).`);
    process.exit(0);
  }
  const existingPid = readJsonSafe(PID_FILE);
  if (existingPid?.pid && existingPid.pid !== process.pid && isPidAlive(existingPid.pid)) {
    logInfo(`[agy-notify] Daemon PID ${existingPid.pid} already active.`);
    process.exit(0);
  }

  cleanupLegacyNativeBackup();
  const stopToken = crypto.randomBytes(24).toString('hex');
  let currentSettings = loadAndNormalizeSettings();
  let lastSettingsMtime = 0;
  let boundPort = DEFAULT_PORT;
  let shuttingDown = false;
  let settingsTimer = null;

  const router = new SessionRouter({
    stateFile: path.join(__dirname, 'router-state.json'),
  });
  let cdpMonitor = null;
  let qqBridge = null;
  let server = null;

  const persistSettingsPatch = async (patch = {}) => {
    const latest = loadAndNormalizeSettings();
    const merged = normalizeSettings({
      ...latest,
      ...patch,
      qq: {
        ...latest.qq,
        ...(patch.qq || {}),
      },
      _updatedAt: Date.now(),
    });
    delete merged._testRequest;
    writeJsonAtomic(SETTINGS_FILE, merged);
    currentSettings = merged;
    return merged;
  };

  const dispatchNotification = async (event = {}) => {
    const settings = currentSettings;
    const isTest = Boolean(event.isTest);
    if (!isTest && settings.enabled === false) {
      return { skipped: 'disabled' };
    }
    if (!isTest && !settings.events.includes(event.type)) {
      return { skipped: 'event-filtered' };
    }
    if (!isTest && isInDndWindow(settings.dnd)) {
      logInfo(`[agy-notify][event] Skipped ${event.type} (${event.conversationId || 'global'}) by DND window.`);
      return { skipped: 'dnd-window' };
    }
    if (!isTest && settings.notifyBackgroundOnly && event.focused) {
      logInfo(`[agy-notify][event] Skipped ${event.type} (${event.conversationId || 'global'}) while Antigravity window is focused.`);
      return { skipped: 'foreground-focused' };
    }

    const sessionEntry = router.registerNotifiedSession({
      conversationId: event.conversationId || `session-${Date.now()}`,
      title: event.sessionTitle || 'Antigravity',
      kind: event.type || 'task_done',
    });

    const results = {
      webhooks: [],
      qq: [],
    };

    // 1. Office / third-party push-only webhooks (Feishu / WeCom / DingTalk / Slack / Discord / Custom)
    if (!event.channel || event.channel === 'webhooks' || event.channel === 'all' || ['feishu', 'wecom', 'dingtalk', 'slack', 'discord', 'custom'].includes(event.channel)) {
      const whChannel = ['feishu', 'wecom', 'dingtalk', 'slack', 'discord', 'custom'].includes(event.channel)
        ? event.channel
        : '';
      results.webhooks = await sendWebhooks({
        event: { ...event, sessionTag: sessionEntry?.tag || '' },
        settings,
        channel: whChannel,
      });
    }

    // 2. Interactive QQ Bot push
    if (!event.channel || event.channel === 'qq' || event.channel === 'all') {
      results.qq = await qqBridge.notifyOwners(event, settings);
    }

    const whOk = Array.isArray(results.webhooks) ? results.webhooks.filter((x) => x.ok).length : 0;
    const whTotal = Array.isArray(results.webhooks) ? results.webhooks.length : 0;
    const qqSentCount = Array.isArray(results.qq) ? results.qq.filter((x) => x.ok).length : 0;
    logInfo(`[agy-notify][event] ${event.type} ${sessionEntry?.tag || ''} (${event.source || 'unknown'}) webhooks=${whOk}/${whTotal} qq=${qqSentCount}/${Array.isArray(results.qq) ? results.qq.length : 0}`);

    return results;
  };

  cdpMonitor = new CdpMonitor({
    requestedPort: cli.cdpPort,
    getSettings: () => currentSettings,
    onEvent: (ev) => {
      dispatchNotification(ev).catch((err) => {
        logErr(`[agy-notify] Dispatch error: ${err instanceof Error ? err.message : String(err)}`);
      });
    },
    onHostGone: () => {
      logInfo('[agy-notify] Antigravity host unreachable beyond grace period; shutting down.');
      shutdown(0).catch(() => process.exit(0));
    },
    log: logInfo,
  });

  qqBridge = new QQBridge({
    router,
    getSettings: () => currentSettings,
    onSaveSettings: persistSettingsPatch,
    onDeliverReply: (payload) => cdpMonitor.deliverReplyToSession(payload),
    onListProjectsAndSessions: () => cdpMonitor.listProjectsAndSessions(),
    onOpenNewChat: (payload) => cdpMonitor.openNewChat(payload),
    onSwitchToSession: (payload) => cdpMonitor.switchToSession(payload),
    getRuntimeStatus: () => ({
      cdpPort: cdpMonitor.port,
      attachedPages: cdpMonitor.attachedPages,
    }),
    inboxDir: path.join(__dirname, 'qq-inbox'),
    log: logInfo,
  });

  const syncSettingsFromDisk = async () => {
    try {
      if (fs.existsSync(SETTINGS_FILE)) {
        const st = fs.statSync(SETTINGS_FILE);
        if (st.mtimeMs === lastSettingsMtime) {
          return;
        }
        lastSettingsMtime = st.mtimeMs;
      }
      const next = loadAndNormalizeSettings();
      let needPersist = false;

      // Process one-shot test request emitted by settings.html offline fallback
      let pendingTestReq = null;
      if (next._testRequest && typeof next._testRequest === 'object') {
        pendingTestReq = next._testRequest;
        delete next._testRequest;
        needPersist = true;
      }

      if (needPersist && fs.existsSync(SETTINGS_FILE)) {
        writeJsonAtomic(SETTINGS_FILE, next);
        lastSettingsMtime = fs.statSync(SETTINGS_FILE).mtimeMs;
      }

      currentSettings = next;

      // Sync QQ Bot credentials / enable toggle
      await qqBridge.syncWithSettings(next);

      if (pendingTestReq) {
        await dispatchNotification({
          type: pendingTestReq.event || 'task_done',
          conversationId: 'test-session',
          sessionTitle: '测试通知 (AGY Notify)',
          summary: '这是一条来自 AGY Notify 设置面板的测试通知。',
          durationMs: 3200,
          channel: pendingTestReq.channel || 'all',
          isTest: true,
        });
      }
    } catch (err) {
      logErr(`[agy-notify] Settings sync error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  async function shutdown(code = 0) {
    if (shuttingDown) return;
    shuttingDown = true;
    if (settingsTimer) {
      clearInterval(settingsTimer);
      settingsTimer = null;
    }
    try {
      await cdpMonitor?.stop();
    } catch {}
    try {
      await qqBridge?.stop();
    } catch {}
    try {
      await new Promise((resolve) => {
        if (!server) { resolve(); return; }
        server.close(() => resolve());
        setTimeout(resolve, 1000);
      });
    } catch {}
    removeFileQuiet(PID_FILE);
    process.exit(code);
  }

  server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');

    const localPort = server.address()?.port || boundPort;
    const hostHeader = String(req.headers.host || '');
    if (!new Set([`127.0.0.1:${localPort}`, `localhost:${localPort}`]).has(hostHeader)) {
      sendJson(res, 403, { ok: false, error: 'Invalid host' });
      return;
    }

    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = reqUrl.pathname;
    const origin = String(req.headers.origin || '');
    const corsHeaders = isAllowedCorsOrigin(origin)
      ? {
          'Access-Control-Allow-Origin': origin,
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
          Vary: 'Origin',
        }
      : {};

    if (req.method === 'OPTIONS' && pathname !== '/__agy_dock_stop') {
      if (isAllowedCorsOrigin(origin)) {
        res.writeHead(204, corsHeaders);
        res.end();
      } else {
        res.writeHead(403);
        res.end();
      }
      return;
    }

    if (pathname === '/health' && req.method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        service: 'haoan33.agy-notify',
        version: VERSION,
        pid: process.pid,
        cdpPort: cdpMonitor.port,
        attachedPages: cdpMonitor.attachedPages,
        qqState: qqBridge.getConnectionState(),
      }, corsHeaders);
      return;
    }

    if (pathname === '/__agy_dock_stop' && req.method === 'POST') {
      if (origin) {
        sendJson(res, 403, { ok: false, error: 'Browser origins cannot stop daemon' });
        return;
      }
      const hdrTok = String(req.headers['x-agy-stop-token'] || '');
      if (hdrTok && hdrTok !== stopToken) {
        sendJson(res, 403, { ok: false, error: 'Invalid stop token' });
        return;
      }
      sendJson(res, 200, { ok: true });
      setImmediate(() => shutdown(0));
      return;
    }

    if (pathname === '/api/qq/status' && req.method === 'GET') {
      sendJson(res, 200, { ok: true, ...qqBridge.getStatusSnapshot() }, corsHeaders);
      return;
    }

    if (pathname === '/api/qq/pair-code' && req.method === 'POST') {
      const code = String(crypto.randomInt(100000, 1000000));
      const nowMs = Date.now();
      const pendingPairing = {
        code,
        createdAt: nowMs,
        expiresAt: nowMs + 10 * 60 * 1000,
      };
      await persistSettingsPatch({
        qq: {
          ...currentSettings.qq,
          pendingPairing,
        },
      });
      sendJson(res, 200, { ok: true, pendingPairing }, corsHeaders);
      return;
    }

    if (pathname === '/api/test/notify' && req.method === 'POST') {
      try {
        const body = await readBodyJson(req);
        const results = await dispatchNotification({
          type: body.event || 'task_done',
          conversationId: 'test-session',
          sessionTitle: '测试通知 (AGY Notify)',
          summary: '这是一条来自 AGY Notify 设置面板的测试通知。',
          durationMs: 3200,
          channel: body.channel || 'all',
          isTest: true,
        });
        sendJson(res, 200, { ok: true, results }, corsHeaders);
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : 'Bad request' }, corsHeaders);
      }
      return;
    }

    sendJson(res, 404, { ok: false, error: 'Not found' }, corsHeaders);
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(DEFAULT_PORT, '127.0.0.1', () => {
      boundPort = server.address()?.port || DEFAULT_PORT;
      resolve();
    });
  }).catch((err) => {
    logErr(`[agy-notify] Failed to bind 127.0.0.1:${DEFAULT_PORT}: ${err.message}`);
    process.exit(1);
  });

  writeJsonAtomic(PID_FILE, {
    pid: process.pid,
    port: boundPort,
    token: stopToken,
    startedAt: Date.now(),
  });

  process.on('SIGINT', () => shutdown(0));
  process.on('SIGTERM', () => shutdown(0));

  await syncSettingsFromDisk();
  cdpMonitor.start();

  settingsTimer = setInterval(() => {
    syncSettingsFromDisk().catch(() => {});
  }, SETTINGS_POLL_MS);
  if (typeof settingsTimer.unref === 'function') settingsTimer.unref();

  logInfo(`[agy-notify] Daemon v${VERSION} listening on http://127.0.0.1:${boundPort}`);
}

main().catch((err) => {
  logErr(`[agy-notify] Fatal error: ${err instanceof Error ? err.stack || err.message : String(err)}`);
  removeFileQuiet(PID_FILE);
  process.exit(1);
});
