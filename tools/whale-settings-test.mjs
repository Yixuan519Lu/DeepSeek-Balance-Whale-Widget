import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { profileStore } from '../lib/whale-profile.mjs'
import { personaLimit, setTonePreference, tonePreference } from '../lib/whale-persona.mjs'
import { socialHandler } from '../lib/social.mjs'
import { connections, settingsHandler } from '../lib/whale-connections.mjs'

function createStore(t) {
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-04T12:00:00+08:00')})
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-profile-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return { store: profileStore(dir), dir }
}
async function call(handler, url, method, body) {
  let status, data
  await handler({ url, method, body: JSON.stringify(body) }, {
    writeHead(value) { status = value }, end(value) { data = JSON.parse(value) },
  })
  return { status, data }
}
const readBody = req => req.body

test('legacy profiles inherit the shipped Markdown and retain edits across old clients, conflicts and restarts', t => {
  const { store, dir } = createStore(t)
  const template = fs.readFileSync(new URL('../SOUL.md',import.meta.url),'utf8').replace(/\r\n/g,'\n').trim()
  assert.equal(store.read().persona.markdown, template)
  assert.match(template, /## 称呼与语气[\s\S]+## 性格与日常[\s\S]+## 浏览与分享[\s\S]+## 工作原则/)
  const old = store.update({action:'persona',revision:0,name:'我的鲸鱼',voice:'保留原来的语气'})
  old.signatureStyle = ''
  old.persona = {name:'我的鲸鱼',voice:'保留原来的语气'}
  const db = new DatabaseSync(path.join(dir,'whale-social.sqlite'))
  try { db.prepare('UPDATE profile SET data=? WHERE id=1').run(JSON.stringify(old)) } finally { db.close() }
  const migrated = store.read().persona
  assert.equal(migrated.name,old.persona.name)
  assert.equal(tonePreference(migrated.markdown),old.persona.voice)
  assert.equal(setTonePreference(migrated.markdown,''), template)
  assert.equal(migrated.voice,undefined)
  assert.match(store.read().signatureStyle,/普通话/)
  const data = {action:'personaDocument',revision:old.revision,...old.persona,markdown:'# 自己的鲸鱼\n\n先观察星图。'}
  const edited = store.update(data)
  assert.throws(()=>store.update({...data, markdown:'过期'}, 'qq'),{status:403})
  assert.throws(()=>store.update({...data, markdown:'过期'}),{status:409})
  assert.throws(()=>store.update({...data, revision:edited.revision, markdown:'字'.repeat(personaLimit+1)}),{status:400})
  store.update({action:'persona',revision:edited.revision,name:'新昵称',voice:''})
  assert.deepEqual(profileStore(dir).read().persona,{name:'新昵称',markdown:data.markdown})
})

test('legacy tone joins full or custom documents once and later edits share the same section', t => {
  const {store,dir} = createStore(t)
  const legacy = store.update({action:'persona',revision:0,name:'圆鲸'})
  const markdown = '~~~md\n## 称呼与语气\n~~~\n## 观察\n'.padEnd(3000,'鲸')
  const voice = '先核实。\n## 这是语气里的文字\n'+'长'.repeat(460)
  legacy.persona = {name:'圆鲸',markdown,voice}
  const db = new DatabaseSync(path.join(dir,'whale-social.sqlite'))
  try { db.prepare('UPDATE profile SET data=? WHERE id=1').run(JSON.stringify(legacy)) } finally {db.close()}
  const joined = store.read().persona.markdown
  assert.ok(joined.startsWith(markdown))
  assert.equal(tonePreference(joined),voice)
  assert.equal(joined,store.read().persona.markdown)
  const changed = store.update({action:'personaDocument',revision:legacy.revision,name:'阿鲸',markdown:joined.replace('先核实。','先核对。')})
  assert.equal(changed.persona.name,'阿鲸')
  assert.equal(changed.persona.voice,undefined)
  assert.throws(()=>store.update({action:'personaDocument',revision:changed.revision,name:'别名',markdown:' '}),{status:400})
  assert.deepEqual(store.read().persona,changed.persona)
  const renamed = store.update({action:'persona',revision:changed.revision,name:'小蓝'})
  assert.equal(renamed.persona.markdown,changed.persona.markdown)
  const short = store.update({action:'persona',revision:renamed.revision,voice:'说短句。'})
  assert.equal(tonePreference(short.persona.markdown),'说短句。')
  assert.ok(short.persona.markdown.startsWith(markdown))
  assert.ok(!short.persona.markdown.includes('先核对。'))
  assert.deepEqual(profileStore(dir).read().persona,short.persona)
  const moved = '## 称呼与语气\n\n~~~\n> 表达偏好：这是示例\n~~~\n\n自己写的称呼。\n\n> 表达偏好：简短\n\n## 日常\n常看星星。'
  assert.equal(setTonePreference(moved,'温和'),moved.replace('简短','温和'))
})

test('persistent settings, scoped rules, conflicts and revocation', t => {
  const { store, dir } = createStore(t)
  assert.equal(store.read().revision, 0)
  const first = store.update({ action: 'persona', revision: 0, name: '阿鲸', voice: '简短俏皮' })
  assert.equal(profileStore(dir).read().persona.name, '阿鲸')
  assert.throws(() => store.update({ action: 'persona', revision: 0, name: '旧', voice: '旧' }), { status: 409 })
  const edit = { action: 'remember', platform: 'bili', rule: '先谈细节', source: '纸飞机' }
  const memory = store.update(edit)
  assert.equal(store.update(edit).revision, memory.revision)
  assert.equal(memory.memories[0].source, '纸飞机')
  const after = store.update({ action: 'forget', revision: memory.revision, id: memory.memories[0].id })
  assert.deepEqual(after.memories, [])
  assert.ok(after.revision > first.revision)
  assert.throws(() => store.update({ ...edit, platform: '__proto__' }), { status: 400 })
})

test('persona, style and read history stay out of summaries; public drafts are scoped', async t => {
  const { store } = createStore(t)
  store.update({ action: 'remember', platform: 'tieba', rule: '贴吧偏好', source: '一个帖子' })
  const r = store.update({ action: 'remember', platform: 'bili', rule: 'B站偏好', source: '一个视频' })
  store.update({ action: 'platform', platform: 'bili', drafts: true, interests: '纸飞机', revision: r.revision })
  const prompts = []
  const handler = socialHandler({ profile: store, resolveKey: async () => 'test', readBody, request: async (url, options) => {
    if (url.includes('deepseek.com')) {
      prompts.push(JSON.parse(options.body).messages)
      return Response.json({ choices: [{ message: { content: '测试结果' } }] })
    }
    return Response.json({ code: 0, data: { item: ['上期教程','纸飞机'].map((title, i) => ({
      bvid: 'BV123456789' + i, title, owner: { name: '老师' },
    })) } })
  } })
  const run = (method, body) => call(handler, '/?platform=bili', method, body)
  assert.equal((await run('GET')).data.items[0].title, '纸飞机')
  await run('POST', { id: 'BV1234567890' })
  assert.doesNotMatch(JSON.stringify(prompts.at(-1)), /偏好/)
  assert.equal(store.recent()[0].title, '上期教程')
  assert.equal(store.recent()[0].summary, '测试结果')
  assert.match(store.recent()[0].url, /BV1234567890/)
  await run('POST', { id: 'BV1234567890', action: 'read' })
  assert.equal(store.recent()[0].summary, '测试结果')
  await run('POST', { id: 'BV1234567891', action: 'opinion' })
  assert.match(prompts.at(-1)[1].content, /上期教程/)
  await run('POST', { id: 'BV1234567891', action: 'draft' })
  assert.match(prompts.at(-1)[0].content, /铁盆盛白米饭/)
  assert.match(prompts.at(-1)[0].content, /B站偏好/)
  assert.doesNotMatch(JSON.stringify(prompts.at(-1)), /贴吧偏好|上期教程/)
  await run('POST', { id: 'BV1234567891', action: 'suggest', before: '这个真好呀', after: '这个动作收尾很干净' })
  assert.equal(store.read().memories.length, 2)
  store.update({ action: 'platform', platform: 'bili', drafts: false, interests: '', revision: store.read().revision })
  assert.equal((await run('POST', { id: 'BV1234567891', action: 'draft' })).status, 403)
})

test('account verification, binding, billing link and unlink never expose credential values', async t => {
  const { store } = createStore(t)
  const vault = new Map()
  const accounts = connections({
    async resolve(name) { return { value: vault.get(name) } },
    async set(name, value) { vault.set(name, value) }, async unset(name) { vault.delete(name) },
  }, async () => 'model-secret', async (url, opts) => {
    assert.equal(opts.redirect, 'error')
    if (url.startsWith('https://tieba.baidu.com/')) return Response.json({ is_login: Number(opts.headers.Cookie === 'BDUSS=t-secret') })
    assert.equal(url, 'https://api.bilibili.com/x/web-interface/nav')
    return Response.json({ code: 0, data: { isLogin: opts.headers.Cookie === 'SESSDATA=b-secret', mid: 42, uname: '鱼' } })
  })
  const handler = settingsHandler({ store, accounts, readBody })
  const run = (method, body) => call(handler, '/', method, body)
  assert.equal((await run('POST', { action: 'bind', platform: 'tieba', value: 'bad' })).status, 422)
  assert.equal(vault.size, 0)
  for (const [platform, value] of [['bili','b-secret'],['tieba','t-secret']]) {
    assert.equal((await run('POST', { action: 'bind', platform, value })).status, 200)
    assert.equal((await run('POST', { action: 'verify', platform })).status, 200)
    const snapshot = (await run('GET')).data
    assert.equal(snapshot.connections.platforms[platform].configured, true)
    assert.equal(snapshot.connections.model.billingUrl, 'https://platform.deepseek.com/top_up')
    assert.doesNotMatch(JSON.stringify(snapshot), /model-secret|t-secret|b-secret/)
    assert.equal((await run('POST', { action: 'unlink', platform })).status, 200)
    assert.equal(vault.size, 0)
  }
})
