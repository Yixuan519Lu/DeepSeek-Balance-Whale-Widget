const settingsUrl = '/dsh-whale/social-settings.json'

export async function settingsRequest(url, body, signal) {
  const options = { signal, cache: 'no-store' }
  if (body) Object.assign(options, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const res = await fetch(url, options)
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || (res.status === 403 ? '请从有管理权限的 DSH 入口打开' : '请求失败（' + res.status + '）'))
  return data
}

function el(parent, tag, text) {
  const node = document.createElement(tag)
  if (text) node.textContent = text
  parent.appendChild(node)
  return node
}

export function mountSettings(root, initialTab = '账号与连接') {
  const lifetime = new AbortController()
  let current = initialTab
  let state
  const verified = new Map()
  root.classList.add('whale-settings')
  const style = el(root, 'style')
  style.textContent = [
    '.whale-settings{color:inherit;font:inherit;max-width:640px}',
    '.whale-settings nav,.whale-settings section{display:flex;flex-wrap:wrap;align-items:center;gap:8px}',
    '.whale-settings nav{border-bottom:1px solid #8885;padding-bottom:8px}',
    '.whale-settings button,.whale-settings a{font:inherit;cursor:pointer;padding:5px 10px}',
    '.whale-settings button[aria-pressed=true]{font-weight:700;text-decoration:underline;text-underline-offset:4px}',
    '.whale-settings section{border-bottom:1px solid #8884;padding:12px 0}',
    '.whale-settings h4,.whale-settings label,.whale-settings small,.whale-settings output{width:100%;margin:2px 0}',
    '.whale-settings input:not([type=checkbox]),.whale-settings textarea{display:block;width:100%;box-sizing:border-box;padding:6px;font:inherit}',
    '.whale-settings [role=status]{min-height:1.5em;margin:8px 0;white-space:pre-wrap}',
  ].join('\n')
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
  const call = (body) => settingsRequest(settingsUrl, body, lifetime.signal)
  async function save(change) {
    const result = await call({ ...change, revision: state.profile.revision })
    state.profile = result.profile
    status.textContent = '已保存'
  }
  function section(name) {
    const group = el(page, 'section')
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
      el(group, 'span', verified.get(id) || (account.configured ? '已保存凭据，待验证' : '未绑定 · 公开榜单可用'))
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
    }
  }
  function personality() {
    const group = section('公开人设')
    const name = field(group, '名字', state.profile.persona.name, 32)
    const voice = field(group, '公开回复的语气和表达习惯', state.profile.persona.voice, 500, 'textarea')
    control(group, '保存人设', () => save({ action: 'persona', name: name.value, voice: voice.value }))
    control(group, '试一句已保存的人设', async () => {
      status.textContent = '正在生成示例…'
      const data = await settingsRequest('/dsh-whale/social.json?platform=bili', { action: 'preview' }, lifetime.signal)
      status.textContent = '纸飞机比赛 · 示例评论\n' + data.text
    })
    const memories = section('已确认的风格记忆')
    if (!state.profile.memories.length) el(memories, 'small', '修改生成的草稿后，点「记住这次改法」可以添加一条。')
    for (const m of [...state.profile.memories].reverse()) {
      const row = el(memories, 'div')
      el(row, 'strong', (state.connections.platforms[m.platform]?.label || m.platform) + ' · ' + m.rule)
      el(row, 'div', m.date.slice(0, 10) + ' · 来自「' + m.source + '」')
      control(row, '忘记', async () => { await save({ action: 'forget', id: m.id }); row.remove() })
    }
    if (state.recent.length) {
      const diary = section('最近读过的简介')
      const list = el(diary, 'ol')
      for (const entry of state.recent) el(list, 'li', state.connections.platforms[entry.platform].label + ' · ' + entry.title)
    }
  }
  function browsing() {
    for (const [id, info] of Object.entries(state.connections.platforms)) {
      const prefs = state.profile.platforms[id]
      const group = section(info.label)
      const interests = field(group, '优先浏览的关键词（逗号分隔）', prefs.interests, 160)
      const wrap = el(group, 'label')
      const drafts = el(wrap, 'input')
      drafts.type = 'checkbox'
      drafts.checked = prefs.drafts
      wrap.append(' 允许生成和编辑' + info.scope + '草稿；关闭后也会暂停本平台的自动接话')
      control(group, '保存' + info.label + '偏好', () => save({ action: 'platform', platform: id, interests: interests.value, drafts: drafts.checked }))
    }
  }
  function background() {
    const group = section('后台任务')
    el(group,'small','浏览每 30 分钟检查两个公开榜单。自动回复会把对方的消息交给 DeepSeek，并以绑定账号公开发送。')
    const labels = { roam:'自动逛贴吧和 B 站', tieba:'贴吧收到回复或 @ 时接话', bili:'B 站视频评论收到回复或 @ 时接话', qq:'QQ群友 @ 机器人时接话' }
    for (const [channel,label] of Object.entries(labels)) {
      const enabled = Boolean(state.profile.activity[channel])
      control(group, (enabled ? '关闭 · ' : '开启 · ') + label, async () => {
        await save({ action:'activity', channel, enabled:!enabled })
        render()
      })
    }
    control(group, '暂停全部自动回复', async () => {
      await save({ action: 'pauseReplies' })
      render()
    })
    const credentials = section('自动回复连接')
    el(credentials,'small','B 站使用已绑定账号的 SESSDATA 和同账号的 bili_jct。QQ群需在 QQ 开放平台配置消息回调。')
    el(credentials,'small',state.qqStatus)
    for (const [name,item] of Object.entries(state.connections.chat)) {
      const input = field(credentials,item.label + (item.configured ? '（已保存）' : ''),'',256,'password')
      input.autocomplete = 'off'
      control(credentials,'保存 ' + item.label, async () => {
        await call({ action:'chatCredential', field:name, value:input.value.trim() })
        await reload()
      })
      if (item.configured) control(credentials,'清除 ' + item.label, async () => {
        await call({ action:'chatCredential', field:name, value:null })
        await reload()
      })
    }
    const finds = section('鲸鱼最近逛到的内容')
    for (const row of state.activity.finds) {
      const card = el(finds,'div')
      const a = el(card,'a',row.title)
      a.href = row.url
      a.target = '_blank'
      a.rel = 'noopener noreferrer'
      el(card,'p',row.description)
    }
    if (!state.activity.finds.length) el(finds,'small','开启后，重新载入可查看新发现。')
    const activity = section('任务与回复记录')
    for (const row of state.activity.jobs) el(activity,'small',labels[row.id] + ' · ' + new Date(row.at).toLocaleString() + ' · ' + row.status)
    for (const row of state.activity.replies) el(activity,'small',labels[row.channel] + ' · ' + new Date(row.at).toLocaleString() + ' · ' + row.state)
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
  const tabs = { '账号与连接': accounts, '人格与记忆': personality, '浏览与发言': browsing, '后台与聊天': background,
    'QQ 群权限': () => qqPermissions().catch(err => { if (!lifetime.signal.aborted && current === 'QQ 群权限') status.textContent = err.message }) }
  function render() {
    nav.replaceChildren()
    page.replaceChildren()
    for (const tab of Object.keys(tabs)) {
      const btn = control(nav, tab, () => { current = tab; render() })
      btn.setAttribute('aria-pressed', String(tab === current))
    }
    control(nav, '重新载入', reload)
    tabs[current]()
  }
  async function reload() {
    state = await call()
    if (lifetime.signal.aborted) return
    verified.clear()
    status.textContent = ''
    render()
  }
  status.textContent = '正在读取设置…'
  reload().catch(err => { if (!lifetime.signal.aborted) { status.textContent = err.message; control(nav, '重试', reload) } })
  return () => { lifetime.abort(); root.replaceChildren() }
}

export function openSettings(initialTab) {
  const existing = document.querySelector('dialog[data-whale-settings]')
  if (existing) { existing.focus(); return }
  const dialog = el(document.body, 'dialog')
  dialog.dataset.whaleSettings = ''
  dialog.setAttribute('aria-label', '小鲸鱼设置')
  dialog.style.cssText = 'width:min(620px,94vw);max-height:80vh;box-sizing:border-box;padding:18px;border-radius:12px;color:CanvasText;background:Canvas;border:1px solid #8888'
  const close = el(dialog, 'button', '关闭')
  close.type = 'button'
  close.style.float = 'right'
  close.onclick = () => dialog.close()
  el(dialog, 'h3', '小鲸鱼设置')
  const dispose = mountSettings(el(dialog, 'div'), initialTab)
  dialog.addEventListener('close', () => { dispose(); dialog.remove() }, { once: true })
  dialog.showModal()
}
