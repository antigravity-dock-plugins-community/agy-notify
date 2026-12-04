import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import { CdpMonitor, TranscriptWatcher } from '../lib/cdp-monitor.mjs';
import { DEFAULT_SETTINGS, normalizeSettings } from '../lib/defaults.mjs';
import { QQBridge, SessionRouter } from '../lib/qq-bridge.mjs';
import { formatDuration, formatNotificationContent, isInDndWindow, sendWebhooks } from '../lib/webhooks.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_DIR = path.resolve(__dirname, '..');

function makeTempDir(prefix = 'agy-notify-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makePairedConfig(extra = {}) {
  return {
    ...DEFAULT_SETTINGS.qq,
    enabled: true,
    requirePairing: true,
    pairedOwners: [{ openid: 'owner-openid-1', scope: 'c2c', pairedAt: 1000 }],
    ...extra,
  };
}

test('QQ SessionRouter: #A1/#A2 assignment, default lastNotified, quote-reply, explicit #tag, and /use lock', () => {
  let clock = 1000;
  const router = new SessionRouter({ now: () => ++clock });
  const qqConfig = makePairedConfig();

  const s1 = router.registerNotifiedSession({
    conversationId: 'conv-alpha',
    title: 'Fix Auth Bug',
    kind: 'task_done',
    qqMsgId: 'qq-msg-a1',
    refIdx: 'ref-a1',
  });
  const s2 = router.registerNotifiedSession({
    conversationId: 'conv-beta',
    title: 'Deploy Check',
    kind: 'approval_requested',
    qqMsgId: 'qq-msg-a2',
    refIdx: 'ref-a2',
  });

  assert.equal(s1.tag, '#A1');
  assert.equal(s2.tag, '#A2');
  assert.equal(router.lastNotifiedSessionId, 'conv-beta');

  // 1. Default route goes to lastNotifiedSessionId (#A2)
  const defaultRoute = router.resolveInboundRoute(
    { kind: 'c2c', senderId: 'owner-openid-1', content: '继续下一步' },
    qqConfig,
  );
  assert.equal(defaultRoute.type, 'reply');
  assert.equal(defaultRoute.conversationId, 'conv-beta');
  assert.equal(defaultRoute.tag, '#A2');
  assert.equal(defaultRoute.routeReason, 'last-notified');
  assert.equal(defaultRoute.text, '继续下一步');

  // 2. Quote-reply msg_id overrides back to older #A1
  const quoteRoute = router.resolveInboundRoute(
    {
      kind: 'c2c',
      senderId: 'owner-openid-1',
      content: '回到第一个任务继续查日志',
      raw: { message_reference: { message_id: 'qq-msg-a1' } },
    },
    qqConfig,
  );
  assert.equal(quoteRoute.type, 'reply');
  assert.equal(quoteRoute.conversationId, 'conv-alpha');
  assert.equal(quoteRoute.tag, '#A1');
  assert.equal(quoteRoute.routeReason, 'quote');

  // Also test ref_msg_idx inside messageScene.ext
  const extQuoteRoute = router.resolveInboundRoute(
    {
      kind: 'c2c',
      senderId: 'owner-openid-1',
      content: '用 ref_idx 引用',
      messageScene: { ext: ['ref_msg_idx=ref-a1'] },
    },
    qqConfig,
  );
  assert.equal(extQuoteRoute.conversationId, 'conv-alpha');
  assert.equal(extQuoteRoute.routeReason, 'quote');

  // 3. Explicit #A1 prefix overrides default #A2
  const tagRoute = router.resolveInboundRoute(
    { kind: 'c2c', senderId: 'owner-openid-1', content: '#A1 请补充单元测试' },
    qqConfig,
  );
  assert.equal(tagRoute.type, 'reply');
  assert.equal(tagRoute.conversationId, 'conv-alpha');
  assert.equal(tagRoute.tag, '#A1');
  assert.equal(tagRoute.routeReason, 'tag');
  assert.equal(tagRoute.text, '请补充单元测试');

  // Unknown tag returns unknown-tag
  const badTagRoute = router.resolveInboundRoute(
    { kind: 'c2c', senderId: 'owner-openid-1', content: '#A99 hello' },
    qqConfig,
  );
  assert.equal(badTagRoute.type, 'unknown-tag');
  assert.equal(badTagRoute.requestedTag, '#A99');

  // 4. /use #A1 locks session until /use auto
  const lockCmd = router.resolveInboundRoute(
    { kind: 'c2c', senderId: 'owner-openid-1', content: '/use #A1' },
    qqConfig,
  );
  assert.equal(lockCmd.type, 'command');
  assert.equal(lockCmd.command, 'use');
  assert.equal(lockCmd.ok, true);
  assert.equal(lockCmd.conversationId, 'conv-alpha');

  const lockedReply = router.resolveInboundRoute(
    { kind: 'c2c', senderId: 'owner-openid-1', content: '锁定后默认发这里' },
    qqConfig,
  );
  assert.equal(lockedReply.conversationId, 'conv-alpha');
  assert.equal(lockedReply.routeReason, 'locked');

  const unlockCmd = router.resolveInboundRoute(
    { kind: 'c2c', senderId: 'owner-openid-1', content: '/use auto' },
    qqConfig,
  );
  assert.equal(unlockCmd.type, 'command');
  assert.equal(unlockCmd.command, 'use');
  assert.equal(unlockCmd.cleared, true);

  const afterUnlock = router.resolveInboundRoute(
    { kind: 'c2c', senderId: 'owner-openid-1', content: '恢复自动' },
    qqConfig,
  );
  assert.equal(afterUnlock.conversationId, 'conv-beta');
  assert.equal(afterUnlock.routeReason, 'last-notified');
});

test('QQ SessionRouter: /pair 6-digit code security, stranger rejection, and /allow & /deny mapping', async () => {
  let nowMs = 10_000;
  const router = new SessionRouter({ now: () => nowMs });
  router.registerNotifiedSession({
    conversationId: 'conv-1',
    title: 'Approval Session',
    kind: 'approval_requested',
    qqMsgId: 'msg-1',
  });
  router.registerNotifiedSession({
    conversationId: 'conv-2',
    title: 'Second Session',
    kind: 'task_done',
    qqMsgId: 'msg-2',
  });

  const configWithPair = makePairedConfig({
    pairedOwners: [],
    pendingPairing: { code: '482913', createdAt: 9_000, expiresAt: 60_000 },
  });

  // Unpaired stranger is rejected
  const stranger = router.resolveInboundRoute(
    { kind: 'c2c', senderId: 'stranger-999', content: '你好' },
    configWithPair,
  );
  assert.equal(stranger.type, 'rejected');
  assert.equal(stranger.allowed, false);
  assert.equal(stranger.action, 'unpaired');

  // Wrong pairing code is rejected
  const wrongPair = router.resolveInboundRoute(
    { kind: 'c2c', senderId: 'stranger-999', content: '/pair 111111' },
    configWithPair,
  );
  assert.equal(wrongPair.type, 'rejected');
  assert.equal(wrongPair.action, 'pair-mismatch');

  // Expired pairing code is rejected
  nowMs = 70_000;
  const expiredPair = router.resolveInboundRoute(
    { kind: 'c2c', senderId: 'stranger-999', content: '/pair 482913' },
    configWithPair,
  );
  assert.equal(expiredPair.type, 'rejected');
  assert.equal(expiredPair.action, 'pair-expired');

  // Valid pairing code succeeds
  nowMs = 20_000;
  const validPair = router.resolveInboundRoute(
    { kind: 'c2c', senderId: 'new-owner-7', content: '/pair 482913' },
    configWithPair,
  );
  assert.equal(validPair.type, 'paired');
  assert.equal(validPair.allowed, true);
  assert.equal(validPair.senderId, 'new-owner-7');

  // Verify QQBridge.handleInbound persists pairedOwners & clears pendingPairing
  let savedSettings = {
    qq: { ...configWithPair },
  };
  const sentReplies = [];
  const deliveredPayloads = [];
  const bridge = new QQBridge({
    router,
    getSettings: () => savedSettings,
    onSaveSettings: async (patch) => {
      savedSettings = { ...savedSettings, qq: { ...savedSettings.qq, ...patch.qq } };
    },
    onDeliverReply: async (payload) => {
      deliveredPayloads.push(payload);
      return { ok: true };
    },
  });
  bridge.bot = {
    sendText: async (_target, text) => {
      sentReplies.push(text);
      return { id: `out-${sentReplies.length}` };
    },
  };

  await bridge.handleInbound({
    kind: 'c2c',
    senderId: 'new-owner-7',
    content: '/pair 482913',
    replyTarget: { scope: 'c2c', targetId: 'new-owner-7', msgId: 'in-1' },
  });
  assert.equal(savedSettings.qq.pendingPairing, null);
  assert.equal(savedSettings.qq.pairedOwners.length, 1);
  assert.equal(savedSettings.qq.pairedOwners[0].openid, 'new-owner-7');

  // /allow and /deny mapping (default, explicit #A1, and quote-reply)
  const allowDefault = router.resolveInboundRoute(
    { kind: 'c2c', senderId: 'new-owner-7', content: '/allow' },
    savedSettings.qq,
  );
  assert.equal(allowDefault.type, 'action');
  assert.equal(allowDefault.action, 'allow');
  assert.equal(allowDefault.conversationId, 'conv-2');

  const allowTag = router.resolveInboundRoute(
    { kind: 'c2c', senderId: 'new-owner-7', content: '/allow #A1' },
    savedSettings.qq,
  );
  assert.equal(allowTag.type, 'action');
  assert.equal(allowTag.action, 'allow');
  assert.equal(allowTag.conversationId, 'conv-1');
  assert.equal(allowTag.routeReason, 'tag');

  const denyQuoted = router.resolveInboundRoute(
    {
      kind: 'c2c',
      senderId: 'new-owner-7',
      content: '/deny',
      raw: { message_reference: { message_id: 'msg-1' } },
    },
    savedSettings.qq,
  );
  assert.equal(denyQuoted.type, 'action');
  assert.equal(denyQuoted.action, 'deny');
  assert.equal(denyQuoted.conversationId, 'conv-1');
  assert.equal(denyQuoted.routeReason, 'quote');

  // Confirm/deny shortcut words also map cleanly
  const allowWord = router.resolveInboundRoute(
    { kind: 'c2c', senderId: 'new-owner-7', content: '允许' },
    savedSettings.qq,
  );
  assert.equal(allowWord.type, 'action');
  assert.equal(allowWord.action, 'allow');

  await bridge.handleInbound({
    kind: 'c2c',
    senderId: 'new-owner-7',
    content: '/deny #A1',
    replyTarget: { scope: 'c2c', targetId: 'new-owner-7', msgId: 'in-2' },
  });
  assert.deepEqual(deliveredPayloads.at(-1), {
    conversationId: 'conv-1',
    text: '/deny #A1',
    action: 'deny',
  });
});

test('Remote Push Only: Feishu/office webhooks remain push-only, local sound/desktop/takeover removed, and DND cross-midnight works', async () => {
  // Confirm local PC notification keys & methods are cleanly removed
  const normalized = normalizeSettings({
    sound: { enabled: true },
    desktop: { enabled: true, inAppToast: true },
    takeoverNativeNotifications: true,
    coexistence: { muteWhenGeminekoVoiceActive: true },
    webhooks: { feishu: 'https://open.feishu.cn/open-apis/bot/v2/hook/test-key' },
  });
  assert.equal('sound' in normalized, false);
  assert.equal('desktop' in normalized, false);
  assert.equal('takeoverNativeNotifications' in normalized, false);
  assert.equal('coexistence' in normalized, false);
  assert.equal(normalized.webhooks.feishu, 'https://open.feishu.cn/open-apis/bot/v2/hook/test-key');

  const monitor = new CdpMonitor();
  assert.equal(typeof monitor.playSoundOnPages, 'undefined');
  assert.equal(typeof monitor.showInAppToast, 'undefined');
  assert.equal(typeof monitor.syncAllPageSuppression, 'undefined');

  // Feishu & DingTalk webhooks push clean text/markdown payloads
  const pushed = [];
  const whRes = await sendWebhooks({
    event: {
      type: 'task_done',
      sessionTag: '#A1',
      sessionTitle: '整理周报',
      replyPreview: '已生成本周工作总结。',
      durationMs: 42_000,
    },
    settings: normalizeSettings({
      webhooks: {
        feishu: 'https://open.feishu.cn/open-apis/bot/v2/hook/test-key',
        dingtalk: 'https://oapi.dingtalk.com/robot/send?access_token=abc',
      },
    }),
    fetchImpl: async (url, init) => {
      pushed.push({ url, body: JSON.parse(init.body) });
      return new Response('{}', { status: 200 });
    },
  });
  assert.equal(whRes.length, 2);
  assert.equal(whRes.every((r) => r.ok), true);
  assert.equal(pushed[0].body.msg_type, 'text');
  assert.match(pushed[0].body.content.text, /整理周报/);
  assert.equal(pushed[1].body.msgtype, 'markdown');

  // DND cross-midnight evaluation (23:00 -> 07:30)
  const crossMidnight = { start: '23:00', end: '07:30' };
  assert.equal(isInDndWindow(crossMidnight, new Date(2026, 0, 1, 22, 59)), false);
  assert.equal(isInDndWindow(crossMidnight, new Date(2026, 0, 1, 23, 0)), true);
  assert.equal(isInDndWindow(crossMidnight, new Date(2026, 0, 1, 23, 45)), true);
  assert.equal(isInDndWindow(crossMidnight, new Date(2026, 0, 2, 2, 15)), true);
  assert.equal(isInDndWindow(crossMidnight, new Date(2026, 0, 2, 7, 29)), true);
  assert.equal(isInDndWindow(crossMidnight, new Date(2026, 0, 2, 7, 30)), false);
  assert.equal(isInDndWindow(crossMidnight, new Date(2026, 0, 2, 14, 0)), false);

  // Same-day DND window (12:00 -> 14:00)
  const sameDay = { start: '12:00', end: '14:00' };
  assert.equal(isInDndWindow(sameDay, new Date(2026, 0, 2, 11, 59)), false);
  assert.equal(isInDndWindow(sameDay, new Date(2026, 0, 2, 12, 30)), true);
  assert.equal(isInDndWindow(sameDay, new Date(2026, 0, 2, 14, 0)), false);

  // Invalid / equal windows return false
  assert.equal(isInDndWindow({ start: '22:00', end: '22:00' }, new Date(2026, 0, 2, 22, 0)), false);
  assert.equal(isInDndWindow({ start: '', end: '' }, new Date(2026, 0, 2, 22, 0)), false);
});

test('Manifest & Settings UI Hygiene: agy-plugin.json contract, zero external tags in settings.html, zero taskkill/Stop-Process', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'agy-plugin.json'), 'utf8'));
  const pkg = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'package.json'), 'utf8'));

  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.id, 'haoan33.agy-notify');
  assert.equal(manifest.type, 'node-cdp');
  assert.equal(manifest.version, pkg.version);
  assert.equal(manifest.hasSettings, true);
  assert.equal(manifest.settingsEntry, 'settings.html');
  assert.ok(fs.existsSync(path.join(PLUGIN_DIR, manifest.settingsEntry)));

  const bareRuntimes = new Set([
    'node', 'node.exe', 'python', 'python.exe', 'pythonw', 'pythonw.exe',
    'powershell', 'powershell.exe', 'pwsh', 'pwsh.exe', 'cmd', 'cmd.exe', 'wscript', 'wscript.exe',
  ]);
  const pm = String(manifest.processMatch || '').trim().toLowerCase();
  assert.ok(pm.length > 0 && !bareRuntimes.has(pm), `Unsafe processMatch: ${manifest.processMatch}`);
  assert.ok(pm.includes('haoan33.agy-notify'), 'processMatch must identify plugin path');

  // settings.html must have zero external http(s):// script, link, img, or remote fetch URLs
  // Only localhost/127.0.0.1 daemon endpoints and the explicit openExternalUrl('https://q.qq.com/') portal shortcut are allowed.
  const settingsHtml = fs.readFileSync(path.join(PLUGIN_DIR, 'settings.html'), 'utf8');
  assert.equal(/<(?:script|link|img|iframe|audio|source)\b[^>]*\b(?:src|href)\s*=\s*["']https?:\/\//i.test(settingsHtml), false);
  const allUrls = settingsHtml.match(/\bhttps?:\/\/[^\s"'`<>)]+/gi) || [];
  for (const url of allUrls) {
    assert.match(
      url,
      /^(?:https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/|$)|https:\/\/q\.qq\.com\/$)/i,
      `Unexpected external URL in settings.html: ${url}`,
    );
  }
  assert.match(settingsHtml, /id="btn-open-qq-platform"/);
  assert.match(settingsHtml, /openExternalUrl/);
  assert.match(settingsHtml, /class="help-circle"/);
  assert.match(settingsHtml, /class="help-popover"/);
  assert.equal(settingsHtml.includes('soundEnabled'), false);
  assert.equal(settingsHtml.includes('desktopEnabled'), false);
  assert.equal(settingsHtml.includes('takeoverNative'), false);

  // Zero taskkill / Stop-Process across plugin source files; zero powershell.exe in runtime files
  const runtimeFiles = [
    path.join(PLUGIN_DIR, 'index.mjs'),
    path.join(PLUGIN_DIR, 'settings.html'),
    ...fs.readdirSync(path.join(PLUGIN_DIR, 'lib'))
      .filter((f) => f.endsWith('.mjs'))
      .map((f) => path.join(PLUGIN_DIR, 'lib', f)),
  ];
  for (const filePath of [...runtimeFiles, path.join(PLUGIN_DIR, 'scripts', 'package.mjs')]) {
    const src = fs.readFileSync(filePath, 'utf8');
    assert.equal(/\btaskkill\b/i.test(src), false, `Found taskkill in ${filePath}`);
    assert.equal(/\bStop-Process\b/i.test(src), false, `Found Stop-Process in ${filePath}`);
  }
  for (const filePath of runtimeFiles) {
    const src = fs.readFileSync(filePath, 'utf8');
    assert.equal(/(?:execFile|exec|spawn)\s*\(\s*['"][^'"]*powershell/i.test(src), false, `Found powershell execution in ${filePath}`);
  }

  // Removed PC sound & native takeover files must not remain
  assert.equal(fs.existsSync(path.join(PLUGIN_DIR, 'lib', 'sound-engine.mjs')), false);
  assert.equal(fs.existsSync(path.join(PLUGIN_DIR, 'lib', 'native-notify-guard.mjs')), false);

  // normalizeSettings preserves default remote schema cleanly
  const normalized = normalizeSettings({});
  assert.equal(normalized.qq.requirePairing, true);
  assert.equal(normalized.notificationTemplate.preset, 'clean');
});

test('TranscriptWatcher & QQBridge Wakeup Fallback: handles partial lines, non-subagent words, and C2C sendWakeup fallback', async (t) => {
  const brainDir = makeTempDir('agy-notify-brain-');
  t.after(() => fs.rmSync(brainDir, { recursive: true, force: true }));

  const convDir = path.join(brainDir, 'conv-normal-1', '.system_generated', 'logs');
  fs.mkdirSync(convDir, { recursive: true });
  const logFile = path.join(convDir, 'transcript.jsonl');
  // Initial line mentions "subagent" in normal user prompt -> must NOT misclassify as subagent
  fs.writeFileSync(
    logFile,
    JSON.stringify({ type: 'USER_INPUT', source: 'USER_EXPLICIT', content: 'Discuss subagent architecture', created_at: '2026-12-03T10:00:00Z' }) + '\n',
    'utf8',
  );

  const events = [];
  const tw = new TranscriptWatcher({ brainDir, onEvent: (e) => events.push(e) });
  tw.scanOnce({ notifySubagents: false });
  assert.equal(events.length, 0);

  // Append partial JSON line without trailing newline
  const partialLine = JSON.stringify({ type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-03T10:00:10Z', content: 'done' });
  const splitAt = Math.floor(partialLine.length / 2);
  fs.appendFileSync(logFile, partialLine.slice(0, splitAt), 'utf8');
  tw.scanOnce({ notifySubagents: false });
  assert.equal(events.length, 0);

  // Complete the line with newline -> must emit task_done without losing the record
  fs.appendFileSync(logFile, partialLine.slice(splitAt) + '\n', 'utf8');
  tw.scanOnce({ notifySubagents: false });
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'task_done');

  // QQBridge wakeup fallback when proactive sendText fails
  const router = new SessionRouter();
  const bridge = new QQBridge({
    router,
    getSettings: () => ({ qq: makePairedConfig({ appId: '123', appSecret: 'sec' }) }),
  });
  let wakeupCalls = 0;
  bridge.bot = {
    sendText: async () => { throw new Error('proactive quota exceeded'); },
    sendWakeup: async (_target, _text) => {
      wakeupCalls += 1;
      return { id: 'wakeup-msg-1' };
    },
  };
  const pushRes = await bridge.notifyOwners({
    type: 'task_done',
    conversationId: 'conv-normal-1',
    sessionTitle: 'Test',
    summary: 'Done',
  });
  assert.equal(wakeupCalls, 1);
  assert.equal(pushRes.length, 1);
  assert.equal(pushRes[0].ok, true);
  assert.equal(pushRes[0].method, 'wakeup');
});

test('Notification Templates: Chinese durations, clean titles without XML tags, presets, and custom template', () => {
  assert.equal(formatDuration(45_000), '45秒');
  assert.equal(formatDuration(855_000), '14分15秒');
  assert.equal(formatDuration(3_900_000), '1小时5分');

  const baseEvent = {
    type: 'task_done',
    sessionTag: '#A2',
    sessionTitle: '<USER_REQUEST> 帮我整理一下桌面文件 </USER_REQUEST>',
    replyPreview: '已经按类型分类放到 D 盘桌面新文件夹。',
    durationMs: 855_000,
    timestamp: '2026-12-03T15:20:00Z',
  };

  // Default clean preset strips XML tags and avoids redundant English words
  const cleanOut = formatNotificationContent(baseEvent, normalizeSettings({}));
  assert.match(cleanOut.title, /^✅ 任务已完成 · #A2$/);
  assert.equal(cleanOut.body.includes('<USER_REQUEST>'), false);
  assert.equal(cleanOut.body.includes('Antigravity'), false);
  assert.match(cleanOut.body, /会话名称：帮我整理一下桌面文件/);
  assert.match(cleanOut.body, /摘要：已经按类型分类放到 D 盘桌面新文件夹。/);
  assert.match(cleanOut.body, /耗时：14分15秒/);
  assert.match(cleanOut.qqText, /直接回复可继续/);

  // Minimal preset omits footer when includeActionHint is false
  const minimalOut = formatNotificationContent(
    baseEvent,
    normalizeSettings({
      notificationTemplate: { preset: 'minimal', includeActionHint: false },
    }),
  );
  assert.equal(minimalOut.qqText.includes('长按引用'), false);
  assert.match(minimalOut.body, /会话名称：帮我整理一下桌面文件 · 14分15秒/);

  // Detailed preset includes emoji markers & clock time
  const detailedOut = formatNotificationContent(
    baseEvent,
    normalizeSettings({
      notificationTemplate: { preset: 'detailed', includeActionHint: true },
    }),
  );
  assert.match(detailedOut.body, /📌 会话名称：帮我整理一下桌面文件/);
  assert.match(detailedOut.body, /🕒 时间：\d{2}:\d{2}/);

  // Custom preset substitutes variables and drops blank optional lines
  const customOut = formatNotificationContent(
    { ...baseEvent, durationMs: 0 },
    normalizeSettings({
      notificationTemplate: {
        preset: 'custom',
        customTitle: '[{编号}] {状态}',
        customBody: '项目会话：{对话名}\n耗时：{耗时}\n完成内容：{摘要}',
        includeActionHint: false,
      },
    }),
  );
  assert.equal(customOut.title, '[#A2] 任务已完成');
  assert.equal(customOut.body.includes('耗时：'), false);
  assert.match(customOut.body, /项目会话：帮我整理一下桌面文件/);
  assert.match(customOut.body, /完成内容：已经按类型分类放到 D 盘桌面新文件夹。/);
});

test('QQ Official Commands & Chat Mode: /help keyboard fallback, /projects, /sessions, /chat draft binding, /use #S1, and /exit', async () => {
  const router = new SessionRouter();
  const openedChats = [];
  const switchedSessions = [];
  const delivered = [];
  const bridge = new QQBridge({
    router,
    getSettings: () => ({ qq: makePairedConfig({ appId: '123', appSecret: 'sec' }) }),
    onListProjectsAndSessions: async () => ({
      ok: true,
      projects: [
        { name: '工作项目 Alpha', projectId: 'proj-alpha' },
        { name: '个人脚本库', projectId: 'proj-beta' },
      ],
      sessions: [
        { conversationId: 'hist-conv-1', title: '修复登录跳转 Bug' },
        { conversationId: 'hist-conv-2', title: '整理桌面文件' },
      ],
    }),
    onOpenNewChat: async (opts) => {
      openedChats.push(opts);
      return {
        ok: true,
        isDraft: true,
        projectId: opts.projectId || '',
        projectName: opts.projectName || '',
        conversationId: '',
        title: opts.projectName ? `${opts.projectName} · 新对话` : '全新聊天对话',
      };
    },
    onSwitchToSession: async ({ conversationId }) => {
      switchedSessions.push(conversationId);
      return { ok: true, conversationId, title: '修复登录跳转 Bug' };
    },
    onDeliverReply: async (payload) => {
      delivered.push(payload);
      return {
        ok: true,
        conversationId: payload.conversationId || 'new-chat-cid-99',
        title: 'QQ 新建测试对话',
      };
    },
  });

  const sentMsgs = [];
  bridge.bot = {
    sendTextWithKeyboard: async () => { throw new Error('keyboard permission denied'); },
    sendText: async (_target, text) => {
      sentMsgs.push(text);
      return { id: `m-${sentMsgs.length}` };
    },
    sendTyping: async () => ({}),
  };

  // 1. /help attempts keyboard and gracefully falls back to humanized sendText menu
  await bridge.handleInbound({
    kind: 'c2c',
    senderId: 'owner-openid-1',
    content: '/help',
    replyTarget: { scope: 'c2c', targetId: 'owner-openid-1', msgId: 'in-help' },
  });
  assert.equal(bridge.keyboardUnsupported, true);
  assert.match(sentMsgs.at(-1), /\/chat/);
  assert.match(sentMsgs.at(-1), /\/projects/);

  // 2. /projects lists live #P1 / #P2, then /chat #P1 enters project chat draft
  await bridge.handleInbound({
    kind: 'c2c',
    senderId: 'owner-openid-1',
    content: '/projects',
    replyTarget: { scope: 'c2c', targetId: 'owner-openid-1', msgId: 'in-proj' },
  });
  assert.match(sentMsgs.at(-1), /#P1 · (?:📁 )?工作项目 Alpha/);

  await bridge.handleInbound({
    kind: 'c2c',
    senderId: 'owner-openid-1',
    content: '/chat #P1',
    replyTarget: { scope: 'c2c', targetId: 'owner-openid-1', msgId: 'in-chat-p1' },
  });
  assert.equal(openedChats.at(-1).projectId, 'proj-alpha');
  assert.equal(router.chatMode.active, true);
  assert.equal(router.chatMode.isDraft, true);

  // 3. First chat message delivers to draft composer and captures newly created conversationId
  await bridge.handleInbound({
    kind: 'c2c',
    senderId: 'owner-openid-1',
    content: '帮我看下这个项目怎么启动',
    replyTarget: { scope: 'c2c', targetId: 'owner-openid-1', msgId: 'in-msg-1' },
  });
  assert.equal(delivered.at(-1).allowDraft, true);
  assert.equal(router.chatMode.conversationId, 'new-chat-cid-99');
  assert.equal(router.chatMode.isDraft, false);

  // 4. AI completion forwards fullReply conversationally in active Chat Mode
  await bridge.notifyOwners({
    type: 'task_done',
    conversationId: 'new-chat-cid-99',
    sessionTitle: 'QQ 新建测试对话',
    fullReply: '运行 npm start 就可以启动了。',
    replyPreview: '运行 npm start 就可以启动了。',
  });
  assert.match(sentMsgs.at(-1), /运行 npm start 就可以启动了。/);
  assert.match(sentMsgs.at(-1), /\/exit/);

  // 5. /sessions + /use #S1 switches into historical conversation, /exit leaves chat mode
  await bridge.handleInbound({
    kind: 'c2c',
    senderId: 'owner-openid-1',
    content: '/sessions',
    replyTarget: { scope: 'c2c', targetId: 'owner-openid-1', msgId: 'in-sess' },
  });
  assert.match(sentMsgs.at(-1), /#S1 · (?:\[.*?\]\s+)?修复登录跳转 Bug/);

  await bridge.handleInbound({
    kind: 'c2c',
    senderId: 'owner-openid-1',
    content: '/use #S1',
    replyTarget: { scope: 'c2c', targetId: 'owner-openid-1', msgId: 'in-use-s1' },
  });
  assert.equal(switchedSessions.at(-1), 'hist-conv-1');
  assert.equal(router.chatMode.conversationId, 'hist-conv-1');

  await bridge.handleInbound({
    kind: 'c2c',
    senderId: 'owner-openid-1',
    content: '/exit',
    replyTarget: { scope: 'c2c', targetId: 'owner-openid-1', msgId: 'in-exit' },
  });
  assert.equal(router.chatMode.active, false);
  assert.match(sentMsgs.at(-1), /退出聊天模式/);
});

test('Anti-Spam TaskDone Settle & Router Persistence: cancels mid-turn task_done on subsequent tool steps and persists router state across restarts', async (t) => {
  const tmpDir = makeTempDir('agy-notify-settle-');
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const brainDir = path.join(tmpDir, 'brain');
  const convLogDir = path.join(brainDir, 'conv-multi-step', '.system_generated', 'logs');
  fs.mkdirSync(convLogDir, { recursive: true });
  const logFile = path.join(convLogDir, 'transcript.jsonl');
  fs.writeFileSync(
    logFile,
    JSON.stringify({ type: 'USER_INPUT', source: 'USER_EXPLICIT', content: '多步骤任务测试', created_at: '2026-12-03T15:00:00Z' }) + '\n',
    'utf8',
  );

  const emitted = [];
  const monitor = new CdpMonitor({
    brainDir,
    taskDoneSettleBgMs: 60,
    taskDoneSettleActiveMs: 40,
    onEvent: (ev) => emitted.push(ev),
  });
  monitor.transcriptWatcher.scanOnce({ notifySubagents: false });

  // Sub-step 1 finishes with tc=0, then 20ms later another tool step arrives -> MUST cancel sub-step 1 notification
  fs.appendFileSync(
    logFile,
    JSON.stringify({ type: 'PLANNER_RESPONSE', status: 'DONE', content: '先看下配置', created_at: '2026-12-03T15:00:05Z' }) + '\n',
    'utf8',
  );
  monitor.transcriptWatcher.scanOnce({ notifySubagents: false });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(emitted.length, 0);

  fs.appendFileSync(
    logFile,
    JSON.stringify({ type: 'PLANNER_RESPONSE', status: 'DONE', tool_calls: [{ name: 'run_command' }], created_at: '2026-12-03T15:00:07Z' }) + '\n',
    'utf8',
  );
  monitor.transcriptWatcher.scanOnce({ notifySubagents: false });
  await new Promise((r) => setTimeout(r, 70));
  assert.equal(emitted.length, 0);

  // Final reply settles with no further steps -> emits ONCE cleanly
  fs.appendFileSync(
    logFile,
    JSON.stringify({ type: 'PLANNER_RESPONSE', status: 'DONE', content: '全部修改好了。', created_at: '2026-12-03T15:00:15Z' }) + '\n',
    'utf8',
  );
  monitor.transcriptWatcher.scanOnce({ notifySubagents: false });
  await new Promise((r) => setTimeout(r, 90));
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].type, 'task_done');
  assert.equal(emitted[0].replyPreview, '全部修改好了。');

  // Duplicate CDP transition for same turn must be suppressed
  monitor.handleMonitorEvent({
    type: 'task_done',
    conversationId: 'conv-multi-step',
    sessionTitle: '多步骤任务测试',
    source: 'cdp',
  });
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(emitted.length, 1);

  // Router state persistence across restart
  const stateFile = path.join(tmpDir, 'router-state.json');
  const router1 = new SessionRouter({ stateFile });
  router1.registerNotifiedSession({
    conversationId: 'conv-persist-1',
    title: '持久化会话',
    qqMsgId: 'qq-old-99',
  });
  router1.enterChatMode({ conversationId: 'conv-persist-1', title: '持久化会话' });

  const router2 = new SessionRouter({ stateFile });
  const qRoute = router2.resolveInboundRoute(
    {
      kind: 'c2c',
      senderId: 'owner-openid-1',
      content: '重启后还能引用回复',
      raw: { message_reference: { message_id: 'qq-old-99' } },
    },
    makePairedConfig(),
  );
  assert.equal(qRoute.conversationId, 'conv-persist-1');
  assert.equal(router2.chatMode.active, true);
});

test('QQ Media/Files Forwarding & Conversations New Chat: downloads image/video/file attachments and attaches via DOM.setFileInputFiles, and global /chat forces outside-of-project', async (t) => {
  const tmpDir = makeTempDir('agy-notify-media-');
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const inboxDir = path.join(tmpDir, 'qq-inbox');
  const router = new SessionRouter();
  router.registerNotifiedSession({ conversationId: 'conv-media-1', title: '图片测试会话' });

  const delivered = [];
  const fakePng = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  const fakeMp4 = Buffer.from('00000018667479706d703432', 'hex');
  const bridge = new QQBridge({
    router,
    inboxDir,
    getSettings: () => ({ qq: makePairedConfig({ appId: '123', appSecret: 'sec' }) }),
    fetchImpl: async (url) => {
      const body = String(url).includes('video') ? fakeMp4 : fakePng;
      return new Response(body, { status: 200 });
    },
    onDeliverReply: async (payload) => {
      delivered.push(payload);
      return { ok: true, conversationId: payload.conversationId };
    },
  });
  const replies = [];
  bridge.bot = {
    sendText: async (_t, text) => {
      replies.push(text);
      return { id: `m-${replies.length}` };
    },
  };

  // Image + Video + File with empty caption must NOT be dropped as 'empty'
  await bridge.handleInbound({
    kind: 'c2c',
    senderId: 'owner-openid-1',
    content: '',
    attachments: [
      { content_type: 'image/png', url: 'https://cdn.example.com/pic.png', filename: 'screenshot.png' },
      { content_type: 'video/mp4', url: 'https://cdn.example.com/video.mp4' },
    ],
    replyTarget: { scope: 'c2c', targetId: 'owner-openid-1', msgId: 'in-media-1' },
  });
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].files.length, 2);
  assert.ok(fs.existsSync(delivered[0].files[0]));
  assert.ok(delivered[0].files[1].endsWith('.mp4'));
  assert.match(replies.at(-1), /附带 2 个文件\/媒体/);

  // CdpMonitor.attachFilesToPage invokes DOM.setFileInputFiles
  const cdpCalls = [];
  const monitor = new CdpMonitor();
  monitor.sendPageCmd = async (_page, method, params) => {
    cdpCalls.push({ method, params });
    if (method === 'DOM.getDocument') return { root: { nodeId: 1 } };
    if (method === 'DOM.querySelector') return { nodeId: 42 };
    if (method === 'DOM.setFileInputFiles') return {};
    return null;
  };
  const attachRes = await monitor.attachFilesToPage({ targetId: 'p1', ready: true }, delivered[0].files);
  assert.equal(attachRes.ok, true);
  assert.equal(attachRes.attachedCount, 2);
  assert.equal(cdpCalls.at(-1).method, 'DOM.setFileInputFiles');
  assert.equal(cdpCalls.at(-1).params.nodeId, 42);

  // Global openNewChat navigates explicitly to /?project=outside-of-project when standalone URL isn't active
  const navCalls = [];
  monitor.pages.set('p1', {
    targetId: 'p1',
    ready: true,
    state: { focused: true, hasComposer: true, conversationId: 'old-cid' },
  });
  monitor.evalOnPage = async (_page, expr) => {
    if (expr.includes('new-conversation-button')) return { ok: true, via: 'new-conversation-button', origin: 'https://127.0.0.1:8865' };
    if (expr.includes('clickedConversations')) return { clickedConversations: false, href: 'https://127.0.0.1:8865/?project=some-proj', origin: 'https://127.0.0.1:8865' };
    return { ok: true, hasComposer: true, conversationId: '' };
  };
  monitor.sendPageCmd = async (_page, method, params) => {
    navCalls.push({ method, params });
    return {};
  };
  const openRes = await monitor.openNewChat({});
  assert.equal(openRes.ok, true);
  assert.equal(openRes.projectId, 'outside-of-project');
  assert.equal(navCalls[0].method, 'Page.navigate');
  assert.equal(navCalls[0].params.url, 'https://127.0.0.1:8865/?project=outside-of-project');
});

test('13. Unified Conversations + Projects selector and two-step /sessions #P1 -> /use #S1 filtering', async () => {
  const switchCalls = [];
  const openCalls = [];
  const router = new SessionRouter();
  const bridge = new QQBridge({
    router,
    getSettings: () => ({ qq: makePairedConfig({ appId: '123', appSecret: 'sec' }) }),
    onListProjectsAndSessions: async () => ({
      ok: true,
      projects: [
        { projectId: 'outside-of-project', name: '💬 普通对话 (Conversations)', isStandalone: true, sessionCount: 2, latestSec: 500 },
        { projectId: 'proj-alpha', name: 'AlphaApp', isStandalone: false, sessionCount: 2, latestSec: 400 },
        { projectId: 'proj-beta', name: 'BetaTool', isStandalone: false, sessionCount: 1, latestSec: 300 },
      ],
      sessions: [
        { conversationId: 'conv-free-1', title: '闲聊问题一', projectId: 'outside-of-project', projectName: '💬 普通对话 (Conversations)', isStandalone: true, secs: 500 },
        { conversationId: 'conv-alpha-1', title: 'Alpha 登录修复', projectId: 'proj-alpha', projectName: 'AlphaApp', isStandalone: false, secs: 400 },
        { conversationId: 'conv-beta-1', title: 'Beta 打包脚本', projectId: 'proj-beta', projectName: 'BetaTool', isStandalone: false, secs: 300 },
        { conversationId: 'conv-alpha-2', title: 'Alpha 首页样式', projectId: 'proj-alpha', projectName: 'AlphaApp', isStandalone: false, secs: 200 },
      ],
    }),
    onSwitchToSession: async (opts) => {
      switchCalls.push(opts);
      return { ok: true, conversationId: opts.conversationId };
    },
    onOpenNewChat: async (opts) => {
      openCalls.push(opts);
      return { ok: true, conversationId: '' };
    },
  });
  const replies = [];
  bridge.bot = {
    sendText: async (_t, text) => {
      replies.push(text);
      return { id: `m-${replies.length}` };
    },
  };

  // /projects merges standalone Conversations + workspace projects with counts
  await bridge.handleInbound({
    kind: 'c2c',
    senderId: 'owner-openid-1',
    content: '/projects',
    replyTarget: { scope: 'c2c', targetId: 'owner-openid-1', msgId: 'p-1' },
  });
  assert.match(replies.at(-1), /#P1 · 💬 普通对话 \(Conversations\)（2条对话）/);
  assert.match(replies.at(-1), /#P2 · 📁 AlphaApp（2条对话）/);
  assert.match(replies.at(-1), /\/sessions #P1/);

  // /sessions with no arg shows group step + cross-project sessions
  await bridge.handleInbound({
    kind: 'c2c',
    senderId: 'owner-openid-1',
    content: '/sessions',
    replyTarget: { scope: 'c2c', targetId: 'owner-openid-1', msgId: 's-1' },
  });
  assert.match(replies.at(-1), /第一步 · 先选普通对话或项目分组/);
  assert.match(replies.at(-1), /\[AlphaApp\] Alpha 登录修复/);

  // /sessions #P2 scopes #S1..#S2 strictly to AlphaApp
  await bridge.handleInbound({
    kind: 'c2c',
    senderId: 'owner-openid-1',
    content: '/sessions #P2',
    replyTarget: { scope: 'c2c', targetId: 'owner-openid-1', msgId: 's-2' },
  });
  assert.match(replies.at(-1), /「AlphaApp」里的历史对话（共 2 条）/);
  assert.match(replies.at(-1), /#S1 · Alpha 登录修复/);
  assert.match(replies.at(-1), /#S2 · Alpha 首页样式/);
  assert.doesNotMatch(replies.at(-1), /Beta 打包脚本/);

  // /use #S2 right after /sessions #P2 must open Alpha 首页样式 (not global #S2) with projectId='proj-alpha'
  await bridge.handleInbound({
    kind: 'c2c',
    senderId: 'owner-openid-1',
    content: '/use #S2',
    replyTarget: { scope: 'c2c', targetId: 'owner-openid-1', msgId: 'u-1' },
  });
  assert.equal(switchCalls.at(-1).conversationId, 'conv-alpha-2');
  assert.equal(switchCalls.at(-1).projectId, 'proj-alpha');
  assert.match(replies.at(-1), /Alpha 首页样式/);

  // /sessions 普通对话 filters standalone conversations
  await bridge.handleInbound({
    kind: 'c2c',
    senderId: 'owner-openid-1',
    content: '/sessions 普通对话',
    replyTarget: { scope: 'c2c', targetId: 'owner-openid-1', msgId: 's-3' },
  });
  assert.match(replies.at(-1), /「💬 普通对话 \(Conversations\)」里的历史对话/);
  assert.match(replies.at(-1), /#S1 · 闲聊问题一/);

  // /chat #P1 on standalone group invokes global standalone onOpenNewChat({})
  await bridge.handleInbound({
    kind: 'c2c',
    senderId: 'owner-openid-1',
    content: '/chat #P1',
    replyTarget: { scope: 'c2c', targetId: 'owner-openid-1', msgId: 'c-1' },
  });
  assert.deepEqual(openCalls.at(-1), {});
  assert.match(replies.at(-1), /普通对话 \(Conversations\)/);
});

test('14. Background backend RPC delivery (no foreground switch / no Page.navigate) & strict SYSTEM_SDK subagent filtering', async (t) => {
  // A. Subagent starting with SYSTEM_SDK SYSTEM_MESSAGE (like browser subagent) must be filtered out
  const brainDir = makeTempDir('agy-notify-subfilter-');
  t.after(() => fs.rmSync(brainDir, { recursive: true, force: true }));
  const subDir = path.join(brainDir, 'sub-browser-1', '.system_generated', 'logs');
  fs.mkdirSync(subDir, { recursive: true });
  const subLog = path.join(subDir, 'transcript.jsonl');
  fs.writeFileSync(
    subLog,
    JSON.stringify({ step_index: 0, source: 'SYSTEM_SDK', type: 'SYSTEM_MESSAGE', status: 'DONE', content: 'System prompt for subagent' }) + '\n',
    'utf8',
  );
  const subEvents = [];
  const tw = new TranscriptWatcher({ brainDir, onEvent: (e) => subEvents.push(e) });
  tw.scanOnce({ notifySubagents: false });
  fs.appendFileSync(
    subLog,
    JSON.stringify({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', content: 'subagent done' }) + '\n',
    'utf8',
  );
  tw.scanOnce({ notifySubagents: false });
  assert.equal(subEvents.length, 0);

  // B. CdpMonitor delivers text + PNG media + approval to a background session via React Fiber ctx without Page.navigate
  const tmpImg = path.join(brainDir, 'test-pic.png');
  fs.writeFileSync(tmpImg, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2fcAAAAASUVORK5CYII=', 'base64'));

  const rpcCalls = [];
  const fakeCtx = {
    startCascade: async (arg) => {
      rpcCalls.push({ fn: 'startCascade', arg });
      return { cascadeId: arg.cascadeId };
    },
    sendUserCascadeMessage: async (arg) => {
      rpcCalls.push({ fn: 'sendUserCascadeMessage', arg });
      return {};
    },
    getCascadeTrajectory: async ({ cascadeId }) => {
      rpcCalls.push({ fn: 'getCascadeTrajectory', cascadeId });
      if (cascadeId === 'bg-conv-99') {
        return {
          trajectory: {
            trajectoryId: 'traj-99',
            steps: [
              { type: 'USER_INPUT', status: 'DONE' },
              {
                type: 'RUN_COMMAND',
                status: 'WAITING',
                requestedInteraction: { interaction: { case: 'runCommand' } },
              },
            ],
          },
        };
      }
      return null;
    },
    handleCascadeUserInteraction: async (cascadeId, interaction) => {
      rpcCalls.push({ fn: 'handleCascadeUserInteraction', cascadeId, interaction });
      return {};
    },
  };
  const fakeStore = {
    getState: () => ({
      modelSelection: { default: { model: 1525 } },
      trajectorySummaries: {
        summaries: {
          'bg-conv-99': { summary: '后台任务会话', trajectoryMetadata: { projectId: 'outside-of-project' } },
          'sub-known-1': { summary: '', trajectoryMetadata: { parentConversationId: 'bg-conv-99', nestingDepth: 1 } },
        },
      },
    }),
  };
  const rootFiber = {
    memoizedProps: { value: fakeCtx, store: fakeStore },
    child: null,
    sibling: null,
    return: null,
  };
  const fakeDoc = {
    getElementById: () => ({ __reactFiber$test: rootFiber }),
    querySelector: () => null,
    querySelectorAll: () => [],
    body: { firstElementChild: { __reactFiber$test: rootFiber } },
  };
  const evalCtx = vm.createContext({
    document: fakeDoc,
    window: {},
    atob: (b64) => Buffer.from(b64, 'base64').toString('binary'),
    Uint8Array,
    MouseEvent: class {},
  });

  const droppedEvents = [];
  const monitor = new CdpMonitor({
    getSettings: () => ({ notifySubagents: false }),
    onEvent: (ev) => droppedEvents.push(ev),
  });
  monitor.knownSubagentIds.add('sub-known-1');
  monitor.pages.set('main-win', {
    targetId: 'main-win',
    ready: true,
    state: { focused: true, conversationId: 'foreground-other-conv', hasComposer: true },
  });
  let pageNavCalls = 0;
  monitor.sendPageCmd = async (_p, method) => {
    if (method === 'Page.navigate') pageNavCalls += 1;
    return {};
  };
  monitor.evalOnPage = async (_p, expr) => await vm.runInContext(expr, evalCtx);

  // Subagent in knownSubagentIds must NOT emit events
  monitor.handleMonitorEvent({ type: 'task_done', conversationId: 'sub-known-1', source: 'cdp' });
  assert.equal(droppedEvents.length, 0);

  // Open standalone /chat directly via startCascade without Page.navigate
  const newChatRes = await monitor.openNewChat({});
  assert.equal(newChatRes.ok, true);
  assert.equal(newChatRes.backendDirect, true);
  assert.equal(newChatRes.projectId, 'outside-of-project');
  assert.ok(newChatRes.conversationId.length >= 16);
  assert.equal(pageNavCalls, 0);

  // Switch to background session verifies backend existence without Page.navigate white-screen reload
  const swRes = await monitor.switchToSession({ conversationId: 'bg-conv-99' });
  assert.equal(swRes.ok, true);
  assert.equal(swRes.backgroundReady, true);
  assert.equal(pageNavCalls, 0);

  // Send text + image to background session directly via sendUserCascadeMessage (no tab switch needed)
  const sendRes = await monitor.deliverReplyToSession({
    conversationId: 'bg-conv-99',
    text: '在后台接着跑吧',
    files: [tmpImg],
  });
  assert.equal(sendRes.ok, true);
  assert.equal(sendRes.method, 'backend-cascade-message');
  const sentRpc = rpcCalls.find((c) => c.fn === 'sendUserCascadeMessage');
  assert.equal(sentRpc.arg.cascadeId, 'bg-conv-99');
  assert.equal(sentRpc.arg.items[0].chunk.value, '在后台接着跑吧');
  assert.equal(sentRpc.arg.media.length, 1);
  assert.equal(sentRpc.arg.media[0].mimeType, 'image/png');
  assert.equal(sentRpc.arg.cascadeConfig.plannerConfig.planModel, 1525);
  assert.equal(sentRpc.arg.cascadeConfig.plannerConfig.plannerTypeConfig.case, 'conversational');
  assert.equal(pageNavCalls, 0);

  // Approve background waiting step directly via handleCascadeUserInteraction
  const allowRes = await monitor.deliverReplyToSession({
    conversationId: 'bg-conv-99',
    action: 'allow',
  });
  assert.equal(allowRes.ok, true);
  assert.equal(allowRes.method, 'backend-interaction');
  const intRpc = rpcCalls.find((c) => c.fn === 'handleCascadeUserInteraction');
  assert.equal(intRpc.cascadeId, 'bg-conv-99');
  assert.equal(intRpc.interaction.stepIndex, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(intRpc.interaction.interaction)), { case: 'runCommand', value: { confirm: true } });
});

test('15. Pure backend trajectory monitoring (local backend=1, RUNNING->IDLE fullReply extraction, & waiting approval)', async () => {
  let currentSummary = {
    summary: '底层聊天测试',
    status: 1,
    stepCount: 0,
    waitingSteps: [],
    cloud: false,
    lastModifiedTime: { seconds: 100 },
    trajectoryMetadata: { projectId: 'outside-of-project' },
  };
  let trajectorySteps = [];
  const startCalls = [];
  const fakeCtx = {
    startCascade: async (arg) => {
      startCalls.push(arg);
      return { cascadeId: arg.cascadeId };
    },
    sendUserCascadeMessage: async () => ({}),
    getCascadeTrajectory: async () => ({
      trajectory: { trajectoryId: 'traj-local-1', steps: trajectorySteps },
    }),
    handleCascadeUserInteraction: async () => ({}),
  };
  const fakeStore = {
    getState: () => ({
      modelSelection: { default: { model: 1525 } },
      trajectorySummaries: {
        summaries: { 'local-chat-1': currentSummary },
      },
    }),
  };
  const rootFiber = {
    memoizedProps: { value: fakeCtx, store: fakeStore },
    child: null,
    sibling: null,
    return: null,
  };
  const fakeDoc = {
    getElementById: () => ({ __reactFiber$test: rootFiber }),
    querySelector: () => null,
    querySelectorAll: () => [],
    body: { firstElementChild: { __reactFiber$test: rootFiber } },
  };
  const evalCtx = vm.createContext({ document: fakeDoc, window: {}, MouseEvent: class {} });

  const emitted = [];
  const monitor = new CdpMonitor({
    getSettings: () => ({ notifySubagents: false }),
    taskDoneSettleActiveMs: 25,
    taskDoneSettleBgMs: 40,
    onEvent: (ev) => emitted.push(ev),
  });
  monitor.pages.set('main-win', {
    targetId: 'main-win',
    ready: true,
    state: { focused: true, conversationId: 'other-foreground-conv', hasComposer: true },
  });
  monitor.evalOnPage = async (_p, expr) => await vm.runInContext(expr, evalCtx);

  // 1. /chat creates standalone conversation with explicit local backend=1
  const newChat = await monitor.openNewChat({});
  assert.equal(newChat.ok, true);
  assert.equal(startCalls[0].backend, 1);

  // 2. First poll seeds baseline without firing historical events
  await monitor.pollBackendTrajectories();
  assert.equal(emitted.length, 0);

  // 3. Running -> waiting approval -> running -> IDLE with full plannerResponse text
  currentSummary = { ...currentSummary, status: 2, stepCount: 2, lastModifiedTime: { seconds: 101 } };
  await monitor.pollBackendTrajectories();

  trajectorySteps = [
    { type: 14, step: { case: 'userInput' } },
    { type: 21, status: 9, requestedInteraction: { interaction: { case: 'runCommand' } } },
  ];
  currentSummary = { ...currentSummary, status: 2, stepCount: 2, waitingSteps: [{ stepIndex: 1 }], lastModifiedTime: { seconds: 102 } };
  await monitor.pollBackendTrajectories();
  assert.equal(emitted.some((e) => e.type === 'approval_requested' && e.conversationId === 'local-chat-1'), true);

  trajectorySteps = [
    { type: 14, step: { case: 'userInput' } },
    { type: 21, status: 3 },
    { type: 15, status: 3, step: { case: 'plannerResponse', value: { response: '你好！我已经完全通过底层接口收到并回复你啦。' } } },
  ];
  currentSummary = { ...currentSummary, status: 1, stepCount: 3, waitingSteps: [], lastModifiedTime: { seconds: 105 } };
  await monitor.pollBackendTrajectories();
  await new Promise((r) => setTimeout(r, 80));

  const done = emitted.find((e) => e.type === 'task_done' && e.conversationId === 'local-chat-1');
  assert.ok(done, 'Expected task_done emitted from backend-rpc');
  assert.equal(done.source, 'backend-rpc');
  assert.equal(done.fullReply, '你好！我已经完全通过底层接口收到并回复你啦。');
});

test('16. Zero-click native switchToSession & effortless bare-digit / zero-# QQ selection', async () => {
  const switched = [];
  const opened = [];
  const delivered = [];
  const router = new SessionRouter();
  const bridge = new QQBridge({
    router,
    getSettings: () => ({ qq: makePairedConfig({ appId: '123', appSecret: 'sec' }) }),
    onListProjectsAndSessions: async () => ({
      ok: true,
      projects: [
        { projectId: 'outside-of-project', name: '💬 普通对话 (Conversations)', isStandalone: true, sessionCount: 1, latestSec: 500 },
        { projectId: 'proj-2', name: 'DemoProj', isStandalone: false, sessionCount: 2, latestSec: 400 },
      ],
      sessions: [
        { conversationId: 'c-1', title: '普通会话A', projectId: 'outside-of-project', projectName: '💬 普通对话 (Conversations)', isStandalone: true, secs: 500 },
        { conversationId: 'c-2', title: '项目会话B', projectId: 'proj-2', projectName: 'DemoProj', isStandalone: false, secs: 400 },
        { conversationId: 'c-3', title: '项目会话C', projectId: 'proj-2', projectName: 'DemoProj', isStandalone: false, secs: 300 },
      ],
    }),
    onSwitchToSession: async (opts) => {
      switched.push(opts);
      return { ok: true, conversationId: opts.conversationId };
    },
    onOpenNewChat: async (opts) => {
      opened.push(opts);
      return { ok: true, conversationId: 'new-proj-cid' };
    },
    onDeliverReply: async (payload) => {
      delivered.push(payload);
      return { ok: true, conversationId: payload.conversationId };
    },
  });
  const replies = [];
  bridge.bot = {
    sendText: async (_t, text) => {
      replies.push(text);
      return { id: `m-${replies.length}` };
    },
  };

  // A. Click/send /sessions then reply bare "2" (no /use, no #, no S!) -> enters #S2 immediately
  await bridge.handleInbound({ kind: 'c2c', senderId: 'owner-openid-1', content: '/sessions', replyTarget: { scope: 'c2c', targetId: 'owner-openid-1', msgId: 'q1' } });
  await bridge.handleInbound({ kind: 'c2c', senderId: 'owner-openid-1', content: '2', replyTarget: { scope: 'c2c', targetId: 'owner-openid-1', msgId: 'q2' } });
  assert.equal(switched.at(-1).conversationId, 'c-2');
  assert.equal(router.chatMode.active, true);
  assert.equal(router.chatMode.conversationId, 'c-2');

  // B. Send /projects then reply bare "2" -> lists DemoProj sessions -> reply bare "2" -> enters c-3!
  await bridge.handleInbound({ kind: 'c2c', senderId: 'owner-openid-1', content: '/projects', replyTarget: { scope: 'c2c', targetId: 'owner-openid-1', msgId: 'q3' } });
  await bridge.handleInbound({ kind: 'c2c', senderId: 'owner-openid-1', content: '2', replyTarget: { scope: 'c2c', targetId: 'owner-openid-1', msgId: 'q4' } });
  assert.match(replies.at(-1), /DemoProj.*里的历史对话/);
  await bridge.handleInbound({ kind: 'c2c', senderId: 'owner-openid-1', content: '2', replyTarget: { scope: 'c2c', targetId: 'owner-openid-1', msgId: 'q5' } });
  assert.equal(switched.at(-1).conversationId, 'c-3');

  // C. After AI notifies, bare "2" goes straight to AI instead of old picker
  await bridge.handleInbound({ kind: 'c2c', senderId: 'owner-openid-1', content: '/projects', replyTarget: { scope: 'c2c', targetId: 'owner-openid-1', msgId: 'q6' } });
  await bridge.notifyOwners({ type: 'task_done', conversationId: 'c-3', sessionTitle: '项目会话C', fullReply: '选 1 还是 2？' });
  await bridge.handleInbound({ kind: 'c2c', senderId: 'owner-openid-1', content: '2', replyTarget: { scope: 'c2c', targetId: 'owner-openid-1', msgId: 'q7' } });
  assert.equal(delivered.at(-1).conversationId, 'c-3');
  assert.equal(delivered.at(-1).text, '2');

  // D. Zero-# bare "p2" / "s1" / "/use 1" shortcuts work anytime
  await bridge.handleInbound({ kind: 'c2c', senderId: 'owner-openid-1', content: 'p2', replyTarget: { scope: 'c2c', targetId: 'owner-openid-1', msgId: 'q8' } });
  assert.match(replies.at(-1), /DemoProj/);
  await bridge.handleInbound({ kind: 'c2c', senderId: 'owner-openid-1', content: 's1', replyTarget: { scope: 'c2c', targetId: 'owner-openid-1', msgId: 'q9' } });
  assert.equal(switched.at(-1).conversationId, 'c-2');

  // E. Pure native switchToSession succeeds via backend even if a broken sidebar link exists and is never clicked
  let linkClicked = false;
  const monitor = new CdpMonitor();
  monitor.pages.set('p1', { targetId: 'p1', ready: true, state: { conversationId: 'other' } });
  const fakeStore = { getState: () => ({ trajectorySummaries: { summaries: { 'bg-s2': { summary: 'Agy Dock Plugin With Memory', trajectoryMetadata: {} } } } }) };
  const fakeCtx = { sendUserCascadeMessage: async () => ({}) };
  const evalCtx = vm.createContext({
    document: {
      getElementById: () => ({ __reactFiber$t: { memoizedProps: { value: fakeCtx, store: fakeStore }, child: null, sibling: null, return: null } }),
      querySelector: () => ({ click: () => { linkClicked = true; } }),
      body: null,
    },
  });
  monitor.evalOnPage = async (_p, expr) => await vm.runInContext(expr, evalCtx);
  const swNative = await monitor.switchToSession({ conversationId: 'bg-s2' });
  assert.equal(swNative.ok, true);
  assert.equal(swNative.backgroundReady, true);
  assert.equal(swNative.title, 'Agy Dock Plugin With Memory');
  assert.equal(linkClicked, false);
});

test('17. QQ real C2C messageScene.ext msg_idx does not break p2 -> 1 picker (prevents forwarding "1" to #A1)', async () => {
  const switched = [];
  const delivered = [];
  const router = new SessionRouter();
  router.registerNotifiedSession({
    conversationId: 'conv-greeting-a1',
    title: 'Greeting and Hello',
    kind: 'task_done',
    qqMsgId: 'msg-greet-1',
    refIdx: 'ref-greet-1',
  });

  const bridge = new QQBridge({
    router,
    getSettings: () => ({ qq: makePairedConfig({ appId: '123', appSecret: 'sec' }) }),
    onListProjectsAndSessions: async () => ({
      ok: true,
      projects: [
        { projectId: 'outside-of-project', name: '💬 普通对话 (Conversations)', isStandalone: true, sessionCount: 1, latestSec: 500 },
        { projectId: 'proj-plugins', name: 'maintain and create agy plugins', isStandalone: false, sessionCount: 2, latestSec: 400 },
      ],
      sessions: [
        { conversationId: 'conv-greeting-a1', title: 'Greeting and Hello', projectId: 'outside-of-project', projectName: '💬 普通对话 (Conversations)', isStandalone: true, secs: 500 },
        { conversationId: 'conv-ds-1', title: 'DeepSeek Official Plugin GitHub Organization', projectId: 'proj-plugins', projectName: 'maintain and create agy plugins', isStandalone: false, secs: 400 },
        { conversationId: 'conv-mem-2', title: 'Agy Dock Plugin With Memory', projectId: 'proj-plugins', projectName: 'maintain and create agy plugins', isStandalone: false, secs: 300 },
      ],
    }),
    onSwitchToSession: async (opts) => {
      switched.push(opts);
      return { ok: true, conversationId: opts.conversationId };
    },
    onDeliverReply: async (payload) => {
      delivered.push(payload);
      return { ok: true, conversationId: payload.conversationId };
    },
  });
  const replies = [];
  bridge.bot = {
    sendText: async (_t, text) => {
      replies.push(text);
      return { id: `m-${replies.length}` };
    },
  };

  // Every real QQ C2C inbound message from @tencent-connect/qqbot-nodejs carries messageScene.ext = ['msg_idx=ROBOT1.0_...']
  assert.deepEqual(
    router.extractQuotedIds({
      kind: 'c2c',
      senderId: 'owner-openid-1',
      content: '1',
      messageScene: { ext: ['msg_idx=ROBOT1.0_current_msg'] },
    }),
    [],
  );

  // User sends "p2" then "1" (with real QQ messageScene.ext msg_idx on both messages)
  await bridge.handleInbound({
    kind: 'c2c',
    senderId: 'owner-openid-1',
    content: 'p2',
    messageScene: { ext: ['msg_idx=ROBOT1.0_in_p2'] },
    replyTarget: { scope: 'c2c', targetId: 'owner-openid-1', msgId: 'q-p2' },
  });
  assert.match(replies.at(-1), /maintain and create agy plugins/);

  await bridge.handleInbound({
    kind: 'c2c',
    senderId: 'owner-openid-1',
    content: '1',
    messageScene: { ext: ['msg_idx=ROBOT1.0_in_1'] },
    replyTarget: { scope: 'c2c', targetId: 'owner-openid-1', msgId: 'q-1' },
  });
  assert.equal(delivered.length, 0, 'Must NOT forward picker digit "1" to #A1');
  assert.equal(switched.at(-1).conversationId, 'conv-ds-1');
  assert.equal(router.chatMode.conversationId, 'conv-ds-1');
  assert.match(replies.at(-1), /DeepSeek Official Plugin GitHub Organization/);

  // Explicit quote-reply carrying ref_msg_idx STILL routes to the quoted #A1 notification even if picker was active
  await bridge.handleInbound({
    kind: 'c2c',
    senderId: 'owner-openid-1',
    content: 'p2',
    messageScene: { ext: ['msg_idx=ROBOT1.0_in_p2_again'] },
    replyTarget: { scope: 'c2c', targetId: 'owner-openid-1', msgId: 'q-p2b' },
  });
  await bridge.handleInbound({
    kind: 'c2c',
    senderId: 'owner-openid-1',
    content: '1',
    refMsgIdx: 'ref-greet-1',
    messageScene: { ext: ['msg_idx=ROBOT1.0_in_quote', 'ref_msg_idx=ref-greet-1'] },
    replyTarget: { scope: 'c2c', targetId: 'owner-openid-1', msgId: 'q-quote' },
  });
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].conversationId, 'conv-greeting-a1');
  assert.equal(delivered[0].text, '1');
});
