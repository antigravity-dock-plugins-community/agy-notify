/**
 * @file Notification template formatter, webhook dispatchers
 * (Feishu, WeCom, DingTalk, Slack, Discord, Custom), and DND window evaluation.
 */

const EVENT_LABELS = Object.freeze({
  task_done: '任务已完成',
  approval_requested: '等待你确认',
  question_requested: '需要你回答',
  error: '运行遇到问题',
});

const EVENT_ICONS = Object.freeze({
  task_done: '✅',
  approval_requested: '⏸️',
  question_requested: '💬',
  error: '⚠️',
});

export const NOTIFICATION_TEMPLATE_PRESETS = Object.freeze({
  clean: {
    name: '清爽中文卡片（推荐）',
    title: '{状态图标} {状态} · {编号}',
    body: '会话名称：{对话名}\n摘要：{摘要}\n耗时：{耗时}',
    qqFooter: '直接回复可继续；长按引用本条可精准回原对话',
    qqApprovalFooter: '直接回 允许 / 拒绝 即可审批，长按引用可精准回原对话',
  },
  minimal: {
    name: '极简一句话',
    title: '{状态图标} {状态} · {编号}',
    body: '会话名称：{对话名} · {耗时}\n{摘要}',
    qqFooter: '直接回复可继续',
    qqApprovalFooter: '直接回 允许 或 拒绝',
  },
  detailed: {
    name: '详细进度卡',
    title: '{状态图标} {状态}（{编号}）',
    body: '📌 会话名称：{对话名}\n📝 结果：{摘要}\n⏱️ 耗时：{耗时}\n🕒 时间：{时间}',
    qqFooter: '👉 直接发字可继续｜长按引用回原对话｜发 /help 看全部指令',
    qqApprovalFooter: '👉 回「允许」或「拒绝」完成审批｜长按引用可指定原对话',
  },
});

function cleanDisplayText(raw = '') {
  return String(raw || '')
    .replace(/<\/?(?:USER_REQUEST|CONTEXT_SUMMARY|ADDITIONAL_METADATA|system-reminder|attached_files)[^>]*>/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatClockHHMM(ts) {
  const d = ts ? new Date(ts) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function renderTemplateText(tpl, vars = {}) {
  const lines = String(tpl || '').split(/\r?\n/);
  const rendered = [];
  for (const rawLine of lines) {
    let line = rawLine;
    let hasEmptyRequiredVar = false;
    line = line.replace(/\{(状态图标|状态|编号|对话名|摘要|耗时|时间)\}/g, (_m, key) => {
      const val = String(vars[key] ?? '').trim();
      if (!val && ['对话名', '摘要', '耗时', '时间'].includes(key) && /^\s*(?:[📌📝⏱️🕒]?\s*)?(?:会话名称|会话|对话|摘要|结果|耗时|时间)\s*[:：]/.test(rawLine)) {
        hasEmptyRequiredVar = true;
      }
      return val;
    });
    if (hasEmptyRequiredVar) continue;
    line = line
      .replace(/[·•｜|]\s*(?=$)/g, '')
      .replace(/^\s*[·•｜|]\s*/g, '')
      .replace(/\s*[·•]\s*[·•]\s*/g, ' · ')
      .replace(/\(\s*\)|（\s*）/g, '')
      .trim();
    if (line) rendered.push(line);
  }
  return rendered.join('\n');
}

/**
 * Parse "HH:MM" into minutes since 00:00, or null if invalid.
 * @param {string} hhmm
 * @returns {number|null}
 */
export function parseHhMmMinutes(hhmm) {
  const s = String(hhmm || '').trim();
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(s);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/**
 * Determine whether `nowDate` falls within a Do-Not-Disturb [start, end) window.
 * Supports both same-day (e.g., 12:00 -> 14:00) and cross-midnight (e.g., 23:00 -> 07:30) windows.
 * @param {{ start?: string, end?: string }} dnd
 * @param {Date} [nowDate]
 * @returns {boolean}
 */
export function isInDndWindow(dnd = {}, nowDate = new Date()) {
  const startMin = parseHhMmMinutes(dnd?.start);
  const endMin = parseHhMmMinutes(dnd?.end);
  if (startMin === null || endMin === null) return false;
  if (startMin === endMin) return false;

  const d = nowDate instanceof Date ? nowDate : new Date(nowDate);
  const nowMin = d.getHours() * 60 + d.getMinutes();

  if (startMin < endMin) {
    return nowMin >= startMin && nowMin < endMin;
  }
  // Cross-midnight: e.g., 23:00 -> 07:00
  return nowMin >= startMin || nowMin < endMin;
}

/**
 * Format duration milliseconds into natural Chinese human-readable text.
 * @param {number} durationMs
 */
export function formatDuration(durationMs) {
  const ms = Number(durationMs);
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return `${totalSec}秒`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins < 60) return secs > 0 ? `${mins}分${secs}秒` : `${mins}分钟`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hrs}小时${remMins}分` : `${hrs}小时`;
}

/**
 * Build formatted notification title, body, and QQ message text from an event and settings.
 * @param {object} event
 * @param {object} settings
 */
export function formatNotificationContent(event = {}, settings = {}) {
  const type = String(event.type || 'task_done');
  const label = EVENT_LABELS[type] || '状态更新';
  const icon = EVENT_ICONS[type] || '🔔';
  const tagText = event.sessionTag ? String(event.sessionTag).trim() : '';
  const sessionTitleRaw = cleanDisplayText(event.sessionTitle || '');
  const sessionFallback = event.conversationId ? String(event.conversationId).slice(0, 8) : '';
  const sessionTitle = settings.includeSession !== false
    ? (sessionTitleRaw || sessionFallback || '当前对话')
    : '';
  const durationStr = settings.includeDuration !== false && event.durationMs
    ? formatDuration(event.durationMs)
    : '';
  const rawSummary = cleanDisplayText(event.replyPreview || event.summary || '');
  const summary = rawSummary === '模型已完成本轮回复' ? '已完成本轮处理' : rawSummary;
  const timeStr = formatClockHHMM(event.timestamp);

  const tplCfg = settings?.notificationTemplate || {};
  const presetKey = NOTIFICATION_TEMPLATE_PRESETS[tplCfg.preset] ? tplCfg.preset : (tplCfg.preset === 'custom' ? 'custom' : 'clean');
  const presetObj = NOTIFICATION_TEMPLATE_PRESETS[presetKey] || NOTIFICATION_TEMPLATE_PRESETS.clean;

  const vars = {
    状态图标: icon,
    状态: label,
    编号: tagText,
    对话名: sessionTitle,
    摘要: summary,
    耗时: durationStr,
    时间: timeStr,
  };

  const titleTpl = presetKey === 'custom' && tplCfg.customTitle
    ? tplCfg.customTitle
    : presetObj.title;
  const bodyTpl = presetKey === 'custom' && tplCfg.customBody
    ? tplCfg.customBody
    : presetObj.body;

  const title = event.title
    ? String(event.title)
    : (renderTemplateText(titleTpl, vars) || `${icon} ${label}`);

  const renderedBody = renderTemplateText(bodyTpl, vars);
  const body = renderedBody || `${label}${sessionTitle ? `：${sessionTitle}` : ''}`;

  const includeHint = tplCfg.includeActionHint !== false;
  const footerText = type === 'approval_requested'
    ? (presetObj.qqApprovalFooter || '直接回 允许 / 拒绝 即可审批，长按引用可回原对话')
    : (presetObj.qqFooter || '直接回复可继续，长按引用可精准回原对话');

  const qqText = includeHint
    ? `${title}\n${body}\n——\n${footerText}`
    : `${title}\n${body}`;

  return { title, body, qqText, label, icon };
}

function buildWebhookPayload(channel, event, formatted) {
  const fullText = `${formatted.title}\n${formatted.body}`;
  switch (channel) {
    case 'feishu':
      return {
        msg_type: 'text',
        content: { text: fullText },
      };
    case 'wecom':
      return {
        msgtype: 'markdown',
        markdown: {
          content: `**${formatted.title}**\n${formatted.body.replace(/\n/g, '\n>')}`,
        },
      };
    case 'dingtalk':
      return {
        msgtype: 'markdown',
        markdown: {
          title: formatted.title,
          text: `### ${formatted.title}\n\n${formatted.body.replace(/\n/g, '\n\n')}`,
        },
      };
    case 'slack':
      return {
        text: `*${formatted.title}*\n${formatted.body}`,
      };
    case 'discord':
      return {
        content: `**${formatted.title}**\n${formatted.body}`,
      };
    case 'custom':
    default:
      return {
        source: 'haoan33.agy-notify',
        event: event.type || 'task_done',
        title: formatted.title,
        message: formatted.body,
        sessionId: event.conversationId || '',
        sessionTag: event.sessionTag || '',
        sessionTitle: event.sessionTitle || '',
        durationMs: Number(event.durationMs || 0),
        timestamp: event.timestamp || new Date().toISOString(),
      };
  }
}

/**
 * Send notification to all configured webhooks (or a single specified channel).
 * @param {{ event: object, settings: object, channel?: string, fetchImpl?: typeof fetch }} opts
 */
export async function sendWebhooks({
  event = {},
  settings = {},
  channel = '',
  fetchImpl = globalThis.fetch,
} = {}) {
  const wh = settings?.webhooks || {};
  const timeoutMs = Math.max(1000, Math.min(30000, Number(wh.timeoutMs || 6000)));
  const formatted = formatNotificationContent(event, settings);
  const channels = ['feishu', 'wecom', 'dingtalk', 'slack', 'discord', 'custom'];
  const targets = channel
    ? channels.filter((c) => c === channel && wh[c])
    : channels.filter((c) => Boolean(wh[c]));

  if (targets.length === 0 || typeof fetchImpl !== 'function') {
    return [];
  }

  const tasks = targets.map(async (ch) => {
    const url = String(wh[ch]).trim();
    const payload = buildWebhookPayload(ch, event, formatted);
    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
      return { channel: ch, ok: res.ok, status: res.status };
    } catch (err) {
      return { channel: ch, ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  return Promise.all(tasks);
}
