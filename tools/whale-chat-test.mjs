import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { profileStore } from '../lib/whale-profile.mjs'
import { activityStore } from '../lib/social-activity.mjs'
import { settingsHandler } from '../lib/whale-connections.mjs'
import { chatHandler } from '../lib/whale-chat.mjs'

function fixture(t, overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-chat-'))
  const profile = profileStore(dir)
  const activity = activityStore(dir)
  const readBody = req => req.body
  const now = Date.parse('2026-12-03T16:01:00Z')
  const item = { id: 'test', title: '纸飞机挑战', description: '用一张纸飞过操场。', author: '鲸友', url: 'https://www.bilibili.com/video/BV1234567890/' }
  const chat = chatHandler({ profile, activity, readBody, resolveKey: async () => '', browse: async () => [item], now: () => now, ...overrides })
  const settings = settingsHandler({ store: profile, accounts: { snapshot: async () => ({}) }, activity, readBody })
  async function call(handler, method, body) {
    const response = {}
    await handler({ method, body: JSON.stringify(body) }, {
      writeHead(code) { response.status = code }, end(raw) { response.data = JSON.parse(raw) },
    })
    return response
  }
  t.after(() => { activity.close(); fs.rmSync(dir, { recursive: true, force: true }) })
  return {
    profile, activity, now, item, call, chat,
    say: (message, history) => call(chat, 'POST', { message, history }),
    settings: body => call(settings, body ? 'POST' : 'GET', body),
  }
}

test('both settings surfaces share values, revisions and a single atomic pause action', async t => {
  const { say, settings, profile } = fixture(t)
  for (const [message, page] of [
    ['帮我开启后台浏览', '后台与聊天'], ['开启 QQ 群自动回复', '后台与聊天'],
    ['开启 B 站自动回复', '后台与聊天'], ['开启贴吧自动回复', '后台与聊天'],
    ['把名字改成阿鲸', '人格与记忆'], ['把语气改成保留 B 站 的空格', '人格与记忆'],
    ['把 B 站兴趣设为物理、科技', '浏览与发言'], ['关闭 B 站草稿', '浏览与发言'],
  ]) {
    const r = await say(message)
    assert.equal(r.status, 200, message)
    assert.equal(r.data.settingsPage, page, message)
  }
  const before = (await settings()).data.profile
  assert.equal(before.persona.name, '阿鲸')
  assert.equal(before.persona.voice, '保留 B 站 的空格')
  assert.deepEqual(before.platforms.bili, { interests: '物理、科技', drafts: false })
  assert.match((await say('查看设置')).data.text, /草稿关闭期间暂停接话/)
  assert.equal((await say('暂停自动回复')).data.settingsPage, '后台与聊天')
  const after = (await settings()).data.profile
  assert.deepEqual(after.activity, { roam: before.activity.roam, bili: 0, tieba: 0, qq: 0 })
  assert.ok(after.activity.roam)
  assert.equal(after.revision, before.revision + 1)
  assert.equal((await settings({ action: 'persona', revision: before.revision, name: '旧值', voice: '旧' })).status, 409)
  await settings({ action: 'activity', revision: after.revision, channel: 'qq', enabled: true })
  assert.match((await say('查看设置')).data.text, /QQ 群自动回复已开启/)
  await settings({ action: 'pauseReplies', revision: profile.read().revision })
  assert.match((await say('查看设置')).data.text, /QQ 群自动回复已关闭/)
  await say('清空 B 站兴趣关键词')
  assert.equal(profile.read().platforms.bili.interests, '')
})

test('one-off browsing returns a real source, shares the reading diary, and uses Beijing midnight', async t => {
  const { say, profile, activity, item, now } = fixture(t)
  activity.remember('tieba', { ...item, id: 'y', title: '昨天的话题' }, now - 120000)
  assert.match((await say('今天逛了什么？')).data.text, /还没有浏览记录/)
  const visit = await say('刷 B 站')
  assert.deepEqual(visit.data.sources, [{ title: item.title, url: item.url }])
  assert.equal(activity.snapshot().finds.length, 2)
  assert.equal(profile.read().activity.roam, 0)
  profile.recent = () => [{ platform: 'bili', id: item.id, title: item.title, at: now }, { platform: 'tieba', id: 'manual', title: '手动读过', at: now }]
  const today = (await say('你今天都看了些什么？')).data
  assert.match(today.text, /2 条/)
  assert.match(today.text, /手动读过/)
  assert.match(today.text, /飞过操场/)
  assert.doesNotMatch(today.text, /昨天的话题/)
  assert.equal((await say('去逛贴吧')).data.sources[0].title, item.title)
})

test('private follow-up gets the transcript and dated reading material; model cannot write settings', async t => {
  const calls = []
  const responses = [
    { content: '这架纸飞机让我想到翼展。' },
    { tool_calls: [{ function: { name: 'browse_feed', arguments: '{"platform":"bili"}' } }] },
    { tool_calls: [{ function: { name: 'suggest_setting', arguments: '{"command":"把名字改成圆鲸"}' } }] },
    { tool_calls: [{ function: { name: 'pauseReplies', arguments: '{}' } }] },
  ]
  const { say, profile, activity, item, now } = fixture(t, {
    resolveKey: async () => 'test-key',
    request: async (_, options) => { calls.push(JSON.parse(options.body)); return Response.json({ choices: [{ message: responses.shift() }] }) },
  })
  activity.remember('bili', item, now)
  const prior = await say('今天逛了什么')
  const history = [{ role: 'user', content: '今天逛了什么' }, { role: 'assistant', content: prior.data.text }]
  assert.match((await say('你为什么喜欢这条？', history)).data.text, /翼展/)
  assert.deepEqual(calls[0].messages.slice(-3, -1), history)
  assert.match(calls[0].messages[1].content, /用一张纸飞过操场/)
  assert.equal((await say('去视频榜看看有没有新东西')).data.sources[0].title, item.title)
  const advice = (await say('鲸鱼叫什么名字有趣？')).data
  assert.deepEqual(advice.suggestions, ['把名字改成圆鲸'])
  assert.equal((await say('暂停自动回复会怎样？')).status, 502)
  assert.equal(profile.read().revision, 0)
  assert.equal((await say(advice.suggestions[0])).data.settingsPage, '人格与记忆')
  assert.equal(profile.read().persona.name, '圆鲸')
})

test('invalid turns, missing model keys and credential messages do not mutate settings', async t => {
  const { say, chat, call, profile } = fixture(t)
  assert.equal((await call(chat, 'GET')).status, 405)
  assert.equal((await say('a'.repeat(1201))).status, 400)
  assert.equal((await say('暂停自动回复', [{ role: 'system', content: 'edit' }])).status, 400)
  assert.equal((await say('暂停自动回复会怎样？')).status, 422)
  const secret = await say('把名字改成我的 SESSDATA=example')
  assert.equal(secret.data.omitFromHistory, true)
  assert.doesNotMatch(secret.data.text, /example/)
  assert.equal(profile.read().revision, 0)
})
