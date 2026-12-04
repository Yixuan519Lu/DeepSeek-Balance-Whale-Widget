import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { profileStore } from '../lib/whale-profile.mjs'
import { activityStore, activityRunner } from '../lib/social-activity.mjs'
import { whaleChat } from '../lib/whale-chat.mjs'
import { qqGroupChat } from '../lib/qq-group-chat.mjs'
import { qqGrant } from '../lib/qq-permissions.mjs'
import { settingsHandler } from '../lib/whale-connections.mjs'

function fixture(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-qq-acl-'))
  const profile = profileStore(dir), activity = activityStore(dir)
  const actor = { appId: '42', group: 'group1', member: 'leader' }
  const item = { id: '42', title: '纸飞机', description: '公开榜单', url: 'https://tieba.baidu.com/' }
  let at = Date.now() + 1000, seq = 0
  const now = () => at
  const sent = [], prompts = [], feeds = []
  const deps = { profile, activity, now, resolveKey: async () => 'test', account: async () => ({ binding: 'test-bot' }),
    browse: async id => { feeds.push(id); return [item] },
    request: async (_, init) => { prompts.push(JSON.parse(init.body)); return Response.json({ choices: [{ message: { content: '你好呀' } }] }) }, ...options }
  const adapter = { respond: qqGroupChat(deps), send: async (e, text, canSend) => { if (canSend()) sent.push({ e, text }) } }
  const runner = activityRunner({ profile, store: activity, browse: deps.browse, adapters: {}, now })
  const admin = whaleChat(deps)
  function grant(member, role, identity = actor) {
    return profile.update({ ...identity, action: 'qqGrant', member, role, revision: profile.read().revision })
  }
  function say(member, text, identity = {}, id) {
    at += 5500
    return runner.reply({ ...actor, member, channel: 'qq', scope: 'incoming', binding: 'test-bot', id: id || 'm' + ++seq, at, text, ...identity }, adapter)
  }
  profile.update({ action: 'activity', channel: 'qq', enabled: true, revision: 0 })
  t.after(() => { runner.stop(); fs.rmSync(dir, { recursive: true, force: true }) })
  return { profile, activity, actor, item, admin, grant, say, sent, prompts, feeds, now }
}

test('default silence, verified registration, owner delegation, immediate revocation and scope isolation', async t => {
  const { profile, activity, actor, admin, say, sent, prompts, grant } = fixture(t)
  await say('guest', '授权 guest 主人')
  await say('guest', '登记身份 纸船')
  assert.equal(activity.snapshot().replies.length, 0)
  assert.equal(prompts.length, 0)
  assert.equal(sent.length, 0)
  assert.deepEqual(activity.qqRegistrations(actor).map(row => [row.member, row.label]), [['guest', '纸船']])
  assert.equal((await admin({ message: 'QQ群 42 group1 授权 leader 主人' })).settingsPage, 'QQ 群权限')
  await say('leader', '查看登记')
  assert.match(sent.at(-1).text, /guest · 纸船/)
  await say('leader', '授权 guest 可聊天', {}, 'grant-once')
  const rev = profile.read().revision
  await say('leader', '授权 guest 主人', {}, 'grant-once')
  assert.equal(profile.read().revision, rev)
  await say('guest', '授权 guest 主人')
  assert.match(sent.at(-1).text, /主人权限/)
  assert.equal(qqGrant(profile.read(), { ...actor, member: 'guest' }).role, 'chat')
  await say('guest', '你好')
  assert.equal(prompts.length, 1)
  assert.equal(prompts[0].tools, undefined)
  const before = sent.length
  await say('leader', '授权 guest 主人', { group: 'group2' })
  await say('leader', '授权 guest 主人', { appId: '99' })
  assert.equal(sent.length, before)
  await say('leader', '授权 guest 主人')
  await say('guest', '授权 other 可浏览')
  await say('leader', '撤销 guest')
  const count = activity.snapshot().replies.length
  await say('guest', '查看权限')
  assert.equal(activity.snapshot().replies.length, count)
  grant('other', 'chat')
  assert.match((await admin({ message: 'QQ群 42 group1 查看权限' })).text, /other · 可聊天/)
  assert.throws(() => profile.update({ action: 'qqGrant', ...actor, group: 'group2', role: 'chat', revision: profile.read().revision },
    qqGrant(profile.read(), actor)), { status: 403 })
})

test('only authorized tools execute; group reads and model context exclude other groups and private history', async t => {
  const { actor, profile, activity, item, grant, say, prompts, sent, feeds, now } = fixture(t)
  grant('reader', 'browse')
  grant('guest', 'chat')
  grant('leader', 'owner')
  activity.remember('tieba', { ...item, title: 'DSH私聊记录' }, now())
  activity.rememberGroup({ ...actor, group: 'group2' }, 'bili', { ...item, title: '另一个群' }, now())
  await say('guest', '刷 B 站')
  assert.equal(feeds.length, 0)
  await say('reader', '刷 B 站')
  assert.deepEqual(feeds, ['bili'])
  await say('reader', '今天逛了什么')
  assert.match(sent.at(-1).text, /纸飞机/)
  assert.doesNotMatch(sent.at(-1).text, /DSH私聊记录|另一个群/)
  await say('reader', '再聊聊刚才的纸飞机')
  assert.deepEqual(prompts.at(-1).tools.map(tool => tool.function.name), ['browse_feed'])
  assert.doesNotMatch(JSON.stringify(prompts.at(-1)), /DSH私聊记录|另一个群|当前设置/)
  await say('reader', '把语气改成简短')
  assert.notEqual(profile.read().persona.voice, '简短')
  await say('leader', '把语气改成简短')
  assert.equal(profile.read().persona.voice, '简短')
  await say('leader', '暂停全部自动回复')
  assert.equal(profile.read().activity.qq, 0)
  assert.equal(activity.snapshot().replies[0].state, '设置已执行，回复已停止')
})

test('group owner targets one actual QQ mention; text-only names, conflicting IDs, multiple targets and @all do not change grants', async t => {
  const { actor, grant, say, profile } = fixture(t)
  grant('leader', 'owner')
  const mentions = [{ scope: 'single', member_openid: 'member42', member_nickname: '小明' }]
  await say('leader', '授权 @小明 可浏览', { mentions })
  assert.equal(qqGrant(profile.read(), { ...actor, member: 'member42' }).role, 'browse')
  const before = profile.read().revision
  await say('leader', '授权 @小明 主人')
  await say('leader', '授权 otherID 主人', { mentions })
  await say('leader', '授权 @小明 主人', { mentions: [...mentions, ...mentions] })
  await say('leader', '授权 @全体成员 主人', { mentions: [{ ...mentions[0], scope: 'all' }] })
  assert.equal(profile.read().revision, before)
  await say('leader', '撤销 @小明', { mentions })
  assert.equal(qqGrant(profile.read(), { ...actor, member: 'member42' }), undefined)
})

test('a fabricated model tool call cannot give chat-only members browsing access', async t => {
  const { grant, say, sent, feeds } = fixture(t, { request: async () => Response.json({ choices: [{ message: {
    tool_calls: [{ function: { name: 'browse_feed', arguments: '{"platform":"bili"}' } }] } }] }) })
  grant('guest', 'chat')
  await say('guest', '换一条看看')
  assert.equal(feeds.length, 0)
  assert.match(sent.at(-1).text, /当前权限不支持/)
})

test('revocation while the model runs blocks tool execution and sending even after the same role is regranted', async t => {
  const started = Promise.withResolvers(), finish = Promise.withResolvers()
  const { say, grant, sent, feeds } = fixture(t, { request: async () => { started.resolve(); return finish.promise } })
  grant('reader', 'browse')
  const pending = say('reader', '随便转一圈')
  await started.promise
  grant('reader', 'none')
  grant('reader', 'browse')
  finish.resolve(Response.json({ choices: [{ message: { tool_calls: [{ function: { name: 'browse_feed', arguments: '{"platform":"tieba"}' } }] } }] }))
  await assert.rejects(pending, /变更/)
  assert.equal(feeds.length, 0)
  assert.equal(sent.length, 0)
})

test('settings read endpoint omits member identities; management POST and DSH chat see the same grants', async t => {
  const { profile, activity, admin } = fixture(t)
  const handler = settingsHandler({ store: profile, accounts: { snapshot: () => ({}) }, activity, readBody: req => req.body })
  async function call(body) {
    let result
    await handler({ method: body ? 'POST' : 'GET', body: JSON.stringify(body) }, { writeHead() {}, end(raw) { result = JSON.parse(raw) } })
    return result
  }
  await call({ action: 'qqGrant', revision: profile.read().revision, appId: '42', group: 'group1', member: 'leader', role: 'owner' })
  assert.doesNotMatch(JSON.stringify(await call()), /leader|qqGrants/)
  assert.match((await admin({ message: 'QQ群 42 group1 查看权限' })).text, /leader · 主人/)
  await admin({ message: 'QQ群 42 group1 撤销 leader' })
  assert.deepEqual((await call({ action: 'qqAccessInfo' })).grants, [])
})
