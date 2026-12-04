/**
 * @file Default configuration schema and strict normalizer for haoan33.agy-notify.
 */

export const EVENT_TYPES = Object.freeze([
  'task_done',
  'approval_requested',
  'question_requested',
  'error',
]);

export const DEFAULT_CONFIRM_WORDS = Object.freeze([
  '允许',
  '同意',
  '通过',
  '确认',
  '继续',
  'allow',
  'approve',
  'yes',
  'ok',
  'y',
]);

export const DEFAULT_DENY_WORDS = Object.freeze([
  '拒绝',
  '取消',
  '不要',
  '停止',
  'deny',
  'reject',
  'no',
  'cancel',
  'stop',
  'n',
]);

export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  events: [...EVENT_TYPES],
  notifyBackgroundOnly: false,
  notifySubagents: false,
  dnd: {
    start: '',
    end: '',
  },
  qq: {
    enabled: false,
    appId: '',
    appSecret: '',
    allowGroupAt: false,
    c2cAllow: [],
    groupAllow: [],
    requirePairing: true,
    pairedOwners: [],
    pendingPairing: null,
    autoReplyConfirmWords: [...DEFAULT_CONFIRM_WORDS],
    autoDenyConfirmWords: [...DEFAULT_DENY_WORDS],
  },
  webhooks: {
    timeoutMs: 6000,
    feishu: '',
    wecom: '',
    dingtalk: '',
    slack: '',
    discord: '',
    custom: '',
  },
  includeSession: true,
  includeDuration: true,
  notificationTemplate: {
    preset: 'clean',
    customTitle: '{状态图标} {状态} · {编号}',
    customBody: '会话名称：{对话名}\n摘要：{摘要}\n耗时：{耗时}',
    includeActionHint: true,
  },
});

const HHMM_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

function asBool(val, fallback) {
  return typeof val === 'boolean' ? val : fallback;
}

function asStr(val, fallback = '') {
  return typeof val === 'string' ? val.trim() : fallback;
}

function asNum(val, fallback, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function asStringList(val, fallback = []) {
  if (!Array.isArray(val)) return [...fallback];
  const seen = new Set();
  const out = [];
  for (const item of val) {
    const s = typeof item === 'string' ? item.trim() : '';
    if (s && !seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  }
  return out;
}

function normalizePairedOwners(val) {
  if (!Array.isArray(val)) return [];
  const out = [];
  const seen = new Set();
  for (const item of val) {
    if (typeof item === 'string') {
      const id = item.trim();
      if (id && !seen.has(`c2c:${id}`)) {
        seen.add(`c2c:${id}`);
        out.push({ openid: id, scope: 'c2c', pairedAt: 0 });
      }
    } else if (item && typeof item === 'object') {
      const openid = asStr(item.openid || item.id);
      const scope = item.scope === 'group' ? 'group' : 'c2c';
      if (!openid || seen.has(`${scope}:${openid}`)) continue;
      seen.add(`${scope}:${openid}`);
      out.push({
        openid,
        scope,
        ...(asStr(item.label) ? { label: asStr(item.label) } : {}),
        pairedAt: Number.isFinite(Number(item.pairedAt)) ? Number(item.pairedAt) : 0,
      });
    }
  }
  return out;
}

function normalizePendingPairing(val) {
  if (!val || typeof val !== 'object') return null;
  const code = asStr(val.code);
  const expiresAt = Number(val.expiresAt || 0);
  if (!/^\d{6}$/.test(code) || !Number.isFinite(expiresAt) || expiresAt <= 0) {
    return null;
  }
  return {
    code,
    expiresAt,
    createdAt: Number.isFinite(Number(val.createdAt)) ? Number(val.createdAt) : 0,
  };
}

function normalizeWebhookUrl(val) {
  const s = asStr(val);
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol === 'https:' || u.protocol === 'http:') {
      return u.toString();
    }
  } catch {}
  return '';
}

/**
 * Normalize raw settings object into full schema with safe defaults.
 * Preserves optional internal fields (`_updatedAt`, `_testRequest`) only when valid.
 * @param {any} raw
 */
export function normalizeSettings(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};

  const rawEvents = Array.isArray(src.events) ? src.events : DEFAULT_SETTINGS.events;
  const events = rawEvents.filter((e) => EVENT_TYPES.includes(e));

  const dndSrc = src.dnd && typeof src.dnd === 'object' ? src.dnd : {};
  const dndStart = HHMM_RE.test(asStr(dndSrc.start)) ? asStr(dndSrc.start) : '';
  const dndEnd = HHMM_RE.test(asStr(dndSrc.end)) ? asStr(dndSrc.end) : '';

  const qqSrc = src.qq && typeof src.qq === 'object' ? src.qq : {};
  const whSrc = src.webhooks && typeof src.webhooks === 'object' ? src.webhooks : {};
  const tplSrc = src.notificationTemplate && typeof src.notificationTemplate === 'object' ? src.notificationTemplate : {};
  const presetRaw = asStr(tplSrc.preset, DEFAULT_SETTINGS.notificationTemplate.preset);
  const preset = ['clean', 'minimal', 'detailed', 'custom'].includes(presetRaw) ? presetRaw : 'clean';

  const normalized = {
    enabled: asBool(src.enabled, DEFAULT_SETTINGS.enabled),
    events: events.length > 0 || Array.isArray(src.events) ? [...new Set(events)] : [...DEFAULT_SETTINGS.events],
    notifyBackgroundOnly: asBool(src.notifyBackgroundOnly, DEFAULT_SETTINGS.notifyBackgroundOnly),
    notifySubagents: asBool(src.notifySubagents, DEFAULT_SETTINGS.notifySubagents),
    dnd: {
      start: dndStart,
      end: dndEnd,
    },
    qq: {
      enabled: asBool(qqSrc.enabled, DEFAULT_SETTINGS.qq.enabled),
      appId: asStr(qqSrc.appId),
      appSecret: asStr(qqSrc.appSecret),
      allowGroupAt: asBool(qqSrc.allowGroupAt, DEFAULT_SETTINGS.qq.allowGroupAt),
      c2cAllow: asStringList(qqSrc.c2cAllow),
      groupAllow: asStringList(qqSrc.groupAllow),
      requirePairing: asBool(qqSrc.requirePairing, DEFAULT_SETTINGS.qq.requirePairing),
      pairedOwners: normalizePairedOwners(qqSrc.pairedOwners),
      pendingPairing: normalizePendingPairing(qqSrc.pendingPairing),
      autoReplyConfirmWords: asStringList(qqSrc.autoReplyConfirmWords, DEFAULT_CONFIRM_WORDS),
      autoDenyConfirmWords: asStringList(qqSrc.autoDenyConfirmWords, DEFAULT_DENY_WORDS),
    },
    webhooks: {
      timeoutMs: Math.round(asNum(whSrc.timeoutMs, DEFAULT_SETTINGS.webhooks.timeoutMs, 1000, 30000)),
      feishu: normalizeWebhookUrl(whSrc.feishu),
      wecom: normalizeWebhookUrl(whSrc.wecom),
      dingtalk: normalizeWebhookUrl(whSrc.dingtalk),
      slack: normalizeWebhookUrl(whSrc.slack),
      discord: normalizeWebhookUrl(whSrc.discord),
      custom: normalizeWebhookUrl(whSrc.custom),
    },
    includeSession: asBool(src.includeSession, DEFAULT_SETTINGS.includeSession),
    includeDuration: asBool(src.includeDuration, DEFAULT_SETTINGS.includeDuration),
    notificationTemplate: {
      preset,
      customTitle: typeof tplSrc.customTitle === 'string' && tplSrc.customTitle.trim()
        ? tplSrc.customTitle.trim().slice(0, 120)
        : DEFAULT_SETTINGS.notificationTemplate.customTitle,
      customBody: typeof tplSrc.customBody === 'string' && tplSrc.customBody.trim()
        ? tplSrc.customBody.trim().slice(0, 400)
        : DEFAULT_SETTINGS.notificationTemplate.customBody,
      includeActionHint: asBool(tplSrc.includeActionHint, DEFAULT_SETTINGS.notificationTemplate.includeActionHint),
    },
  };

  if (Number.isFinite(Number(src._updatedAt))) {
    normalized._updatedAt = Number(src._updatedAt);
  }
  if (src._testRequest && typeof src._testRequest === 'object') {
    normalized._testRequest = src._testRequest;
  }

  return normalized;
}
