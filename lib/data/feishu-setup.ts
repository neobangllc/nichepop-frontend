/**
 * Demo data for connecting Feishu (backend #193): what the backend answers in each case, for demo
 * builds and for the screenshots. Live builds never read this: the guide's permission JSON, events
 * and callbacks come from GET /feishu/setup, and the checks from PUT /feishu/binding and
 * POST /feishu/binding/check (lib/api/channels.ts).
 *
 * In a demo build the App ID picks the case: one with "unpub" has no published version, "unsure" is an
 * app Feishu cannot tell about (published? bot?), "scope"
 * lacks a permission, "nochat" has the bot in no group, "timeout" cannot reach Feishu, "many" is in
 * forty groups; a wrong-looking App ID (not "cli_…") or a secret shorter than 8 is refused. Checking
 * again walks on as if the reader did the missing step.
 */

import type { FeishuChat, FeishuCheck, FeishuSetupGuide } from '../api/channels'

export type FeishuDemoScenario = 'bad_credentials' | 'unpublished' | 'unsure' | 'missing_scopes' | 'no_chats' | 'ready' | 'many_chats' | 'unavailable'

/** A case the backend answers with checks (not a refusal before saving). */
export type FeishuDemoStage = Exclude<FeishuDemoScenario, 'unavailable'>

type Example = { checks: FeishuCheck[]; chats: FeishuChat[]; ready: boolean; connected: boolean; connectionError?: string }

const manual: FeishuCheck[] = [
  { id: 'events', status: 'manual', reason: 'cannot_check' },
  { id: 'callbacks', status: 'manual', reason: 'cannot_check' },
]
const CHATS: FeishuChat[] = [
  { chat_id: 'oc_demo_growth', name: '增长小组 Growth' },
  { chat_id: 'oc_demo_product', name: '产品日报 Product daily' },
  { chat_id: 'oc_demo_sales', name: '销售线索 Leads' },
]
const MANY_CHATS: FeishuChat[] = Array.from({ length: 40 }, (_, i) => ({ chat_id: `oc_demo_${i + 1}`, name: i === 0 ? '' : `项目群 ${i + 1} · Project ${i + 1}` }))

export const FEISHU_DEMO_EXAMPLES: Record<FeishuDemoStage, Example> = {
  // 400 BAD_CREDENTIALS: data.checks holds only this one; nothing is saved.
  bad_credentials: { checks: [{ id: 'credentials', status: 'fail', reason: 'bad_credentials', feishu_code: 10015 }], chats: [], ready: false, connected: false },
  // The walkthrough's missed step: no version published. Bot and permissions cannot be told before.
  unpublished: {
    checks: [
      { id: 'credentials', status: 'ok' },
      { id: 'bot', status: 'skipped', reason: 'needs_published' },
      { id: 'scopes', status: 'skipped', reason: 'needs_published' },
      { id: 'published', status: 'fail', reason: 'not_published', feishu_code: 212100 },
      { id: 'connection', status: 'fail', reason: 'error' },
      ...manual,
      { id: 'chats', status: 'skipped', reason: 'needs_published' },
    ],
    chats: [],
    ready: false,
    connected: false,
    connectionError: 'app not installed in the tenant',
  },
  // Feishu cannot tell whether the app is published (no permission granted yet) nor whether the bot is on (#199 review).
  unsure: {
    checks: [
      { id: 'credentials', status: 'ok' },
      { id: 'bot', status: 'unknown', reason: 'cannot_check', feishu_code: 11205 },
      { id: 'scopes', status: 'fail', reason: 'not_granted', missing_scopes: ['im:message:send_as_bot', 'im:message.group_at_msg:readonly', 'im:chat:readonly'] },
      { id: 'published', status: 'unknown', reason: 'cannot_check' },
      { id: 'connection', status: 'fail', reason: 'error' },
      ...manual,
      { id: 'chats', status: 'unknown', reason: 'feishu_error', feishu_code: 232034 },
    ],
    chats: [],
    ready: false,
    connected: false,
    connectionError: 'app not installed in the tenant',
  },
  missing_scopes: {
    checks: [
      { id: 'credentials', status: 'ok' },
      { id: 'bot', status: 'ok' },
      { id: 'scopes', status: 'fail', reason: 'missing', missing_scopes: ['im:chat:readonly'] },
      { id: 'published', status: 'ok' },
      { id: 'connection', status: 'ok' },
      ...manual,
      { id: 'chats', status: 'fail', reason: 'missing', missing_scopes: ['im:chat:readonly'], feishu_code: 99991672 },
    ],
    chats: [],
    ready: false,
    connected: true,
  },
  no_chats: {
    checks: [
      { id: 'credentials', status: 'ok' },
      { id: 'bot', status: 'ok' },
      { id: 'scopes', status: 'ok' },
      { id: 'published', status: 'ok' },
      { id: 'connection', status: 'ok' },
      ...manual,
      { id: 'chats', status: 'fail', reason: 'no_chats' },
    ],
    chats: [],
    ready: false,
    connected: true,
  },
  ready: {
    checks: [
      { id: 'credentials', status: 'ok' },
      { id: 'bot', status: 'ok' },
      { id: 'scopes', status: 'ok' },
      { id: 'published', status: 'ok' },
      { id: 'connection', status: 'ok' },
      ...manual,
      { id: 'chats', status: 'ok' },
    ],
    chats: CHATS,
    ready: true,
    connected: true,
  },
  many_chats: {
    checks: [
      { id: 'credentials', status: 'ok' },
      { id: 'bot', status: 'ok' },
      { id: 'scopes', status: 'warn', reason: 'optional_missing', missing_scopes: ['cardkit:card:write'] },
      { id: 'published', status: 'ok' },
      { id: 'connection', status: 'ok' },
      ...manual,
      { id: 'chats', status: 'ok' },
    ],
    chats: MANY_CHATS,
    ready: true,
    connected: true,
  },
}

/** Checking again in the demo: the next step as if the reader did the missing one. */
export const DEMO_NEXT: Partial<Record<FeishuDemoStage, FeishuDemoStage>> = {
  unpublished: 'missing_scopes',
  unsure: 'missing_scopes',
  missing_scopes: 'no_chats',
  no_chats: 'ready',
}

export function demoScenario(appId: string, secret: string): FeishuDemoScenario {
  const id = appId.toLowerCase()
  if (!id.startsWith('cli_') || secret.length < 8) return 'bad_credentials'
  if (id.includes('timeout')) return 'unavailable'
  if (id.includes('unpub')) return 'unpublished'
  if (id.includes('unsure')) return 'unsure'
  if (id.includes('scope')) return 'missing_scopes'
  if (id.includes('nochat')) return 'no_chats'
  if (id.includes('many')) return 'many_chats'
  return 'ready'
}

/** GET /feishu/setup as the backend answers it (backend docs/feishu.md, PR #199). */
export const FEISHU_DEMO_GUIDE: FeishuSetupGuide = {
  scopes_import: '{\n  "scopes": {\n    "tenant": [\n      "im:message:send_as_bot",\n      "im:message.group_at_msg:readonly",\n      "im:chat:readonly",\n      "cardkit:card:write",\n      "im:message.p2p_msg:readonly"\n    ],\n    "user": []\n  }\n}',
  permissions: [
    { scope: 'im:message:send_as_bot', name: '以应用的身份发消息', optional: false, why: '往群里发推送卡片、回答问题' },
    { scope: 'im:message.group_at_msg:readonly', name: '获取群组中用户@机器人消息', optional: false, why: '收到群里 @机器人 的提问（不读群里其他消息）' },
    { scope: 'im:chat:readonly', name: '获取群组信息', optional: false, why: '列出机器人所在的群，供选择' },
    { scope: 'cardkit:card:write', name: '创建与更新卡片', optional: true, why: '回答逐字显示；没有时回答在最后一次显示' },
    { scope: 'im:message.p2p_msg:readonly', name: '读取用户发给机器人的单聊消息', optional: true, why: '有人私聊机器人时，回一句“请在绑定的群里 @我 使用”' },
  ],
  events: [{ key: 'im.message.receive_v1', name: '接收消息 v2.0', why: '收到群里 @机器人 的提问' }],
  callbacks: [{ key: 'card.action.trigger', name: '卡片回传交互', why: '卡片上的「忽略 / 已处理」按钮' }],
}
