import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { channelsEn, channelsZh } from '../lib/i18n/channels'

const source = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')
const HAN = /[㐀-鿿]/

/** Every string in a dictionary (functions called with sample values), with its path. */
function strings(value: unknown, path = ''): Array<[string, string]> {
  if (typeof value === 'string') return [[path, value]]
  if (typeof value === 'function') return strings((value as (...args: unknown[]) => unknown)(2, 'x'), path)
  if (Array.isArray(value)) return value.flatMap((item, i) => strings(item, `${path}[${i}]`))
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([key, item]) => strings(item, path ? `${path}.${key}` : key))
  return []
}

test('/channels in English: no Chinese in brackets, only the English console names (owner 12-25)', () => {
  const withChinese = strings(channelsEn).filter(([, text]) => HAN.test(text))
  assert.deepEqual(withChinese, [])
})

test('/channels in English: the event and callback carry their identifiers; three names corrected', () => {
  const f = channelsEn.feishu
  const all = strings(channelsEn).map(([, text]) => text).join('\n')
  assert.match(f.eventsParts[0].text, /“Message received v2\.0” \(im\.message\.receive_v1\)/)
  assert.match(f.eventsParts[1].text, /the card callback “card\.action\.trigger”/)
  assert.match(f.eventsParts[1].text, /“old”/)
  assert.match(f.check.words.texts['events:manual'], /“Message received v2\.0” \(im\.message\.receive_v1\)/)
  assert.match(f.check.words.texts['callbacks:manual'], /the card callback “card\.action\.trigger”/)
  assert.match(f.steps.publish.text, /“Submit for release”/)
  assert.match(f.check.words.texts['published:fail:not_published'], /“Submit for release”/)
  assert.match(f.check.words.texts['chats:fail:missing'], /^“Obtain group information” \(im:chat:readonly\)/)
  assert.doesNotMatch(all, /Receive message v2\.0|request release|Read group information|Card action trigger/)
  // Not verified in the English console: left as they were (listed in the PR).
  assert.match(f.prepare.scopes, /“Permissions & Scopes → Batch import\/export scopes”/)
  assert.match(f.eventsParts[1].text, /click “Add Callback”/)
  assert.match(f.check.words.texts['published:fail:pending_approval'], /“Workplace → App Review”/)
  assert.match(f.steps.group.text, /“··· → Settings → Bots → Add Bot”/)
})

test('/channels permission table: English names by scope in English, the API’s names in Chinese', () => {
  assert.deepEqual(channelsEn.feishu.permissionName, {
    'im:message:send_as_bot': 'Send messages as an app',
    'im:message.group_at_msg:readonly': 'Obtain group messages mentioning the bot',
    'im:chat:readonly': 'Obtain group information',
    'im:message.p2p_msg:readonly': 'Obtain private messages sent to the bot',
    'cardkit:card:write': 'Create and update card',
  })
  assert.deepEqual(channelsZh.feishu.permissionName, {})
  const page = source('components/channels/channels-page.tsx')
  assert.match(page, /\{t\.permissionName\[p\.scope\] \?\? p\.name\}/)
  assert.doesNotMatch(page, />\{p\.name\}</)
})

test('/channels in Chinese: unchanged', () => {
  const f = channelsZh.feishu
  assert.match(f.prepare.app, /创建企业自建应用/)
  assert.match(f.eventsParts[0].text, /接收消息 v2\.0/)
  assert.equal(f.eventWhere, '事件配置')
})

test('signed out, no "New report" or "New monitor" at the top of Reports and Monitors (owner 12-25)', () => {
  const reports = source('components/daily-reports/pages.tsx')
  assert.match(reports, /const signedIn = DEMO_MODE \|\| isAuthenticated/)
  assert.match(reports, /\{signedIn && <NewReportButton onClick=\{start\} \/>\}/)
  const monitors = source('components/report-monitors/pages.tsx')
  assert.match(monitors, /const canCreate = DEMO_MODE \|\| isAuthenticated/)
  assert.match(monitors, /\{canCreate && !empty && \(\s*<NewMonitorLink limits=\{list\.fresh \? list\.data\?\.limits : undefined\} className=\{cn\(buttonStyles\.primary, "h-10 shrink-0"\)\}>/)
})

test('a new monitor that takes the last one: no "no room left" flash before its page opens (owner 12-25)', () => {
  const monitors = source('components/report-monitors/pages.tsx')
  const page = monitors.slice(monitors.indexOf('function NewMonitor()'), monitors.indexOf('export function NewMonitorPage'))
  // The limit card is not shown once it is created and on its way.
  assert.match(page, /const \[leaving, setLeaving\] = useState\(false\)/)
  assert.match(page, /\) : full && limits && !leaving \? \(\s*<MonitorLimitPanel limits=\{limits\} \/>/)
  // Set before the cache counts the new monitor (which is what made the page "full"), then off to its page.
  assert.match(page, /await createMonitor\(settings, \{ offerMessageId \}\)\s*(\/\/[^\n]*\n\s*)?setLeaving\(true\)\s*onMonitorCreated\(created\)[\s\S]*router\.push\(`\/monitors\/\$\{encodeURIComponent\(created\.id\)\}`\)/)
})
