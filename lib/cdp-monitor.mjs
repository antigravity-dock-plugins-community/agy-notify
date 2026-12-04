/**
 * @file Antigravity CDP + transcript.jsonl monitor and remote reply/approval delivery
 * via Antigravity's native React Fiber backend context.
 *
 * Complies with AGENTS.md §2.5:
 *  - Discovers CDP via {CDP_PORT} or %APPDATA%\Antigravity\DevToolsActivePort.
 *  - Zero steady-state powershell.exe / WMI spawning.
 *  - 30s continuous offline grace period before emitting onHostGone().
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_HOST_GONE_GRACE_MS = 30_000;
const DEFAULT_HTTP_PROBE_INTERVAL_MS = 15_000;
const DEFAULT_CDP_POLL_MS = 2_000;
const DEFAULT_TRANSCRIPT_POLL_MS = 1_500;
const EVENT_DEDUP_MS = 8_000;
const TASK_DONE_TURN_DEDUP_MS = 45_000;
const DEFAULT_TASK_DONE_SETTLE_BG_MS = 10_000;
const DEFAULT_TASK_DONE_SETTLE_ACTIVE_MS = 3_500;

export function resolveDevToolsActivePortFile() {
  const candidates = [];
  if (process.env.APPDATA) {
    candidates.push(path.join(process.env.APPDATA, 'Antigravity', 'DevToolsActivePort'));
  }
  if (process.env.LOCALAPPDATA) {
    candidates.push(path.join(process.env.LOCALAPPDATA, 'Antigravity', 'DevToolsActivePort'));
  }
  const home = os.homedir();
  if (home) {
    if (process.platform === 'darwin') {
      candidates.push(path.join(home, 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort'));
    } else if (process.platform === 'linux') {
      candidates.push(path.join(home, '.config', 'Antigravity', 'DevToolsActivePort'));
    }
  }
  for (const p of candidates) {
    try {
      if (p && fs.existsSync(p)) return p;
    } catch {}
  }
  return candidates[0] || '';
}

export function readDevToolsActivePort(activePortFile = resolveDevToolsActivePortFile()) {
  try {
    if (!activePortFile || !fs.existsSync(activePortFile)) return null;
    const lines = fs.readFileSync(activePortFile, 'utf8').trim().split(/\r?\n/);
    const port = Number(lines[0]?.trim());
    const wsPath = String(lines[1] || '').trim();
    if (Number.isInteger(port) && port > 0 && port <= 65535) {
      return { port, wsPath };
    }
  } catch {}
  return null;
}

export function fetchLoopbackJson(port, route, timeoutMs = 1200) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };
    const req = http.get({ hostname: '127.0.0.1', port, path: route }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        done(null);
        return;
      }
      let raw = '';
      res.on('error', () => done(null));
      res.on('data', (chunk) => {
        raw += chunk;
        if (raw.length > 2 * 1024 * 1024) {
          req.destroy();
          done(null);
        }
      });
      res.on('end', () => {
        try {
          done(JSON.parse(raw));
        } catch {
          done(null);
        }
      });
    });
    req.on('error', () => done(null));
    const timer = setTimeout(() => {
      req.destroy();
      done(null);
    }, timeoutMs);
    req.on('close', () => clearTimeout(timer));
  });
}

function isValidLocalWsUrl(urlStr, expectedPort, requiredPathPrefix = '') {
  try {
    const u = new URL(urlStr);
    if (u.protocol !== 'ws:' || !['127.0.0.1', 'localhost'].includes(u.hostname)) return false;
    if (expectedPort && Number(u.port) !== Number(expectedPort)) return false;
    if (requiredPathPrefix && !u.pathname.startsWith(requiredPathPrefix)) return false;
    return true;
  } catch {
    return false;
  }
}

function shouldAttachTarget(target) {
  if (!target || target.type !== 'page') return false;
  const url = String(target.url || '');
  if (!url) return false;
  if (/^(?:devtools|data|chrome-extension|about):/i.test(url)) return false;
  if (/agy-dock|AGY-Launcher/i.test(target.title || '')) return false;
  // Strictly attach to Antigravity's own loopback/file windows, never external websites (e.g. q.qq.com)
  return /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/|$)/i.test(url) || /^vscode-file:/i.test(url);
}

/**
 * In-page evaluation snippet to inspect Antigravity session state, focus,
 * approvals, questions, errors, and Gemineko voice coexistence.
 */
const PAGE_STATE_EXPR = `(() => {
  try {
    const urlPath = String(window.location?.pathname || '');
    let conversationId = '';
    const pathMatch = urlPath.match(/\\/c\\/([a-zA-Z0-9_-]{6,})/);
    if (pathMatch) conversationId = pathMatch[1];

    if (!conversationId) {
      const attrEl = document.querySelector('[data-cascade-id], [data-conversation-id]');
      if (attrEl) {
        conversationId = attrEl.getAttribute('data-cascade-id') || attrEl.getAttribute('data-conversation-id') || '';
      }
    }

    if (!conversationId) {
      const probe = document.querySelector('[contenteditable="true"], button, [data-testid]');
      if (probe) {
        const fk = Object.keys(probe).find((k) => k.startsWith('__reactFiber$'));
        if (fk) {
          let curr = probe[fk];
          for (let i = 0; i < 36 && curr; i += 1) {
            const cid = curr.memoizedProps?.cascadeId || curr.memoizedProps?.conversationId;
            if (typeof cid === 'string' && cid.length >= 6 && cid !== '_new') {
              conversationId = cid;
              break;
            }
            curr = curr.return;
          }
        }
      }
    }

    const buttons = Array.from(document.querySelectorAll('button'));
    const visibleButtons = buttons.filter((b) => {
      if (b.disabled) return false;
      const r = b.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });

    const btnTexts = visibleButtons.map((b) => (b.innerText || b.getAttribute('aria-label') || '').trim());
    const running = btnTexts.some((t) => /^(?:Stop|Cancel|停止|中断|生成中|取消)(?:\s*\([^)]+\))?$/i.test(t) || /Stop generating|停止生成/i.test(t))
      || visibleButtons.some((b) => {
        const tid = b.getAttribute('data-testid') || '';
        const aria = b.getAttribute('aria-label') || '';
        return tid === 'input-cancel-button'
          || /stop|cancel/i.test(tid)
          || /(?:Stop|Cancel|取消|停止)/i.test(aria);
      });

    const approvalPending = btnTexts.some((t) => /^(?:Allow|Approve|Run|Run command|Accept|Confirm|允许|同意|通过|确认执行)$/i.test(t))
      && btnTexts.some((t) => /^(?:Deny|Reject|Cancel|Decline|Skip|拒绝|取消|跳过)$/i.test(t));

    const questionPending = Boolean(document.querySelector('[data-testid*="ask-question" i], [data-question-card], .ask-question-card'))
      || (btnTexts.some((t) => /^(?:Submit|提交回答|确认选择)$/i.test(t)) && document.querySelectorAll('input[type="radio"], input[type="checkbox"]').length > 0);

    const errNode = document.querySelector('[role="alert"], .agent-error-banner, [data-testid*="error" i]');
    const errorText = errNode ? String(errNode.innerText || '').trim().slice(0, 180) : '';

    const titleEl = document.querySelector('[data-testid*="conversation-title" i], header [title]');
    const rawDocTitle = String(document.title || '').replace(/\s*-\s*Antigravity$/i, '').trim();
    const title = String(titleEl?.innerText || titleEl?.getAttribute?.('title') || rawDocTitle || '').trim().slice(0, 80);

    const knownTitles = {};
    if (conversationId && title) {
      knownTitles[conversationId] = title;
    }
    const navLinks = document.querySelectorAll('a[href*="/c/"]');
    for (let i = 0; i < navLinks.length && i < 60; i += 1) {
      const a = navLinks[i];
      const href = String(a.getAttribute('href') || '');
      const m = href.match(/\/c\/([a-zA-Z0-9_-]{6,})/);
      if (!m) continue;
      const lbl = String(a.getAttribute('aria-label') || a.getAttribute('title') || a.innerText || '').trim();
      if (lbl) knownTitles[m[1]] = lbl.slice(0, 80);
    }

    return {
      ok: true,
      conversationId,
      title,
      knownTitles,
      focused: typeof document.hasFocus === 'function' ? (document.hasFocus() && document.visibilityState === 'visible') : false,
      running,
      approvalPending,
      questionPending,
      errorText,
      hasComposer: Boolean(document.querySelector('[contenteditable="true"], textarea')),
    };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
})()`;

/**
 * Clean prompt wrapper tags so conversation titles read naturally.
 */
function cleanPromptTitle(raw = '', maxLen = 36) {
  const s = String(raw || '')
    .replace(/<\/?(?:USER_REQUEST|CONTEXT_SUMMARY|ADDITIONAL_METADATA|system-reminder|attached_files)[^>]*>/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';
  return s.length > maxLen ? `${s.slice(0, maxLen)}…` : s;
}

/**
 * Extract a concise plain-text preview from a Markdown planner reply.
 */
function summarizeReplyText(raw = '', maxLen = 88) {
  let s = String(raw || '');
  if (!s.trim()) return '';
  s = s
    .replace(/```[\s\S]*?```/g, ' [代码片段] ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';
  return s.length > maxLen ? `${s.slice(0, maxLen)}…` : s;
}

/**
 * Tail and classify new lines from ~/.gemini/antigravity/brain/<id>/.system_generated/logs/transcript.jsonl.
 */
export class TranscriptWatcher {
  constructor({
    brainDir = path.join(os.homedir(), '.gemini', 'antigravity', 'brain'),
    onEvent = () => {},
    onActivity = () => {},
  } = {}) {
    this.brainDir = brainDir;
    this.onEvent = onEvent;
    this.onActivity = onActivity;
    /** @type {Map<string, { offset: number, initialized: boolean, isSubagent: boolean, turnStartMs: number, title: string }>} */
    this.files = new Map();
  }

  detectSubagent(convDir, firstLines = '') {
    const base = path.basename(convDir).toLowerCase();
    if (base.includes('subagent')) return true;
    try {
      const metaPath = path.join(convDir, '.system_generated', 'metadata.json');
      if (fs.existsSync(metaPath)) {
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        if (meta && (meta.isSubagent || meta.parentConversationId || meta.parent_conversation_id || meta.subagentSpec || Number(meta.nestingDepth) > 0)) {
          return true;
        }
      }
    } catch {}
    if (/<swarm_worker>|"parentConversationId"|"parent_conversation_id"|"subagentSpec"/i.test(firstLines)) {
      return true;
    }

    // Inspect initial JSONL records: real user conversations start with USER_INPUT/USER_REQUEST/USER_EXPLICIT,
    // whereas background subagents (browser/research/worker) start directly with SYSTEM_SDK SYSTEM_MESSAGE.
    let sawUserTurn = false;
    let sawSystemSdkStart = false;
    for (const rawLine of String(firstLines || '').split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      try {
        const row = JSON.parse(trimmed);
        const rt = String(row?.type || '').toUpperCase();
        const rs = String(row?.source || '').toUpperCase();
        if (rt === 'USER_INPUT' || rt === 'USER_REQUEST' || rs === 'USER' || rs === 'USER_EXPLICIT') {
          sawUserTurn = true;
        }
        if ((rs === 'SYSTEM_SDK' || rt === 'SYSTEM_MESSAGE') && Number(row?.step_index ?? 0) === 0) {
          sawSystemSdkStart = true;
        }
        if (row?.parentConversationId || row?.parent_conversation_id || row?.subagentSpec) {
          return true;
        }
      } catch {}
    }
    if (sawSystemSdkStart && !sawUserTurn) {
      return true;
    }
    return false;
  }

  scanOnce({ notifySubagents = false } = {}) {
    if (!this.brainDir || !fs.existsSync(this.brainDir)) return;
    let entries;
    try {
      entries = fs.readdirSync(this.brainDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const cid = entry.name;
      const convDir = path.join(this.brainDir, cid);
      const logPath = path.join(convDir, '.system_generated', 'logs', 'transcript.jsonl');
      let stat;
      try {
        stat = fs.statSync(logPath);
      } catch {
        continue;
      }
      if (!stat.isFile()) continue;

      let tracker = this.files.get(cid);
      if (!tracker) {
        let headText = '';
        let initialTitle = cid.slice(0, 8);
        try {
          const fd = fs.openSync(logPath, 'r');
          const buf = Buffer.alloc(Math.min(stat.size, 16384));
          const readLen = fs.readSync(fd, buf, 0, buf.length, 0);
          fs.closeSync(fd);
          headText = buf.subarray(0, readLen).toString('utf8');
          for (const hLine of headText.split(/\r?\n/)) {
            if (!hLine.trim()) continue;
            try {
              const row = JSON.parse(hLine);
              const rt = String(row?.type || '').toUpperCase();
              if ((rt === 'USER_INPUT' || rt === 'USER_REQUEST' || row?.source === 'USER') && typeof row?.content === 'string') {
                const candidate = cleanPromptTitle(row.content);
                if (candidate) {
                  initialTitle = candidate;
                  break;
                }
              }
            } catch {}
          }
        } catch {}
        tracker = {
          offset: stat.size,
          initialized: true,
          isSubagent: this.detectSubagent(convDir, headText),
          turnStartMs: 0,
          title: initialTitle,
        };
        this.files.set(cid, tracker);
        continue; // Baseline existing history without firing old alerts
      }

      if (stat.size <= tracker.offset) {
        if (stat.size < tracker.offset) tracker.offset = stat.size;
        continue;
      }

      const deltaLen = stat.size - tracker.offset;
      if (deltaLen > 2 * 1024 * 1024) {
        tracker.offset = stat.size;
        continue;
      }

      let chunk = '';
      try {
        const fd = fs.openSync(logPath, 'r');
        const buf = Buffer.alloc(deltaLen);
        const bytesRead = fs.readSync(fd, buf, 0, deltaLen, tracker.offset);
        fs.closeSync(fd);
        if (bytesRead <= 0) continue;
        // Only advance offset through complete newline-terminated records so partial lines are retried safely
        const readSlice = buf.subarray(0, bytesRead);
        const lastNl = readSlice.lastIndexOf(0x0a);
        if (lastNl < 0) continue;
        tracker.offset += lastNl + 1;
        chunk = readSlice.subarray(0, lastNl + 1).toString('utf8');
      } catch {
        continue;
      }

      if (tracker.isSubagent && !notifySubagents) {
        continue;
      }

      for (const rawLine of chunk.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        let row;
        try {
          row = JSON.parse(line);
        } catch {
          continue;
        }
        if (!row || typeof row !== 'object') continue;

        const rowType = String(row.type || '').toUpperCase();
        const rowStatus = String(row.status || '').toUpperCase();
        const createdMs = row.created_at ? Date.parse(row.created_at) : Date.now();

        if (rowType === 'USER_INPUT' || rowType === 'USER_REQUEST' || row.source === 'USER') {
          this.onActivity(cid, { kind: 'user_input' });
          tracker.turnStartMs = Number.isFinite(createdMs) ? createdMs : Date.now();
          if (typeof row.content === 'string' && row.content.trim()) {
            const cleanTitle = cleanPromptTitle(row.content);
            if (cleanTitle) tracker.title = cleanTitle;
          }
          continue;
        }

        if (rowType === 'PLANNER_RESPONSE' || rowType === 'CORTEX_STEP_TYPE_PLANNER_RESPONSE') {
          const toolCalls = Array.isArray(row.tool_calls)
            ? row.tool_calls
            : Array.isArray(row.toolCalls)
              ? row.toolCalls
              : [];
          const hasAskQuestion = toolCalls.some((tc) => /ask_question/i.test(String(tc?.name || tc?.toolName || '')));
          if (hasAskQuestion) {
            this.onActivity(cid, { kind: 'question' });
            this.onEvent({
              type: 'question_requested',
              conversationId: cid,
              sessionTitle: tracker.title,
              summary: '正在向你提问，等你确认或回答',
              source: 'transcript',
            });
            continue;
          }
          if (rowStatus === 'ERROR') {
            this.onActivity(cid, { kind: 'error' });
            this.onEvent({
              type: 'error',
              conversationId: cid,
              sessionTitle: tracker.title,
              summary: cleanPromptTitle(row.error || '执行遇到问题', 120) || '执行遇到问题',
              source: 'transcript',
            });
            continue;
          }
          if (rowStatus === 'DONE' && toolCalls.length === 0) {
            const durationMs = tracker.turnStartMs > 0 && Number.isFinite(createdMs)
              ? Math.max(0, createdMs - tracker.turnStartMs)
              : 0;
            const replyPreview = summarizeReplyText(row.content || '');
            const fullReply = summarizeReplyText(row.content || '', 1400);
            this.onEvent({
              type: 'task_done',
              conversationId: cid,
              sessionTitle: tracker.title,
              durationMs,
              replyPreview,
              fullReply,
              summary: replyPreview || '已完成本轮处理',
              source: 'transcript',
            });
          } else {
            this.onActivity(cid, { kind: 'tool_step' });
          }
          continue;
        }

        if (rowType === 'ERROR_MESSAGE' || rowType === 'API_ERROR' || rowType === 'QUOTA_ERROR') {
          this.onActivity(cid, { kind: 'error' });
          this.onEvent({
            type: 'error',
            conversationId: cid,
            sessionTitle: tracker.title,
            summary: String(row.error || row.content || '运行遇到错误').slice(0, 140),
            source: 'transcript',
          });
          continue;
        }

        // Any other intermediate model/system step cancels any pending mid-turn task_done
        this.onActivity(cid, { kind: rowType || 'step' });
      }
    }
  }
}

export class CdpMonitor {
  constructor({
    requestedPort = 0,
    brainDir = path.join(os.homedir(), '.gemini', 'antigravity', 'brain'),
    getSettings = () => ({}),
    onEvent = () => {},
    onHostGone = () => {},
    log = console.log,
    fetchJson = fetchLoopbackJson,
    WebSocketImpl = globalThis.WebSocket,
    now = () => Date.now(),
    hostGoneGraceMs = DEFAULT_HOST_GONE_GRACE_MS,
    taskDoneSettleBgMs = DEFAULT_TASK_DONE_SETTLE_BG_MS,
    taskDoneSettleActiveMs = DEFAULT_TASK_DONE_SETTLE_ACTIVE_MS,
  } = {}) {
    this.requestedPort = Number(requestedPort) || 0;
    this.getSettings = getSettings;
    this.onEvent = onEvent;
    this.onHostGone = onHostGone;
    this.log = log;
    this.fetchJson = fetchJson;
    this.WebSocketImpl = WebSocketImpl;
    this.now = now;
    this.hostGoneGraceMs = hostGoneGraceMs;
    this.taskDoneSettleBgMs = Number(taskDoneSettleBgMs) >= 0 ? Number(taskDoneSettleBgMs) : DEFAULT_TASK_DONE_SETTLE_BG_MS;
    this.taskDoneSettleActiveMs = Number(taskDoneSettleActiveMs) >= 0 ? Number(taskDoneSettleActiveMs) : DEFAULT_TASK_DONE_SETTLE_ACTIVE_MS;

    this.port = 0;
    this.browserWsUrl = '';
    this.browserWs = null;
    this.browserWsReady = false;
    this.nextMsgId = 1;
    this.stopped = false;
    this.sawHost = false;
    this.lastHostSeen = this.now();
    this.lastHttpProbeAt = 0;

    /** @type {Map<string, { targetId: string, wsUrl: string, ws: any, ready: boolean, pending: Map<number, Function>, state: any, prevRunning: boolean, prevApproval: boolean, prevQuestion: boolean, prevError: string, suppressionApplied: boolean }>} */
    this.pages = new Map();
    /** @type {Map<string, number>} */
    this.recentEventDedup = new Map();
    /** @type {Map<string, string>} */
    this.knownTitles = new Map();
    /** @type {Set<string>} */
    this.knownSubagentIds = new Set();
    /** @type {number} */
    this.lastStoreInventorySyncAt = 0;
    /** @type {Map<string, { status: number, stepCount: number, waitingCount: number, runningStartMs: number, pendingReply?: boolean, title?: string }>} */
    this.backendSummarySnapshots = new Map();
    /** @type {boolean} */
    this.backendSeeded = false;
    /** @type {Map<string, { timer: any, event: any }>} */
    this.pendingTaskDone = new Map();
    /** @type {Map<string, number>} last settled task_done timestamp per conversationId */
    this.lastSettledDoneAt = new Map();
    this.transcriptWatcher = new TranscriptWatcher({
      brainDir,
      onEvent: (ev) => this.handleMonitorEvent(ev),
      onActivity: (cid, info) => this.handleConversationActivity(cid, info),
    });

    this.cdpTimer = null;
    this.transcriptTimer = null;
  }

  get attachedPages() {
    let count = 0;
    for (const p of this.pages.values()) {
      if (p.ready) count += 1;
    }
    return count;
  }

  isAnyPageFocused() {
    for (const p of this.pages.values()) {
      if (p.state?.focused) return true;
    }
    return false;
  }

  cancelPendingTaskDone(cid) {
    const key = String(cid || 'global');
    const pending = this.pendingTaskDone.get(key);
    if (pending) {
      clearTimeout(pending.timer);
      this.pendingTaskDone.delete(key);
    }
  }

  handleConversationActivity(cid, info = {}) {
    if (!cid) return;
    this.cancelPendingTaskDone(cid);
    if (info.kind === 'user_input' || info.kind === 'running') {
      // A brand-new user turn started, allow its eventual completion notification cleanly
      this.lastSettledDoneAt.delete(cid);
      this.recentEventDedup.delete(`task_done:${cid}`);
    }
  }

  isConversationRunningInCdp(cid) {
    if (!cid) return false;
    for (const p of this.pages.values()) {
      if (p.ready && p.state?.conversationId === cid && p.state?.running) {
        return true;
      }
    }
    return false;
  }

  hasOpenIdlePageFor(cid) {
    if (!cid) return false;
    for (const p of this.pages.values()) {
      if (p.ready && p.state?.conversationId === cid && p.state?.running === false) {
        return true;
      }
    }
    return false;
  }

  handleMonitorEvent(ev) {
    const cid = String(ev?.conversationId || '').trim();
    if (cid && this.knownSubagentIds.has(cid) && !this.getSettings()?.notifySubagents) {
      this.cancelPendingTaskDone(cid);
      return;
    }
    if (ev?.type === 'task_done') {
      this.scheduleTaskDone(ev);
      return;
    }
    if (ev?.type === 'approval_requested' || ev?.type === 'question_requested' || ev?.type === 'error') {
      this.cancelPendingTaskDone(ev.conversationId || 'global');
    }
    this.emitDedupedEvent(ev);
  }

  scheduleTaskDone(ev) {
    const cid = String(ev.conversationId || 'global').trim();
    const prevSettled = this.lastSettledDoneAt.get(cid) || 0;
    if (this.now() - prevSettled < TASK_DONE_TURN_DEDUP_MS) {
      // Turn already settled within dedup window across backend/transcript/cdp; suppress duplicate alert
      return;
    }

    const existing = this.pendingTaskDone.get(cid);
    const mergedEvent = existing?.event
      ? {
          ...existing.event,
          ...ev,
          fullReply: ev.fullReply || existing.event.fullReply || '',
          replyPreview: ev.replyPreview || existing.event.replyPreview || '',
          durationMs: ev.durationMs || existing.event.durationMs || 0,
        }
      : ev;

    if (existing) {
      clearTimeout(existing.timer);
      this.pendingTaskDone.delete(cid);
    }

    // Backend RPC observes CascadeRunStatus.IDLE directly once the full cascade turn completes
    const delayMs = ev.source === 'backend-rpc'
      ? Math.min(this.taskDoneSettleActiveMs, 1200)
      : (this.hasOpenIdlePageFor(cid) ? this.taskDoneSettleActiveMs : this.taskDoneSettleBgMs);

    const timer = setTimeout(() => {
      this.pendingTaskDone.delete(cid);
      if (this.stopped) return;
      if (this.isConversationRunningInCdp(cid)) {
        // Still running in UI; wait for real stop transition
        return;
      }
      this.lastSettledDoneAt.set(cid, this.now());
      this.emitDedupedEvent(mergedEvent);
    }, delayMs);
    if (typeof timer.unref === 'function') timer.unref();
    this.pendingTaskDone.set(cid, { timer, event: mergedEvent });
  }

  emitDedupedEvent(ev) {
    const key = `${ev.type}:${ev.conversationId || 'global'}`;
    const t = this.now();
    const prev = this.recentEventDedup.get(key) || 0;
    if (t - prev < EVENT_DEDUP_MS) return;
    this.recentEventDedup.set(key, t);

    // Prune stale dedup entries
    if (this.recentEventDedup.size > 100) {
      for (const [k, ts] of this.recentEventDedup) {
        if (t - ts > EVENT_DEDUP_MS * 4) this.recentEventDedup.delete(k);
      }
    }

    const cid = String(ev.conversationId || '').trim();
    const sidebarTitle = cid ? this.knownTitles.get(cid) : '';
    const resolvedTitle = sidebarTitle || ev.sessionTitle || '';

    const enriched = {
      ...ev,
      ...(resolvedTitle ? { sessionTitle: resolvedTitle } : {}),
      focused: this.isAnyPageFocused(),
      timestamp: new Date(t).toISOString(),
    };
    this.onEvent(enriched);
  }

  start() {
    this.stopped = false;
    this.transcriptWatcher.scanOnce({
      notifySubagents: Boolean(this.getSettings()?.notifySubagents),
    });
    this.pollCdp().catch(() => {});

    this.cdpTimer = setInterval(() => {
      this.pollCdp().catch(() => {});
    }, DEFAULT_CDP_POLL_MS);
    if (typeof this.cdpTimer.unref === 'function') this.cdpTimer.unref();

    this.transcriptTimer = setInterval(() => {
      this.transcriptWatcher.scanOnce({
        notifySubagents: Boolean(this.getSettings()?.notifySubagents),
      });
    }, DEFAULT_TRANSCRIPT_POLL_MS);
    if (typeof this.transcriptTimer.unref === 'function') this.transcriptTimer.unref();
  }

  async stop() {
    this.stopped = true;
    if (this.cdpTimer) {
      clearInterval(this.cdpTimer);
      this.cdpTimer = null;
    }
    if (this.transcriptTimer) {
      clearInterval(this.transcriptTimer);
      this.transcriptTimer = null;
    }
    for (const pending of this.pendingTaskDone.values()) {
      clearTimeout(pending.timer);
    }
    this.pendingTaskDone.clear();
    this.disconnectAll();
  }

  disconnectAll() {
    if (this.browserWs) {
      try { this.browserWs.close(); } catch {}
      this.browserWs = null;
      this.browserWsReady = false;
    }
    for (const page of this.pages.values()) {
      for (const resolve of page.pending.values()) resolve(null);
      page.pending.clear();
      try { page.ws?.close(); } catch {}
    }
    this.pages.clear();
    this.port = 0;
    this.browserWsUrl = '';
  }

  async discoverPort() {
    const candidates = [];
    if (this.requestedPort > 0) candidates.push(this.requestedPort);
    const active = readDevToolsActivePort();
    if (active?.port && !candidates.includes(active.port)) {
      candidates.push(active.port);
    }

    for (const port of candidates) {
      const version = await this.fetchJson(port, '/json/version', 1000);
      if (this.stopped) return 0;
      if (version && isValidLocalWsUrl(version.webSocketDebuggerUrl, port)) {
        this.port = port;
        this.browserWsUrl = version.webSocketDebuggerUrl;
        this.sawHost = true;
        this.lastHostSeen = this.now();
        this.lastHttpProbeAt = this.now();
        this.log(`[agy-notify][cdp] Connected to Antigravity CDP port ${port}`);
        return port;
      }
    }
    return 0;
  }

  ensureBrowserWs() {
    if (
      this.stopped ||
      !this.port ||
      !this.browserWsUrl ||
      this.browserWs ||
      typeof this.WebSocketImpl !== 'function' ||
      !isValidLocalWsUrl(this.browserWsUrl, this.port, '/devtools/browser/')
    ) {
      return;
    }
    try {
      const ws = new this.WebSocketImpl(this.browserWsUrl);
      this.browserWs = ws;
      ws.onopen = () => {
        if (this.browserWs !== ws || this.stopped) return;
        this.browserWsReady = true;
        this.lastHostSeen = this.now();
        try {
          ws.send(JSON.stringify({ id: this.nextMsgId++, method: 'Target.setDiscoverTargets', params: { discover: true } }));
        } catch {}
      };
      ws.onmessage = (ev) => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch { return; }
        if (msg.method === 'Target.targetDestroyed') {
          const tid = msg.params?.targetId;
          const p = this.pages.get(tid);
          if (p) {
            for (const res of p.pending.values()) res(null);
            p.pending.clear();
            try { p.ws?.close(); } catch {}
            this.pages.delete(tid);
          }
        } else if (msg.method === 'Target.targetCreated' || msg.method === 'Target.targetInfoChanged') {
          if (shouldAttachTarget(msg.params?.targetInfo)) {
            this.syncPages().catch(() => {});
          }
        }
      };
      ws.onclose = () => {
        if (this.browserWs === ws) {
          this.browserWs = null;
          this.browserWsReady = false;
        }
      };
      ws.onerror = () => {
        try { ws.close(); } catch {}
      };
    } catch {}
  }

  sendPageCmd(page, method, params = {}, timeoutMs = 2000) {
    return new Promise((resolve) => {
      if (!page?.ws || !page.ready) {
        resolve(null);
        return;
      }
      const id = this.nextMsgId++;
      const timer = setTimeout(() => {
        page.pending.delete(id);
        resolve(null);
      }, timeoutMs);
      page.pending.set(id, (res) => {
        clearTimeout(timer);
        resolve(res);
      });
      try {
        page.ws.send(JSON.stringify({ id, method, params }));
      } catch {
        clearTimeout(timer);
        page.pending.delete(id);
        resolve(null);
      }
    });
  }

  async evalOnPage(page, expression) {
    const res = await this.sendPageCmd(page, 'Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    return res?.result?.value ?? null;
  }

  connectPage(target) {
    const targetId = target.id;
    const wsUrl = target.webSocketDebuggerUrl;
    if (!targetId || !wsUrl || this.pages.has(targetId) || !isValidLocalWsUrl(wsUrl, this.port)) {
      return;
    }
    if (typeof this.WebSocketImpl !== 'function') return;

    const entry = {
      targetId,
      wsUrl,
      ws: null,
      ready: false,
      pending: new Map(),
      state: null,
      prevRunning: false,
      prevApproval: false,
      prevQuestion: false,
      prevError: '',
    };
    this.pages.set(targetId, entry);

    try {
      const ws = new this.WebSocketImpl(wsUrl);
      entry.ws = ws;
      ws.onopen = () => {
        if (this.stopped || this.pages.get(targetId) !== entry) {
          try { ws.close(); } catch {}
          return;
        }
        entry.ready = true;
      };
      ws.onmessage = (ev) => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch { return; }
        if (msg.id && entry.pending.has(msg.id)) {
          const resolve = entry.pending.get(msg.id);
          entry.pending.delete(msg.id);
          resolve(msg.result || null);
        }
      };
      ws.onclose = () => {
        for (const res of entry.pending.values()) res(null);
        entry.pending.clear();
        if (this.pages.get(targetId) === entry) {
          this.pages.delete(targetId);
        }
      };
      ws.onerror = () => {
        try { ws.close(); } catch {}
      };
    } catch {
      this.pages.delete(targetId);
    }
  }

  async syncPages() {
    if (!this.port || this.stopped) return false;
    const list = await this.fetchJson(this.port, '/json/list', 1200);
    this.lastHttpProbeAt = this.now();
    if (!Array.isArray(list)) {
      return false;
    }
    this.sawHost = true;
    this.lastHostSeen = this.now();

    const aliveIds = new Set();
    for (const target of list) {
      if (!shouldAttachTarget(target)) continue;
      aliveIds.add(target.id);
      if (!this.pages.has(target.id)) {
        this.connectPage(target);
      }
    }
    for (const [tid, page] of this.pages) {
      if (!aliveIds.has(tid)) {
        for (const res of page.pending.values()) res(null);
        page.pending.clear();
        try { page.ws?.close(); } catch {}
        this.pages.delete(tid);
      }
    }
    return true;
  }

  async pollCdp() {
    if (this.stopped) return;
    if (!this.port) {
      const p = await this.discoverPort();
      if (!p) {
        if (this.sawHost && this.now() - this.lastHostSeen >= this.hostGoneGraceMs) {
          this.onHostGone();
        }
        return;
      }
    }

    this.ensureBrowserWs();

    const needHttpSync = !this.browserWsReady
      || this.pages.size === 0
      || (this.now() - this.lastHttpProbeAt >= DEFAULT_HTTP_PROBE_INTERVAL_MS);

    if (needHttpSync) {
      const ok = await this.syncPages();
      if (!ok) {
        if (this.sawHost && this.now() - this.lastHostSeen >= this.hostGoneGraceMs) {
          this.disconnectAll();
          this.onHostGone();
        }
        return;
      }
    } else {
      this.lastHostSeen = this.now();
    }

    for (const page of this.pages.values()) {
      if (!page.ready || this.stopped) continue;
      const st = await this.evalOnPage(page, PAGE_STATE_EXPR);
      if (!st || !st.ok) continue;
      page.state = st;
      if (st.knownTitles && typeof st.knownTitles === 'object') {
        for (const [k, v] of Object.entries(st.knownTitles)) {
          if (k && typeof v === 'string' && v.trim()) {
            this.knownTitles.set(k, v.trim());
          }
        }
      }

      if (st.running && st.conversationId) {
        this.handleConversationActivity(st.conversationId, { kind: 'running' });
      }

      if (!this.backendSeeded) {
        if (page.prevRunning && !st.running && !st.approvalPending && !st.questionPending && !st.errorText) {
          this.handleMonitorEvent({
            type: 'task_done',
            conversationId: st.conversationId,
            sessionTitle: st.title || 'Antigravity',
            summary: '已完成本轮处理',
            source: 'cdp',
          });
        }
        if (!page.prevApproval && st.approvalPending) {
          this.handleMonitorEvent({
            type: 'approval_requested',
            conversationId: st.conversationId,
            sessionTitle: st.title || 'Antigravity',
            summary: '有待确认的操作或命令（可回复 /allow 或 /deny）',
            source: 'cdp',
          });
        }
        if (!page.prevQuestion && st.questionPending) {
          this.handleMonitorEvent({
            type: 'question_requested',
            conversationId: st.conversationId,
            sessionTitle: st.title || 'Antigravity',
            summary: 'AI 向你发起了提问，等待你选择或回复',
            source: 'cdp',
          });
        }
        if (st.errorText && st.errorText !== page.prevError) {
          this.handleMonitorEvent({
            type: 'error',
            conversationId: st.conversationId,
            sessionTitle: st.title || 'Antigravity',
            summary: st.errorText,
            source: 'cdp',
          });
        }
      }

      page.prevRunning = Boolean(st.running);
      page.prevApproval = Boolean(st.approvalPending);
      page.prevQuestion = Boolean(st.questionPending);
      page.prevError = st.errorText || '';
    }

    await this.pollBackendTrajectories().catch(() => {});

    if (this.now() - this.lastStoreInventorySyncAt >= 12_000 && this.attachedPages > 0) {
      this.lastStoreInventorySyncAt = this.now();
      this.listProjectsAndSessions().catch(() => {});
    }
  }

  /**
   * Poll Antigravity's underlying Redux `trajectorySummaries` and `getCascadeTrajectory`
   * across ALL active & background conversations so completions, full AI replies, approvals,
   * questions, and errors are forwarded cleanly even when sessions are not open in the foreground.
   */
  async pollBackendTrajectories() {
    const page = this.getPrimaryPage();
    if (!page || this.stopped) return false;

    const snap = await this.evalOnPage(page, `(() => {
      try {
        const { ctx, store } = ${CdpMonitor.FIBER_BACKEND_SNIPPET};
        const summaries = store?.getState?.()?.trajectorySummaries?.summaries;
        if (!summaries) return { ok: false };
        const entries = summaries instanceof Map ? Array.from(summaries.entries()) : Object.entries(summaries);
        const list = [];
        const subIds = [];
        for (const [cidRaw, info] of entries) {
          const cid = String(cidRaw || '').trim();
          if (!cid || !info || typeof info !== 'object') continue;
          const tm = info?.trajectoryMetadata || {};
          if (tm.parentConversationId || tm.subagentSpec || Number(tm.nestingDepth || 0) > 0) {
            subIds.push(cid);
            continue;
          }
          list.push({
            cid,
            title: String(info.summary || info.annotations?.title || '').trim().slice(0, 80),
            status: Number(info.status || 0),
            stepCount: Number(info.stepCount || 0),
            waitingCount: Array.isArray(info.waitingSteps) ? info.waitingSteps.length : 0,
            isCloud: Boolean(info.cloud),
            lastModSec: Number(info.lastModifiedTime?.seconds || 0),
          });
        }
        return { ok: true, hasCtx: Boolean(ctx?.getCascadeTrajectory), list, subIds };
      } catch {
        return { ok: false };
      }
    })()`);

    if (!snap?.ok || !Array.isArray(snap.list)) return false;

    for (const sid of snap.subIds || []) {
      if (sid) this.knownSubagentIds.add(sid);
    }

    if (!this.backendSeeded) {
      for (const item of snap.list) {
        if (item.title) this.knownTitles.set(item.cid, item.title);
        this.backendSummarySnapshots.set(item.cid, {
          status: item.status,
          stepCount: item.stepCount,
          waitingCount: item.waitingCount,
          runningStartMs: (item.status === 2 || item.status === 4) ? this.now() : 0,
          pendingReply: false,
          lastModSec: item.lastModSec,
          title: item.title,
        });
      }
      this.backendSeeded = true;
      return true;
    }

    for (const item of snap.list) {
      if (item.title) this.knownTitles.set(item.cid, item.title);
      let prev = this.backendSummarySnapshots.get(item.cid);
      if (!prev) {
        prev = {
          status: item.status,
          stepCount: item.stepCount,
          waitingCount: 0,
          runningStartMs: (item.status === 2 || item.status === 4 || item.stepCount > 0) ? this.now() : 0,
          pendingReply: item.stepCount > 0 && item.status === 1,
          lastModSec: 0,
          title: item.title,
        };
        this.backendSummarySnapshots.set(item.cid, prev);
        if (item.status !== 1 || item.stepCount === 0) {
          if (item.status === 2 || item.status === 4) {
            this.handleConversationActivity(item.cid, { kind: 'running' });
          }
          continue;
        }
      }

      const wasRunning = prev.status === 2 || prev.status === 4;
      const isRunning = item.status === 2 || item.status === 4;
      const sessionTitle = item.title || prev.title || this.knownTitles.get(item.cid) || item.cid.slice(0, 8);

      if (isRunning) {
        if (!wasRunning) {
          prev.runningStartMs = this.now();
        }
        this.handleConversationActivity(item.cid, { kind: 'running' });
      }

      // Waiting approval or ask_question in backend trajectory
      if (item.waitingCount > 0 && prev.waitingCount === 0 && snap.hasCtx) {
        const waitInfo = await this.fetchBackendTurnDetails(page, item.cid).catch(() => null);
        const evType = waitInfo?.waitingKind === 'question' ? 'question_requested' : 'approval_requested';
        this.handleMonitorEvent({
          type: evType,
          conversationId: item.cid,
          sessionTitle,
          summary: evType === 'question_requested'
            ? 'AI 向你发起了提问，等待你选择或回复'
            : '有待确认的操作或命令（可回复 /allow 或 /deny）',
          source: 'backend-rpc',
        });
      }

      const completedTurn = (
        (wasRunning && item.status === 1 && item.waitingCount === 0)
        || (item.status === 1 && item.waitingCount === 0 && prev.pendingReply && (item.stepCount > prev.stepCount || item.lastModSec > (prev.lastModSec || 0)))
      );

      if (completedTurn) {
        prev.pendingReply = false;
        const durationMs = prev.runningStartMs > 0 ? Math.max(1000, this.now() - prev.runningStartMs) : 0;
        prev.runningStartMs = 0;

        if (!item.isCloud && snap.hasCtx) {
          const details = await this.fetchBackendTurnDetails(page, item.cid).catch(() => null);
          if (details?.errorText) {
            this.handleMonitorEvent({
              type: 'error',
              conversationId: item.cid,
              sessionTitle,
              summary: details.errorText,
              source: 'backend-rpc',
            });
          } else if (details?.fullReply) {
            this.handleMonitorEvent({
              type: 'task_done',
              conversationId: item.cid,
              sessionTitle,
              durationMs,
              replyPreview: summarizeReplyText(details.fullReply),
              fullReply: details.fullReply,
              source: 'backend-rpc',
            });
          } else if (wasRunning) {
            this.handleMonitorEvent({
              type: 'task_done',
              conversationId: item.cid,
              sessionTitle,
              durationMs,
              summary: '已完成本轮处理',
              source: 'backend-rpc',
            });
          }
        } else if (wasRunning) {
          this.handleMonitorEvent({
            type: 'task_done',
            conversationId: item.cid,
            sessionTitle,
            durationMs,
            summary: '已完成本轮处理',
            source: 'backend-rpc',
          });
        }
      }

      prev.status = item.status;
      prev.stepCount = item.stepCount;
      prev.waitingCount = item.waitingCount;
      prev.lastModSec = item.lastModSec;
      prev.title = sessionTitle;
    }

    return true;
  }

  /**
   * Read the latest completed AI reply / error / waiting interaction from a conversation's
   * backend trajectory steps (`getCascadeTrajectory`).
   */
  async fetchBackendTurnDetails(page, cid) {
    if (!page || !cid) return null;
    return await this.evalOnPage(page, `(async () => {
      try {
        const { ctx } = ${CdpMonitor.FIBER_BACKEND_SNIPPET};
        if (!ctx || typeof ctx.getCascadeTrajectory !== 'function') return null;
        const resp = await ctx.getCascadeTrajectory({ cascadeId: ${JSON.stringify(cid)} });
        const steps = resp?.trajectory?.steps;
        if (!Array.isArray(steps) || steps.length === 0) return null;

        let waitingKind = '';
        let errorText = '';
        let fullReply = '';

        for (let i = steps.length - 1; i >= 0; i -= 1) {
          const s = steps[i];
          const scase = String(s?.step?.case || '');
          const stype = Number(s?.type || 0);
          if (scase === 'userInput' || stype === 14) break;

          if (!waitingKind && s?.requestedInteraction?.interaction?.case) {
            const icase = String(s.requestedInteraction.interaction.case);
            waitingKind = /question/i.test(icase) ? 'question' : 'approval';
          }
          if (!fullReply && !errorText && (scase === 'errorMessage' || stype === 17)) {
            const errMsg = s?.step?.value?.error?.userErrorMessage || s?.step?.value?.error?.shortError || s?.step?.value?.message || '';
            if (errMsg) errorText = String(errMsg).trim().slice(0, 180);
          }
          if (!fullReply && (scase === 'plannerResponse' || stype === 15)) {
            const txt = String(s?.step?.value?.modifiedResponse || s?.step?.value?.response || '').trim();
            if (txt) fullReply = txt;
          }
        }

        return { waitingKind, errorText, fullReply };
      } catch {
        return null;
      }
    })()`);
  }

  getPrimaryPage() {
    const pages = [...this.pages.values()].filter((p) => p.ready);
    return pages.find((p) => p.state?.focused) || pages[0] || null;
  }

  /**
   * Read ALL projects, standalone Conversations ("outside-of-project"), and historical sessions
   * across Antigravity via React Fiber store + DOM fallback.
   */
  async listProjectsAndSessions() {
    const page = this.getPrimaryPage();
    if (!page) {
      return { ok: false, reason: 'no-active-window', projects: [], sessions: [] };
    }
    const res = await this.evalOnPage(page, `(() => {
      try {
        const STANDALONE_ID = 'outside-of-project';
        const STANDALONE_NAME = '💬 普通对话 (Conversations)';

        // Walk React Fiber to find projectManagementService & Redux trajectorySummaries store
        let projectsProvider = null;
        let reduxStore = null;
        const roots = [
          document.getElementById('root'),
          document.body?.firstElementChild,
          document.querySelector('[data-testid="project-header-container"]'),
        ].filter(Boolean);
        const visited = new Set();

        for (const rootEl of roots) {
          if (projectsProvider && reduxStore) break;
          const fiberKey = Object.keys(rootEl).find((k) => k.startsWith('__reactFiber$') || k.startsWith('__reactContainer$'));
          if (!fiberKey) continue;
          const queue = [rootEl[fiberKey]];
          let steps = 0;
          while (queue.length > 0 && steps < 2600 && (!projectsProvider || !reduxStore)) {
            const f = queue.shift();
            steps += 1;
            if (!f || typeof f !== 'object' || visited.has(f)) continue;
            visited.add(f);

            const mp = f.memoizedProps;
            if (mp && typeof mp === 'object') {
              if (!projectsProvider && mp.core?.projectManagementService?.projectsStateProvider) {
                projectsProvider = mp.core.projectManagementService.projectsStateProvider;
              }
              if (!projectsProvider && mp.value?.core?.projectManagementService?.projectsStateProvider) {
                projectsProvider = mp.value.core.projectManagementService.projectsStateProvider;
              }
              if (!reduxStore && typeof mp.store?.getState === 'function') {
                reduxStore = mp.store;
              }
              if (!reduxStore && typeof mp.value?.store?.getState === 'function') {
                reduxStore = mp.value.store;
              }
            }
            const ms = f.memoizedState;
            if (!reduxStore && ms && typeof ms === 'object') {
              if (typeof ms.store?.getState === 'function') reduxStore = ms.store;
              else if (typeof ms.memoizedState?.store?.getState === 'function') reduxStore = ms.memoizedState.store;
            }

            if (f.child) queue.push(f.child);
            if (f.sibling) queue.push(f.sibling);
          }
        }

        const projMap = new Map();
        const ensureProj = (rawId, rawName, isStandalone = false) => {
          const id = String(rawId || '').trim();
          if (!id) return null;
          const existing = projMap.get(id);
          if (existing) {
            if (rawName && (!existing.name || existing.name === id)) existing.name = String(rawName);
            if (isStandalone) existing.isStandalone = true;
            return existing;
          }
          const rec = {
            projectId: id,
            name: String(rawName || id).trim().slice(0, 80),
            isStandalone: Boolean(isStandalone || id === STANDALONE_ID),
            sessionCount: 0,
            latestSec: 0,
          };
          projMap.set(id, rec);
          return rec;
        };

        // 1. Registered projects from Antigravity projectManagementService
        if (projectsProvider && typeof projectsProvider.getState === 'function') {
          try {
            const pList = projectsProvider.getState();
            if (Array.isArray(pList)) {
              for (const item of pList) {
                const p = item?.project || item;
                const pid = String(p?.id || '').trim();
                const pname = String(p?.name || p?.title || '').trim();
                if (!pid) continue;
                if (pid === STANDALONE_ID) {
                  ensureProj(STANDALONE_ID, STANDALONE_NAME, true);
                } else {
                  ensureProj(pid, pname || pid.slice(0, 12), false);
                }
              }
            }
          } catch {}
        }

        // 2. Supplement visible DOM projects (and fallback when Fiber is unavailable)
        const projContainers = document.querySelectorAll('[data-testid="project-header-container"]');
        for (const box of projContainers) {
          const titleBtn = box.querySelector('[data-testid="project-header"]');
          const newLink = box.querySelector('a[href*="?project="]');
          const name = String(titleBtn?.innerText || box.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 60);
          const href = String(newLink?.getAttribute('href') || '');
          const pm = href.match(/[?&]project=([^&]+)/);
          const projectId = pm ? decodeURIComponent(pm[1]) : '';
          if (!name && !projectId) continue;
          const pid = projectId || name;
          if (pid === STANDALONE_ID) {
            ensureProj(STANDALONE_ID, STANDALONE_NAME, true);
          } else {
            ensureProj(pid, name || pid, false);
          }
        }

        // 3. Collect ALL sessions across all projects + standalone Conversations from Redux store
        const sessionMap = new Map();
        const subagentIds = [];
        let hasStoreSummaries = false;
        if (reduxStore && typeof reduxStore.getState === 'function') {
          try {
            const summaries = reduxStore.getState()?.trajectorySummaries?.summaries;
            const entries = summaries instanceof Map
              ? Array.from(summaries.entries())
              : (summaries && typeof summaries === 'object' ? Object.entries(summaries) : []);
            if (entries.length > 0) hasStoreSummaries = true;

            for (const [cidRaw, info] of entries) {
              const cid = String(cidRaw || '').trim();
              if (!cid || !info || typeof info !== 'object') continue;
              const tm = info?.trajectoryMetadata || {};
              const isSub = Boolean(tm.parentConversationId || tm.subagentSpec || Number(tm.nestingDepth || 0) > 0);
              if (isSub) {
                subagentIds.push(cid);
                continue;
              }
              const rawPid = String(tm.projectId || '').trim();
              const pid = (!rawPid || rawPid === STANDALONE_ID) ? STANDALONE_ID : rawPid;
              const isStandalone = pid === STANDALONE_ID;
              const projRec = isStandalone
                ? ensureProj(STANDALONE_ID, STANDALONE_NAME, true)
                : ensureProj(pid, pid.slice(0, 12), false);

              const secs = Math.max(
                Number(info?.lastModifiedTime?.seconds || 0),
                Number(info?.lastUserInputTime?.seconds || 0),
              );
              if (projRec) {
                projRec.sessionCount += 1;
                if (secs > projRec.latestSec) projRec.latestSec = secs;
              }

              const title = String(info?.summary || '').trim().replace(/\\s+/g, ' ').slice(0, 80);
              if (!title) continue;
              sessionMap.set(cid, {
                conversationId: cid,
                title,
                projectId: pid,
                projectName: projRec ? projRec.name : STANDALONE_NAME,
                isStandalone,
                secs,
              });
            }
          } catch {}
        }

        // 4. Supplement/fallback from DOM links (catches active draft or when Fiber unavailable)
        const subSet = new Set(subagentIds);
        const rows = document.querySelectorAll('a[href*="/c/"]');
        for (const a of rows) {
          const href = String(a.getAttribute('href') || '');
          const m = href.match(/\\/c\\/([a-zA-Z0-9_-]{6,})/);
          if (!m) continue;
          const cid = m[1];
          if (subSet.has(cid)) continue;
          const title = String(a.getAttribute('aria-label') || a.getAttribute('title') || a.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 80);
          const pm = href.match(/[?&]project=([^&]+)/);
          const pid = pm ? decodeURIComponent(pm[1]) : STANDALONE_ID;
          const prev = sessionMap.get(cid);
          if (prev) {
            if (title && !prev.title) prev.title = title;
            continue;
          }
          const projRec = pid === STANDALONE_ID
            ? (hasStoreSummaries || document.body?.innerText?.includes('Conversations') ? ensureProj(STANDALONE_ID, STANDALONE_NAME, true) : null)
            : ensureProj(pid, pid.slice(0, 12), false);
          if (projRec) projRec.sessionCount += 1;
          sessionMap.set(cid, {
            conversationId: cid,
            title: title || cid.slice(0, 8),
            projectId: projRec ? projRec.projectId : pid,
            projectName: projRec ? projRec.name : STANDALONE_NAME,
            isStandalone: pid === STANDALONE_ID,
            secs: 0,
          });
        }

        if (hasStoreSummaries && !projMap.has(STANDALONE_ID)) {
          ensureProj(STANDALONE_ID, STANDALONE_NAME, true);
        }

        const projects = Array.from(projMap.values())
          .filter((p) => p.isStandalone || p.sessionCount > 0 || projContainers.length > 0)
          .sort((a, b) => {
            if (a.isStandalone !== b.isStandalone) return a.isStandalone ? -1 : 1;
            if ((b.latestSec || 0) !== (a.latestSec || 0)) return (b.latestSec || 0) - (a.latestSec || 0);
            return (b.sessionCount || 0) - (a.sessionCount || 0);
          });

        const sessions = Array.from(sessionMap.values())
          .sort((a, b) => (b.secs || 0) - (a.secs || 0));

        return {
          ok: true,
          projects,
          sessions,
          subagentIds,
          currentUrl: window.location.href,
        };
      } catch (err) {
        return { ok: false, reason: String(err?.message || err), projects: [], sessions: [] };
      }
    })()`);
    if (Array.isArray(res?.subagentIds)) {
      for (const sid of res.subagentIds) {
        if (sid) this.knownSubagentIds.add(sid);
      }
    }
    if (res?.sessions) {
      for (const s of res.sessions) {
        if (s.conversationId && s.title) this.knownTitles.set(s.conversationId, s.title);
      }
    }
    return res || { ok: false, reason: 'cdp-eval-failed', projects: [], sessions: [] };
  }

  /**
   * Shared in-page snippet to locate Antigravity's React Fiber cascade context (`sendUserCascadeMessage`, `startCascade`, etc.), Redux store, and projectsProvider.
   */
  static FIBER_BACKEND_SNIPPET = `(() => {
    const roots = [document.getElementById('root'), document.body?.firstElementChild, document.querySelector('[contenteditable="true"], [data-testid="project-header-container"]')].filter(Boolean);
    let ctx = null;
    let store = null;
    let projectsProvider = null;
    let lsClient = null;
    const seen = new Set();
    for (const r of roots) {
      const fk = Object.keys(r).find((k) => k.startsWith('__reactFiber$') || k.startsWith('__reactContainer$'));
      if (!fk) continue;
      let f = r[fk];
      while (f && f.return) f = f.return;
      const q = f ? [f] : [];
      let steps = 0;
      while (q.length > 0 && steps < 4200) {
        const cur = q.shift();
        steps += 1;
        if (!cur || typeof cur !== 'object' || seen.has(cur)) continue;
        seen.add(cur);
        const mp = cur.memoizedProps;
        if (mp && typeof mp === 'object') {
          if (!ctx && typeof mp.sendUserCascadeMessage === 'function') ctx = mp;
          if (!ctx && typeof mp.value?.sendUserCascadeMessage === 'function') ctx = mp.value;
          if (!store && typeof mp.store?.getState === 'function') store = mp.store;
          if (!store && typeof mp.value?.store?.getState === 'function') store = mp.value.store;
          if (!projectsProvider && mp.core?.projectManagementService?.projectsStateProvider) {
            projectsProvider = mp.core.projectManagementService.projectsStateProvider;
          }
          if (!projectsProvider && mp.value?.core?.projectManagementService?.projectsStateProvider) {
            projectsProvider = mp.value.core.projectManagementService.projectsStateProvider;
          }
          if (!lsClient) {
            lsClient = mp.core?.projectManagementService?.lsClient
              || mp.value?.core?.projectManagementService?.lsClient
              || mp.core?.authService?._lsClient
              || mp.value?.core?.authService?._lsClient
              || null;
          }
        }
        if (ctx && store && projectsProvider && lsClient) break;
        if (cur.child) q.push(cur.child);
        if (cur.sibling) q.push(cur.sibling);
      }
      if (ctx && store && projectsProvider && lsClient) break;
    }
    return { ctx, store, projectsProvider, lsClient };
  })()`;

  /**
   * Create a brand-new conversation directly on Antigravity's backend (`startCascade`),
   * guaranteeing zero white-screen reloads and exact standalone (`outside-of-project`) vs project binding.
   */
  async startConversationViaBackend(page, { projectId = '', projectName = '' } = {}) {
    const newCid = crypto.randomUUID();
    const wantId = String(projectId || '').trim();
    const wantName = String(projectName || '').trim();
    const isStandalone = !wantId || wantId === 'outside-of-project';

    const res = await this.evalOnPage(page, `(async () => {
      try {
        const { ctx, store, projectsProvider, lsClient } = ${CdpMonitor.FIBER_BACKEND_SNIPPET};
        if (!ctx || typeof ctx.startCascade !== 'function') {
          return { ok: false, reason: 'backend-context-unavailable' };
        }
        const wantId = ${JSON.stringify(wantId)};
        const wantName = ${JSON.stringify(wantName.toLowerCase())};
        const isStandalone = ${JSON.stringify(isStandalone)};
        const newCid = ${JSON.stringify(newCid)};

        let workspaceUris = [];
        let resolvedPid = isStandalone ? 'outside-of-project' : wantId;
        let resolvedName = isStandalone ? 'Conversations' : (wantName || wantId);

        if (!isStandalone && projectsProvider && typeof projectsProvider.getState === 'function') {
          const list = projectsProvider.getState();
          if (Array.isArray(list)) {
            const match = list.find((item) => {
              const p = item?.project || item;
              const pid = String(p?.id || '');
              const pname = String(p?.name || p?.title || '');
              return (wantId && pid === wantId) || (wantName && pname.toLowerCase().includes(wantName));
            });
            if (match) {
              const p = match?.project || match;
              resolvedPid = String(p?.id || resolvedPid);
              resolvedName = String(p?.name || p?.title || resolvedName);
              const resources = p?.projectResources?.resources || [];
              workspaceUris = resources
                .map((r) => (r?.type?.case === 'folderUri' ? r.type.value : ''))
                .filter(Boolean);
            }
          }
        }

        let modelId = Number(store?.getState?.()?.modelSelection?.default?.model || 0);
        if (!modelId && lsClient && typeof lsClient.getCascadeModelConfigData === 'function') {
          try {
            const cfg = await lsClient.getCascadeModelConfigData({});
            modelId = Number(
              cfg?.defaultOverrideModelConfig?.modelOrAlias?.choice?.value
              || cfg?.defaultOverrideConfig?.modelOrAlias?.choice?.value
              || cfg?.clientModelConfigs?.find((c) => !c?.disabled)?.modelOrAlias?.choice?.value
              || 0
            );
          } catch {}
        }
        await ctx.startCascade({
          cascadeId: newCid,
          source: 1,
          backend: 1, // Force local Antigravity execution (avoid cloud-only /home/antigravity sandbox)
          workspaceUris,
          ...(modelId ? { requestedModel: modelId } : {}),
        });

        return {
          ok: true,
          isDraft: false,
          backendDirect: true,
          projectId: resolvedPid,
          projectName: resolvedName,
          conversationId: newCid,
          title: resolvedPid === 'outside-of-project' ? '自由对话（Conversations）' : (resolvedName + ' · 新对话'),
        };
      } catch (err) {
        return { ok: false, reason: 'backend-start-failed', detail: String(err?.message || err) };
      }
    })()`);

    return res || { ok: false, reason: 'cdp-eval-failed' };
  }

  /**
   * Deliver text + optional inline image media or approval actions directly to ANY background
   * or foreground Antigravity conversation via its backend service — no tab switch or reload required.
   */
  async sendViaBackend(page, { conversationId = '', text = '', mediaItems = [], action = 'reply' } = {}) {
    const targetCid = String(conversationId || '').trim();
    if (!targetCid) return { ok: false, reason: 'missing-conversation-id' };

    return await this.evalOnPage(page, `(async () => {
      try {
        const { ctx, store, lsClient } = ${CdpMonitor.FIBER_BACKEND_SNIPPET};
        if (!ctx || typeof ctx.sendUserCascadeMessage !== 'function') {
          return { ok: false, reason: 'backend-context-unavailable' };
        }
        const cid = ${JSON.stringify(targetCid)};
        const mode = ${JSON.stringify(action)};
        const msg = ${JSON.stringify(String(text || ''))};
        const rawMedia = ${JSON.stringify(mediaItems)};

        if (mode === 'allow' || mode === 'deny') {
          if (typeof ctx.getCascadeTrajectory !== 'function' || typeof ctx.handleCascadeUserInteraction !== 'function') {
            return { ok: false, reason: 'backend-interaction-unavailable' };
          }
          const isAllow = mode === 'allow';
          const resp = await ctx.getCascadeTrajectory({ cascadeId: cid });
          const traj = resp?.trajectory || resp;
          const trajectoryId = String(traj?.trajectoryId || '');
          const steps = Array.isArray(traj?.steps) ? traj.steps : [];
          let foundIdx = -1;
          let reqInt = null;
          for (let i = steps.length - 1; i >= 0; i -= 1) {
            if (steps[i]?.requestedInteraction?.interaction?.case) {
              foundIdx = i;
              reqInt = steps[i].requestedInteraction;
              break;
            }
          }
          if (foundIdx < 0 || !reqInt) {
            return { ok: false, reason: 'approval-button-not-found' };
          }
          const icase = reqInt.interaction.case;
          let value;
          if (icase === 'permission' || icase === 'filePermission') {
            value = { allow: isAllow, scope: 1 };
          } else {
            value = { confirm: isAllow };
          }
          await ctx.handleCascadeUserInteraction(cid, {
            trajectoryId,
            stepIndex: foundIdx,
            interaction: { case: icase, value },
          });
          return { ok: true, method: 'backend-interaction', interactionCase: icase, backgroundDirect: true };
        }

        const media = [];
        for (const item of rawMedia) {
          if (!item?.base64 || !item?.mimeType) continue;
          const bin = atob(item.base64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
          media.push({
            mediaId: item.mediaId || ('qq-' + (media.length + 1)),
            mimeType: item.mimeType,
            payload: { case: 'inlineData', value: bytes },
          });
        }

        let planModel = Number(
          store?.getState?.()?.modelSelection?.byConversation?.[cid]?.model
          || store?.getState?.()?.modelSelection?.default?.model
          || 0
        );
        if (!planModel && lsClient && typeof lsClient.getCascadeModelConfigData === 'function') {
          try {
            const cfg = await lsClient.getCascadeModelConfigData({});
            planModel = Number(
              cfg?.defaultOverrideModelConfig?.modelOrAlias?.choice?.value
              || cfg?.defaultOverrideConfig?.modelOrAlias?.choice?.value
              || cfg?.clientModelConfigs?.find((c) => !c?.disabled)?.modelOrAlias?.choice?.value
              || 0
            );
          } catch {}
        }

        const cascadeConfig = planModel
          ? {
              plannerConfig: {
                planModel,
                supportsLatexRendering: true,
                plannerTypeConfig: {
                  case: 'conversational',
                  value: {
                    plannerMode: 1,
                    agenticMode: true,
                  },
                },
              },
            }
          : undefined;

        const clientMessageId = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
          ? crypto.randomUUID()
          : '';

        await ctx.sendUserCascadeMessage({
          cascadeId: cid,
          items: [{ chunk: { case: 'text', value: msg } }],
          ...(media.length > 0 ? { media } : {}),
          ...(cascadeConfig ? { cascadeConfig } : {}),
          ...(clientMessageId ? { clientMessageId } : {}),
        });
        return {
          ok: true,
          method: 'backend-cascade-message',
          backgroundDirect: true,
          attachedFiles: media.length,
        };
      } catch (err) {
        return { ok: false, reason: 'backend-send-failed', detail: String(err?.message || err) };
      }
    })()`);
  }

  /**
   * Open a new blank conversation in Antigravity:
   * - Prefers Antigravity's backend `startCascade` API (no page reload, immediate conversationId).
   * - Falls back cleanly to UI links/buttons only when React Fiber context isn't exposed.
   */
  async openNewChat({ projectId = '', projectName = '' } = {}) {
    const page = this.getPrimaryPage();
    if (!page) {
      return { ok: false, reason: 'no-active-window' };
    }
    const wantId = String(projectId || '').trim();
    const wantName = String(projectName || '').trim();

    // 1. Backend API first (works without reloading or switching foreground UI)
    const direct = await this.startConversationViaBackend(page, { projectId: wantId, projectName: wantName });
      if (direct?.ok && direct?.backendDirect) {
      if (direct.conversationId && direct.title) {
        this.knownTitles.set(direct.conversationId, direct.title);
      }
      if (direct.conversationId) {
        this.backendSummarySnapshots.set(direct.conversationId, {
          status: 1,
          stepCount: 0,
          waitingCount: 0,
          runningStartMs: 0,
          pendingReply: false,
          lastModSec: 0,
          title: direct.title || '',
        });
      }
      return direct;
    }

    if ((wantId && wantId !== 'outside-of-project') || (wantName && !/^(?:conversations|普通对话)$/i.test(wantName))) {
      const clicked = await this.evalOnPage(page, `(() => {
        try {
          const wantId = ${JSON.stringify(wantId)};
          const wantName = ${JSON.stringify(wantName.toLowerCase())};
          const boxes = Array.from(document.querySelectorAll('[data-testid="project-header-container"]'));
          for (const box of boxes) {
            const link = box.querySelector('a[href*="?project="]');
            if (!link) continue;
            const href = String(link.getAttribute('href') || '');
            const pm = href.match(/[?&]project=([^&]+)/);
            const pid = pm ? decodeURIComponent(pm[1]) : '';
            const pname = String(box.querySelector('[data-testid="project-header"]')?.innerText || '').trim();
            if ((wantId && pid === wantId) || (wantName && pname.toLowerCase().includes(wantName))) {
              link.click();
              return { ok: true, mode: 'project', projectId: pid, projectName: pname };
            }
          }
          return { ok: false, reason: 'project-not-found' };
        } catch (err) {
          return { ok: false, reason: String(err?.message || err) };
        }
      })()`);
      if (!clicked?.ok) {
        return clicked || { ok: false, reason: 'open-new-chat-failed' };
      }
      await new Promise((r) => setTimeout(r, 500));
      const refreshed = await this.evalOnPage(page, PAGE_STATE_EXPR);
      if (refreshed?.ok) page.state = refreshed;
      return {
        ok: true,
        isDraft: true,
        projectId: clicked.projectId || '',
        projectName: clicked.projectName || '',
        conversationId: refreshed?.conversationId || '',
        title: `${clicked.projectName || '项目'} · 新对话`,
      };
    }

    // Global /chat fallback -> must land on Standalone Conversations (`outside-of-project`)
    const step1 = await this.evalOnPage(page, `(() => {
      try {
        const origin = window.location.origin;
        const standaloneLink = document.querySelector('a[href*="project=outside-of-project"]');
        if (standaloneLink && typeof standaloneLink.click === 'function') {
          standaloneLink.click();
          return { ok: true, via: 'standalone-link', origin };
        }
        const btn = document.querySelector('[data-testid="new-conversation-button"], a[href="/"]');
        if (btn && typeof btn.click === 'function') {
          btn.click();
          return { ok: true, via: 'new-conversation-button', origin };
        }
        return { ok: true, via: 'navigate-only', origin };
      } catch (err) {
        return { ok: false, reason: String(err?.message || err) };
      }
    })()`);
    if (!step1?.ok) {
      return step1 || { ok: false, reason: 'open-new-chat-failed' };
    }

    await new Promise((r) => setTimeout(r, 380));
    const ensured = await this.evalOnPage(page, `(() => {
      try {
        const buttons = Array.from(document.querySelectorAll('button, [role="button"]')).filter((b) => {
          const r = b.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        });
        const convBtn = buttons.find((b) => /^(?:Conversations|Standalone|独立对话|非项目对话|其他对话)$/i.test((b.innerText || '').trim()));
        if (convBtn) {
          convBtn.click();
          return { clickedConversations: true, href: window.location.href, origin: window.location.origin };
        }
        return { clickedConversations: false, href: window.location.href, origin: window.location.origin };
      } catch {
        return { clickedConversations: false, href: window.location.href, origin: window.location.origin };
      }
    })()`);

    const curHref = String(ensured?.href || '');
    const needsExplicitUrl = !curHref.includes('project=outside-of-project');
    if (needsExplicitUrl && ensured?.origin && /^https?:\/\//i.test(ensured.origin)) {
      await this.sendPageCmd(page, 'Page.navigate', {
        url: `${ensured.origin}/?project=outside-of-project`,
      }, 3000);
      for (let i = 0; i < 8; i += 1) {
        await new Promise((r) => setTimeout(r, 250));
        const stCheck = await this.evalOnPage(page, PAGE_STATE_EXPR);
        if (stCheck?.ok) {
          page.state = stCheck;
          if (stCheck.hasComposer && !stCheck.conversationId) break;
        }
      }
    } else {
      await new Promise((r) => setTimeout(r, 300));
      const refreshed = await this.evalOnPage(page, PAGE_STATE_EXPR);
      if (refreshed?.ok) page.state = refreshed;
    }

    return {
      ok: true,
      isDraft: true,
      projectId: 'outside-of-project',
      projectName: 'Conversations',
      conversationId: '',
      title: '自由对话（Conversations）',
    };
  }

  /**
   * Bind/verify a conversationId directly via Antigravity's native backend store (`trajectorySummaries`
   * / `getCascadeTrajectory`) without any simulated UI link clicks or full-page reloads.
   * Because messaging and monitoring run natively via backend APIs, background/folded sessions work immediately.
   */
  async switchToSession({ conversationId = '', projectId = '' } = {}) {
    const targetCid = String(conversationId || '').trim();
    if (!targetCid) return { ok: false, reason: 'missing-conversation-id' };

    if (this.knownSubagentIds.has(targetCid) && !this.getSettings()?.notifySubagents) {
      return { ok: false, reason: 'subagent-session' };
    }

    const readyPages = [...this.pages.values()].filter((p) => p.ready);
    if (readyPages.length === 0) return { ok: false, reason: 'no-active-window' };

    const existing = readyPages.find((p) => p.state?.conversationId === targetCid);
    if (existing) {
      return {
        ok: true,
        conversationId: targetCid,
        title: existing.state?.title || this.knownTitles.get(targetCid) || targetCid.slice(0, 8),
      };
    }

    for (const p of readyPages) {
      const checkInfo = await this.evalOnPage(p, `(async () => {
        const cid = ${JSON.stringify(targetCid)};
        try {
          const { ctx, store } = ${CdpMonitor.FIBER_BACKEND_SNIPPET};
          if (!ctx && !store) {
            return { hasBackend: false, existsInBackend: false };
          }
          const summaries = store?.getState?.()?.trajectorySummaries?.summaries;
          const rec = summaries instanceof Map ? summaries.get(cid) : summaries?.[cid];
          if (rec) {
            const tm = rec?.trajectoryMetadata || {};
            const isSub = Boolean(tm.parentConversationId || tm.subagentSpec || Number(tm.nestingDepth || 0) > 0);
            return { hasBackend: true, existsInBackend: true, isSubagent: isSub, title: String(rec.summary || rec.annotations?.title || '').trim() };
          }
          if (ctx && typeof ctx.getCascadeTrajectory === 'function') {
            const tr = await ctx.getCascadeTrajectory({ cascadeId: cid });
            if (tr?.trajectory || tr?.status !== undefined) {
              return { hasBackend: true, existsInBackend: true, isSubagent: false, title: '' };
            }
          }
          return { hasBackend: true, existsInBackend: false };
        } catch {
          return { hasBackend: false, existsInBackend: false };
        }
      })()`);

      if (checkInfo?.existsInBackend) {
        if (checkInfo.isSubagent && !this.getSettings()?.notifySubagents) {
          this.knownSubagentIds.add(targetCid);
          return { ok: false, reason: 'subagent-session' };
        }
        const resolvedTitle = checkInfo.title || this.knownTitles.get(targetCid) || targetCid.slice(0, 8);
        if (checkInfo.title) this.knownTitles.set(targetCid, checkInfo.title);
        return {
          ok: true,
          backgroundReady: true,
          conversationId: targetCid,
          title: resolvedTitle,
        };
      }
    }
    return { ok: false, reason: 'session-not-open' };
  }

  /**
   * Attach local files (images, videos, documents, etc.) to Antigravity's composer file input via CDP DOM.setFileInputFiles.
   */
  async attachFilesToPage(page, files = []) {
    const cleanFiles = (Array.isArray(files) ? files : []).filter((f) => typeof f === 'string' && f.trim() && fs.existsSync(f));
    if (cleanFiles.length === 0) return { ok: false, attachedCount: 0 };

    const doc = await this.sendPageCmd(page, 'DOM.getDocument', { depth: 0 }, 2500);
    const rootNodeId = doc?.root?.nodeId;
    if (!rootNodeId) return { ok: false, attachedCount: 0, reason: 'dom-doc-failed' };

    let queryRes = await this.sendPageCmd(page, 'DOM.querySelector', {
      nodeId: rootNodeId,
      selector: '.surface-composer-card input[type="file"]',
    }, 2000);
    if (!queryRes?.nodeId) {
      queryRes = await this.sendPageCmd(page, 'DOM.querySelector', {
        nodeId: rootNodeId,
        selector: 'input[type="file"]',
      }, 2000);
    }
    if (!queryRes?.nodeId) {
      return { ok: false, attachedCount: 0, reason: 'file-input-not-found' };
    }

    const setRes = await this.sendPageCmd(page, 'DOM.setFileInputFiles', {
      nodeId: queryRes.nodeId,
      files: cleanFiles,
    }, 3500);
    if (!setRes) {
      return { ok: false, attachedCount: 0, reason: 'set-file-input-failed' };
    }
    await new Promise((r) => setTimeout(r, 500));
    return { ok: true, attachedCount: cleanFiles.length };
  }

  /**
   * Deliver a remote QQ reply, media/files, or approval action to the matching Antigravity session.
   * Prefers Antigravity's background backend interface (`sendUserCascadeMessage` / `handleCascadeUserInteraction`)
   * so replies reach any active or background session without needing foreground window switching.
   */
  async deliverReplyToSession({ conversationId = '', text = '', files = [], action = 'reply', allowDraft = false } = {}) {
    const targetCid = String(conversationId || '').trim();
    if (!targetCid && !allowDraft) {
      return { ok: false, reason: 'missing-conversation-id' };
    }

    if (targetCid && this.knownSubagentIds.has(targetCid) && !this.getSettings()?.notifySubagents) {
      return { ok: false, reason: 'subagent-session' };
    }

    const readyPages = [...this.pages.values()].filter((p) => p.ready);
    if (readyPages.length === 0) {
      return { ok: false, reason: 'session-not-open' };
    }

    const cleanFiles = (Array.isArray(files) ? files : []).filter((f) => typeof f === 'string' && f.trim() && fs.existsSync(f));
    const exactPage = targetCid ? readyPages.find((p) => p.state?.conversationId === targetCid) : null;
    const primaryPage = exactPage || this.getPrimaryPage() || readyPages[0];

    // 1. Background approval / deny directly via backend RPC (DOM button fallback only if Fiber absent)
    if (action === 'allow' || action === 'deny') {
      if (targetCid) {
        const backendInt = await this.sendViaBackend(primaryPage, {
          conversationId: targetCid,
          action,
        });
        if (backendInt?.ok) return backendInt;
        if (backendInt?.reason !== 'backend-context-unavailable' && !text) {
          return backendInt;
        }
      }
      if (exactPage) {
        const clicked = await this.evalOnPage(exactPage, `(() => {
          const mode = ${JSON.stringify(action)};
          const allowRe = /^(?:Allow|Approve|Run|Run command|Accept|Confirm|允许|同意|通过|确认|确认执行)$/i;
          const denyRe = /^(?:Deny|Reject|Cancel|Decline|拒绝|取消)$/i;
          const rx = mode === 'allow' ? allowRe : denyRe;
          const buttons = Array.from(document.querySelectorAll('button')).filter((b) => {
            if (b.disabled) return false;
            const r = b.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
          });
          const match = buttons.find((b) => rx.test((b.innerText || b.getAttribute('aria-label') || '').trim()));
          if (match) {
            match.click();
            return { ok: true, method: 'button-click', label: (match.innerText || '').trim() };
          }
          return { ok: false };
        })()`);
        if (clicked?.ok) return clicked;
      }
    }

    // 2. Direct background text/media delivery when target conversationId is known
    if (targetCid) {
      const inlineMedia = [];
      const fallbackFiles = [];
      for (let i = 0; i < cleanFiles.length; i += 1) {
        const fp = cleanFiles[i];
        const ext = path.extname(fp).toLowerCase();
        const mimeMap = {
          '.png': 'image/png',
          '.jpg': 'image/jpeg',
          '.jpeg': 'image/jpeg',
          '.webp': 'image/webp',
          '.gif': 'image/gif',
        };
        const mimeType = mimeMap[ext];
        try {
          const st = fs.statSync(fp);
          if (mimeType && st.size > 0 && st.size <= 10 * 1024 * 1024) {
            inlineMedia.push({
              mediaId: `qq-img-${i + 1}`,
              mimeType,
              base64: fs.readFileSync(fp).toString('base64'),
            });
          } else {
            fallbackFiles.push(fp);
          }
        } catch {
          fallbackFiles.push(fp);
        }
      }

      let backendText = String(text || '').trim();
      if (fallbackFiles.length > 0) {
        const fileLines = fallbackFiles.map((fp) => `- ${fp}`).join('\n');
        backendText = backendText
          ? `${backendText}\n\n（附件已保存到本地，请直接查看：\n${fileLines}）`
          : `请查看我从 QQ 发来的文件：\n${fileLines}`;
      } else if (inlineMedia.length > 0 && !backendText) {
        backendText = '请查看我发来的图片。';
      }

      if (backendText || inlineMedia.length > 0) {
        const backendRes = await this.sendViaBackend(primaryPage, {
          conversationId: targetCid,
          text: backendText,
          mediaItems: inlineMedia,
          action: 'reply',
        });
        if (backendRes?.ok) {
          this.handleConversationActivity(targetCid, { kind: 'user_input' });
          const prevSnap = this.backendSummarySnapshots.get(targetCid) || {
            status: 1,
            stepCount: 0,
            waitingCount: 0,
            runningStartMs: 0,
            lastModSec: 0,
            title: '',
          };
          prevSnap.pendingReply = true;
          prevSnap.runningStartMs = this.now();
          this.backendSummarySnapshots.set(targetCid, prevSnap);
          return {
            ...backendRes,
            attachedFiles: cleanFiles.length,
          };
        }
        // Only fall back to UI composer if Fiber backend context isn't exposed (e.g. unit tests)
        if (backendRes?.reason && backendRes.reason !== 'backend-context-unavailable') {
          return backendRes;
        }
      }
    }

    // 3. Legacy DOM composer fallback (draft mode or mock DOM pages without React Fiber)
    let targetPage = exactPage;
    if (!targetPage && targetCid) {
      const sw = await this.switchToSession({ conversationId: targetCid });
      if (sw?.ok) {
        targetPage = readyPages.find((p) => p.state?.conversationId === targetCid) || this.getPrimaryPage();
      }
    }
    if (!targetPage && allowDraft) {
      targetPage = readyPages.find((p) => p.state?.focused && p.state?.hasComposer)
        || readyPages.find((p) => p.state?.hasComposer)
        || this.getPrimaryPage();
    }
    if (!targetPage) {
      return { ok: false, reason: 'session-not-open' };
    }

    let attachedRes = { ok: false, attachedCount: 0 };
    if (cleanFiles.length > 0) {
      attachedRes = await this.attachFilesToPage(targetPage, cleanFiles);
    }

    let finalText = String(text || '').trim();
    if (cleanFiles.length > 0 && !attachedRes.ok) {
      const fileLines = cleanFiles.map((fp) => `- ${fp}`).join('\n');
      finalText = finalText
        ? `${finalText}\n\n（附件已保存到本地，请直接查看：\n${fileLines}）`
        : `请查看我从 QQ 发来的文件：\n${fileLines}`;
    } else if (cleanFiles.length > 0 && !finalText) {
      finalText = '请查看我发来的附件。';
    }

    if (!finalText && attachedRes.attachedCount === 0) {
      return { ok: false, reason: 'empty-text' };
    }

    const injected = await this.evalOnPage(targetPage, `(() => {
      try {
        const msg = ${JSON.stringify(finalText)};
        const composer = document.querySelector('[contenteditable="true"]') || document.querySelector('textarea');
        if (!composer) return { ok: false, reason: 'composer-not-found' };

        composer.focus();
        if (composer.tagName === 'TEXTAREA') {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
          if (setter) setter.call(composer, msg);
          else composer.value = msg;
          composer.dispatchEvent(new Event('input', { bubbles: true }));
        } else {
          const sel = window.getSelection();
          const range = document.createRange();
          range.selectNodeContents(composer);
          sel?.removeAllRanges();
          sel?.addRange(range);
          const okExec = typeof document.execCommand === 'function' && document.execCommand('insertText', false, msg);
          if (!okExec) {
            composer.textContent = msg;
            composer.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: msg }));
          }
        }

        const sendBtn = Array.from(document.querySelectorAll('button')).find((b) => {
          if (b.disabled) return false;
          const r = b.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) return false;
          const tid = b.getAttribute('data-testid') || '';
          const lbl = (b.getAttribute('aria-label') || b.getAttribute('title') || b.innerText || '').trim();
          return /^(?:Send|Submit|发送|提交)(?:\s|$|:|：)/i.test(lbl)
            || tid === 'send-button'
            || tid === 'input-send-button';
        });
        if (sendBtn) {
          sendBtn.click();
          return { ok: true, method: 'composer-send-button' };
        }

        composer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
        return { ok: true, method: 'composer-enter' };
      } catch (err) {
        return { ok: false, reason: String(err && err.message || err) };
      }
    })()`);

    if (!injected?.ok) {
      return injected || { ok: false, reason: 'cdp-eval-failed' };
    }

    const finalOut = {
      ...injected,
      attachedFiles: attachedRes.attachedCount || 0,
    };

    if (allowDraft && !targetCid) {
      for (let i = 0; i < 6; i += 1) {
        await new Promise((r) => setTimeout(r, 350));
        const refreshed = await this.evalOnPage(targetPage, PAGE_STATE_EXPR);
        if (refreshed?.ok) targetPage.state = refreshed;
        if (refreshed?.conversationId) {
          return {
            ...finalOut,
            conversationId: refreshed.conversationId,
            title: refreshed.title || '',
          };
        }
      }
    }
    return finalOut;
  }
}
