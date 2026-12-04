import { el, loadWhaleTheme, whaleDialog, watchSnapshots } from '/dsh-whale/social-ui.js'

const settingsUrl = '/dsh-whale/social-settings.json'

export async function settingsRequest(url, body, signal) {
  const options = { signal, cache: 'no-store' }
  if (body) Object.assign(options, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const res = await fetch(url, options)
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || (res.status === 403 ? '请从有管理权限的 DSH 入口打开' : '请求失败（' + res.status + '）'))
  return data
}

export function mountSettings(root, initialTab = '账号与连接', journalDay) {
  loadWhaleTheme()
  const lifetime = new AbortController()
  let current = initialTab
  let state
  let recordsView
  let settingsChanged = false
  let updateSwitches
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
  const call = (body) => settingsRequest(settingsUrl, body, lifetime.signal)
  document.addEventListener('dsh-whale:chat-settings-saved', async () => {
    settingsChanged = true
    const update = updateSwitches
    if (!update) return
    try {
      const { profile } = await call()
      if (update !== updateSwitches || lifetime.signal.aborted || profile.revision < state.profile.revision) return
      state.profile = profile
      update()
    } catch (err) { if (!lifetime.signal.aborted) status.textContent = err.message }
  }, { signal: lifetime.signal })
  async function save(change) {
    const result = await call({ ...change, revision: state.profile.revision })
    state.profile = result.profile
    if (change.action === 'persona') {
      document.dispatchEvent(new CustomEvent('dsh-whale:speaker', {
        detail: { name: result.profile.persona.name, revision: result.profile.revision },
      }))
    }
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
      for (const entry of state.recent) {
        const row = el(list, 'li')
        const title = state.connections.platforms[entry.platform].label + ' · ' + entry.title
        if (!entry.url && !entry.summary && !entry.opinion) { row.textContent = title; continue }
        const details = el(row, 'details')
        el(details, 'summary', title)
        if (entry.summary || entry.description) el(details, 'p', entry.summary || entry.description)
        if (entry.opinion) el(details, 'p', '鲸鱼的看法 · ' + entry.opinion)
        if (entry.url) {
          const link = el(details, 'a', '查看原页 ↗')
          link.href = entry.url
          link.target = '_blank'
          link.rel = 'noopener noreferrer'
        }
      }
    }
  }
  function browsing() {
    for (const [id, info] of Object.entries(state.connections.platforms)) {
      const prefs = state.profile.platforms[id]
      const group = section(info.label)
      const interests = field(group, '优先浏览的关键词（逗号分隔）', prefs.interests, 160)
      const learned = state.learned?.[id] || []
      el(group, 'small', learned.length ? '从阅读中学到：' + learned.join('、') : '读过帖子或视频后，这里会显示鲸鱼逐渐形成的兴趣。')
      const wrap = el(group, 'label')
      const drafts = el(wrap, 'input')
      drafts.type = 'checkbox'
      drafts.checked = prefs.drafts
      wrap.append(' 允许生成和编辑' + info.scope + '草稿；关闭后也会暂停本平台的自动接话')
      control(group, '保存' + info.label + '偏好', () => save({ action: 'platform', platform: id, interests: interests.value, drafts: drafts.checked }))
    }
  }
  function background() {
    control(page, '和鲸鱼聊天', async () => {
      const { openChat } = await import('/dsh-whale/chat.js')
      if (document.querySelector('dialog[data-whale-chat][open]')) root.closest('dialog[data-whale-settings]')?.close()
      openChat()
    }).className = 'sw-open-chat'
    const group = section('后台任务')
    el(group,'small','每 30 分钟逛贴吧。B 站按「观影手账」里的作息醒来选片。自动回复通过绑定账号发送。')
    const labels = { roam:'自动逛贴吧和 B 站', tieba:'贴吧收到回复或 @ 时接话', bili:'B 站视频评论收到回复或 @ 时接话', qq:'QQ群友 @ 机器人时接话' }
    const switches = new Map()
    for (const channel of Object.keys(labels)) {
      const btn = control(group, '', async () => {
        await save({ action:'activity', channel, enabled:!state.profile.activity[channel] })
        updateSwitches?.()
      })
      switches.set(channel, btn)
    }
    updateSwitches = () => {
      for (const [channel, btn] of switches) btn.textContent = (state.profile.activity[channel] ? '关闭 · ' : '开启 · ') + labels[channel]
    }
    updateSwitches()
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
    const feedList = el(finds, 'div')
    const jobsList = el(section('任务与回复记录'), 'div')
    let displayed
    recordsView = snapshot => {
      const signature = JSON.stringify(snapshot)
      if (signature === displayed) return
      displayed = signature
      feedList.replaceChildren()
      jobsList.replaceChildren()
      for (const row of snapshot.finds) {
        const card = el(feedList,'div')
        const a = el(card,'a',row.title)
        a.href = row.url
        a.target = '_blank'
        a.rel = 'noopener noreferrer'
        el(card,'p',row.description)
      }
      if (!snapshot.finds.length) el(feedList,'small','后台浏览开启后，新发现会出现在这里。')
      for (const row of snapshot.jobs) el(jobsList,'p',labels[row.id] + ' · ' + new Date(row.at).toLocaleString() + ' · ' + row.status)
      for (const row of snapshot.replies) el(jobsList,'p',labels[row.channel] + ' · ' + new Date(row.at).toLocaleString() + ' · ' + row.state)
    }
    recordsView(state.activity)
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
  async function whaleJournal() {
    const editor=section('鲸鱼的作息')
    const routine=state.profile.routine
    const windows=field(editor,'活动时段（北京时间）',routine.windows,64)
    el(editor,'small','每段在开始与结束之间挑一个时刻醒来。可填写 1 至 3 段，用逗号分开。')
    function check(label,checked) {
      const line=el(editor,'label',label)
      const input=el(line,'input')
      input.type='checkbox'; input.checked=checked
      return input
    }
    const roam=control(editor,state.profile.activity.roam?'暂停后台浏览':'开启后台浏览',async()=>{
      await save({action:'activity',channel:'roam',enabled:!state.profile.activity.roam})
      roam.textContent=state.profile.activity.roam?'暂停后台浏览':'开启后台浏览'
    })
    const vision=check('读取视频画面快照',routine.vision)
    const sharing=check('值得推荐时主动分享',routine.share)
    const owner=field(editor,'主人 B 站 UID',routine.owner,19)
    const mode=el(el(editor,'label','B 站分享方式'),'select')
    el(mode,'option','私信主人').value='dm'
    el(mode,'option','在视频评论区 @ 主人').value='at'
    mode.value=routine.channel
    el(editor,'small','留空 UID 时只收入 DSH 挂件。B 站投递使用已绑定账号和 bili_jct，每天最多两条。')
    control(editor,'保存作息与分享',async()=>{
      await save({action:'routine',windows:windows.value,vision:vision.checked,share:sharing.checked,owner:owner.value.trim(),channel:mode.value})
      await loadDay()
    })
    const journal=section('观影手账')
    const date=field(journal,'查看日期',journalDay || new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date()),10,'date')
    const body=el(journal,'div')
    function link(root,title,url) {
      const a=el(root,'a',title); a.href=url; a.target='_blank'; a.rel='noopener noreferrer'
    }
    async function loadDay() {
      const day=date.value
      if (!day) return
      const data=await call({action:'lifeBook',day})
      if (!body.isConnected || day!==date.value) return
      body.replaceChildren()
      const fmt=t=>new Date(t).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit'})
      if (data.agenda.length) el(body,'p','计划醒来 · '+data.agenda.map(s=>fmt(s.wake)).join('、'))
      for (const slot of data.rounds) el(body,'small',fmt(slot.at)+' · '+slot.status)
      if (!data.entries.length) el(body,'p','这一天还没有观影记录。')
      for (const r of data.entries) {
        const detail=el(body,'details')
        el(detail,'summary',r.title)
        el(detail,'p',r.diary)
        el(detail,'strong','自留手记'); el(detail,'p',r.reflection)
        el(detail,'small',Object.entries(r.coverage).map(([k,n])=>k+' '+n).join(' · '))
        for (const m of r.marks) {
          const stamp=m.at==null?'':' '+Math.floor(m.at/60)+':'+String(m.at%60).padStart(2,'0')
          el(detail,'p',m.kind+stamp+' · '+m.note)
        }
        if (r.missing.length) el(detail,'small','未取得 · '+r.missing.join('、'))
        link(detail,'查看视频 ↗',r.url)
      }
      el(body,'h4','分享收件箱')
      if (!data.shares.length) el(body,'small','这一天没有主动分享。')
      for (const s of data.shares) {
        const row=el(body,'p')
        link(row,s.title,'https://www.bilibili.com/video/'+s.bvid+'/')
        el(row,'span',' · '+(s.channel==='at'?'评论区 @':'私信')+' · '+s.status)
        el(body,'p',s.reason)
        if (s.receipt) el(body,'small','平台回执 '+s.receipt)
      }
      el(body,'h4','长期观影心得')
      if (!data.memories.length) el(body,'small','在至少两条视频里反复遇到的主题，会在这里留下心得。')
      for (const m of data.memories) {
        const row=el(body,'div'); el(row,'strong',m.topic); el(row,'p',m.thought)
        el(row,'small','累计 '+m.count+' 条来源')
        for (const source of m.sources) link(el(row,'p'),source.title,'https://www.bilibili.com/video/'+source.bvid+'/')
        control(row,'忘记这条心得',async()=>{await call({action:'forgetVideoMemory',topic:m.topic});await loadDay()})
      }
    }
    date.onchange=()=>loadDay().catch(err=>{status.textContent=err.message})
    await loadDay()
  }
  const tabs = { '账号与连接': accounts, '人格与记忆': personality, '浏览与发言': browsing, '后台与聊天': background,
    '观影手账': () => whaleJournal().catch(err=>{if (!lifetime.signal.aborted && current==='观影手账') status.textContent=err.message}),
    'QQ 群权限': () => qqPermissions().catch(err => { if (!lifetime.signal.aborted && current === 'QQ 群权限') status.textContent = err.message }) }
  function render() {
    recordsView = null
    updateSwitches = null
    nav.replaceChildren()
    page.replaceChildren()
    for (const tab of Object.keys(tabs)) {
      const btn = control(nav, tab, () => {
        current = tab
        if (settingsChanged) return reload()
        render()
      })
      btn.setAttribute('aria-pressed', String(tab === current))
    }
    tabs[current]()
  }
  async function reload() {
    const next = await call()
    if (lifetime.signal.aborted) return
    if (state && next.profile.revision < state.profile.revision) next.profile = state.profile
    state = next
    settingsChanged = false
    verified.clear()
    status.textContent = ''
    render()
  }
  status.textContent = '正在读取设置…'
  reload().catch(err => { if (!lifetime.signal.aborted) { status.textContent = err.message; control(nav, '重试', reload) } })
  watchSnapshots(async () => {
    const view = recordsView
    if (!view || !root.isConnected) return
    try {
      const { activity } = await settingsRequest(settingsUrl + '?view=activity', null, lifetime.signal)
      if (!lifetime.signal.aborted && view === recordsView) {
        state.activity = activity
        view(activity)
      }
    } catch (err) { if (!lifetime.signal.aborted && view === recordsView) status.textContent = err.message }
  }, lifetime.signal)
  return () => { lifetime.abort(); root.replaceChildren() }
}

export function openSettings(initialTab,journalDay) {
  const existing = document.querySelector('dialog[data-whale-settings]')
  if (existing?.open) {
    const tab = [...existing.querySelectorAll('nav button')].find(btn => btn.textContent === initialTab)
    if (tab && tab.getAttribute('aria-pressed') !== 'true') tab.click()
    const date=journalDay && existing.querySelector('input[type=date]')
    if (date) {date.value=journalDay;date.dispatchEvent(new Event('change'))}
    existing.focus()
    return
  }
  const { dialog, show } = whaleDialog('whaleSettings', '小鲸鱼设置')
  const scroll = el(dialog, 'div')
  scroll.className = 'sw-scroll'
  const dispose = mountSettings(scroll, initialTab,journalDay)
  dialog.addEventListener('close', () => { dispose(); dialog.remove() }, { once: true })
  show()
}
