import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { channelsEn, channelsZh } from '../lib/i18n/channels'

const page = readFileSync(join(process.cwd(), 'components/channels/channels-page.tsx'), 'utf8')

test('/channels events step: a copy button for the event and the callback, only the identifier (owner 12-25)', () => {
  for (const dict of [channelsEn, channelsZh]) {
    const parts = dict.feishu.eventsParts
    assert.deepEqual(parts.map((p) => p.copy), ['im.message.receive_v1', 'card.action.trigger'])
    // The identifier is in the sentence, so the button sits right beside it in both languages.
    for (const p of parts) assert.ok(p.text.includes(p.copy), `${p.copy} in “${p.text}”`)
  }
  assert.equal(channelsEn.feishu.copyName('card.action.trigger'), 'Copy card.action.trigger')
  assert.equal(channelsZh.feishu.copyName('card.action.trigger'), '复制 card.action.trigger')
})

test('/channels copy button: the identifier alone goes to the clipboard, with a short “Copied”', () => {
  assert.match(page, /<WithCopyName text=\{part\.text\} name=\{part\.copy\} \/>/)
  const comp = page.slice(page.indexOf('function CopyName('), page.indexOf("/** The guide's content did not load"))
  assert.match(comp, /copyText\(name\)/)
  assert.match(comp, /aria-label=\{t\.copyName\(name\)\}/)
  assert.match(comp, /copied === "ok" && <span[^>]*>\{t\.copied\}<\/span>/)
  assert.match(comp, /setTimeout\(\(\) => setCopied\(""\), copied === "ok" \? 2000 : 4000\)/)
  assert.match(comp, /type="button"/)
})
