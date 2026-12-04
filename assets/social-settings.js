import { mountJournal, mountTasks } from './whale-activity.js'
import { mountPersonality } from '/dsh-whale/whale-personality.js'
import { el, loadWhaleTheme, whaleDialog, watchSnapshots } from '/dsh-whale/social-ui.js'

const settingsDialogs = new WeakMap()
const oldTabs = new Map([['后台与聊天','后台任务'],['观影手账','浏览手账']])
const tabName = name => oldTabs.get(name) || name
const settingsUrl = '/dsh-whale/social-settings.json'

export async function settingsRequest(url, body, signal) {
  const options = { signal, cache: 'no-store' }
  if (body) Object.assign(options, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const res = await fetch(url, options)
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const error = new Error(data.error || (res.status === 403 ? '请从有管理权限的 DSH 入口打开' : '请求失败（' + res.status + '）'))
    error.status = res.status
    throw error
  }
  return data
}

export function mountSettings(root, initialTab = '浏览手账', journalDay, journalVideo) {
  loadWhaleTheme()
  const lifetime = new AbortController()
  let current = tabName(initialTab)
  let state
  let taskView, journalView
  let interestLines
  let settingsChanged = false
  let personaView
  let signatureRevision = 0
  const verified = new Map()
  root.classList.add('whale-settings')
  const nav = el(root, 'nav')
  nav.setAttribute('aria-label', '小鲸鱼设置分类')
  const status = el(root, 'div')
  status.setAttribute('role', 'status')
  const page = el(root, 'div')
  function control(parent, label, run) {
    const btn = el(parent, 'button', label)
    btn.type = 'button'
    btn.onclick = async () => {
      btn.disabled = true
      status.textContent = ''
      try { await run() } catch (err) {
        if (!lifetime.signal.aborted) status.textContent = err.message
      } finally { btn.disabled = false }
    }
    return btn
  }
  function field(parent, label, value, max, type = 'text') {
    const wrapper = el(parent, 'label', label)
    const input = el(wrapper, type === 'textarea' ? 'textarea' : 'input')
    if (type !== 'textarea') input.type = type
    input.value = value
    input.maxLength = max
    return input
  }
  const call = (body) => settingsRequest(body ? settingsUrl : settingsUrl+'?view=settings', body, lifetime.signal)
  function showSignature(text) {
    if (!state) return
    state.signature = text
    personaView?.setSignature(text)
  }
  document.addEventListener('dsh-whale:signature', event => {
    signatureRevision++
    showSignature(event.detail)
  }, {signal:lifetime.signal})
  document.addEventListener('dsh-whale:chat-settings-saved', async () => {
    settingsChanged = true
    const update = taskView || personaView
    if (!update) return
    try {
      const { profile } = await call()
      if (update !== (taskView || personaView) || lifetime.signal.aborted || profile.revision < state.profile.revision) return
      if (update === personaView) return personaView.syncProfile(profile)
      state.profile = profile
      taskView.sync()
      await taskView.refresh()
    } catch (err) { if (!lifetime.signal.aborted) status.textContent = err.message }
  }, { signal: lifetime.signal })
  async function save(change) {
    const result = await call({ ...change, revision: state.profile.revision })
    state.profile = result.profile
    if (change.action==='chatSleep') document.dispatchEvent(new Event('dsh-whale:presence-changed'))
    if (change.action === 'persona' || change.action === 'personaDocument') {
      document.dispatchEvent(new CustomEvent('dsh-whale:speaker', {
        detail: { name: result.profile.persona.name, revision: result.profile.revision },
      }))
    }
    status.textContent = '已保存'
  }
  function section(name, parent = page) {
    const group = el(parent, 'section')
    el(group, 'h4', name)
    return group
  }
  function accounts() {
    const model = state.connections.model
    const ds = section(model.label + ' API')
    el(ds, 'span', model.configured ? '已配置 Key' : '请在 DSH 模型设置中配置 Key')
    const billing = el(ds, 'a', 'API 充值 ↗')
    billing.href = model.billingUrl
    billing.target = '_blank'
    billing.rel = 'noopener noreferrer'
    for (const [id, account] of Object.entries(state.connections.platforms)) {
      const group = section(account.label + '云端账号')
      el(group, 'span', verified.get(id) || (account.configured ? '已保存凭据，待验证' : '未绑定 · 可浏览公开内容'))
      el(group, 'small', '后台接话使用这里绑定的账号。打开原页手动发送时，使用浏览器当前登录的账号。')
      const input = field(group, account.credentialName + ' 值', '', 4096, 'password')
      input.autocomplete = 'off'
      async function connect(action) {
        if (action === 'bind' && !input.value.trim()) throw new Error('请先填写 ' + account.credentialName)
        const { identity } = await call({ action, platform: id, value: action === 'bind' ? input.value.trim() : undefined })
        input.value = ''
        account.configured = action !== 'unlink'
        if (identity) verified.set(id, ['登录有效', identity.nickname, identity.uid && ('UID ' + identity.uid)].filter(Boolean).join(' · '))
        else verified.delete(id)
        render()
      }
      control(group, account.configured ? '验证并更换' : '验证并绑定', () => connect('bind'))
      if (account.configured) {
        control(group, '验证登录', async () => {
          verified.delete(id)
          try { await connect('verify') } catch (err) { render(); throw err }
        })
        control(group, '解绑', () => connect('unlink'))
      }
      if (id==='bili') {
        el(group,'small','分享和自动接话使用同一账号的 bili_jct。')
        credentialField(group,'DSHW_BILI_CSRF')
      }
    }
    const qq = section('QQ 机器人')
    el(qq,'small','在 QQ 开放平台配置群消息回调。')
    if (state.qqStatus) el(qq,'small',state.qqStatus)
    credentialField(qq,'DSHW_QQ_APP_ID')
    credentialField(qq,'DSHW_QQ_APP_SECRET')
  }
  function personality() {
    personaView = mountPersonality(page, { el, section, field, control, call, save, state, status,
      openJournal: () => navigate('浏览手账'),
      preview: async () => {
        status.textContent = '正在生成示例…'
        const data = await settingsRequest('/dsh-whale/social.json?platform=bili', { action: 'preview' }, lifetime.signal)
        status.textContent = '纸飞机比赛 · 示例评论\n' + data.text
      },
    })
  }
  function browsing() {
    interestLines=new Map()
    for (const [id, info] of Object.entries(state.connections.platforms)) {
      const prefs = state.profile.platforms[id]
      const group = section(info.label)
      const interests = field(group, '手动优先关键词（逗号分隔）', prefs.interests, 160)
      const learned = state.learned?.[id] || []
      interestLines.set(id,el(group,'small',interestText(learned)))
      const wrap = el(group, 'label')
      const drafts = el(wrap, 'input')
      drafts.type = 'checkbox'
      drafts.checked = prefs.drafts
      wrap.append(' 允许生成和编辑' + info.scope + '草稿；关闭后也会暂停本平台的自动接话')
      control(group, '保存' + info.label + '偏好', () => save({ action: 'platform', platform: id, interests: interests.value, drafts: drafts.checked }))
    }
  }
  function interestText(words=[]) {
    return words.length?'近期学到的兴趣 · '+words.join('、'):'近期学到的兴趣会随阅读更新。'
  }
  function credentialField(group,name) {
    const item = state.connections.chat[name]
    const input = field(group,item.label+(item.configured?'（已保存）':''),'',256,'password')
    input.autocomplete = 'off'
    async function write(value) {
      await call({action:'chatCredential',field:name,value})
      input.value=''
      await reload()
    }
    control(group,'保存 '+item.label,()=>write(input.value.trim()))
    if (item.configured) control(group,'清除 '+item.label,()=>write(null))
  }
  async function qqPermissions() {
    const editor = section('QQ 群权限')
    el(editor, 'small', '全体群成员默认可对话。只有本群的鲸鱼主人可以逛贴吧、刷 B 站和查看本群浏览记录。')
    const data = await call({ action: 'qqAccessInfo' })
    if (!editor.isConnected || lifetime.signal.aborted) return
    const { roles, defaultRole } = data
    const appId = field(editor, '机器人 AppID', '', 32)
    const group = field(editor, '群 OpenID', '', 128)
    const member = field(editor, '成员 OpenID', '', 128)
    const role = el(el(editor, 'label', '成员权限 '), 'select')
    for (const [value, name] of Object.entries(roles)) el(role, 'option', name).value = value
    role.value = defaultRole
    control(editor, '保存成员权限', async () => {
      await call({ action: 'qqGrant', revision: data.revision, appId: appId.value.trim(), group: group.value.trim(), member: member.value.trim(), role: role.value })
      await reload()
    })
    function memberRole(row) {
      return data.grants.find(entry => entry.appId === row.appId && entry.group === row.group && entry.member === row.member)?.role || defaultRole
    }
    function selectMember(row) {
      appId.value = row.appId
      group.value = row.group
      member.value = row.member
      role.value = memberRole(row)
      role.focus()
    }
    const grants = section('已设置权限的成员')
    const recent = section('最近 24 小时 @ 过鲸鱼的成员')
    for (const [parent, rows] of [[grants, data.grants], [recent, data.registrations]]) {
      if (!rows.length) el(parent, 'small', '暂无记录')
      for (const row of rows) {
        const line = el(parent, 'div')
        el(line, 'span', [row.label, roles[row.role || memberRole(row)], row.at && new Date(row.at).toLocaleTimeString(), '机器人 ' + row.appId, '群 ' + row.group, '成员 ' + row.member].filter(Boolean).join(' · '))
        control(line, '选取成员', () => selectMember(row))
      }
    }
  }
  const shared = {el,section,control,field,call,save,status}
  function background() {
    taskView = mountTasks({...shared,state,
      callStatus:day=>settingsRequest(settingsUrl+'?view=tasks&day='+encodeURIComponent(day),undefined,lifetime.signal)})
    refreshView(taskView)
  }
  function journal() {
    journalView = mountJournal({...shared,initialDay:journalDay,initialVideo:journalVideo,rememberDay:day=>{journalDay=day}})
    journalVideo = undefined
    refreshView(journalView)
  }
  async function refreshView(view) {
    try { await view.refresh() }
    catch (err) {
      if (!lifetime.signal.aborted && (view===taskView || view===journalView)) status.textContent=err.message
    }
  }
  const tabs = { '浏览手账':journal, '后台任务':background, '人格与记忆':personality, '浏览与发言':browsing,
    '账号与连接':accounts, 'QQ 群权限':() => qqPermissions().catch(err=>{if (!lifetime.signal.aborted && current==='QQ 群权限') status.textContent=err.message}) }

  function navigate(tab,day,bvid) {
    const target = tabName(tab)
    if (!Object.hasOwn(tabs,target)) return
    if (target==='浏览手账' && day) {journalDay=day;journalVideo=bvid}
    if (!state) {current=target;return}
    if (current===target && !settingsChanged) {
      if (journalView && day) {
        journalVideo=undefined
        return journalView.selectDay(day,bvid).catch(err=>{if(current===target) status.textContent=err.message})
      }
      return
    }
    current=target
    if (settingsChanged) return reload()
    render()
  }
  function render() {
    taskView = journalView = personaView = interestLines = null
    nav.replaceChildren()
    page.replaceChildren()
    status.textContent=''
    for (const tab of Object.keys(tabs)) {
      const btn = control(nav,tab,()=>navigate(tab))
      btn.setAttribute('aria-pressed',String(tab===current))
    }
    tabs[current]()
  }
  const dialog=root.closest('dialog[data-whale-settings]')
  if (dialog) settingsDialogs.set(dialog,navigate)
  const chatButton = control(root,'和鲸鱼聊天',async()=>{
    const {openChat} = await import('/dsh-whale/chat.js')
    if (document.querySelector('dialog[data-whale-chat][open]')) dialog?.close()
    openChat()
  })
  chatButton.className = 'sw-open-chat'
  root.insertBefore(chatButton,status)
  async function reload() {
    const signatureAtStart = signatureRevision
    const next = await call()
    if (lifetime.signal.aborted) return
    if (state && next.profile.revision < state.profile.revision) next.profile = state.profile
    if (state && signatureAtStart !== signatureRevision) next.signature = state.signature
    state = next
    settingsChanged = false
    verified.clear()
    status.textContent = ''
    render()
  }
  status.textContent = '正在读取设置…'
  reload().catch(err => { if (!lifetime.signal.aborted) { status.textContent = err.message; control(nav, '重试', reload) } })
  watchSnapshots(async () => {
    if (interestLines && root.isConnected) {
      const active=interestLines
      try {
        const data=await settingsRequest(settingsUrl+'?view=interests',null,lifetime.signal)
        if (interestLines===active) for (const [id,line] of active) line.textContent=interestText(data.learned?.[id])
      } catch { /* Keep the current labels and the owner's draft. */ }
      return
    }
    if (personaView && root.isConnected) {
      const active = personaView
      const revision = signatureRevision
      try {
        const speaker = await settingsRequest(settingsUrl + '?view=speaker', null, lifetime.signal)
        if (active === personaView && revision === signatureRevision) showSignature(speaker.signature)
      } catch { /* Keep the last signature while the host is unavailable. */ }
      return
    }
    const view = taskView || journalView
    if (view && root.isConnected) await refreshView(view)
  }, lifetime.signal)
  return () => { if (dialog) settingsDialogs.delete(dialog); lifetime.abort(); root.replaceChildren() }
}

export function openSettings(initialTab,journalDay,journalVideo) {
  const existing = document.querySelector('dialog[data-whale-settings]')
  if (existing?.open) {
    if (initialTab) settingsDialogs.get(existing)?.(initialTab,journalDay,journalVideo)
    existing.focus()
    return
  }
  const { dialog, show } = whaleDialog('whaleSettings', '小鲸鱼设置')
  const scroll = el(dialog, 'div')
  scroll.className = 'sw-scroll'
  const dispose = mountSettings(scroll, initialTab,journalDay,journalVideo)
  dialog.addEventListener('close', () => { dispose(); dialog.remove() }, { once: true })
  show()
}
