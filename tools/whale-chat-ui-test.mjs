import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { profileStore } from '../lib/whale-profile.mjs'
import { activityStore } from '../lib/social-activity.mjs'
import { settingsHandler, connections } from '../lib/whale-connections.mjs'
import { chatHandler } from '../lib/whale-chat.mjs'
import { socialHandler } from '../lib/social.mjs'
import { chatPresence } from '../lib/whale-routine.mjs'
import { completion, fixtureReply } from './chat-model-fixture.mjs'
import { readingCleanup } from '../lib/reading-cleanup.mjs'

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
  const button = (root, text) => [...root.querySelectorAll('button')].find(node => node.textContent === text || node.getAttribute('aria-label') === text)
  const tap = (dialog, outside, endOutside = outside) => {
    const rect = dialog.getBoundingClientRect()
    const dispatch = (type, out) => dialog.dispatchEvent(new PointerEvent(type, {
      pointerId: 1, isPrimary: true, bubbles: true, clientX: out ? rect.left - 3 : rect.left + 8, clientY: rect.top + 5,
    }))
    dispatch('pointerdown', outside)
    dispatch('pointerup', endOutside)
    dispatch('click', endOutside)
  }
  const menu = await wait('widget menu', () => document.querySelector('.dshwv-menu-btn'))
  const avatar = await wait('desktop pet', () => {
    const img = document.querySelector('.dshwv-img')
    return img?.naturalWidth && img
  })
  const quick = document.querySelector('.dshwv-quick')
  const context = () => {
    const r = avatar.getBoundingClientRect()
    avatar.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2,
      clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }))
  }
  await wait('right click on the loaded pet', () => { context(); return !quick.hidden })
  const shortcuts = [...quick.querySelectorAll('button')]
  if (quick.hidden || shortcuts.map(b => b.getAttribute('aria-label')).join('/') !== '和鲸鱼聊天/游玩吧/静音/设置' ||
      shortcuts.some(b => b.textContent || b.title || !b.querySelector('svg'))) throw Error('icon-only shortcuts')
  const mute = button(quick, '静音')
  const widgetRoot = avatar.closest('.dshwv-root')
  const originalStyle = widgetRoot.style.cssText
  const keyboardMenu = () => menu.dispatchEvent(new KeyboardEvent('keydown', {key:'F10',shiftKey:true,bubbles:true}))
  try {
    for (const left of [0, innerWidth - widgetRoot.offsetWidth]) for (const top of [0, innerHeight - widgetRoot.offsetHeight]) {
      keyboardMenu()
      Object.assign(widgetRoot.style, {left:left+'px',top:top+'px',bottom:'auto',right:'auto',transition:'none'})
      keyboardMenu()
      await Promise.all(shortcuts.flatMap(b=>b.getAnimations()).map(a=>a.finished))
      const rects = shortcuts.map(b=>b.getBoundingClientRect())
      if (rects.some(r=>r.left<0 || r.top<0 || r.right>innerWidth || r.bottom>innerHeight)) throw Error('quick action outside viewport')
      if (rects.some((a,i)=>rects.slice(i+1).some(b=>Math.hypot(a.x-b.x,a.y-b.y) < a.width))) throw Error('quick actions overlap')
    }
  } finally { widgetRoot.style.cssText = originalStyle }
  const afterReload = Boolean(sessionStorage.getItem('verify-reload'))
  if (mute.getAttribute('aria-pressed') !== String(afterReload)) throw Error('mute state after loading')
  mute.click()
  if (quick.hidden || mute.getAttribute('aria-pressed') !== String(!afterReload) ||
      (getComputedStyle(mute.querySelector('path:last-child')).display !== 'none') !== !afterReload) throw Error('mute glyph or state')
  context()
  if (!quick.hidden) throw Error('second right click did not dismiss shortcuts')
  menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true }))
  if (quick.hidden || document.activeElement !== shortcuts[0]) throw Error('keyboard shortcut entry')
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  if (!quick.hidden || document.activeElement !== menu) throw Error('shortcut keyboard dismissal')
  context()
  document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', button: 0, clientX: 1, clientY: 1 }))
  if (!quick.hidden) throw Error('outside shortcut dismissal')
  context()
  button(quick, '设置').click()
  if (!quick.hidden) throw Error('gear left shortcuts open')
  const launch = await wait('chat entry in open menu', () => button(document.querySelector('.dshwv-menu-open') || document.createElement('div'), '和鲸鱼聊天'))
  const menuBox = launch.closest('.dshwv-menu')
  const back = button(menuBox, '返回首页')
  const ledger = button(menuBox, '小鲸鱼记账')
  const widget = button(menuBox, '挂件设置')
  const play = button(menuBox, '游玩吧')
  const visible = node => Boolean(node?.offsetHeight)
  const home = () => menuBox.dataset.page === 'home' && visible(launch) && !visible(back)
  await wait('home portrait', () => menuBox.querySelector('header img')?.naturalWidth === 256)
  if (!home() || visible(button(menuBox,'刷 B 站')) || visible(menuBox.querySelector('fieldset input')) ||
      menuBox.querySelectorAll('.dshwv-hub-grid:not([hidden]) button').length !== 5) throw Error('home should show only categories')
  widget.click()
  const size = menuBox.querySelector('[aria-label="挂件大小"]')
  if (!visible(size) || visible(launch) || !visible(button(menuBox,'管理素材'))) throw Error('widget submenu')
  back.click()
  if (!home() || document.activeElement !== widget) throw Error('widget back target')
  play.click()
  if (!visible(button(menuBox,'刷 B 站')) || !visible(button(menuBox,'逛贴吧')) || visible(size)) throw Error('play submenu')
  back.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))
  if (!home() || document.activeElement !== play) throw Error('play keyboard return')
  if (menu.getAttribute('aria-expanded') !== 'true' || menuBox.querySelectorAll('fieldset input[type=checkbox]:not([id])').length) throw Error('menu controls lack labels or state')
  ledger.click()
  await wait('accounting submenu', () => menuBox.dataset.page === 'ledger' && visible(menuBox.querySelector('.dshwv-usagebody')))
  back.click()
  if (!home() || document.activeElement !== ledger) throw Error('accounting return')
  const version = menuBox.querySelector('.dshwv-ver')
  await wait('version entry', () => visible(version))
  version.click()
  await wait('about submenu', () => menuBox.dataset.page === 'about' && visible(menuBox.querySelector('.dshwv-about')))
  back.click()
  if (!home() || document.activeElement !== version) throw Error('about return')
  launch.click()
  const chat = await wait('chat dialog', () => document.querySelector('dialog[data-whale-chat][open]'))
  await wait('packaged portrait', () => chat.querySelector('.sw-mark')?.naturalWidth === 256)
  const log = chat.querySelector('[role=log]')
  const speakerIs = name => chat.querySelector('header h2').textContent === name
  if (sessionStorage.getItem('verify-reload')) {
    await wait('SQLite history restored after a real page reload', () => speakerIs('小蓝') && log.textContent.includes('我叫小蓝') && log.querySelector('a')?.textContent.includes('纸飞机'))
    await wait('manual signature after reload',()=>chat.querySelector('.sw-signature').textContent==='本鲸也认得这颗星。')
    if (log.querySelectorAll('[data-speaker=user]').length < 8) throw Error('transcript truncated after reload')
    const {openSettings}=await import('/dsh-whale/social-settings.js')
    openSettings('账号与连接')
    const accounts=await wait('account identity after full page reload',()=>{
      const dialog=document.querySelector('dialog[data-whale-settings][open]')
      return dialog?.textContent.includes('蓝鲸测试号 · UID 42') && dialog
    })
    await wait('public AppID restored in editable field',()=>[...accounts.querySelectorAll('input[type=text]')].some(n=>n.value==='12345'))
    button(accounts,'浏览与发言').click()
    await wait('saved preferences after page reload',()=>accounts.querySelector('input[type=text]')?.value==='纸飞机草稿')
    button(accounts,'人格与记忆').click()
    const restored=await core(accounts)
    if (!restored.value.includes('仅作草稿的观察') || accounts.querySelector('input').value!=='待定的新名字') throw Error('incomplete persona draft after reload')
    const server=(await (await fetch('/dsh-whale/social-settings.json?view=settings')).json()).profile
    if (server.persona.name!=='小蓝' || server.persona.markdown.includes('仅作草稿的观察')) throw Error('restoring a draft published the persona')
    return
  }
  await wait('configured identity in the header', () => speakerIs('潮汐') && chat.querySelector('.sw-signature').textContent === '纸飞机顺着海风飞。')
  const aside = chat.querySelector('.sw-chat-aside')
  await wait('quiet opening with current nickname', () => !chat.querySelector('button[type=submit]').disabled && aside.textContent.includes('潮汐抬起眼睛'))
  if (log.childElementCount || aside.hidden) throw Error('narration was rendered as a chat message')
  const compose = chat.querySelector('.sw-compose')
  if (compose.querySelectorAll('button').length !== 1 || !button(compose, '发送')) throw Error('unexpected default input buttons')
  const pet = chat.querySelector('button[aria-label="摸摸鲸鱼"]')
  const mark = pet.querySelector('img')
  const body = document.querySelector('.dshwv-body')
  const reacts = () => [mark, body].every(el => el.getAnimations().some(a => a.transitionProperty === 'transform'))
  pet.click()
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches && !reacts()) throw Error('avatar or desktop pet did not spring back')
  if (log.childElementCount) throw Error('petting sent a message')
  const send = async (message, expected) => {
    await wait('history page ready', () => !chat.querySelector('button[type=submit]').disabled)
    const log = chat.querySelector('[role=log]')
    const count = log.childElementCount
    chat.querySelector('textarea').value = message
    chat.querySelector('form').requestSubmit()
    await wait(message, () => log.childElementCount > count && log.lastChild.textContent.includes(expected))
  }
  for (const [question, expected, width] of [['去逛贴吧', '纸飞机', ''], ['今天逛了什么？', '今天的浏览记录有 1 条', '310px']]) {
    chat.style.width = width
    const composerBounds = () => JSON.stringify(compose.getBoundingClientRect())
    const before = composerBounds()
    const turns = log.querySelectorAll('[data-speaker=user]').length
    const input = compose.querySelector('textarea')
    input.focus()
    input.value = question
    compose.querySelector('form').requestSubmit()
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches && !reacts()) throw Error('message missing pet reaction')
    const status = chat.querySelector('.sw-chat-thread [role=status]')
    if (status.textContent !== '正在回复…' || composerBounds() !== before) throw Error('pending status shifted the composer')
    input.value = '重复发送'
    compose.querySelector('form').requestSubmit()
    input.value = ''
    await wait(question, () => log.lastChild.textContent.includes(expected))
    if (log.querySelectorAll('[data-speaker=user]').length !== turns + 1) throw Error('duplicate pending turn')
    if (status.textContent || composerBounds() !== before || document.activeElement !== input) throw Error('composer changed on completion')
    if (log.lastChild.textContent.includes('潮汐')) throw Error('reply repeats the nickname')
  }
  chat.style.width = ''
  if (button(chat, '关闭') || !chat.querySelector('article[data-speaker=user]')) throw Error('chat bubble layout')
  const mine = log.querySelector('[data-speaker=user]')
  const whale = log.querySelector('[data-speaker=whale]')
  if (mine.textContent !== '去逛贴吧') throw Error('unexpected user bubble: ' + mine.textContent)
  const left = whale.getBoundingClientRect(), right = mine.getBoundingClientRect()
  if (left.left >= right.left || left.right >= right.right) throw Error('messages did not align on opposite sides')
  tap(chat, false)
  tap(chat, false, true)
  if (!chat.open) throw Error('inside or dragged selection dismissed chat')
  tap(chat, true)
  context()
  shortcuts[0].click()
  await wait('reopened chat', () => chat.open)
  await send('再讲讲刚才那条', '接着聊纸飞机')
  await send('把名字改成阿鲸', '我叫阿鲸')
  await wait('chat rename updates heading', () => speakerIs('阿鲸'))
  button(chat, '在「人格与记忆」查看').click()
  const settings = await wait('persona settings', () =>
    [...document.querySelectorAll('dialog[data-whale-settings] input')].find(node => node.value === '阿鲸'))
  if (settings.value !== '阿鲸') throw Error('chat → settings')
  settings.value = '圆鲸'
  const panel = settings.closest('dialog')
  if (button(panel,'身份资料') || button(panel,'核心人设') || panel.querySelectorAll('textarea').length !== 1) throw Error('duplicate personality editors')
  if (panel.querySelector('.sw-persona-signature p')?.textContent !== '纸飞机顺着海风飞。') throw Error('missing current signature')
  async function core(dialog) {
    button(dialog,'鲸鱼人设').click()
    const area = await wait('Markdown editor',()=>[...dialog.querySelectorAll('label')].find(n=>n.textContent.includes('人设正文'))?.querySelector('textarea'))
    const select=area.closest('section').querySelector('select')
    select.value='all'; select.dispatchEvent(new Event('change'))
    return area
  }
  const personaText = await core(panel)
  if (!personaText.value.includes('## 工作原则')) throw Error('missing packaged Markdown')
  const picker=personaText.closest('section').querySelector('select')
  picker.value='0'; picker.dispatchEvent(new Event('change'))
  if (!personaText.value.includes('表达偏好：简短')) throw Error('missing migrated voice')
  personaText.value=personaText.value.replace('表达偏好：简短','表达偏好：简明亲切')+'讲到星图会眼睛发亮。'; personaText.dispatchEvent(new Event('input'))
  picker.value='3'; picker.dispatchEvent(new Event('change'))
  personaText.value+='先核对版本。'; personaText.dispatchEvent(new Event('input'))
  picker.value='all'; picker.dispatchEvent(new Event('change'))
  if (!personaText.value.includes('先核对版本。') || !personaText.value.includes('铁盆盛白米饭')) throw Error('section edit lost data')
  button(panel,'平台习惯').click()
  const recordedStyle = await wait('platform rules',()=>[...panel.querySelectorAll('section')].find(s=>s.querySelector('h4')?.textContent==='已确认的风格记忆'))
  button(recordedStyle, '加入公开人设草稿').click()
  await wait('style in persona draft', () => personaText.value.includes('先写看到的细节'))
  button(panel,'长期心得').click()
  const interests = await wait('confirmed viewing interest', () => [...panel.querySelectorAll('section')].find(s=>s.textContent.includes('星图 · 2 条观影记录')))
  button(interests, '将主题加入公开人设草稿').click()
  await wait('interest in persona draft', () => personaText.value.includes('最近常留意「星图」'))
  const stored = await (await fetch('/dsh-whale/social-settings.json')).json()
  if (stored.profile.persona.name!=='阿鲸' || stored.profile.persona.markdown.includes('最近常留意') || personaText.value.includes('只供自己看')) throw Error('unreviewed or private material in persona')
  button(panel, '保存人设').click()
  await wait('saved from settings', () => panel.querySelector('[role=status]').textContent === '已保存')
  const committed = await (await fetch('/dsh-whale/social-settings.json')).json()
  if (committed.profile.persona.voice!=='简明亲切' || !committed.profile.persona.markdown.includes('讲到星图会眼睛发亮。')) throw Error('tone diverged from document')
  await wait('settings rename updates heading', () => speakerIs('圆鲸'))
  if (chat.querySelector('.sw-signature').textContent !== '纸飞机顺着海风飞。') throw Error('renaming cleared signature')
  tap(panel, true)
  if (!chat.open) throw Error('nested panel dismissed chat')
  await send('查看设置', '我叫圆鲸')
  button(chat, '小鲸鱼设置').click()
  const qqTab = await wait('QQ plugin in chat category', () => button(document.querySelector('[data-whale-settings]') || document.body, 'QQ 群聊'))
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
  tap(permissions, true)
  await send('QQ群 42 group1 授权 member1 主人', '请在「小鲸鱼设置 → QQ 群权限」修改')
  tap(chat, true)
  for (const entry of ['逛贴吧', '刷 B 站']) {
    context()
    button(quick, '游玩吧').click()
    if (!quick.hidden || menuBox.dataset.page !== 'play' || !visible(back)) throw Error('gamepad did not open the play page')
    button(menuBox, entry).click()
    const feed = await wait(entry, () => document.querySelector('[data-whale-browser][open] details')?.closest('dialog'))
    if (button(feed, '关闭') || button(feed, '刷新列表')) throw Error('unexpected feed controls')
    const card = feed.querySelector('details')
    card.open = true
    if (entry === '刷 B 站') {
      button(card, '陪鲸鱼看视频').click()
      await wait('video reading from the Bilibili card', () => card.textContent.includes('已保存到浏览手账'))
    }
    card.querySelector('.sw-draft > summary').click()
    const draft = card.querySelector('textarea')
    draft.value = '我的草稿'
    draft.dispatchEvent(new Event('input'))
    document.dispatchEvent(new Event('visibilitychange'))
    await wait('host snapshot requested', () => performance.getEntriesByType('resource').some(row => row.name.includes('platform=' + (entry === '逛贴吧' ? 'tieba' : 'bili') + '&snapshot=1')))
    if (!card.open || !draft.isConnected || draft.value !== '我的草稿') throw Error('snapshot interrupted editing')
    card.open = false
    await wait('new feed after folding', () => feed.querySelector('summary')?.textContent.includes('新条目'))
    if (getComputedStyle(feed).display !== 'flex') throw Error('theme did not load')
    tap(feed, true)
    await wait('feed cleanup', () => !feed.isConnected)
  }
  menu.click()
  if (!home()) throw Error('reopened menu did not reset')
  button(menuBox, '小鲸鱼设置').click()
  let firstSettings = await wait('open settings directly', () => document.querySelector('dialog[data-whale-settings][open]'))
  const puzzleCard=await wait('puzzle settings',()=>button(firstSettings,'猜宝可梦'))
  if (button(menuBox,'猜宝可梦')) throw Error('puzzle enabled before opt-in')
  puzzleCard.click()
  button(firstSettings,'启用插件').click()
  await wait('puzzle admitted to games menu',()=>button(menuBox,'猜宝可梦'))
  tap(firstSettings,true)
  async function openPuzzle() {
    context();button(quick,'游玩吧').click()
    button(menuBox,'猜宝可梦').click()
    return wait('puzzle ready',()=>{
      const d=document.querySelector('dialog[data-whale-command][open]')
      return d && button(d,'猜一只') && !button(d,'猜一只').disabled && d
    })
  }
  let puzzle=await openPuzzle()
  puzzle.querySelector('input').value='Pikachu'
  button(puzzle,'猜一只').click()
  await wait('nine exact clues rendered',()=>puzzle.querySelectorAll('dl dt').length===9)
  if (!puzzle.querySelector('dl').textContent.includes('谜底更高 ↑') || puzzle.textContent.includes('喷火龙')) throw Error('missing clue or leaked answer')
  tap(puzzle,true)
  puzzle=await openPuzzle()
  if (!puzzle.textContent.includes('第 1 猜 · 皮卡丘')) throw Error('lost puzzle history')
  puzzle.querySelector('input').value='噴火龍'
  button(puzzle,'猜一只').click()
  await wait('solved puzzle',()=>puzzle.querySelector('[role=status]').textContent.includes('猜中了，就是喷火龙'))
  button(puzzle,'下一题').click()
  await wait('fresh puzzle',()=>puzzle.querySelectorAll('dl dt').length===0 && puzzle.textContent.includes('已猜 0/10'))
  tap(puzzle,true)
  menu.click();button(menuBox,'小鲸鱼设置').click()
  firstSettings=await wait('settings after playing quiz',()=>document.querySelector('dialog[data-whale-settings][open]'))
  const sample=await wait('new game admitted',()=>button(firstSettings,'赶海拾贝'))
  if (button(menuBox,'赶海拾贝')) throw Error('new game enabled by default')
  sample.click()
  button(firstSettings,'启用插件').click()
  await wait('new game enabled',()=>button(firstSettings,'开始游玩') && button(menuBox,'赶海拾贝'))
  const shore=firstSettings.querySelector('select')
  shore.value='西岸';shore.dispatchEvent(new Event('change'))
  await wait('game preference saved',()=>!shore.disabled)
  tap(firstSettings,true)
  context();button(quick,'游玩吧').click()
  button(menuBox,'赶海拾贝').click()
  const game=await wait('dedicated game dialog',()=>document.querySelector('dialog[data-whale-command][open]'))
  if (game.querySelector('select').value!=='随手捡') throw Error('missing default beach walk')
  game.querySelector('select').value='金色'
  button(game,'开始游玩').click()
  await wait('game retold by whale',()=>game.querySelector('[role=status]').textContent==='我在西岸捡到了虎斑贝。')
  game.querySelector('select').value='翻图鉴'
  button(game,'开始游玩').click()
  await wait('album has the collected shell',()=>game.querySelector('[role=status]').textContent==='第一格住进了一只虎斑贝。')
  tap(game,true)
  menu.click()
  button(menuBox,'小鲸鱼设置').click()
  const settingsAgain=await wait('settings restored',()=>document.querySelector('dialog[data-whale-settings][open]'))
  const restoredGame=await wait('game settings restored',()=>button(settingsAgain,'赶海拾贝'))
  restoredGame.click()
  if (settingsAgain.querySelector('select').value!=='西岸') throw Error('new game preference lost')
  button(settingsAgain,'关闭插件').click()
  await wait('new game disabled',()=>button(settingsAgain,'启用插件') && !button(menuBox,'赶海拾贝'))
  button(settingsAgain,'插件设置').click()
  const biliCard=await wait('Bili in game category',()=>button(settingsAgain,'刷 B 站'))
  if (biliCard.closest('section').querySelector('h4').textContent!=='游玩吧') throw Error('game in wrong category')
  biliCard.click()
  await wait('scoped Bili settings',()=>settingsAgain.textContent.includes('SESSDATA'))
  if (settingsAgain.textContent.includes('BDUSS') || settingsAgain.textContent.includes('AppSecret')) throw Error('cross-plugin settings')
  button(settingsAgain,'关闭插件').click()
  await wait('game removed from menu',()=>button(settingsAgain,'启用插件') && !button(menuBox,'刷 B 站') && button(menuBox,'逛贴吧'))
  const disabledCatalog=await (await fetch('/dsh-whale/social-settings.json?view=plugins')).json()
  if (disabledCatalog.plugins.find(p=>p.id==='bili').enabled) throw Error('toggle not persisted')
  button(settingsAgain,'启用插件').click()
  await wait('game restored in menu',()=>button(settingsAgain,'关闭插件') && button(menuBox,'刷 B 站'))
  button(settingsAgain,'插件设置').click()
  button(settingsAgain,'行动与运行记录').click()
  await wait('read-only activity overview',()=>settingsAgain.textContent.includes('可以行动'))
  if (button(settingsAgain,'自动逛贴吧和 B 站')) throw Error('global report leaked platform controls')
  tap(settingsAgain,true)
  context()
  button(quick,'游玩吧').click()
  button(menuBox,'浏览手账').click()
  let fromSettings = await wait('open journal from play', () => document.querySelector('dialog[data-whale-settings][open]'))
  const journal = await wait('settings loaded', () => button(fromSettings, '浏览手账'))
  journal.click()
  await wait('video notes in journal', () => fromSettings.textContent.includes('看到了星图'))
  if (button(fromSettings,'自动逛贴吧和 B 站') || button(fromSettings,'保存作息与分享') || !fromSettings.textContent.includes('纸飞机')) throw Error('journal was mixed with task settings')
  const {openSettings:openFromLink} = await import('/dsh-whale/social-settings.js')
  openFromLink('观影手账','2020-01-01','BV1234567892')
  await wait('legacy journal link selects day and item',()=>fromSettings.querySelector('details[data-item="bili/BV1234567892"][open]'))
  openFromLink('后台与聊天')
  await wait('legacy tasks link',()=>button(fromSettings,'自动逛贴吧和 B 站'))
  const panels=fromSettings.querySelector('.sw-task-picker')
  button(panels,'贴吧').click()
  if (!visible(button(fromSettings,'贴吧接话')) || visible(button(fromSettings,'B 站接话'))) throw Error('platform settings not isolated')
  button(panels,'作息').click()
  if (!visible(button(fromSettings,'保存睡眠作息'))) throw Error('global sleep controls missing')
  button(panels,'B 站').click()
  await wait('registered whale actions',()=>fromSettings.querySelector('.sw-action-list')?.textContent.includes('鲸鱼清醒'))
  if (fromSettings.querySelector('[data-item]') || fromSettings.querySelector('input[type=password]')) throw Error('task settings included content or credentials')
  fromSettings.querySelector('.sw-task-config').open=true
  const ownerInput = () => [...fromSettings.querySelectorAll('label')].find(node=>node.textContent.includes('主人 B 站 UID')).querySelector('input')
  if (fromSettings.querySelector('select').value !== 'dm') throw Error('unexpected default sharing channel')
  ownerInput().value = '456'
  fromSettings.querySelector('select').value = 'at'
  button(fromSettings, '保存作息与分享').click()
  await wait('routine saved', () => fromSettings.querySelector('[role=status]').textContent === '已保存')
  button(fromSettings,'账号与连接').click()
  const biliAccount=[...fromSettings.querySelectorAll('section')].find(node=>node.textContent.includes('SESSDATA'))
  if (!biliAccount?.textContent.includes('bili_jct') || !fromSettings.textContent.includes('AppSecret')) throw Error('credentials are not grouped by account')
  await wait('old binding verified on first visit',()=>biliAccount.textContent.includes('蓝鲸测试号 · UID 42'))
  button(biliAccount,'验证登录').click()
  await wait('manual verification completed',()=>!button(biliAccount,'验证登录').disabled)
  const credential=(root,text)=>[...root.querySelectorAll('label')].find(label=>label.textContent.includes(text)).querySelector('input')
  const qqSecret=credential(fromSettings,'AppSecret')
  qqSecret.value='fixture-ui-secret'
  credential(fromSettings,'AppID').value='12345'
  button(fromSettings,'保存 QQ 机器人 AppID').click()
  await wait('AppID saved',()=>credential(fromSettings,'AppID').parentElement.textContent.includes('已保存'))
  credential(fromSettings,'bili_jct').value='b'.repeat(32)
  button(fromSettings,'保存 B 站 bili_jct').click()
  await wait('CSRF saved without clearing sibling credential',()=>credential(fromSettings,'bili_jct').parentElement.textContent.includes('已保存'))
  if (credential(fromSettings,'AppSecret')!==qqSecret || qqSecret.value!=='fixture-ui-secret') throw Error('neighbor credential input was erased')
  button(fromSettings,'保存 QQ 机器人 AppSecret').click()
  fromSettings.close()
  await wait('settings fully unmounted',()=>!fromSettings.isConnected)
  openFromLink('账号与连接')
  fromSettings=await wait('verified account restored after reopening',()=>{
    const dialog=document.querySelector('dialog[data-whale-settings][open]')
    return dialog?.textContent.includes('上次验证通过 · 蓝鲸测试号 · UID 42') && dialog
  })
  for (const text of ['bili_jct','AppSecret']) {
    const field=credential(fromSettings,text)
    if (field.value || !field.parentElement.textContent.includes('已保存')) throw Error('lost credential indicator or exposed secret')
  }
  if (JSON.stringify(localStorage).includes('fixture-ui-secret') || JSON.stringify(localStorage).includes('b'.repeat(32))) throw Error('credentials in browser storage')
  button(fromSettings,'浏览与发言').click()
  const topics=()=>fromSettings.querySelector('input[type=text]')
  const detail=fromSettings.querySelector('.sw-interest-detail')
  detail.open=true
  await wait('interest has reasons and original reading links',()=>detail.textContent.includes('想再试一次纸翼折法') &&
    detail.querySelectorAll('a[href^="https://tieba.baidu.com/p/"]').length===2)
  topics().value='飞行笔记'
  topics().dispatchEvent(new Event('input'))
  button(detail,'忽略这项兴趣').click()
  await wait('interest hidden',()=>button(detail,'恢复「纸翼折法」'))
  if (topics().value!=='飞行笔记' || detail.querySelector('a')) throw Error('hiding an interest lost draft or left sources visible')
  button(detail,'恢复「纸翼折法」').click()
  await wait('interest restored',()=>button(detail,'加入手动优先词'))
  button(detail,'加入手动优先词').click()
  if (topics().value!=='飞行笔记，纸翼折法') throw Error('pinning interest erased the draft')
  if ((await (await fetch('/dsh-whale/social-settings.json?view=settings')).json()).profile.platforms.tieba.interests.includes('纸翼折法')) throw Error('interest pinned before saving the draft')
  topics().value='纸飞机草稿'
  topics().dispatchEvent(new Event('input'))
  const allow=fromSettings.querySelector('input[type=checkbox]')
  allow.click()
  const draftFlag=allow.checked
  fromSettings.close()
  await wait('draft editor closed',()=>!fromSettings.isConnected)
  openFromLink('浏览与发言')
  fromSettings=await wait('new draft editor',()=>{
    const node=document.querySelector('dialog[data-whale-settings][open]')
    return node?.querySelector('input[type=text]') && node
  })
  if (topics().value!=='纸飞机草稿' || fromSettings.querySelector('input[type=checkbox]').checked!==draftFlag) throw Error('ordinary setting drafts did not survive')
  const profile=(await (await fetch('/dsh-whale/social-settings.json?view=settings')).json()).profile
  if (profile.platforms.tieba.interests==='纸飞机草稿' || profile.platforms.tieba.drafts===draftFlag) throw Error('draft applied before explicit save')
  button(fromSettings,'保存贴吧偏好').click()
  await wait('submitted draft cleared',()=>!localStorage.getItem('sw-setting-draft/tieba/interests') && !localStorage.getItem('sw-setting-draft/tieba/drafts'))
  button(fromSettings, '浏览手账').click()
  button(fromSettings, '后台任务').click()
  if (ownerInput().value !== '456' || fromSettings.querySelector('select').value !== 'at') throw Error('sharing mode was lost')
  button(fromSettings, '和鲸鱼聊天').click()
  await wait('same conversation from settings', () => chat.open && speakerIs('圆鲸') && log.textContent.includes('纸飞机'))
  await send('开启后台浏览', '已开启')
  button(chat, '小鲸鱼设置').click()
  if (chat.open || !fromSettings.open) throw Error('cannot return to the underlying settings')
  await wait('chat change visible in underlying settings', () => button(fromSettings,'自动逛贴吧和 B 站')?.getAttribute('aria-pressed')==='true')
  button(fromSettings, '和鲸鱼聊天').click()
  await wait('returned to chat', () => chat.open)
  await send('把名字改成小蓝', '我叫小蓝')
  button(log.lastChild, '在「人格与记忆」查看').click()
  await wait('deep link uses latest nickname', () => [...fromSettings.querySelectorAll('input')].some(node => node.value === '小蓝'))
  const savedPersona = await core(fromSettings)
  if (!savedPersona.value.includes('先写看到的细节') || !savedPersona.value.includes('最近常留意「星图」')) throw Error('rename overwrote the Markdown')
  button(fromSettings, '载入初始人设').click()
  await core(fromSettings)
  if (savedPersona.value.includes('最近常留意') || !savedPersona.value.includes('## 称呼与语气')) throw Error('template restore did not populate editor')
  if (!button(fromSettings,'每日签名')) throw Error('missing standalone signature tab')
  button(fromSettings,'编辑每日签名').click()
  const preference=await wait('signature preferences',()=>[...fromSettings.querySelectorAll('label')].find(n=>n.textContent.includes('签名的补充偏好'))?.querySelector('textarea'))
  if (!preference.value.includes('好奇')) throw Error('missing signature preference')
  const signatureInput=preference.closest('section').querySelector('input')
  signatureInput.value='本鲸也认得这颗星。'
  button(fromSettings,'保存当前签名').click()
  await wait('manual signature applied to the chat',()=>chat.querySelector('.sw-signature').textContent===signatureInput.value)
  button(fromSettings,'鲸鱼人设').click()
  if (fromSettings.querySelector('.sw-persona-signature p').textContent !== signatureInput.value) throw Error('manual signature missing in persona')
  button(fromSettings,'每日签名').click()
  preference.value='简短含蓄'
  button(fromSettings,'保存签名偏好').click()
  await wait('signature saved',()=>fromSettings.querySelector('[role=status]').textContent==='已保存')
  button(fromSettings,'阅读足迹').click()
  const date=await wait('daily cleanup',()=>[...fromSettings.querySelectorAll('label')].find(n=>n.textContent==='日期（北京时间）')?.querySelector('input'))
  const group=date.closest('section')
  if (group.querySelector('select') || button(group,'预览记录')) throw Error('unnecessary filters')
  await wait('today automatically loaded',()=>group.textContent.includes('星空'))
  date.value='2020-01-01'
  date.dispatchEvent(new Event('change'))
  const box=await wait('day changed',()=>group.querySelectorAll('input[type=checkbox]').length===2 && group.querySelector('input[type=checkbox]'))
  if (group.textContent.includes('星空')) throw Error('previous day leaked')
  box.click()
  button(group,'删除选中的记录').click()
  await wait('selected reading deleted',()=>fromSettings.querySelector('[role=status]').textContent==='已删除 1 条记录。')
  if (group.querySelectorAll('input[type=checkbox]').length!==1) throw Error('wrong deletion count')
  tap(fromSettings,true)
  if (chat.open) tap(chat,true)
  await fetch('/test-sleep',{method:'POST'})
  const {openSocialBrowser}=await import('/dsh-whale/social-browser.js')
  const {sleepNotice}=await import('/dsh-whale/social-ui.js')
  const loadedScenes=new Set()
  for (const value of [0,.4,.9]) {
    const holder=document.createElement('div')
    const random=Math.random
    try { Math.random=()=>value; sleepNotice(holder).update('小蓝',null,'可以先留言') }
    finally { Math.random=random }
    const art=holder.querySelector('img')
    await art.decode()
    loadedScenes.add(art.src)
  }
  if (loadedScenes.size!==3) throw Error('expected three distinct bundled sleep illustrations')
  const sleepingFeed=async platform=>{
    openSocialBrowser(platform)
    return wait('sleep notice in '+platform,()=>{
      const dialog=document.querySelector('dialog[data-whale-browser][open]')
      const card=dialog?.querySelector('.sw-sleep')
      return card?.textContent.includes('小蓝') && card.textContent.includes('08:00') && card.querySelector('img').naturalWidth && dialog
    })
  }
  for (const platform of ['bili','tieba']) {
    const feed=await sleepingFeed(platform)
    const art=feed.querySelector('.sw-sleep img')
    const polls=()=>performance.getEntriesByType('resource').filter(row=>row.name.endsWith('social.json?platform='+platform)).length
    const before=polls()
    document.dispatchEvent(new Event('visibilitychange'))
    await wait('sleep status poll',()=>polls()>before && !feed.querySelector('.sw-card'))
    document.dispatchEvent(new CustomEvent('dsh-whale:speaker',{detail:{name:'月牙'}}))
    if (feed.querySelector('.sw-sleep img')!==art || !feed.textContent.includes('月牙')) throw Error('sleep notice lost its scene or nickname on update')
    tap(feed,true)
    await wait('sleeping feed closed',()=>!feed.isConnected)
  }
  context()
  shortcuts[0].click()
  await wait('sleep hint',()=>chat.open && aside.textContent.includes('小蓝') && aside.textContent.includes('可以先留言') && aside.querySelector('.sw-sleep img')?.naturalWidth)
  const beforeSleep=log.querySelectorAll('[data-speaker=whale]').length
  for (const message of ['我看到了一张星图','明早一起聊聊吧']) {
    await wait('sleep composer ready',()=>!chat.querySelector('button[type=submit]').disabled)
    chat.querySelector('textarea').value=message
    chat.querySelector('form').requestSubmit()
    await wait('letter saved',()=>!chat.querySelector('button[type=submit]').disabled && log.lastChild.textContent===message)
  }
  if (log.querySelectorAll('[data-speaker=whale]').length!==beforeSleep) throw Error('whale spoke in its sleep')
  tap(chat,true)
  const feed=await sleepingFeed('bili')
  await fetch('/test-wake',{method:'POST'})
  document.dispatchEvent(new Event('visibilitychange'))
  await wait('awake browser replaces sleep notice with feed',()=>!feed.querySelector('.sw-sleep') && feed.querySelector('.sw-card'))
  tap(feed,true)
  context()
  shortcuts[0].click()
  await wait('one wake reply on reopening',()=>chat.open && log.lastChild.textContent==='你好呀' && log.querySelectorAll('[data-speaker=whale]').length===beforeSleep+1)
  if (!aside.hidden || !log.textContent.includes('明早一起聊聊吧')) throw Error('stale sleep notice or missing mail')
  openFromLink('人格与记忆')
  const edit=await wait('final persona editor',()=>document.querySelector('dialog[data-whale-settings][open] textarea')?.closest('dialog'))
  const text=await core(edit)
  text.value+='\n仅作草稿的观察'
  text.dispatchEvent(new Event('input'))
  edit.querySelector('input').value='待定的新名字'
  edit.querySelector('input').dispatchEvent(new Event('input'))
  sessionStorage.setItem('verify-reload', '1')
  location.reload()
  await new Promise(() => {})
}

test('widget menu, private chat, reopen and bidirectional settings edits in Chromium', { skip: !process.env.DSHW_TEST_CHROME }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-chat-browser-'))
  const profile = profileStore(dir), activity = activityStore(dir)
  activity.updateRound('pokedex','private',()=>({state:{target:6,range:'全国图鉴',guesses:[]}}))
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date())
  activity.claimSignature(today)
  activity.saveSignature(today, '纸飞机顺着海风飞。')
  profile.update({ action: 'persona', name: '潮汐', voice: '简短', revision: profile.read().revision })
  profile.update({ action:'remember', platform:'bili', rule:'先写看到的细节', source:'改稿' })
  for (const bvid of ['BV1234567891','BV1234567892']) {
    activity.life.save({bvid,title:'观星',topic:'星图',insight:'认星',marks:[{kind:'字幕',note:'看星图'}],
      memory:'只供自己看的感想'},'2020-01-01',Date.parse('2020-01-01'))
  }
  activity.registerQQ({ appId: '42', group: 'group1', member: 'member1', at: Date.now() }, '鲸友')
  const readBody = async req => { const chunks = []; for await (const chunk of req) chunks.push(chunk); return Buffer.concat(chunks).toString() }
  let chatTime = Date.parse(today+'T12:00:00+08:00')
  const interestReadings=['manual','background'].map((source,i)=>({source,id:String(201+i),version:'v1',at:chatTime-60000*(i+1),
    title:'纸翼试飞 '+i,forum:'纸飞机',auto:source==='background'}))
  activity.interests.commit(interestReadings,interestReadings.map(()=>[{topic:'纸翼折法',reason:'想再试一次纸翼折法'}]),()=>interestReadings,chatTime)
  const chat = chatHandler({ profile, activity, readBody, now:()=>chatTime, random:()=>0.9, resolveKey: async () => 'fixture',
    browse: async () => [{ id: '42', title: '纸飞机', description: '测试摘录', url: 'https://tieba.baidu.com/' }],
    request: async (_, { body }) => completion(fixtureReply(JSON.parse(body))),
  })
  const life = {
    book: day => ({...activity.life.book(day),agenda:[]}),
    schedule: day => ({day,rounds:activity.life.rounds(day),agenda:[]}),
    watch: async bvid => {
      assert.equal(bvid,'BV1234567890')
      const report={bvid,title:'星空',url:'https://www.bilibili.com/video/'+bvid+'/',summary:'介绍星图',diary:'看到了星图',reflection:'想多认识几颗星',
        marks:[],coverage:{字幕:1},missing:[]}
      activity.life.save(report,new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date()),Date.now())
      return report
    },
  }
  const vault=new Map([['DSHW_BILI_SESSDATA','fixture-session']])
  const credentials={resolve:async k=>({value:vault.get(k)}),set:async(k,v)=>vault.set(k,v),unset:async k=>vault.delete(k)}
  let identityChecks=0
  const accounts=connections(credentials,async()=>'',async()=>{
    ++identityChecks
    return Response.json({code:0,data:{isLogin:true,mid:42,uname:'蓝鲸测试号'}})
  },profile)
  const settings = settingsHandler({ store: profile, activity, life, readBody,now:()=>chatTime, cleanReadings:readingCleanup(dir),accounts,
    resolveKey:async()=>'fixture',request:async(url,options)=>{
      assert.equal(url,'https://api.deepseek.com/chat/completions')
      const materials=JSON.parse(JSON.parse(options.body).messages[1].content)['本次工具材料']
      if (materials[0].summary.includes('翻开贝壳图鉴')) {
        assert.match(materials[0].summary,/1\/8 种：虎斑贝/)
        return completion({content:JSON.stringify({text:'第一格住进了一只虎斑贝。',cited:[]})})
      }
      assert.match(materials[0].summary,/在西岸的游戏潮池拾到虎斑贝/)
      return completion({content:JSON.stringify({text:'我在西岸捡到了虎斑贝。',cited:[]})})
    },
    learned:id=>activity.interests.topics(id,chatTime).map(t=>t.topic) })
  const restingFeed=socialHandler({profile,now:()=>chatTime,readBody,request:()=>assert.fail('external feed request during sleep')})
  const files = { '/dsh-whale/widget.js': 'whale-widget.js', '/dsh-whale/chat.js': 'whale-chat.js', '/dsh-whale/social-settings.js': 'social-settings.js',
    '/dsh-whale/social-ui.js': 'social-ui.js', '/dsh-whale/social-ui.css': 'social-ui.css', '/dsh-whale/whale-personality.js':'whale-personality.js', '/dsh-whale/whale-activity.js':'whale-activity.js', '/dsh-whale/persona-markdown.js':'persona-markdown.js', '/dsh-whale/social-browser.js': 'social-browser.js' }
  const result = Promise.withResolvers()
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost').pathname
    if (url==='/test-sleep') { chatTime=Date.parse(today+'T23:30:00+08:00');return res.end() }
    if (url==='/test-wake') { chatTime+=9*3600000;await chat.wake();return res.end() }
    if (url === '/dsh-whale/size.json' && req.method === 'GET') return res.end(JSON.stringify({versionLabel:'0.13.0'}))
    if (url === '/dsh-whale/chat.json') return chat(req, res)
    if (url === '/dsh-whale/social-settings.json') return settings(req, res)
    if (url === '/dsh-whale/avatar.png' || url === '/dsh-whale/image.png') {
      res.setHeader('Content-Type', 'image/png')
      return res.end(fs.readFileSync(new URL('../icon.png', import.meta.url)))
    }
    if (url === '/dsh-whale/social.json') {
      if (chatPresence(chatTime,profile.read().routine.sleep).asleep) return restingFeed(req,res)
      res.setHeader('Content-Type', 'application/json')
      return res.end(JSON.stringify({ items: [{ id: req.url.includes('platform=bili') ? 'BV1234567890' : '42', title: req.url.includes('snapshot=1') ? '新条目' : '原条目', description: '简介', url: 'https://example.com/' }] }))
    }
    const sleepArt=/^\/dsh-whale\/sleep-(moon|rice|tail)\.webp$/.exec(url)
    if (sleepArt) {
      res.setHeader('Content-Type','image/webp')
      return res.end(fs.readFileSync(new URL('../assets/sleep/'+sleepArt[1]+'.webp',import.meta.url)))
    }
    if (Object.hasOwn(files, url)) {
      res.setHeader('Content-Type', url.endsWith('.css') ? 'text/css' : 'application/javascript; charset=utf-8')
      return res.end(fs.readFileSync(new URL('../assets/' + files[url], import.meta.url)))
    }
    if (url === '/done') { result.resolve(await readBody(req)); return res.end() }
    if (url === '/') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8')
      res.setHeader('Content-Security-Policy', "default-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'")
      return res.end('<div id="root"><textarea></textarea></div><script src="/dsh-whale/widget.js"></script><script>(' +
        exercise.toString() + ')().then(()=> "OK", e=>e.stack || String(e)).then(body=>fetch("/done",{method:"POST",body}))</script>')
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
  assert.equal(identityChecks,2)
  assert.match(profile.read().persona.markdown,/最近常留意「星图」/)
})
