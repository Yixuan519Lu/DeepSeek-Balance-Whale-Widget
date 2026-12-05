import { mountJournal, mountTasks } from './whale-activity.js'
import { mountPersonality } from '/dsh-whale/whale-personality.js'
import { el, loadWhaleTheme, rememberInput, whaleDialog, watchSnapshots } from '/dsh-whale/social-ui.js'

const settingsDialogs = new WeakMap()
const pendingWrites = new Set()
const oldTabs = new Map([['后台与聊天','后台任务'],['观影手账','浏览手账']])
const tabName = name => oldTabs.get(name) || name
const settingsUrl = '/dsh-whale/social-settings.json'
const verificationTime=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
function verificationText(result) {
  if (!result) return '正在读取账号状态…'
  if (result.status==='invalid') return '平台未确认登录 · '+verificationTime.format(result.checkedAt)+'（北京时间）'
  const parts=[]
  if (result.status==='unavailable') parts.push('最近一次未能核实登录状态')
  if (result.identity) {
    parts.push('上次验证通过',result.identity.nickname,result.identity.uid && 'UID '+result.identity.uid,
      verificationTime.format(result.verifiedAt)+'（北京时间）')
  }
  return parts.filter(Boolean).join(' · ')
}

export async function settingsRequest(url, body, signal) {
  const options = { signal, cache: 'no-store' }
  if (body) Object.assign(options, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const res = await fetch(url, options)
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const error = new Error(data.error || (res.status === 403 ? '请从有管理权限的 DSH 入口打开' : '请求失败（' + res.status + '）'))
    error.status = res.status
    if (res.status===409 && typeof data.rest?.name==='string') error.rest=data.rest
    throw error
  }
  return data
}

export function mountSettings(root, initialTab = '插件设置', journalDay, journalVideo) {
  loadWhaleTheme()
  const lifetime = new AbortController()
  let current = tabName(initialTab)
  let state
  let taskView, journalView
  let interestLines
  let settingsChanged = false
  let personaView
  let signatureRevision = 0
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
  const call = body => settingsRequest(body ? settingsUrl : settingsUrl+'?view=settings', body, lifetime.signal)
  // Closing the dialog cancels its reads. A save the owner already submitted finishes.
  async function write(body) {
    const operation = settingsRequest(settingsUrl, body)
    pendingWrites.add(operation)
    try { return await operation } finally { pendingWrites.delete(operation) }
  }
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
    const result = await write({ ...change, revision: state.profile.revision })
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
  function accounts(only) {
    const model = state.connections.model
    if (!only || only==='model') {
      const ds = section(model.label + ' API')
      el(ds, 'span', model.configured ? '已配置 Key' : '请在 DSH 模型设置中配置 Key')
      const billing = el(ds, 'a', 'API 充值 ↗')
      billing.href = model.billingUrl
      billing.target = '_blank'
      billing.rel = 'noopener noreferrer'
    }
    for (const [id, account] of Object.entries(state.connections.platforms)) {
      if (only && only!==id) continue
      const group = section(account.label + '云端账号')
      const line=el(group,'span')
      let generation=0
      async function loadStatus() {
        const ticket=++generation
        try {
          const result=await call({action:'accountStatus',platform:id})
          if (!group.isConnected || ticket!==generation) return
          account.verification=result.verification
          account.configured=result.configured
          showAccount()
        } catch(err) { if (group.isConnected && ticket===generation) line.textContent=err.message }
      }
      el(group, 'small', '后台接话使用这里绑定的账号。打开原页手动发送时，使用浏览器当前登录的账号。')
      const input = field(group, account.credentialName + ' 值', '', 4096, 'password')
      input.autocomplete = 'off'
      async function connect(action) {
        if (action === 'bind' && !input.value.trim()) throw new Error('请先填写 ' + account.credentialName)
        ++generation
        for (const btn of buttons) btn.disabled=true
        try {
          const result=await write({action,platform:id,value:action==='bind'?input.value.trim():undefined})
          if (!group.isConnected) return
          account.verification=result.verification
          account.configured=result.configured
          if (action!=='verify') input.value=''
          showAccount()
        } catch(err) { if (group.isConnected && account.configured) await loadStatus(); throw err }
        finally { for (const btn of buttons) btn.disabled=false }
      }
      const buttons=['bind','verify','unlink'].map((action,i)=>control(group,['验证并绑定','验证登录','解绑'][i],()=>connect(action)))
      function showAccount() {
        line.textContent=account.configured?verificationText(account.verification):'未绑定 · 可浏览公开内容'
        buttons[0].textContent=account.configured?'验证并更换':'验证并绑定'
        buttons[1].hidden=buttons[2].hidden=!account.configured
      }
      showAccount()
      if (account.configured) loadStatus()
      if (id==='bili') {
        el(group,'small','分享和自动接话使用同一账号的 bili_jct。')
        credentialField(group,'DSHW_BILI_CSRF')
      }
    }
    if (only && only!=='qq') return
    const qq = section('QQ 机器人')
    el(qq,'small','在 QQ 开放平台配置群消息回调。')
    if (state.qqStatus) el(qq,'small',state.qqStatus)
    credentialField(qq,'DSHW_QQ_APP_ID')
    credentialField(qq,'DSHW_QQ_APP_SECRET')
  }
  function personality() {
    personaView = mountPersonality(page, { el, section, field, control, call, write, save, state, status,
      openJournal: () => navigate('浏览手账'),
      preview: async () => {
        status.textContent = '正在生成示例…'
        const data = await settingsRequest('/dsh-whale/social.json?platform=bili', { action: 'preview' }, lifetime.signal)
        status.textContent = '纸飞机比赛 · 示例评论\n' + data.text
      },
    })
  }
  function browsing(only) {
    interestLines=new Map()
    for (const [id, info] of Object.entries(state.connections.platforms)) {
      if (only && only!==id) continue
      const prefs = state.profile.platforms[id]
      const group = section(info.label)
      const interests = field(group, '手动优先关键词（逗号分隔）', prefs.interests, 160)
      const learned = state.learned?.[id] || []
      const details=el(group,'details')
      details.className='sw-interest-detail'
      const line=el(details,'summary',interestText(learned))
      const evidence=el(details,'div')
      let snapshot,ticket=0
      async function refreshEvidence(change) {
        const seq=++ticket
        const data=change?await write({action:'interestVisibility',platform:id,...change}):await call({action:'interestDetails',platform:id})
        if (seq!==ticket || !details.isConnected) return
        line.textContent=interestText(data.topics.map(t=>t.topic))
        const next=JSON.stringify(data)
        if (snapshot===next) return
        snapshot=next
        evidence.replaceChildren()
        if (!data.topics.length) el(evidence,'small','有两条不同作品支持、且至少一次由鲸鱼自己选读，兴趣才会出现在这里。')
        for (const t of data.topics) {
          const row=el(evidence,'article')
          el(row,'strong',t.topic)
          el(row,'p',t.reason)
          el(row,'small',t.count+' 条阅读依据 · 最近自己挑选于 '+verificationTime.format(t.lastAutoAt)+'（北京时间）')
          for (const s of t.sources) {
            const p=el(row,'p'),url=id==='bili' && /^BV[a-zA-Z0-9]{10}$/.test(s.id)?'https://www.bilibili.com/video/'+s.id+'/':
              id==='tieba' && /^\d+$/.test(s.id)?'https://tieba.baidu.com/p/'+s.id:''
            const label=(s.auto?'自己挑的 · ':'读过 · ')+s.title
            if (!url) p.textContent=label
            else { const a=el(p,'a',label);a.href=url;a.target='_blank';a.rel='noopener noreferrer' }
          }
          control(row,'加入手动优先词',()=>{
            const words=new Set(interests.value.split(/[,，、\n]/u).map(k=>k.trim()).filter(Boolean))
            words.add(t.topic)
            const value=[...words].join('，')
            if (value.length>interests.maxLength) throw Error('优先词过长，请先精简。')
            interests.value=value
            interests.dispatchEvent(new Event('input'))
            status.textContent='已加入输入框，保存本平台偏好后生效。'
          })
          control(row,'忽略这项兴趣',()=>refreshEvidence({topic:t.topic,hidden:true}))
        }
        for (const topic of data.hidden) control(evidence,'恢复「'+topic+'」',()=>refreshEvidence({topic,hidden:false}))
      }
      details.ontoggle=()=>{if (details.open) refreshEvidence().catch(err=>{if(details.isConnected) status.textContent=err.message})}
      interestLines.set(id,async words=>{
        line.textContent=interestText(words)
        if (details.open) await refreshEvidence()
      })
      const wrap = el(group, 'label')
      const drafts = el(wrap, 'input')
      drafts.type = 'checkbox'
      drafts.checked = prefs.drafts
      wrap.append(' 允许生成和编辑' + info.scope + '草稿；关闭后也会暂停本平台的自动接话')
      const keywords=rememberInput(id+'/interests',interests)
      const allowDrafts=rememberInput(id+'/drafts',drafts)
      control(group, '保存' + info.label + '偏好', async () => {
        const submitted=interests.value
        await save({action:'platform',platform:id,interests:submitted,drafts:drafts.checked})
        const saved=state.profile.platforms[id]
        if (interests.value===submitted) interests.value=saved.interests
        keywords.saved(saved.interests)
        allowDrafts.saved(saved.drafts)
      })
    }
  }
  function interestText(words=[]) {
    return words.length?'最近喜欢 · '+words.join('、'):'最近喜欢 · 正在积累阅读依据'
  }
  function credentialField(group,name) {
    const item = state.connections.chat[name]
    const isAppId=name==='DSHW_QQ_APP_ID'
    const input = field(group,item.label,'',isAppId?32:256,isAppId?'text':'password')
    input.autocomplete = 'off'
    const badge=el(input.parentElement,'small')
    let appDraft
    async function commit(value) {
      saveButton.disabled=clearButton.disabled=true
      try {
        const result=await write({action:'chatCredential',field:name,value})
        item.configured=result.configured
        if (value===null || input.value.trim()===value) input.value=isAppId && value!==null?value:''
        if (isAppId) appDraft?.saved(value || '')
        sync()
        status.textContent=item.configured?'已保存 '+item.label:'已清除 '+item.label
      } finally { saveButton.disabled=clearButton.disabled=false }
    }
    const saveButton=control(group,'保存 '+item.label,()=>commit(input.value.trim()))
    const clearButton=control(group,'清除 '+item.label,()=>commit(null))
    function sync() {
      badge.textContent=item.configured?'已保存':'未配置'
      clearButton.hidden=!item.configured
    }
    sync()
    if (isAppId) {
      if (!item.configured) appDraft=rememberInput('qq/appIdSetting',input)
      else {
        // Only the administrator can read the identifier. The public snapshot
        // and all secret fields expose presence flags alone.
        input.readOnly=true
        saveButton.disabled=clearButton.disabled=true
        call({action:'qqAppId'}).then(({appId})=>{
          if (!input.isConnected) return
          input.value=appId
          appDraft=rememberInput('qq/appIdSetting',input)
        }).catch(err=>{if (input.isConnected) status.textContent=err.message})
          .finally(()=>{input.readOnly=saveButton.disabled=clearButton.disabled=false})
      }
    }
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
    const selection=()=>({appId:appId.value,group:group.value,member:member.value})
    const scopeFields=[appId,group,member]
    for (const [i,node] of scopeFields.entries()) rememberInput('qq/'+['app','group','member'][i],node,{selection:true})
    role.value=memberRole(selection())
    const permission=rememberInput('qq/permission',role,{
      base:'',
      read:()=>{
        const scope=selection()
        const granted=memberRole(scope)
        return role.value===granted?'':JSON.stringify({...scope,granted,role:role.value,revision:data.revision})
      },
      apply:value=>{
        const prior=JSON.parse(value)
        const scope=selection()
        if (prior?.revision===data.revision && Object.keys(scope).every(k=>prior[k]===scope[k]) && prior.granted===memberRole(scope) && Object.hasOwn(roles,prior.role)) role.value=prior.role
      },
    })
    for (const node of scopeFields) node.addEventListener('input',()=>{role.value=memberRole(selection());permission.capture()})
    control(editor, '保存成员权限', async () => {
      const submitted={...selection(),role:role.value}
      await write({action:'qqGrant',revision:data.revision,appId:submitted.appId.trim(),group:submitted.group.trim(),member:submitted.member.trim(),role:submitted.role})
      if (JSON.stringify({...selection(),role:role.value})===JSON.stringify(submitted)) permission.clear()
      if (editor.isConnected) await reload()
    })
    function memberRole(row) {
      return data.grants.find(entry => entry.appId === row.appId && entry.group === row.group && entry.member === row.member)?.role || defaultRole
    }
    function selectMember(row) {
      appId.value = row.appId
      group.value = row.group
      member.value = row.member
      role.value = memberRole(row)
      for (const node of scopeFields) node.dispatchEvent(new Event('change'))
      permission.capture()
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
  function background(only) {
    taskView = mountTasks({...shared,state,only,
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
  function widgetPage(id) {
    const bridge=new CustomEvent('dsh-whale:widget-page',{detail:id,cancelable:true})
    if (document.dispatchEvent(bridge)) throw Error('请在挂件菜单打开这个页面。')
    dialog?.close()
  }
  function hub() {
    const mine=section('我的鲸鱼')
    control(mine,'鲸鱼人设与记忆',()=>navigate('人格与记忆'))
    control(mine,'睡眠作息',()=>navigate('全局作息'))
    control(mine,'挂件外观与音效',()=>widgetPage('widget'))
    control(mine,'模型与充值',()=>navigate('模型与充值'))
    for (const [key,label] of Object.entries({game:'游玩吧',chat:'聊天',utility:'实用工具'})) {
      const grid=el(section(label),'div')
      grid.className='sw-plugin-grid'
      for (const plugin of state.plugins.filter(p=>p.category===key)) {
        const card=control(grid,plugin.name,()=>navigate('plugin:'+plugin.id))
        card.setAttribute('aria-label',plugin.name)
        el(card,'small',plugin.enabled?'已启用':'已关闭')
      }
    }
    const history=section('手账与动态')
    control(history,'浏览手账',()=>navigate('浏览手账'))
    control(history,'行动与运行记录',()=>navigate('行动与运行记录'))
    control(history,'暂停全部自动回复',()=>save({action:'pauseReplies'}))
  }
  function activityOverview() {
    const panel=section('行动与运行记录')
    const rules=el(panel,'div'),log=el(section('最近运行'),'div')
    const names={bili:'B 站接话',tieba:'贴吧接话',qq:'QQ 群聊',roam:'逛贴吧'}
    let revision=0
    taskView={sync(){},async refresh(){
      const ticket=++revision
      const data=await settingsRequest(settingsUrl+'?view=tasks',undefined,lifetime.signal)
      if (!panel.isConnected || ticket!==revision) return
      rules.replaceChildren()
      const labels=new Map()
      for (const action of data.actions) {
        labels.set(action.id,action.group+' · '+action.label)
        el(rules,'p',labels.get(action.id)+' · '+(action.blocked || '可以行动'))
      }
      log.replaceChildren()
      const rows=data.jobs.map(j=>({at:j.at,label:labels.get(j.id) || names[j.id] || j.id,status:j.status}))
      for (const r of data.replies) rows.push({at:r.at,label:names[r.channel] || r.channel,status:r.state})
      for (const r of rows.sort((a,b)=>b.at-a.at)) el(log,'p',verificationTime.format(r.at)+' · '+r.label+' · '+r.status)
      if (!rows.length) el(log,'small','暂无运行记录。')
    }}
    refreshView(taskView)
  }
  function pluginPage(plugin) {
    const info=section(plugin.name)
    el(info,'p',plugin.description)
    const toggle=control(info,plugin.enabled?'关闭插件':'启用插件',async()=>{
      await save({action:'plugin',id:plugin.id,enabled:!plugin.enabled})
      plugin.enabled=state.profile.plugins[plugin.id].enabled
      document.dispatchEvent(new CustomEvent('dsh-whale:plugins',{detail:state.plugins}))
      render()
    })
    toggle.setAttribute('aria-pressed',String(plugin.enabled))
    if (!plugin.enabled) {el(info,'small','已关闭。已有设置和历史可在重新启用后继续使用。');return}
    for (const field of plugin.fields) {
      const label=el(info,'label',field.label)
      const choice=el(label,field.type==='boolean'?'input':'select')
      const value=state.profile.plugins[plugin.id]?.options?.[field.key] ?? field.default
      if (field.type==='boolean') {choice.type='checkbox';choice.checked=value}
      else {
        for (const item of field.choices) el(choice,'option',item).value=item
        choice.value=value
      }
      choice.onchange=async()=>{
        choice.disabled=true
        try {await save({action:'pluginOption',id:plugin.id,key:field.key,value:field.type==='boolean'?choice.checked:choice.value})}
        catch (err) {render();status.textContent=err.message}
        finally {choice.disabled=false}
      }
    }
    const parts={
      account:()=>accounts(plugin.id), browsing:()=>browsing(plugin.id), tasks:()=>background(plugin.id),
      permissions:()=>qqPermissions().catch(err=>{if(info.isConnected) status.textContent=err.message}),
      private:()=>control(info,'打开私聊',()=>chatButton.click()),
      ledger:()=>control(info,'打开用量与预算',()=>widgetPage('ledger'))
    }
    for (const panel of plugin.panels) parts[panel]()
    if (plugin.command) control(info,plugin.category==='game'?'开始游玩':'打开',()=>openPlugin(plugin))
  }
  const tabs = { '插件设置':hub,'行动与运行记录':activityOverview,'全局作息':()=>background('daily'),'模型与充值':()=>accounts('model'),'浏览手账':journal, '后台任务':background, '人格与记忆':personality, '浏览与发言':browsing,
    '账号与连接':accounts, 'QQ 群权限':() => qqPermissions().catch(err=>{if (!lifetime.signal.aborted && current==='QQ 群权限') status.textContent=err.message}) }

  function navigate(tab,day,bvid) {
    const target = tabName(tab)
    if (!Object.hasOwn(tabs,target) && !state?.plugins?.some(p=>target==='plugin:'+p.id) && !(target?.startsWith('plugin:') && !state)) return
    if (target==='浏览手账' && day) {journalDay=day;journalVideo=bvid}
    if (!state) {current=target;return}
    if (current===target && !settingsChanged && !pendingWrites.size) {
      if (journalView && day) {
        journalVideo=undefined
        return journalView.selectDay(day,bvid).catch(err=>{if(current===target) status.textContent=err.message})
      }
      return
    }
    current=target
    if (settingsChanged || pendingWrites.size) return reload()
    render()
  }
  function render() {
    taskView = journalView = personaView = interestLines = null
    nav.replaceChildren()
    page.replaceChildren()
    status.textContent=''
    const plugin=state.plugins.find(p=>current==='plugin:'+p.id)
    const legacy=['浏览手账','后台任务','人格与记忆','浏览与发言','账号与连接','QQ 群权限']
    const navTabs=legacy.includes(current)?['插件设置',...legacy]:current==='插件设置'?[]:['插件设置']
    for (const tab of navTabs) {
      const btn = control(nav,tab,()=>navigate(tab))
      btn.setAttribute('aria-pressed',String(tab===current))
    }
    chatButton.hidden=!state.plugins.some(p=>p.id==='private' && p.enabled)
    if (plugin) pluginPage(plugin)
    else (tabs[current] || hub)()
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
    if (pendingWrites.size) await Promise.allSettled([...pendingWrites])
    if (lifetime.signal.aborted) return
    const signatureAtStart = signatureRevision
    const next = await call()
    if (lifetime.signal.aborted) return
    if (state && next.profile.revision < state.profile.revision) next.profile = state.profile
    if (state && signatureAtStart !== signatureRevision) next.signature = state.signature
    state = next
    settingsChanged = false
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
        if (interestLines===active) for (const [id,update] of active) await update(data.learned?.[id])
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

export function openPlugin(plugin) {
  const existing=document.querySelector('dialog[data-whale-command][open]')
  if (existing) {existing.focus();return}
  const {dialog,show}=whaleDialog('whaleCommand',plugin.name)
  const lifetime=new AbortController()
  if (plugin.presentation==='scorecard') {
    openScorecard(dialog,plugin,lifetime.signal)
    dialog.addEventListener('close',()=>{lifetime.abort();dialog.remove()},{once:true})
    show()
    return
  }
  const form=el(dialog,'form')
  form.className='whale-settings sw-scroll'
  const label=el(form,'label',plugin.description)
  const input=el(label,plugin.choices?'select':'input')
  if (plugin.choices) {
    for (const choice of plugin.choices) el(input,'option',choice).value=choice
  } else input.maxLength=300
  const submit=el(form,'button',plugin.category==='game'?'开始游玩':'开始')
  submit.type='submit'
  const reply=el(form,'p')
  reply.setAttribute('role','status')
  form.onsubmit=async event=>{
    event.preventDefault()
    if (submit.disabled) return
    submit.disabled=true
    reply.textContent='…'
    try {reply.textContent=(await settingsRequest(settingsUrl,{action:'playPlugin',command:plugin.command,input:input.value},lifetime.signal)).text}
    catch (err) {if (!lifetime.signal.aborted) reply.textContent=err.message}
    finally {submit.disabled=false}
  }
  dialog.addEventListener('close',()=>{lifetime.abort();dialog.remove()},{once:true})
  show()
}

function openScorecard(dialog,plugin,signal) {
  const panel=el(dialog,'div')
  panel.className='sw-scroll whale-settings sw-puzzle'
  const progress=el(panel,'small')
  const form=el(panel,'form')
  const label=el(form,'label',plugin.controls.label)
  const input=el(label,'input')
  input.placeholder=plugin.controls.placeholder
  input.maxLength=100
  const submit=el(form,'button',plugin.controls.submit)
  submit.type='submit'
  const next=el(form,'button','下一题')
  next.type='button';next.hidden=true
  const message=el(panel,'p')
  message.setAttribute('role','status')
  const suggestions=el(panel,'div')
  const history=el(panel,'div')
  const guide=el(panel,'details')
  el(guide,'summary','怎样读线索')
  const rules=el(guide,'p')
  let busy=false
  async function play(value) {
    if (busy) return
    busy=true;submit.disabled=next.disabled=true
    try {
      const {board}=await settingsRequest(settingsUrl,{action:'playPlugin',command:plugin.command,input:value},signal)
      if (signal.aborted) return
      message.textContent=board.caption
      progress.textContent=[board.range,board.progress].filter(Boolean).join(' · ')
      rules.textContent=board.rules
      next.hidden=!board.next
      label.hidden=submit.hidden=Boolean(board.next)
      suggestions.replaceChildren()
      for (const name of board.suggestions) {
        const choice=el(suggestions,'button',name)
        choice.type='button';choice.onclick=()=>{input.value=name;input.focus()}
      }
      history.replaceChildren()
      for (const [i,row] of board.history.entries()) {
        const guess=document.createElement('details')
        guess.className='sw-comparison';guess.open=row.name===board.focus
        el(guess,'summary','第 '+(i+1)+' 猜 · '+row.name)
        const grid=el(guess,'dl')
        for (const clue of row.clues) {
          const cell=el(grid,'div')
          cell.dataset.match=clue.state
          el(cell,'dt',clue.label)
          const value=el(cell,'dd',clue.value)
          el(value,'small',clue.state+(clue.detail?' · '+clue.detail:'')+(clue.direction==='↑'?' · 谜底更高 ↑':clue.direction==='↓'?' · 谜底更低 ↓':''))
        }
        history.prepend(guess)
      }
      if (!board.suggestions.length && input.value.trim()===value) input.select()
    } catch(err) {if (!signal.aborted) message.textContent=err.message}
    finally {busy=false;submit.disabled=next.disabled=false}
  }
  form.onsubmit=event=>{event.preventDefault();play(input.value.trim())}
  next.onclick=()=>{input.value='';play('下一题')}
  play('')
}
