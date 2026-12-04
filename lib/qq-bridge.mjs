/**
 * @file Official QQ Bot API v2 connector (@tencent-connect/qqbot-nodejs) +
 * Single-Bot Multi-Session Routing Engine (`SessionRouter`).
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { QQBot } from '@tencent-connect/qqbot-nodejs';
import { formatNotificationContent } from './webhooks.mjs';

const MAX_MSG_MAP_SIZE = 500;
const MAX_SESSIONS_PERSIST = 60;
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const MAX_INBOUND_ATTACHMENTS = 6;
const DEFAULT_PASSIVE_WINDOW_MS = 4 * 60 * 1000;

const MIME_EXT_MAP = Object.freeze({
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/bmp': '.bmp',
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/webm': '.webm',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/wav': '.wav',
  'audio/ogg': '.ogg',
  'audio/amr': '.amr',
  'application/pdf': '.pdf',
  'application/zip': '.zip',
  'text/plain': '.txt',
});

function extractInboundAttachments(msg = {}) {
  const list = Array.isArray(msg.attachments)
    ? msg.attachments
    : Array.isArray(msg.raw?.attachments)
      ? msg.raw.attachments
      : [];
  return list.filter((a) => a && typeof a === 'object' && (a.url || a.voice_wav_url));
}

function guessExtFromAttachment(att = {}) {
  const fn = String(att.filename || '').trim();
  const extMatch = /\.([a-z0-9]{1,10})$/i.exec(fn);
  if (extMatch) return `.${extMatch[1].toLowerCase()}`;
  const ct = String(att.content_type || '').toLowerCase().split(';')[0].trim();
  if (MIME_EXT_MAP[ct]) return MIME_EXT_MAP[ct];
  if (ct.startsWith('image/')) return '.png';
  if (ct.startsWith('video/')) return '.mp4';
  if (ct.startsWith('audio/')) return '.wav';
  return '.bin';
}

function sanitizeInboxFilename(rawName = '', ext = '.bin') {
  const base = path.basename(String(rawName || 'file')).replace(/\.[^.]+$/, '');
  const safe = base.replace(/[^a-zA-Z0-9_\u4e00-\u9fff.-]+/g, '_').replace(/^[._-]+|[._-]+$/g, '').slice(0, 48);
  return `${safe || 'qq-file'}${ext}`;
}

function extractOpenId(ownerEntry) {
  if (typeof ownerEntry === 'string') return ownerEntry.trim();
  if (ownerEntry && typeof ownerEntry === 'object') {
    return String(ownerEntry.openid || ownerEntry.id || '').trim();
  }
  return '';
}

function stripMentionAndTrim(rawText) {
  return String(rawText || '')
    .replace(/<@!?\w+>/g, ' ')
    .replace(/^\s+|\s+$/g, '');
}

/**
 * Pure multi-session routing & pairing state machine for a single QQ Bot.
 * Exported independently so unit tests can exercise routing, quote replies,
 * `/use #A1`, `/pair <code>`, `/allow`, `/deny` without network calls.
 */
export class SessionRouter {
  constructor({ now = () => Date.now(), stateFile = '' } = {}) {
    this.now = now;
    this.stateFile = String(stateFile || '').trim();
    this.nextSeq = 1;
    /** @type {Map<string, { conversationId: string, tag: string, title: string, kind: string, lastNotifiedAt: number }>} */
    this.sessions = new Map();
    /** @type {Map<string, string>} tag ("#A1") -> conversationId */
    this.tagToSession = new Map();
    /** @type {Map<string, string>} QQ msgId / ref_idx -> conversationId */
    this.msgIdToSessionMap = new Map();
    this.lastNotifiedSessionId = '';
    this.lockedSessionId = '';
    this.chatMode = {
      active: false,
      conversationId: '',
      isDraft: false,
      projectId: '',
      projectName: '',
      title: '',
    };
    this.loadPersistedState();
  }

  loadPersistedState() {
    if (!this.stateFile) return;
    try {
      if (!fs.existsSync(this.stateFile)) return;
      const raw = JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
      if (!raw || typeof raw !== 'object') return;
      if (Number.isFinite(Number(raw.nextSeq)) && Number(raw.nextSeq) >= 1) {
        this.nextSeq = Number(raw.nextSeq);
      }
      if (Array.isArray(raw.sessions)) {
        for (const s of raw.sessions.slice(0, MAX_SESSIONS_PERSIST)) {
          if (!s?.conversationId || !s?.tag) continue;
          this.sessions.set(s.conversationId, {
            conversationId: String(s.conversationId),
            tag: String(s.tag),
            title: String(s.title || s.conversationId.slice(0, 8)),
            kind: String(s.kind || 'task_done'),
            lastNotifiedAt: Number(s.lastNotifiedAt || 0),
          });
          this.tagToSession.set(String(s.tag).toUpperCase(), String(s.conversationId));
        }
      }
      if (Array.isArray(raw.msgIdEntries)) {
        for (const pair of raw.msgIdEntries.slice(-MAX_MSG_MAP_SIZE)) {
          if (Array.isArray(pair) && pair[0] && pair[1]) {
            this.msgIdToSessionMap.set(String(pair[0]), String(pair[1]));
          }
        }
      }
      if (typeof raw.lastNotifiedSessionId === 'string') {
        this.lastNotifiedSessionId = raw.lastNotifiedSessionId;
      }
      if (typeof raw.lockedSessionId === 'string') {
        this.lockedSessionId = raw.lockedSessionId;
      }
      if (raw.chatMode && typeof raw.chatMode === 'object' && raw.chatMode.active) {
        this.chatMode = {
          active: true,
          conversationId: String(raw.chatMode.conversationId || ''),
          isDraft: Boolean(raw.chatMode.isDraft && !raw.chatMode.conversationId),
          projectId: String(raw.chatMode.projectId || ''),
          projectName: String(raw.chatMode.projectName || ''),
          title: String(raw.chatMode.title || '新对话'),
        };
      }
    } catch {}
  }

  savePersistedState() {
    if (!this.stateFile) return;
    try {
      const sortedSessions = [...this.sessions.values()]
        .sort((a, b) => b.lastNotifiedAt - a.lastNotifiedAt)
        .slice(0, MAX_SESSIONS_PERSIST);
      const payload = {
        nextSeq: this.nextSeq,
        lastNotifiedSessionId: this.lastNotifiedSessionId,
        lockedSessionId: this.lockedSessionId,
        chatMode: this.chatMode,
        sessions: sortedSessions,
        msgIdEntries: [...this.msgIdToSessionMap.entries()].slice(-MAX_MSG_MAP_SIZE),
      };
      const tmp = `${this.stateFile}.tmp.${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
      fs.renameSync(tmp, this.stateFile);
    } catch {}
  }

  enterChatMode({ conversationId = '', isDraft = false, projectId = '', projectName = '', title = '' } = {}) {
    this.chatMode = {
      active: true,
      conversationId: String(conversationId || ''),
      isDraft: Boolean(isDraft && !conversationId),
      projectId: String(projectId || ''),
      projectName: String(projectName || ''),
      title: String(title || (projectName ? `${projectName} · 新对话` : '全新聊天对话')),
    };
    if (this.chatMode.conversationId) {
      this.lockedSessionId = this.chatMode.conversationId;
    }
    this.savePersistedState();
    return this.chatMode;
  }

  exitChatMode() {
    const wasActive = Boolean(this.chatMode?.active);
    this.chatMode = {
      active: false,
      conversationId: '',
      isDraft: false,
      projectId: '',
      projectName: '',
      title: '',
    };
    this.savePersistedState();
    return wasActive;
  }

  /**
   * Register or refresh a session when sending a notification, assigning `#A1`, `#A2`, ...
   * Optionally maps one or more QQ message IDs (`qqMsgId`, `refIdx`) to this conversationId.
   */
  registerNotifiedSession({ conversationId, title = '', kind = 'task_done', qqMsgId = '', refIdx = '' } = {}) {
    const cid = String(conversationId || '').trim();
    if (!cid) return null;

    let entry = this.sessions.get(cid);
    if (!entry) {
      const tag = `#A${this.nextSeq}`;
      this.nextSeq += 1;
      entry = {
        conversationId: cid,
        tag,
        title: String(title || cid.slice(0, 8)).trim(),
        kind: String(kind || 'task_done'),
        lastNotifiedAt: this.now(),
      };
      this.sessions.set(cid, entry);
      this.tagToSession.set(tag.toUpperCase(), cid);
    } else {
      if (title) entry.title = String(title).trim();
      if (kind) entry.kind = String(kind);
      entry.lastNotifiedAt = this.now();
    }

    this.lastNotifiedSessionId = cid;
    this.recordOutboundMessage({ conversationId: cid, qqMsgId, refIdx });
    this.savePersistedState();
    return entry;
  }

  /**
   * Associate an outbound QQ message ID / ref_idx with a conversationId for quote-reply lookup.
   */
  recordOutboundMessage({ conversationId, qqMsgId = '', refIdx = '' } = {}) {
    const cid = String(conversationId || '').trim();
    if (!cid) return;
    const keys = [qqMsgId, refIdx].map((k) => String(k || '').trim()).filter(Boolean);
    for (const key of keys) {
      if (this.msgIdToSessionMap.has(key)) {
        this.msgIdToSessionMap.delete(key);
      }
      this.msgIdToSessionMap.set(key, cid);
      while (this.msgIdToSessionMap.size > MAX_MSG_MAP_SIZE) {
        const oldest = this.msgIdToSessionMap.keys().next().value;
        this.msgIdToSessionMap.delete(oldest);
      }
    }
    if (keys.length > 0) this.savePersistedState();
  }

  getSessionById(conversationId) {
    return this.sessions.get(String(conversationId || '').trim()) || null;
  }

  getSessionByTag(rawTag) {
    const cleaned = String(rawTag || '').trim().toUpperCase();
    if (!cleaned) return null;
    const normalized = cleaned.startsWith('#') ? cleaned : `#${cleaned}`;
    const cid = this.tagToSession.get(normalized);
    return cid ? this.sessions.get(cid) || null : null;
  }

  listSessions() {
    return [...this.sessions.values()]
      .sort((a, b) => b.lastNotifiedAt - a.lastNotifiedAt)
      .map((s) => ({
        ...s,
        isLastNotified: s.conversationId === this.lastNotifiedSessionId,
        isLocked: s.conversationId === this.lockedSessionId,
      }));
  }

  /**
   * Extract quoted message IDs from various QQ SDK / mock inbound shapes.
   * Only matches explicit quote reference fields — never current-message IDs like `msg_idx=...`.
   */
  extractQuotedIds(msg = {}) {
    const candidates = [];
    const push = (v) => {
      const s = String(v || '').trim();
      if (s && !candidates.includes(s)) candidates.push(s);
    };
    push(msg.raw?.message_reference?.message_id);
    push(msg.replyToId);
    push(msg.refMsgIdx);
    push(msg.raw?.ext_info?.ref_msg_idx);
    push(msg.raw?.ext_info?.ref_idx);
    if (Number(msg.msgType ?? msg.raw?.message_type) === 103) {
      const elements = Array.isArray(msg.msgElements) ? msg.msgElements : msg.raw?.msg_elements;
      if (Array.isArray(elements)) {
        for (const el of elements) {
          if (el?.msg_idx) push(el.msg_idx);
        }
      }
    }
    const extLists = [msg.ext, msg.messageScene?.ext, msg.raw?.message_scene?.ext];
    for (const list of extLists) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (typeof item !== 'string') continue;
        const m = /(?:^|[^a-z0-9_])(?:ref_msg_idx|ref_idx|message_id)[=:]\s*([^\s,;]+)/i.exec(item);
        if (m) push(m[1]);
      }
    }
    return candidates;
  }

  /**
   * Validate pairing code or sender ACL.
   */
  checkAccess(msg = {}, qqConfig = {}) {
    const scope = msg.kind === 'group' ? 'group' : 'c2c';
    const senderId = String(
      msg.author?.id ||
      msg.senderId ||
      msg.raw?.author?.user_openid ||
      msg.raw?.author?.member_openid ||
      '',
    ).trim();
    const groupOpenid = String(msg.groupOpenid || msg.raw?.group_openid || '').trim();
    const content = stripMentionAndTrim(msg.content);

    // Handle /pair 123456 command before rejecting unpaired users
    const pairMatch = /^\/pair(?:\s+(\d{6}))?$/i.exec(content);
    if (pairMatch) {
      const inputCode = pairMatch[1] || '';
      const pending = qqConfig.pendingPairing;
      if (!pending || !pending.code || !inputCode) {
        return {
          allowed: false,
          action: 'pair-failed',
          senderId,
          scope,
          replyText: '现在还没有有效的 6 位配对码呢～\n请先去电脑端「AGY Notify 插件设置」里点一下「一键生成 6 位配对码」，再发给我就可以啦。',
        };
      }
      if (this.now() > Number(pending.expiresAt || 0)) {
        return {
          allowed: false,
          action: 'pair-expired',
          senderId,
          scope,
          replyText: '这个 6 位配对码已经超过 10 分钟失效啦，麻烦回到电脑端设置页点一下重新生成再来绑定～',
        };
      }
      if (inputCode !== String(pending.code)) {
        return {
          allowed: false,
          action: 'pair-mismatch',
          senderId,
          scope,
          replyText: '配对码数字好像不太对哦，麻烦核对一下设置页显示的那 6 位数字再发一次～',
        };
      }
      return {
        allowed: true,
        action: 'paired',
        senderId,
        groupOpenid,
        scope,
        replyText: '配对成功啦！现在我已经连上你的 Antigravity 了 ✨\n以后任务做完、等确认或者遇到报错，我都会第一时间来 QQ 喊你；想直接找我聊天，发个 /help 就能看到全部玩法。',
      };
    }

    if (scope === 'group') {
      const groupAllow = Array.isArray(qqConfig.groupAllow) ? qqConfig.groupAllow : [];
      if (!qqConfig.allowGroupAt && !groupAllow.includes(groupOpenid)) {
        return {
          allowed: false,
          action: 'group-disabled',
          senderId,
          scope,
          replyText: '',
        };
      }
      if (groupAllow.length > 0 && !groupAllow.includes(groupOpenid) && qqConfig.requirePairing) {
        const paired = (qqConfig.pairedOwners || []).some((o) => extractOpenId(o) === senderId);
        if (!paired) {
          return {
            allowed: false,
            action: 'unpaired',
            senderId,
            scope,
            replyText: '我还没有和主人绑定呢～ 请主人先私聊或群里发 `/pair 6位配对码` 绑定一下再让我干活哦。',
          };
        }
      }
    }

    const c2cAllow = Array.isArray(qqConfig.c2cAllow) ? qqConfig.c2cAllow : [];
    const pairedOwners = Array.isArray(qqConfig.pairedOwners) ? qqConfig.pairedOwners : [];
    const isPaired = Boolean(senderId) && pairedOwners.some((o) => extractOpenId(o) === senderId);
    const isC2cAllowed = Boolean(senderId) && c2cAllow.includes(senderId);

    if (qqConfig.requirePairing !== false && !isPaired && !isC2cAllowed) {
      return {
        allowed: false,
        action: 'unpaired',
        senderId,
        scope,
        replyText: '嗨，我们还没有完成配对呢～\n为了保护你电脑上的资料安全，请先去 Antigravity 的「AGY Notify 插件设置」点一下「一键生成 6 位配对码」，然后把 `/pair 配对码` 发给我就能绑定啦。',
      };
    }

    return { allowed: true, action: 'ok', senderId, groupOpenid, scope, content };
  }

  /**
   * Resolve target Antigravity conversationId & command/action for an inbound QQ message.
   * Priority:
   *  1. Pairing & ACL check
   *  2. Slash commands (/help, /sessions, /use #A1, /status)
   *  3. Reply target resolution:
   *     (a) Quoted QQ message ID -> msgIdToSessionMap
   *     (b) Explicit `#A1` prefix -> tagToSession
   *     (c) Locked session (`/use #A1`) or default `lastNotifiedSessionId`
   */
  resolveInboundRoute(msg = {}, qqConfig = {}) {
    const access = this.checkAccess(msg, qqConfig);
    if (!access.allowed || access.action === 'paired') {
      return {
        type: access.action === 'paired' ? 'paired' : 'rejected',
        ...access,
      };
    }

    const { action: _accessAction, ...accessMeta } = access;
    const content = accessMeta.content;
    const attachments = extractInboundAttachments(msg);
    if (!content && attachments.length === 0) {
      return { ...accessMeta, type: 'empty' };
    }

    // Slash commands & zero-# quick shortcuts
    if (/^\/help\b/i.test(content) || /^(?:帮助|菜单|指令)$/i.test(content)) {
      return { ...accessMeta, type: 'command', command: 'help' };
    }
    if (/^\/(?:projects|p)\b/i.test(content)) {
      return { ...accessMeta, type: 'command', command: 'projects' };
    }
    const sessMatch = /^\/(?:sessions|s)(?:\s+(.+))?$/i.exec(content);
    if (sessMatch) {
      return { ...accessMeta, type: 'command', command: 'sessions', query: String(sessMatch[1] || '').trim() };
    }
    if (/^\/status\b/i.test(content)) {
      return { ...accessMeta, type: 'command', command: 'status' };
    }
    if (/^\/(?:exit|quit|bye|stopchat)\b/i.test(content) || /^退出(?:聊天|对话)$/i.test(content)) {
      return { ...accessMeta, type: 'command', command: 'exit' };
    }
    const chatMatch = /^\/(?:chat|new|c)(?:\s+(.+))?$/i.exec(content);
    if (chatMatch) {
      return { ...accessMeta, type: 'command', command: 'chat', query: String(chatMatch[1] || '').trim() };
    }
    const useMatch = /^\/(?:use|open|u)(?:\s+(.+))?$/i.exec(content);
    if (useMatch) {
      const arg = String(useMatch[1] || '').trim();
      if (!arg || /^(?:auto|clear|off)$/i.test(arg)) {
        this.lockedSessionId = '';
        this.exitChatMode();
        return { ...accessMeta, type: 'command', command: 'use', cleared: true, conversationId: '', tag: '' };
      }
      if (/^#?A\d+$/i.test(arg)) {
        const target = this.getSessionByTag(arg);
        if (!target) {
          return {
            ...accessMeta,
            type: 'command',
            command: 'use',
            ok: false,
            requestedTag: arg.startsWith('#') ? arg.toUpperCase() : `#${arg.toUpperCase()}`,
          };
        }
        this.lockedSessionId = target.conversationId;
        return {
          ...accessMeta,
          type: 'command',
          command: 'use',
          ok: true,
          conversationId: target.conversationId,
          tag: target.tag,
          title: target.title,
        };
      }
      return {
        ...accessMeta,
        type: 'command',
        command: 'use-dynamic',
        query: arg,
      };
    }

    // Bare shortcuts without "/" or "#": e.g. "p2", "s2", "选 2", "切 2"
    const bareProjMatch = /^#?p(\d{1,2})$/i.exec(content);
    if (bareProjMatch) {
      return { ...accessMeta, type: 'command', command: 'sessions', query: `#P${bareProjMatch[1]}` };
    }
    const bareSessMatch = /^#?s(\d{1,2})$/i.exec(content);
    if (bareSessMatch) {
      return { ...accessMeta, type: 'command', command: 'use-dynamic', query: `#S${bareSessMatch[1]}` };
    }
    const zhPickMatch = /^(?:选|选择|切|切换|打开|进入|第)\s*#?(?:([ps]))?(\d{1,2})条?$/i.exec(content);
    if (zhPickMatch) {
      const kind = String(zhPickMatch[1] || '').toLowerCase();
      if (kind === 'p') {
        return { ...accessMeta, type: 'command', command: 'sessions', query: `#P${zhPickMatch[2]}` };
      }
      return { ...accessMeta, type: 'command', command: 'use-dynamic', query: `#S${zhPickMatch[2]}` };
    }

    // Parse optional explicit `#A1` prefix on normal messages or `/allow #A1` / `/deny #A1`
    let bodyText = content;
    let explicitTagSession = null;

    const leadingTagMatch = /^#(A\d+)\b[\s:：-]*(.*)$/is.exec(bodyText);
    if (leadingTagMatch) {
      explicitTagSession = this.getSessionByTag(leadingTagMatch[1]);
      if (!explicitTagSession) {
        return {
          ...accessMeta,
          type: 'unknown-tag',
          requestedTag: `#${leadingTagMatch[1].toUpperCase()}`,
        };
      }
      bodyText = String(leadingTagMatch[2] || '').trim();
    }

    // Check `/allow` or `/deny` with optional trailing `#A1`
    let forcedAction = '';
    const cmdActionMatch = /^\/(allow|deny)(?:\s+#?(A\d+))?\s*$/i.exec(bodyText);
    if (cmdActionMatch) {
      forcedAction = cmdActionMatch[1].toLowerCase();
      if (cmdActionMatch[2] && !explicitTagSession) {
        explicitTagSession = this.getSessionByTag(cmdActionMatch[2]);
        if (!explicitTagSession) {
          return {
            ...accessMeta,
            type: 'unknown-tag',
            requestedTag: `#${cmdActionMatch[2].toUpperCase()}`,
          };
        }
      }
    }

    // Resolve conversationId with exact priority: Quote -> Explicit #tag -> Active Chat Mode -> Locked -> Last Notified
    let targetConversationId = '';
    let routeReason = '';
    let allowDraft = false;

    const quotedIds = this.extractQuotedIds(msg);
    for (const qid of quotedIds) {
      const mapped = this.msgIdToSessionMap.get(qid);
      if (mapped) {
        targetConversationId = mapped;
        routeReason = 'quote';
        break;
      }
    }

    if (!targetConversationId && explicitTagSession) {
      targetConversationId = explicitTagSession.conversationId;
      routeReason = 'tag';
    }

    if (!targetConversationId && this.chatMode?.active) {
      if (this.chatMode.conversationId) {
        targetConversationId = this.chatMode.conversationId;
        routeReason = 'chat-mode';
      } else if (this.chatMode.isDraft) {
        routeReason = 'chat-draft';
        allowDraft = true;
      }
    }

    if (!targetConversationId && !allowDraft && this.lockedSessionId) {
      targetConversationId = this.lockedSessionId;
      routeReason = 'locked';
    }

    if (!targetConversationId && !allowDraft && this.lastNotifiedSessionId) {
      targetConversationId = this.lastNotifiedSessionId;
      routeReason = 'last-notified';
    }

    if (!targetConversationId && !allowDraft) {
      return {
        ...accessMeta,
        type: 'no-session',
      };
    }

    const sessionInfo = targetConversationId ? this.getSessionById(targetConversationId) : null;
    const chatTitle = this.chatMode?.title || '';
    const confirmWords = (qqConfig.autoReplyConfirmWords || []).map((w) => String(w).trim().toLowerCase()).filter(Boolean);
    const denyWords = (qqConfig.autoDenyConfirmWords || []).map((w) => String(w).trim().toLowerCase()).filter(Boolean);
    const lowerBody = bodyText.toLowerCase();

    if (forcedAction === 'allow' || (!forcedAction && confirmWords.includes(lowerBody))) {
      return {
        ...accessMeta,
        type: 'action',
        action: 'allow',
        conversationId: targetConversationId,
        allowDraft,
        tag: sessionInfo?.tag || '',
        title: sessionInfo?.title || chatTitle,
        routeReason,
        text: bodyText,
      };
    }

    if (forcedAction === 'deny' || (!forcedAction && denyWords.includes(lowerBody))) {
      return {
        ...accessMeta,
        type: 'action',
        action: 'deny',
        conversationId: targetConversationId,
        allowDraft,
        tag: sessionInfo?.tag || '',
        title: sessionInfo?.title || chatTitle,
        routeReason,
        text: bodyText,
      };
    }

    return {
      ...accessMeta,
      type: 'reply',
      action: 'reply',
      conversationId: targetConversationId,
      allowDraft,
      attachments,
      tag: sessionInfo?.tag || '',
      title: sessionInfo?.title || chatTitle,
      routeReason,
      text: bodyText,
    };
  }
}

/**
 * Runtime QQ Bot connector wrapping `@tencent-connect/qqbot-nodejs`.
 */
export class QQBridge {
  constructor({
    router = new SessionRouter(),
    getSettings = () => ({}),
    onSaveSettings = async () => {},
    onDeliverReply = async () => ({ ok: false }),
    onListProjectsAndSessions = async () => ({ ok: false, projects: [], sessions: [] }),
    onOpenNewChat = async () => ({ ok: false }),
    onSwitchToSession = async () => ({ ok: false }),
    getRuntimeStatus = () => ({}),
    inboxDir = path.join(os.tmpdir(), 'agy-notify-qq-inbox'),
    fetchImpl = globalThis.fetch,
    log = console.log,
    BotClass = QQBot,
  } = {}) {
    this.router = router;
    this.getSettings = getSettings;
    this.onSaveSettings = onSaveSettings;
    this.onDeliverReply = onDeliverReply;
    this.onListProjectsAndSessions = onListProjectsAndSessions;
    this.onOpenNewChat = onOpenNewChat;
    this.onSwitchToSession = onSwitchToSession;
    this.getRuntimeStatus = getRuntimeStatus;
    this.inboxDir = inboxDir;
    this.fetchImpl = fetchImpl;
    this.log = log;
    this.BotClass = BotClass;

    this.bot = null;
    this.runningCredsKey = '';
    this.starting = false;
    this.lastError = '';
    this.lastPushResult = null;
    this.keyboardUnsupported = false;
    /** @type {Array<{ index: number, tag: string, name: string, projectId: string, isStandalone?: boolean, sessionCount?: number, latestSec?: number }>} */
    this.cachedProjects = [];
    /** @type {Array<{ conversationId: string, title: string, projectId?: string, projectName?: string, isStandalone?: boolean, secs?: number }>} */
    this.allLiveSessions = [];
    /** @type {Array<{ index: number, tag: string, conversationId: string, title: string, projectId?: string, projectName?: string, isStandalone?: boolean }>} */
    this.cachedLiveSessions = [];
    /** @type {{ index: number, tag: string, name: string, projectId: string, isStandalone?: boolean } | null} */
    this.activeProjectFilter = null;
    /** @type {{ mode: 'projects' | 'sessions', project?: object | null, at: number } | null} */
    this.pendingPicker = null;
    /** @type {Map<string, { scope: 'c2c'|'group', targetId: string, msgId: string, receivedAt: number, replyCount: number }>} */
    this.recentReplyAnchors = new Map();
  }

  getConnectionState() {
    if (!this.bot) return 'idle';
    return this.bot.connectionState || 'idle';
  }

  getStatusSnapshot() {
    const settings = this.getSettings();
    const qq = settings?.qq || {};
    return {
      enabled: Boolean(qq.enabled),
      appIdConfigured: Boolean(qq.appId && qq.appSecret),
      connectionState: this.getConnectionState(),
      lastError: this.lastError,
      lastPushResult: this.lastPushResult,
      pairedOwners: Array.isArray(qq.pairedOwners) ? qq.pairedOwners : [],
      pendingPairing: qq.pendingPairing || null,
      sessions: this.router.listSessions(),
      chatMode: this.router.chatMode,
      lockedSessionId: this.router.lockedSessionId,
      lastNotifiedSessionId: this.router.lastNotifiedSessionId,
    };
  }

  async syncWithSettings(settings) {
    const qq = settings?.qq || {};
    const shouldRun = Boolean(settings?.enabled !== false && qq.enabled && qq.appId && qq.appSecret);
    if (!shouldRun) {
      await this.stop();
      return;
    }

    const credsKey = `${qq.appId}:${qq.appSecret}`;
    if (this.bot && this.runningCredsKey === credsKey) {
      return;
    }

    await this.stop();
    await this.start(qq.appId, qq.appSecret);
  }

  async start(appId, appSecret) {
    if (this.starting) return;
    this.starting = true;
    this.lastError = '';
    try {
      const bot = new this.BotClass({
        appId,
        appSecret,
        tokenPrefetch: 'async',
        logger: {
          info: (m) => this.log(`[agy-notify][qq] ${m}`),
          warn: (m) => this.log(`[agy-notify][qq][warn] ${m}`),
          error: (m) => {
            this.lastError = String(m);
            this.log(`[agy-notify][qq][err] ${m}`);
          },
          debug: () => {},
        },
      });

      bot.on('ready', () => {
        this.lastError = '';
        this.log('[agy-notify][qq] Gateway connected.');
      });

      bot.on('error', (err) => {
        this.lastError = err instanceof Error ? err.message : String(err);
      });

      bot.on('message', async (_ctx, msg) => {
        try {
          await this.handleInbound(msg);
        } catch (err) {
          this.log(`[agy-notify][qq] Inbound error: ${err instanceof Error ? err.message : String(err)}`);
        }
      });

      bot.on('interaction', async (ctx, event) => {
        try {
          const interactionId = ctx?.eventId || event?.id || '';
          if (interactionId && typeof bot.acknowledgeInteraction === 'function') {
            await bot.acknowledgeInteraction(interactionId, 0).catch(() => {});
          }
          const btnCmd = String(
            event?.data?.resolved?.button_data
            || event?.data?.button_data
            || '',
          ).trim();
          const senderId = String(event?.chat_member_openid || event?.user_openid || event?.author?.id || '').trim();
          const groupOpenid = String(event?.group_openid || '').trim();
          if (btnCmd && senderId) {
            await this.handleInbound({
              kind: groupOpenid ? 'group' : 'c2c',
              senderId,
              groupOpenid,
              content: btnCmd,
              replyTarget: {
                scope: groupOpenid ? 'group' : 'c2c',
                targetId: groupOpenid || senderId,
                ...(event?.id ? { eventId: event.id } : {}),
              },
            });
          }
        } catch (err) {
          this.log(`[agy-notify][qq] Interaction error: ${err instanceof Error ? err.message : String(err)}`);
        }
      });

      this.bot = bot;
      this.runningCredsKey = `${appId}:${appSecret}`;
      bot.start().catch((err) => {
        this.lastError = err instanceof Error ? err.message : String(err);
        this.log(`[agy-notify][qq] Bot stopped with error: ${this.lastError}`);
      });
    } finally {
      this.starting = false;
    }
  }

  async stop() {
    if (this.bot) {
      try {
        this.bot.stop();
      } catch {}
      this.bot = null;
      this.runningCredsKey = '';
    }
  }

  rememberReplyAnchor(msg) {
    if (!msg?.replyTarget?.targetId || !msg?.replyTarget?.msgId) return;
    const key = `${msg.replyTarget.scope}:${msg.replyTarget.targetId}`;
    this.recentReplyAnchors.set(key, {
      scope: msg.replyTarget.scope,
      targetId: msg.replyTarget.targetId,
      msgId: msg.replyTarget.msgId,
      receivedAt: Date.now(),
      replyCount: 0,
    });
  }

  async replyToInbound(msg, text, { keyboard = null } = {}) {
    if (!this.bot || !msg?.replyTarget || !text) return null;
    if (keyboard && !this.keyboardUnsupported && typeof this.bot.sendTextWithKeyboard === 'function') {
      try {
        return await this.bot.sendTextWithKeyboard(msg.replyTarget, text, keyboard);
      } catch {
        this.keyboardUnsupported = true;
      }
    }
    try {
      return await this.bot.sendText(msg.replyTarget, text);
    } catch {
      try {
        return await this.bot.sendText({
          scope: msg.replyTarget.scope,
          targetId: msg.replyTarget.targetId,
        }, text);
      } catch {
        return null;
      }
    }
  }

  setActiveLiveSessionSlice(sessions = []) {
    this.cachedLiveSessions = (Array.isArray(sessions) ? sessions : []).map((s, idx) => ({
      index: idx + 1,
      tag: `#S${idx + 1}`,
      conversationId: s.conversationId,
      title: s.title,
      projectId: s.projectId || '',
      projectName: s.projectName || '',
      isStandalone: Boolean(s.isStandalone || s.projectId === 'outside-of-project'),
      secs: Number(s.secs || 0),
    }));
    return this.cachedLiveSessions;
  }

  findProjectByQuery(query = '') {
    const q = String(query || '').trim();
    if (!q || this.cachedProjects.length === 0) return null;
    const numMatch = /^(?:#?P)?(\d+)$/i.exec(q);
    if (numMatch) {
      const norm = `#P${numMatch[1]}`;
      return this.cachedProjects.find((p) => p.tag === norm) || null;
    }
    const ql = q.toLowerCase();
    if (/^(?:普通对话|conversations?|outside-of-project|全局|独立对话)$/i.test(q)) {
      return this.cachedProjects.find((p) => p.isStandalone || p.projectId === 'outside-of-project')
        || this.cachedProjects.find((p) => p.name.toLowerCase().includes(ql))
        || null;
    }
    return this.cachedProjects.find((p) => p.name.toLowerCase().includes(ql))
      || this.cachedProjects.find((p) => String(p.projectId || '').toLowerCase() === ql)
      || null;
  }

  async refreshLiveInventory({ resetFilter = true } = {}) {
    const snap = await this.onListProjectsAndSessions().catch(() => null);
    if (!snap?.ok) return snap || { ok: false, projects: [], sessions: [] };
    this.cachedProjects = (snap.projects || []).map((p, idx) => ({
      index: idx + 1,
      tag: `#P${idx + 1}`,
      name: p.name,
      projectId: p.projectId || '',
      isStandalone: Boolean(p.isStandalone || p.projectId === 'outside-of-project'),
      sessionCount: Number(p.sessionCount || 0),
      latestSec: Number(p.latestSec || 0),
    }));
    this.allLiveSessions = (snap.sessions || []).map((s) => ({
      conversationId: s.conversationId,
      title: s.title,
      projectId: s.projectId || '',
      projectName: s.projectName || '',
      isStandalone: Boolean(s.isStandalone || s.projectId === 'outside-of-project'),
      secs: Number(s.secs || 0),
    }));
    if (resetFilter || !this.activeProjectFilter) {
      this.activeProjectFilter = null;
      this.setActiveLiveSessionSlice(this.allLiveSessions);
    } else {
      const pid = this.activeProjectFilter.projectId;
      const scoped = this.allLiveSessions.filter((s) => s.projectId === pid);
      this.setActiveLiveSessionSlice(scoped);
    }
    return snap;
  }

  /**
   * Safely download inbound QQ attachments (images, videos, voice, documents, etc.) into `this.inboxDir`.
   */
  async downloadInboundAttachments(attachments = []) {
    const list = Array.isArray(attachments) ? attachments.slice(0, MAX_INBOUND_ATTACHMENTS) : [];
    if (list.length === 0 || typeof this.fetchImpl !== 'function') {
      return { files: [], asrTexts: [], failedCount: 0 };
    }

    fs.mkdirSync(this.inboxDir, { recursive: true });
    const files = [];
    const asrTexts = [];
    let failedCount = 0;

    for (let i = 0; i < list.length; i += 1) {
      const att = list[i];
      if (!att || typeof att !== 'object') continue;
      if (typeof att.asr_refer_text === 'string' && att.asr_refer_text.trim()) {
        asrTexts.push(att.asr_refer_text.trim());
      }
      const rawUrl = String(att.voice_wav_url || att.url || '').trim();
      if (!rawUrl) {
        failedCount += 1;
        continue;
      }
      let parsed;
      try {
        parsed = new URL(rawUrl);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
          failedCount += 1;
          continue;
        }
      } catch {
        failedCount += 1;
        continue;
      }

      try {
        const res = await this.fetchImpl(parsed.toString(), {
          signal: AbortSignal.timeout(20_000),
        });
        if (!res.ok) {
          failedCount += 1;
          continue;
        }
        const ab = await res.arrayBuffer();
        const buf = Buffer.from(ab);
        if (buf.length === 0 || buf.length > MAX_ATTACHMENT_BYTES) {
          failedCount += 1;
          continue;
        }
        const ext = guessExtFromAttachment(att);
        const safeName = sanitizeInboxFilename(att.filename || `qq-${i + 1}`, ext);
        const outPath = path.join(this.inboxDir, `${Date.now()}-${i + 1}-${safeName}`);
        fs.writeFileSync(outPath, buf);
        files.push(outPath);
      } catch {
        failedCount += 1;
      }
    }

    return { files, asrTexts, failedCount };
  }

  buildHelpKeyboard() {
    return {
      content: {
        rows: [
          {
            buttons: [
              { id: 'cmd_chat', render_data: { label: '💬 新建聊天', visited_label: '已开新对话', style: 1 }, action: { type: 2, data: '/chat', enter: true } },
              { id: 'cmd_projects', render_data: { label: '📁 选项目', visited_label: '已列出项目', style: 0 }, action: { type: 2, data: '/projects', enter: true } },
            ],
          },
          {
            buttons: [
              { id: 'cmd_sessions', render_data: { label: '🕘 历史会话', visited_label: '已列出会话', style: 0 }, action: { type: 2, data: '/sessions', enter: true } },
              { id: 'cmd_status', render_data: { label: '📊 运行状态', visited_label: '已查状态', style: 0 }, action: { type: 2, data: '/status', enter: true } },
            ],
          },
        ],
      },
    };
  }

  formatFriendlyDeliveryError(delivery, label = '') {
    const targetName = label ? `「${label}」` : '这个对话';
    switch (delivery?.reason) {
      case 'subagent-session':
        return `${targetName}是系统在后台调用的临时子任务，不是你自己的主对话窗口哦～\n你可以发 /sessions 挑选正常历史对话，或者发 /chat 新建一个独立对话！`;
      case 'session-not-open':
        return `哎呀，${targetName}现在没有在电脑的 Antigravity 窗口里打开，我也没能自动点过去。\n为了防止把消息发到别的对话里，我先帮你拦住了～\n你可以发 /sessions 看看现在能直接切进哪个对话，或者发 /chat 新开一个！`;
      case 'composer-not-found':
        return `我切到${targetName}了，但屏幕上暂时没找到输入框（可能窗口还没加载完或者正在切页）。等两秒再试一次看看～`;
      case 'approval-button-not-found':
        return `我刚才看了一眼${targetName}的屏幕，现在好像没有等待你点击“允许/拒绝”的弹窗了，可能已经执行过去啦～`;
      default:
        return `抱歉，消息没能顺利送过去（原因：${delivery?.reason || '未知状况'}），你可以发 /status 看看连接情况。`;
    }
  }

  async handleInbound(msg) {
    this.rememberReplyAnchor(msg);
    const settings = this.getSettings();
    const qq = settings?.qq || {};
    let route = this.router.resolveInboundRoute(msg, qq);

    // One-digit / short picker resolution right after viewing /projects or /sessions (3-minute window)
    const pickerActive = Boolean(this.pendingPicker && Date.now() - this.pendingPicker.at < 3 * 60 * 1000);
    if (!pickerActive) this.pendingPicker = null;
    if (
      pickerActive
      && route.type !== 'rejected'
      && route.type !== 'paired'
      && route.type !== 'command'
      && route.routeReason !== 'quote'
      && (!Array.isArray(msg?.attachments) || msg.attachments.length === 0)
      && this.router.extractQuotedIds(msg).length === 0
    ) {
      const rawText = String(msg?.content || '').trim();
      const numOnly = /^#?(\d{1,2})$/.exec(rawText);
      if (numOnly) {
        if (this.pendingPicker.mode === 'projects') {
          route = { ...route, type: 'command', command: 'sessions', query: `#P${numOnly[1]}` };
        } else if (this.pendingPicker.mode === 'sessions') {
          route = { ...route, type: 'command', command: 'use-dynamic', query: `#S${numOnly[1]}` };
        }
      } else if (this.pendingPicker.mode === 'sessions' && this.pendingPicker.project && /^(?:新开|新建|开新对话|new)$/i.test(rawText)) {
        route = { ...route, type: 'command', command: 'chat', query: this.pendingPicker.project.tag };
      }
    }

    if (route.type === 'rejected') {
      if (route.replyText) {
        await this.replyToInbound(msg, route.replyText);
      }
      return route;
    }

    if (route.type === 'paired') {
      const owners = Array.isArray(qq.pairedOwners) ? [...qq.pairedOwners] : [];
      const already = owners.some((o) => extractOpenId(o) === route.senderId);
      if (!already && route.senderId) {
        owners.push({
          openid: route.senderId,
          scope: route.scope,
          pairedAt: Date.now(),
        });
      }
      await this.onSaveSettings({
        qq: {
          ...qq,
          pairedOwners: owners,
          pendingPairing: null,
        },
      });
      await this.replyToInbound(msg, route.replyText);
      return route;
    }

    if (route.type === 'command') {
      if (route.command === 'help') {
        this.pendingPicker = null;
        const modeLine = this.router.chatMode?.active
          ? `当前正处于聊天模式 ✨（对象：${this.router.chatMode.title || '新对话'}，发 /exit 可退出）`
          : '当前为通知遥控模式（收到提醒后直接回消息即可）';
        const helpText = [
          '你好呀！我是你的 Antigravity 小助手 ✨',
          modeLine,
          '',
          '常用快捷操作（点击底部菜单更省事，选列表只需直接回数字，不用打 # 号！）：',
          '• /chat — 在普通对话 (Conversations) 下新建对话并开聊（发 /chat 2 可在对应项目新开）',
          '• /projects — 把普通对话与全部项目列在一起，直接回数字（如 1 / 2）看里面的历史会话',
          '• /sessions — 列出历史会话，直接回数字（如 1 / 2）立刻切进去聊；发 p2 按项目筛选',
          '• /use 2（或直接回 s2 / 关键词）— 切进对应会话开聊（取消锁定发 /use auto）',
          '• /exit — 退出当前聊天模式，回到安静等通知模式',
          '',
          '快捷遥控：',
          '• /allow 或 /deny — 遇到确认弹窗时一键允许或拒绝',
          '• /status — 看看当前连接状态和正在聊哪个窗口',
          '• 小技巧：长按“引用”我发的某条通知再回复，永远只会回给那一条对应的窗口～',
        ].join('\n');
        await this.replyToInbound(msg, helpText, { keyboard: this.buildHelpKeyboard() });
      } else if (route.command === 'projects') {
        await this.refreshLiveInventory({ resetFilter: false });
        if (this.cachedProjects.length === 0) {
          this.pendingPicker = null;
          await this.replyToInbound(msg, '我现在暂时没从 Antigravity 里读到普通对话或项目列表呢～请确认电脑上开着 Antigravity 窗口，或者发 /status 看看连接状态。');
        } else {
          this.pendingPicker = { mode: 'projects', project: null, at: Date.now() };
          const lines = this.cachedProjects.slice(0, 20).map((p) => {
            const label = p.isStandalone ? p.name : `📁 ${p.name}`;
            const cnt = p.sessionCount > 0 ? `（${p.sessionCount}条对话）` : '';
            return `${p.index}. ${p.tag} · ${label}${cnt}`;
          });
          await this.replyToInbound(
            msg,
            [
              `已为你汇总普通对话与全部项目（共 ${this.cachedProjects.length} 项）：`,
              lines.join('\n'),
              '',
              '👉 直接回数字（如 1 或 2）就看里面的历史对话！',
              '想在某一项里直接开新对话，发「/chat 2」就行（也支持 /sessions #P1）✨',
            ].join('\n'),
          );
        }
      } else if (route.command === 'sessions') {
        const q = String(route.query || '').trim();
        await this.refreshLiveInventory({ resetFilter: !q });

        if (q) {
          const targetProj = this.findProjectByQuery(q);
          if (targetProj) {
            const filtered = this.allLiveSessions.filter((s) => (
              targetProj.isStandalone
                ? (s.isStandalone || s.projectId === 'outside-of-project' || !s.projectId)
                : s.projectId === targetProj.projectId
            ));
            this.activeProjectFilter = targetProj;
            this.setActiveLiveSessionSlice(filtered);
            this.pendingPicker = { mode: 'sessions', project: targetProj, at: Date.now() };
            if (filtered.length === 0) {
              await this.replyToInbound(
                msg,
                `「${targetProj.name}」里目前还没有历史对话呢～\n直接回「新开」（或发 /chat ${targetProj.index}）就能在里面开一个新对话！`,
              );
            } else {
              const shown = this.cachedLiveSessions.slice(0, 15);
              const listText = shown.map((s) => `${s.index}. ${s.tag} · ${s.title}`).join('\n');
              const moreHint = filtered.length > shown.length ? `\n……还有 ${filtered.length - shown.length} 条较早的对话` : '';
              await this.replyToInbound(
                msg,
                [
                  `「${targetProj.name}」里的历史对话（共 ${filtered.length} 条${filtered.length > shown.length ? `，展示最新 ${shown.length} 条` : ''}）：`,
                  listText + moreHint,
                  '',
                  `👉 直接回数字（如 1、2）就能切进去开聊（也支持 /use #S1）；回「新开」或发 /chat ${targetProj.index} 就在这里新开对话 ✨`,
                ].join('\n'),
              );
            }
            return route;
          }

          // Fallback: treat query as title/project keyword filter across all sessions
          const ql = q.toLowerCase();
          const matched = this.allLiveSessions.filter((s) => (
            s.title.toLowerCase().includes(ql) || String(s.projectName || '').toLowerCase().includes(ql)
          ));
          if (matched.length === 0) {
            this.pendingPicker = null;
            await this.replyToInbound(
              msg,
              `没找到和“${q}”对应的项目或历史会话呢～你可以点「项目列表」或发 /sessions 看分组列表。`,
            );
            return route;
          }
          this.activeProjectFilter = null;
          this.setActiveLiveSessionSlice(matched);
          this.pendingPicker = { mode: 'sessions', project: null, at: Date.now() };
          const shown = this.cachedLiveSessions.slice(0, 15);
          await this.replyToInbound(
            msg,
            [
              `帮你找到包含“${q}”的对话（共 ${matched.length} 条）：`,
              shown.map((s) => `${s.index}. ${s.tag} · ${s.isStandalone ? '[普通对话]' : `[${s.projectName || '项目'}]`} ${s.title}`).join('\n'),
              '',
              '👉 直接回数字（如 1、2）就能切进去聊！',
            ].join('\n'),
          );
          return route;
        }

        const notified = this.router.listSessions();
        const sections = [];
        if (notified.length > 0) {
          sections.push(
            '最近提醒过的会话（可发 /use #A1）：\n' + notified.slice(0, 6).map((s) => {
              const flags = [s.isLocked ? '当前锁定' : '', s.isLastNotified ? '刚提醒过' : ''].filter(Boolean).join('、');
              return `${s.tag} · ${s.title}${flags ? `（${flags}）` : ''}`;
            }).join('\n'),
          );
        }
        if (this.cachedLiveSessions.length > 0) {
          sections.push(
            '历史对话（直接回数字 1 / 2 即可切入）：\n' + this.cachedLiveSessions.slice(0, 10).map((s) => {
              const scope = s.isStandalone ? '普通对话' : (s.projectName || '项目');
              return `${s.index}. ${s.tag} · [${scope}] ${s.title}`;
            }).join('\n'),
          );
        }
        if (this.cachedProjects.length > 0) {
          sections.push(
            '第一步 · 先选普通对话或项目分组：\n' + this.cachedProjects.slice(0, 12).map((p) => {
              const label = p.isStandalone ? p.name : `📁 ${p.name}`;
              const cnt = p.sessionCount > 0 ? `（${p.sessionCount}条）` : '';
              return `${p.tag} · ${label}${cnt}`;
            }).join('\n')
            + '\n👉 想只看某个分组，直接发「p1」「p2」（或发 /sessions #P1）就行',
          );
        }
        if (sections.length === 0) {
          this.pendingPicker = null;
          await this.replyToInbound(msg, '目前还没有读到可选的会话记录呢～你可以先发个 /chat 直接新开一个对话聊！');
        } else {
          this.pendingPicker = { mode: 'sessions', project: null, at: Date.now() };
          sections.push('👉 第二步 · 直接回数字（如 1 或 2，或发 /use #S1 / #A1）就能立刻切进去聊！');
          await this.replyToInbound(msg, sections.join('\n\n'));
        }
      } else if (route.command === 'chat') {
        this.pendingPicker = null;
        const q = String(route.query || '').trim();
        if (!q) {
          const opened = await this.onOpenNewChat({});
          if (!opened?.ok) {
            await this.replyToInbound(msg, '抱歉，刚才没能在后台创建新对话，请确认电脑上的 Antigravity 窗口已经打开并联网～');
            return route;
          }
          this.router.enterChatMode({
            conversationId: opened.conversationId || '',
            isDraft: !opened.conversationId,
            title: opened.title || '全新聊天对话',
          });
          await this.replyToInbound(
            msg,
            '好呀，已经在后台帮你开好一个全新普通对话啦 ✨\n现在进入聊天模式——直接打字或发图给我就行，AI 回完我立刻转回来！不想聊了发 /exit 退出。',
          );
          return route;
        }

        // Check if query targets a notified #A1 or currently shown #S1 session directly
        if (/^#?A\d+$/i.test(q)) {
          const s = this.router.getSessionByTag(q);
          if (!s) {
            await this.replyToInbound(msg, `没找到编号为 ${q.toUpperCase()} 的会话呢，发 /sessions 看一下有哪些编号吧～`);
            return route;
          }
          await this.onSwitchToSession({ conversationId: s.conversationId, projectId: s.projectId || '' });
          this.router.enterChatMode({ conversationId: s.conversationId, title: s.title });
          await this.replyToInbound(msg, `已经为你切进 ${s.tag}「${s.title}」并开启聊天模式 ✨\n现在直接发消息就能和它接着聊啦，退出发 /exit。`);
          return route;
        }

        if (/^#?S\d+$/i.test(q)) {
          if (this.cachedLiveSessions.length === 0) {
            await this.refreshLiveInventory({ resetFilter: true });
          }
          const norm = q.startsWith('#') ? q.toUpperCase() : `#${q.toUpperCase()}`;
          const ls = this.cachedLiveSessions.find((item) => item.tag === norm);
          if (!ls) {
            await this.replyToInbound(msg, `没找到编号为 ${norm} 的历史会话呢，发 /sessions 看一下最新列表吧～`);
            return route;
          }
          const sw = await this.onSwitchToSession({ conversationId: ls.conversationId, projectId: ls.projectId || '' });
          if (!sw?.ok) {
            await this.replyToInbound(msg, this.formatFriendlyDeliveryError(sw, ls.title));
            return route;
          }
          this.router.enterChatMode({ conversationId: ls.conversationId, title: ls.title });
          await this.replyToInbound(msg, `已经切进历史会话 ${ls.tag}「${ls.title}」并开启聊天模式 ✨\n你直接发消息就能接着聊，退出发 /exit。`);
          return route;
        }

        await this.refreshLiveInventory({ resetFilter: false });

        // Otherwise match project or standalone Conversations (1 / p1 / #P1 or name substring)
        const targetProj = this.findProjectByQuery(q);
        if (targetProj) {
          const isStandalone = Boolean(targetProj.isStandalone || targetProj.projectId === 'outside-of-project');
          const opened = isStandalone
            ? await this.onOpenNewChat({})
            : await this.onOpenNewChat({ projectId: targetProj.projectId, projectName: targetProj.name });
          if (!opened?.ok) {
            await this.replyToInbound(msg, `找到了「${targetProj.name}」，但没能在后台新建对话，发 /status 检查一下连接状态吧～`);
            return route;
          }
          this.router.enterChatMode({
            conversationId: opened.conversationId || '',
            isDraft: !opened.conversationId,
            projectId: targetProj.projectId,
            projectName: targetProj.name,
            title: opened.title || (isStandalone ? '自由对话（Conversations）' : `${targetProj.name} · 新对话`),
          });
          await this.replyToInbound(
            msg,
            isStandalone
              ? '已经进入「💬 普通对话 (Conversations)」并帮你开好一个新对话啦 ✨\n现在直接发消息就会在这里和 AI 对话，随时发 /exit 可以退出聊天模式。'
              : `已经进入项目「${targetProj.name}」并帮你开好一个新对话啦 ✨\n现在直接发消息就会在这个项目里和 AI 对话，随时发 /exit 可以退出聊天模式。`,
          );
          return route;
        }

        // Fallback: match a live historical session by title substring across all projects
        const ql = q.toLowerCase();
        const pool = this.allLiveSessions.length > 0 ? this.allLiveSessions : this.cachedLiveSessions;
        const matchSess = pool.find((s) => s.title.toLowerCase().includes(ql));
        if (matchSess) {
          const sw = await this.onSwitchToSession({ conversationId: matchSess.conversationId, projectId: matchSess.projectId || '' });
          if (sw?.ok) {
            this.router.enterChatMode({ conversationId: matchSess.conversationId, title: matchSess.title });
            await this.replyToInbound(msg, `找到并切进了历史会话「${matchSess.title}」，现在直接发消息就行 ✨（发 /exit 退出）`);
            return route;
          }
        }

        await this.replyToInbound(msg, `没找到叫“${q}”的项目或会话呢～你可以发 /projects 看普通对话和项目编号，或者发 /sessions 看会话列表。`);
      } else if (route.command === 'use') {
        this.pendingPicker = null;
        if (route.cleared) {
          await this.replyToInbound(msg, '好嘞，已经取消固定锁定，之后谁最新找你，你的消息就自动回给谁～');
        } else if (route.ok) {
          const meta = this.router.getSessionById(route.conversationId);
          await this.onSwitchToSession({ conversationId: route.conversationId, projectId: meta?.projectId || '' }).catch(() => {});
          this.router.enterChatMode({ conversationId: route.conversationId, title: route.title });
          await this.replyToInbound(msg, `已为你切换到并锁定 ${route.tag}「${route.title}」✨\n现在发文字就会直接跟它聊（退出发 /exit 或 /use auto）。`);
        } else {
          await this.replyToInbound(msg, `没找到编号 ${route.requestedTag} 呢，先发 /sessions 看看目前有哪些编号吧～`);
        }
      } else if (route.command === 'use-dynamic') {
        this.pendingPicker = null;
        const q = String(route.query || '').trim();
        if (/^#?P\d+$/i.test(q)) {
          const norm = q.startsWith('#') ? q.toUpperCase() : `#${q.toUpperCase()}`;
          await this.replyToInbound(
            msg,
            `「${norm}」是分组编号哦～\n看里面的历史会话发「/sessions ${norm.replace('#P', '')}」（或直接发 p${norm.replace('#P', '')}），新开对话发「/chat ${norm.replace('#P', '')}」✨`,
          );
          return route;
        }

        let found = null;
        const numOrSessMatch = /^(?:#?S)?(\d+)$/i.exec(q);
        if (numOrSessMatch) {
          if (this.cachedLiveSessions.length === 0) {
            await this.refreshLiveInventory({ resetFilter: true });
          }
          const norm = `#S${numOrSessMatch[1]}`;
          found = this.cachedLiveSessions.find((s) => s.tag === norm);
        } else {
          await this.refreshLiveInventory({ resetFilter: false });
          const ql = q.toLowerCase();
          const pool = this.allLiveSessions.length > 0 ? this.allLiveSessions : this.cachedLiveSessions;
          found = pool.find((s) => s.title.toLowerCase().includes(ql))
            || this.router.listSessions().find((s) => s.title.toLowerCase().includes(ql));
        }
        if (!found) {
          await this.replyToInbound(msg, `没找到和“${q}”匹配的会话呢，发 /sessions 看看目前可选的列表吧～`);
          return route;
        }
        const sw = await this.onSwitchToSession({ conversationId: found.conversationId, projectId: found.projectId || '' });
        if (!sw?.ok) {
          await this.replyToInbound(msg, this.formatFriendlyDeliveryError(sw, found.title));
          return route;
        }
        this.router.enterChatMode({ conversationId: found.conversationId, title: found.title });
        const scopeHint = found.isStandalone
          ? '（普通对话）'
          : (found.projectName ? `（${found.projectName}）` : '');
        await this.replyToInbound(msg, `已经帮你切进「${found.title}」${scopeHint}啦 ✨\n现在发的消息都会直接送进这个对话，聊完了发 /exit 退出。`);
      } else if (route.command === 'exit') {
        this.pendingPicker = null;
        const was = this.router.exitChatMode();
        this.router.lockedSessionId = '';
        await this.replyToInbound(
          msg,
          was
            ? '好嘞，已经退出聊天模式啦，变回安静的通知小助手～随时想聊再发 /chat 就行！'
            : '你现在本来就已经退出聊天模式啦，随时发 /chat 可以开新对话，或者发 /help 看所有功能。',
        );
      } else if (route.command === 'status') {
        const st = this.getRuntimeStatus();
        const modeDesc = this.router.chatMode?.active
          ? `聊天模式中（${this.router.chatMode.title || '新对话'}）`
          : '正常通知与遥控模式';
        await this.replyToInbound(
          msg,
          [
            '当前运行状态一切正常 👍',
            `• 当前模式：${modeDesc}`,
            `• 窗口连接：${st.attachedPages > 0 ? `已连上 ${st.attachedPages} 个 Antigravity 窗口` : '还没连上窗口，请确认电脑已打开 Antigravity'}`,
            `• QQ 状态：${this.getConnectionState() === 'connected' ? '在线畅通' : this.getConnectionState()}`,
            `• 已记录对话：${this.router.sessions.size} 个`,
          ].join('\n'),
        );
      }
      return route;
    }

    if (route.type === 'unknown-tag') {
      await this.replyToInbound(msg, `没找到编号 ${route.requestedTag} 呢，发 /sessions 就能看到所有可用编号～`);
      return route;
    }

    if (route.type === 'no-session') {
      await this.replyToInbound(
        msg,
        '我这边还没有收到过任务通知，暂时不知道你想回复哪一个窗口呀～\n你可以发 /chat 直接开个新对话跟我聊，或者发 /sessions 选一个以前的历史对话接上！',
      );
      return route;
    }

    if (route.type === 'empty') {
      return route;
    }

    // Download any inbound attachments (images, videos, voice, files)
    let downloaded = { files: [], asrTexts: [], failedCount: 0 };
    if (Array.isArray(route.attachments) && route.attachments.length > 0) {
      downloaded = await this.downloadInboundAttachments(route.attachments);
    }

    let deliveryText = String(route.text || '').trim();
    if (!deliveryText && downloaded.asrTexts.length > 0) {
      deliveryText = downloaded.asrTexts.join(' ');
    }

    // Clear menu picker state once any real message is delivered to AI
    this.pendingPicker = null;
    // Deliver action, text, or media/files to Antigravity session
    const delivery = await this.onDeliverReply({
      conversationId: route.conversationId,
      text: deliveryText,
      action: route.action,
      ...(downloaded.files.length > 0 ? { files: downloaded.files } : {}),
      ...(route.allowDraft ? { allowDraft: true } : {}),
    });

    if (!delivery?.ok) {
      await this.replyToInbound(msg, this.formatFriendlyDeliveryError(delivery, route.title));
      return { ...route, delivered: false, delivery };
    }

    // If a draft /chat session just spawned a real conversationId, bind Chat Mode to it now
    if (delivery.conversationId && this.router.chatMode?.active && this.router.chatMode.isDraft) {
      this.router.enterChatMode({
        conversationId: delivery.conversationId,
        isDraft: false,
        projectId: this.router.chatMode.projectId,
        projectName: this.router.chatMode.projectName,
        title: delivery.title || this.router.chatMode.title,
      });
    }

    const labelTarget = route.tag ? `${route.tag}「${route.title || '对话'}」` : `「${delivery.title || route.title || '新对话'}」`;
    const fileCount = downloaded.files.length;
    const fileNote = fileCount > 0 ? `（附带 ${fileCount} 个文件/媒体）` : '';
    if (route.action === 'allow') {
      await this.replyToInbound(msg, `好嘞，已经帮你在 ${labelTarget} 里点了「允许」，它会继续往下跑的～`);
    } else if (route.action === 'deny') {
      await this.replyToInbound(msg, `好的，已经在 ${labelTarget} 里帮你点了「拒绝/取消」。`);
    } else if (route.routeReason === 'chat-mode' || route.routeReason === 'chat-draft') {
      if (msg.replyTarget?.scope === 'c2c' && typeof this.bot?.sendTyping === 'function') {
        this.bot.sendTyping(msg.replyTarget, 25).catch(() => {});
      }
      await this.replyToInbound(msg, `收到${fileNote}，正在发给 AI 思考中… 等它写完我会直接把回复发给你 💬`);
    } else {
      await this.replyToInbound(msg, `收到！已经把你的消息${fileNote}转达给 ${labelTarget} 了，写完结果会立刻来喊你～`);
    }
    return { ...route, delivered: true, delivery, files: downloaded.files };
  }

  /**
   * Push a notification event to all paired QQ owners (or explicit c2cAllow/groupAllow targets).
   * Registers the session in `SessionRouter` and maps returned QQ message IDs for quote replies.
   */
  async notifyOwners(event = {}, settings = this.getSettings()) {
    const qq = settings?.qq || {};
    if (!this.bot || !qq.enabled || !qq.appId || !qq.appSecret) {
      return [];
    }
    this.pendingPicker = null;

    const sessionEntry = this.router.registerNotifiedSession({
      conversationId: event.conversationId || `session-${Date.now()}`,
      title: event.sessionTitle || event.title || '新对话',
      kind: event.type || 'task_done',
    });

    const isActiveChatReply = Boolean(
      this.router.chatMode?.active
      && event.type === 'task_done'
      && event.fullReply
      && event.conversationId
      && (this.router.chatMode.conversationId === event.conversationId || this.router.chatMode.isDraft),
    );

    if (isActiveChatReply && this.router.chatMode.isDraft && event.conversationId) {
      this.router.enterChatMode({
        conversationId: event.conversationId,
        isDraft: false,
        projectId: this.router.chatMode.projectId,
        projectName: this.router.chatMode.projectName,
        title: sessionEntry?.title || this.router.chatMode.title,
      });
    }

    const formatted = formatNotificationContent(
      {
        ...event,
        sessionTag: sessionEntry?.tag || '',
      },
      settings,
    );

    const messageText = isActiveChatReply
      ? `💬 ${sessionEntry?.title || 'AI 回复'}：\n\n${event.fullReply}\n\n——\n继续发文字即可追问，退出发 /exit`
      : (formatted.qqText || `${formatted.title}\n${formatted.body}`);

    const targets = [];
    const seen = new Set();
    const pushTarget = (scope, targetId) => {
      const id = String(targetId || '').trim();
      if (!id || seen.has(`${scope}:${id}`)) return;
      seen.add(`${scope}:${id}`);
      targets.push({ scope, targetId: id });
    };

    for (const owner of qq.pairedOwners || []) {
      const scope = owner?.scope === 'group' ? 'group' : 'c2c';
      pushTarget(scope, extractOpenId(owner));
    }
    for (const id of qq.c2cAllow || []) pushTarget('c2c', id);
    if (qq.allowGroupAt) {
      for (const id of qq.groupAllow || []) pushTarget('group', id);
    }

    const results = [];
    for (const t of targets) {
      const anchorKey = `${t.scope}:${t.targetId}`;
      const anchor = this.recentReplyAnchors.get(anchorKey);
      const usePassive = Boolean(
        anchor
        && anchor.msgId
        && (anchor.replyCount || 0) < 4
        && Date.now() - anchor.receivedAt < DEFAULT_PASSIVE_WINDOW_MS,
      );
      let sent = null;
      let errMsg = '';
      let method = 'proactive';

      if (usePassive) {
        try {
          sent = await this.bot.sendText({ ...t, msgId: anchor.msgId }, messageText);
          anchor.replyCount = (anchor.replyCount || 0) + 1;
          method = 'passive';
        } catch (err) {
          errMsg = err instanceof Error ? err.message : String(err);
        }
      }

      if (!sent) {
        try {
          sent = await this.bot.sendText(t, messageText);
          errMsg = '';
          method = 'proactive';
        } catch (err2) {
          errMsg = err2 instanceof Error ? err2.message : String(err2);
          if (t.scope === 'c2c' && typeof this.bot.sendWakeup === 'function') {
            try {
              sent = await this.bot.sendWakeup(t, messageText);
              errMsg = '';
              method = 'wakeup';
            } catch (err3) {
              const wakeupErr = err3 instanceof Error ? err3.message : String(err3);
              errMsg = `${errMsg}; wakeup=${wakeupErr}`;
            }
          }
        }
      }

      if (sent) {
        this.log(`[agy-notify][qq] Push ok (${method}) -> ${t.scope}:${t.targetId} msgId=${sent.id || 'none'}`);
      } else {
        this.lastError = errMsg || 'QQ push failed';
        this.log(`[agy-notify][qq][err] Push failed -> ${t.scope}:${t.targetId}: ${this.lastError}`);
      }

      if (sent && sessionEntry) {
        this.router.recordOutboundMessage({
          conversationId: sessionEntry.conversationId,
          qqMsgId: sent.id || '',
          refIdx: sent.ext_info?.ref_idx || '',
        });
      }
      results.push({
        target: t,
        ok: Boolean(sent),
        method,
        msgId: sent?.id || '',
        ...(errMsg ? { error: errMsg } : {}),
      });
    }
    this.lastPushResult = {
      at: Date.now(),
      targetCount: targets.length,
      results,
    };
    return results;
  }
}
