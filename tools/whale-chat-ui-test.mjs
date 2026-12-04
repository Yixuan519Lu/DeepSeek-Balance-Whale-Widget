import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { chatHandler } from '../lib/whale-chat.mjs'
import { connections, settingsHandler } from '../lib/whale-connections.mjs'
import { profileStore } from '../lib/whale-profile.mjs'
import { activityStore } from '../lib/social-activity.mjs'

// Runs in Chromium against the packaged widget, both real HTTP handlers, and a simulated feed and model.
async function exercise() {
  const wait = async (label, read) => {
    for (let i = 0; i < 150; i++) {
      const value = read()
      if (value) return value
      await new Promise(done => setTimeout(done, 40))
    }
    throw Error(label)
  }
  const button = (root, text) => [...root.querySelectorAll('button')].find(node => node.textContent === text)
  const menu = await wait('widget menu', () => document.querySelector('.dshwv-menu-btn'))
  menu.click()
  const launch = await wait('chat entry in open menu', () => button(document.querySelector('.dshwv-menu-open') || document.createElement('div'), '和鲸鱼聊天'))
  launch.click()
  const chat = await wait('chat dialog', () => document.querySelector('dialog[data-whale-chat][open]'))
  const send = async (message, expected) => {
    const log = chat.querySelector('[role=log]')
    const count = log.childElementCount
    chat.querySelector('textarea').value = message
    chat.querySelector('form').requestSubmit()
    await wait(message, () => log.childElementCount > count && log.lastChild.textContent.includes(expected))
  }
  await send('去逛贴吧', '纸飞机')
  await send('今天逛了什么？', '今天的浏览记录有 1 条')
  button(chat, '关闭').click()
  menu.click()
  launch.click()
  await wait('reopened chat', () => chat.open)
  await send('再讲讲刚才那条', '接着聊纸飞机')
  await send('把名字改成阿鲸', '我叫阿鲸')
  button(chat, '在「人格与记忆」查看').click()
  const settings = await wait('persona settings', () =>
    [...document.querySelectorAll('dialog[data-whale-settings] input')].find(node => node.value === '阿鲸'))
  if (settings.value !== '阿鲸') throw Error('chat → settings')
  settings.value = '圆鲸'
  const panel = settings.closest('dialog')
  button(panel, '保存人设').click()
  await wait('saved from settings', () => panel.querySelector('[role=status]').textContent === '已保存')
  button(panel, '关闭').click()
  await send('查看设置', '我叫圆鲸')
  button(chat, '小鲸鱼设置').click()
  const qqTab = await wait('settings tabs', () => button(document.querySelector('[data-whale-settings]') || document.body, 'QQ 群权限'))
  qqTab.click()
  const permissions = await wait('recent QQ contacts', () => {
    const panel = document.querySelector('[data-whale-settings]')
    return panel && panel.textContent.includes('鲸友') && panel
  })
  button(permissions, '选取成员').click()
  const select = permissions.querySelector('select')
  if (select.value !== 'chat' || select.querySelector('[value="browse"]')) throw Error('incorrect default QQ role')
  select.value = 'owner'
  button(permissions, '保存成员权限').click()
  await wait('owner saved', () => permissions.textContent.includes('主人 · 机器人 42'))
  button(permissions, '选取成员').click()
  if (permissions.querySelector('select').value !== 'owner') throw Error('owner not persisted')
  permissions.querySelector('select').value = 'chat'
  button(permissions, '保存成员权限').click()
  await wait('member restored to chat', () => permissions.textContent.includes('可对话 · 机器人 42'))
  button(permissions, '关闭').click()
  await send('QQ群 42 group1 授权 member1 主人', '请在「小鲸鱼设置 → QQ 群权限」修改')
}

test('widget menu, private chat, reopen and bidirectional settings edits in Chromium', { skip: !process.env.DSHW_TEST_CHROME }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-chat-browser-'))
  const profile = profileStore(dir), activity = activityStore(dir)
  activity.registerQQ({ appId: '42', group: 'group1', member: 'member1', at: Date.now() }, '鲸友')
  const readBody = async req => { const chunks = []; for await (const chunk of req) chunks.push(chunk); return Buffer.concat(chunks).toString() }
  const chat = chatHandler({ profile, activity, readBody, resolveKey: async () => 'fixture',
    browse: async () => [{ id: '42', title: '纸飞机', description: '测试摘录', url: 'https://tieba.baidu.com/' }],
    request: async (_, { body }) => Response.json({ choices: [{ message: { content: JSON.parse(body).messages.some(m => m.role === 'assistant' && m.content.includes('纸飞机')) ? '接着聊纸飞机' : '上下文缺失' } }] }),
  })
  const settings = settingsHandler({ store: profile, activity, readBody, accounts: connections({ resolve: async () => null }, async () => '') })
  const files = { '/dsh-whale/widget.js': 'whale-widget.js', '/dsh-whale/chat.js': 'whale-chat.js', '/dsh-whale/social-settings.js': 'social-settings.js' }
  const result = Promise.withResolvers()
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost').pathname
    if (url === '/dsh-whale/chat.json') return chat(req, res)
    if (url === '/dsh-whale/social-settings.json') return settings(req, res)
    if (Object.hasOwn(files, url)) {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8')
      return res.end(fs.readFileSync(new URL('../assets/' + files[url], import.meta.url)))
    }
    if (url === '/done') { result.resolve(await readBody(req)); return res.end() }
    if (url === '/') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8')
      res.setHeader('Content-Security-Policy', "default-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'")
      return res.end('<div id="root"><textarea></textarea></div><script src="/dsh-whale/widget.js"></script><script>(' +
        exercise.toString() + ')().then(()=> "OK", e=>String(e)).then(body=>fetch("/done",{method:"POST",body}))</script>')
    }
    res.setHeader('Content-Type', 'application/json')
    res.end('{}')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const child = spawn(process.env.DSHW_TEST_CHROME, ['--headless', '--disable-gpu', '--disable-background-networking', '--no-first-run',
    '--user-data-dir=' + path.join(dir, 'browser'), 'http://127.0.0.1:' + server.address().port], { stdio: 'ignore', windowsHide: true })
  const exited = once(child, 'exit')
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) { child.kill(); await exited }
    server.closeAllConnections()
    await new Promise(done => server.close(done))
    activity.close()
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 })
  })
  const outcome = await Promise.race([result.promise, exited.then(([code]) => 'Chrome 退出 ' + code), delay(35000, '浏览器超时', { ref: false })])
  assert.equal(outcome, 'OK')
})
