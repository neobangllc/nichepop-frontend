/**
 * Push channels: where reports and what monitors find are sent. One place for the account, used by
 * both. Email goes to the account's address. Feishu follows backend docs/feishu.md (#25): the
 * reader creates an app in their own Feishu, gives its App ID and Secret, then picks a group the
 * bot is in. One account binds one app and one group.
 */

import { ApiError } from '../api'
import { DEMO_MODE, demoOr } from '../demo'
import { apiClient, errorCode } from './client'

export interface FeishuBinding {
  bound: boolean
  app_id?: string
  /** `pending`: the app is saved, no group picked yet. `active`: a group is picked. */
  state?: 'pending' | 'active' | (string & {})
  chat_id?: string
  chat_name?: string
  /** Whether NichePop holds a live connection to the app. */
  connected?: boolean
  connection_error?: string
  updated_at?: string
}

export interface FeishuChat {
  chat_id: string
  name: string
}

/**
 * Whether `chat` is the bound group, as Feishu names it now. Matched by its ID; the name only tells
 * whether it was renamed since it was picked (then it can be picked again to save the new name).
 * The backend leaves out an empty chat_name, while the group list gives "" (#60 follow-up).
 */
export function isBoundChat(binding: Pick<FeishuBinding, 'chat_id' | 'chat_name'>, chat: FeishuChat): boolean {
  return Boolean(binding.chat_id) && binding.chat_id === chat.chat_id && (binding.chat_name ?? '') === (chat.name ?? '')
}

/** BAD_CREDENTIALS, APP_TAKEN, CHAT_NOT_FOUND, NOT_BOUND, INVALID, FEISHU_ERROR (docs/feishu.md). */
export type FeishuErrorCode = 'BAD_CREDENTIALS' | 'APP_TAKEN' | 'CHAT_NOT_FOUND' | 'NOT_BOUND' | 'INVALID' | 'FEISHU_ERROR'

export function feishuErrorCode(error: unknown): FeishuErrorCode | null {
  const code = errorCode(error)
  return code && ['BAD_CREDENTIALS', 'APP_TAKEN', 'CHAT_NOT_FOUND', 'NOT_BOUND', 'INVALID', 'FEISHU_ERROR'].includes(code) ? (code as FeishuErrorCode) : null
}

// Demo builds keep the binding in memory. An App ID that does not start with "cli_" is refused, so the error shows.
let demoBinding: FeishuBinding = { bound: false }
const DEMO_CHATS: FeishuChat[] = [
  { chat_id: 'oc_demo_growth', name: '增长小组 Growth' },
  { chat_id: 'oc_demo_product', name: '产品日报 Product daily' },
]
const later = <T,>(value: () => T, ms = 500) => new Promise<T>((resolve, reject) => setTimeout(() => { try { resolve(value()) } catch (error) { reject(error) } }, ms))
const refuse = (code: FeishuErrorCode): never => {
  throw new ApiError(code, 400, 400, { code })
}

/** GET /feishu/binding: `{bound: false}` before an app is saved. */
export function getFeishuBinding(): Promise<FeishuBinding> {
  return demoOr(
    () => demoBinding,
    () => apiClient.get<FeishuBinding>('/feishu/binding'),
  )
}

/** PUT /feishu/binding: checks the app with Feishu and saves it; answers the groups the bot is already in. */
export function saveFeishuApp(appId: string, appSecret: string): Promise<{ binding: FeishuBinding; chats: FeishuChat[] }> {
  if (DEMO_MODE) {
    return later(() => {
      if (!appId.startsWith('cli_') || appSecret.length < 8) refuse('BAD_CREDENTIALS')
      demoBinding = { bound: true, app_id: appId, state: 'pending', connected: true, updated_at: new Date().toISOString() }
      return { binding: demoBinding, chats: DEMO_CHATS }
    })
  }
  return apiClient.put<{ binding: FeishuBinding; chats: FeishuChat[] | null }>('/feishu/binding', { app_id: appId, app_secret: appSecret }).then((data) => ({ binding: data.binding, chats: data.chats ?? [] }))
}

/** GET /feishu/chats: the groups the bot is in. */
export function listFeishuChats(): Promise<FeishuChat[]> {
  return demoOr(
    () => (demoBinding.bound ? DEMO_CHATS : []),
    async () => (await apiClient.get<{ chats: FeishuChat[] | null }>('/feishu/chats')).chats ?? [],
  )
}

/** PUT /feishu/binding/chat: binds the group and sends it a welcome card. */
export function chooseFeishuChat(chatId: string): Promise<FeishuBinding> {
  if (DEMO_MODE) {
    return later(() => {
      const chat = DEMO_CHATS.find((c) => c.chat_id === chatId) ?? refuse('CHAT_NOT_FOUND')
      demoBinding = { ...demoBinding, state: 'active', chat_id: chat.chat_id, chat_name: chat.name, updated_at: new Date().toISOString() }
      return demoBinding
    })
  }
  return apiClient.put<FeishuBinding | { binding: FeishuBinding }>('/feishu/binding/chat', { chat_id: chatId }).then((data) => ('binding' in data ? data.binding : data))
}

/** POST /feishu/binding/test: a test card to the bound group. */
export function testFeishu(): Promise<void> {
  if (DEMO_MODE) return later(() => undefined)
  return apiClient.post('/feishu/binding/test').then(() => undefined)
}

/** DELETE /feishu/binding */
export function unbindFeishu(): Promise<void> {
  if (DEMO_MODE) {
    return later(() => {
      demoBinding = { bound: false }
    }, 200)
  }
  return apiClient.delete('/feishu/binding').then(() => undefined)
}
