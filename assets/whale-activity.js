import { rememberInput } from './social-ui.js'

const zone = 'Asia/Shanghai'
const today = () => new Intl.DateTimeFormat('sv-SE',{timeZone:zone}).format(new Date())
const clock = new Intl.DateTimeFormat('zh-CN',{timeZone:zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
const dated = new Intl.DateTimeFormat('zh-CN',{timeZone:zone,month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
const channels = {tieba:'贴吧',bili:'B 站',qq:'QQ 群'}

export function mountTasks({el,section,control,field,callStatus,save,state,status,only}) {
  const home=section(only==='daily'?'全局作息':'后台任务')
  const stateLine=el(home,'small')
  const globalButtons=el(home,'div')
  const picker=el(home,'div')
  picker.className='sw-task-picker'
  picker.setAttribute('role','group');picker.setAttribute('aria-label','选择任务平台')
  const panes=new Map(), tabs=new Map(), events=new Map(), blocked=new Map()
  const catalog=el(home,'details')
  catalog.className='sw-action-list'
  el(catalog,'summary','鲸鱼的行动清单')
  const rules=el(catalog,'div')
  for (const [id,label] of [['bili','B 站'],['tieba','贴吧'],['qq','QQ 群'],['daily','作息']]) {
    const pane=section(label==='作息'?'睡眠与起床':label+'任务',!only || only===id?home:document.createDocumentFragment())
    pane.className='sw-task-pane'
    pane.dataset.channel=id
    panes.set(id,pane)
    tabs.set(id,control(picker,label,()=>select(id)))
  }
  function select(id) {
    for (const [key,pane] of panes) {
      pane.hidden=key!==id
      tabs.get(key).setAttribute('aria-pressed',String(key===id))
    }
  }
  select(only || 'bili')
  picker.hidden=Boolean(only)
  globalButtons.hidden=Boolean(only)
  catalog.hidden=Boolean(only && only!=='daily')
  const presence=panes.get('daily')
  let savedSleep = state.profile.routine.sleep
  const [start, end] = savedSleep.split('-')
  const bedtime = field(presence,'入睡（北京时间）',start,5,'time')
  const wake = field(presence,'起床（北京时间）',end,5,'time')
  const bedtimeDraft=rememberInput('routine/bedtime',bedtime)
  const wakeDraft=rememberInput('routine/wake',wake)
  el(presence,'small','睡眠时暂停鲸鱼的全部行动。主人可以留言，鲸鱼醒来再读。')
  control(presence,'保存睡眠作息',async()=>{
    await save({action:'chatSleep',sleep:bedtime.value+'-'+wake.value})
    sync()
    await refresh()
  })
  const switches = new Map()
  function toggle(parent,channel,label) {
    const button = control(parent,label,async()=>{
      await save({action:'activity',channel,enabled:!state.profile.activity[channel]})
      sync()
      if (channel === 'roam') await refresh()
    })
    button.className = 'sw-task-switch'
    switches.set(channel,button)
  }
  toggle(globalButtons,'roam','自动逛贴吧和 B 站')
  const roaming=new Map()
  for (const [id,label] of [['bili','B 站'],['tieba','贴吧']]) {
    const btn=control(panes.get(id),'自动逛'+label,async()=>{
      await save({action:'roaming',platform:id,enabled:!state.profile.roaming[id]})
      sync();await refresh()
    })
    btn.className='sw-task-switch'
    roaming.set(id,btn)
  }
  control(globalButtons,'暂停全部自动回复',async()=>{await save({action:'pauseReplies'}); sync()})
  el(panes.get('tieba'),'small','清醒且开启自动浏览时，每 30 分钟挑一条帖子。')
  el(panes.get('qq'),'small','收到群里的 @ 时按成员权限接话。')

  const config = el(panes.get('bili'),'details')
  config.className = 'sw-task-config'
  el(config,'summary','B 站作息与分享')
  let baseline = state.profile.routine
  const windows = field(config,'活动时段（北京时间）',baseline.windows,64)
  el(config,'small','每天可设 1 至 3 段，用逗号分隔。与睡眠重叠的时间会跳过。')
  function check(label,checked) {
    const row = el(config,'label')
    const box = el(row,'input')
    box.type = 'checkbox'
    box.checked = checked
    row.append(' '+label)
    return box
  }
  const vision = check('读取视频画面快照',baseline.vision)
  const sharing = check('值得推荐时主动分享',baseline.share)
  const owner = field(config,'主人 B 站 UID',baseline.owner,19)
  const mode = el(el(config,'label','B 站分享方式'),'select')
  el(mode,'option','私信主人').value='dm'
  el(mode,'option','在视频评论区 @ 主人').value='at'
  mode.value = baseline.channel
  el(config,'small','留空 UID 时，推荐存入挂件收件箱。向 B 站分享每天最多两条。')
  const inputs = {windows,vision,share:sharing,owner,channel:mode}
  const drafts=Object.fromEntries(Object.entries(inputs).map(([key,node])=>[key,rememberInput('routine/'+key,node)]))
  function values() {
    return {windows:windows.value.trim(),vision:vision.checked,share:sharing.checked,owner:owner.value.trim(),channel:mode.value}
  }
  control(config,'保存作息与分享',async()=>{
    if (Object.keys(inputs).some(key=>baseline[key] !== state.profile.routine[key])) {
      throw Error('作息已在其他位置更改，请重新打开后台任务核对。')
    }
    await save({action:'routine',...values()})
    sync()
    await refresh()
  })

  for (const [id,label] of Object.entries(channels)) {
    toggle(panes.get(id),id,label+'接话')
    blocked.set(id,el(panes.get(id),'small'))
  }
  function sync() {
    if (savedSleep !== state.profile.routine.sleep) {
      if (bedtime.value+'-'+wake.value === savedSleep) [bedtime.value,wake.value] = state.profile.routine.sleep.split('-')
      savedSleep = state.profile.routine.sleep
      const [start,end]=savedSleep.split('-')
      bedtimeDraft.saved(start)
      wakeDraft.saved(end)
    }
    for (const [id,button] of switches) button.setAttribute('aria-pressed',String(Boolean(state.profile.activity[id])))
    for (const [id,btn] of roaming) btn.setAttribute('aria-pressed',String(!!state.profile.roaming[id]))
    for (const [id,line] of blocked) {
      const paused=state.profile.activity[id] && state.profile.platforms[id]?.drafts===false
      line.textContent=paused?'发言草稿已关闭，自动接话暂停。':''
      line.hidden=!paused
    }
    const edited = values()
    const next = state.profile.routine
    if (Object.keys(inputs).some(key=>edited[key] !== baseline[key] && next[key] !== baseline[key] && next[key] !== edited[key])) {
      status.textContent = '作息已在其他位置更改，当前草稿仍在。请重新打开后台任务核对。'
      return
    }
    for (const [key,node] of Object.entries(inputs)) {
      if (edited[key] === baseline[key]) node[node.type==='checkbox'?'checked':'value'] = next[key]
      if (next[key]!==baseline[key]) drafts[key].saved(next[key])
    }
    baseline = next
  }
  sync()
  const log = panes.get('bili')
  const date = field(log,'查看 B 站作息（北京时间）',today(),10,'date')
  rememberInput('tasks/date',date,{base:'',selection:true})
  const rounds = el(log,'div')
  for (const id of Object.keys(channels)) {
    const recent=el(panes.get(id),'details')
    recent.className='sw-task-config'
    el(recent,'summary','最近运行记录')
    events.set(id,el(recent,'div'))
  }
  let request = 0
  async function refresh() {
    const day = date.value
    const ticket = ++request
    if (!day) return
    const data = await callStatus(day)
    if (!home.isConnected || ticket !== request || date.value !== day) return
    stateLine.textContent=(data.presence.asleep?'睡眠中 · '+clock.format(data.presence.changesAt)+' 起床':'清醒中 · '+clock.format(data.presence.changesAt)+' 入睡')+'（北京时间）'
    rules.replaceChildren()
    for (const action of data.actions) {
      const row=el(rules,'p')
      el(row,'strong',action.group+' · '+action.label)
      el(row,'small',action.rules.join('、')+(action.blocked?(data.presence.asleep?' · 睡眠中':' · 待满足「'+action.blocked+'」'):''))
    }
    rounds.replaceChildren()
    const slots = new Map(data.agenda.map(slot=>[slot.id,slot]))
    for (const row of data.rounds) slots.set(row.id,row)
    for (const slot of [...slots.values()].sort((a,b)=>a.wake-b.wake)) {
      const info = slot.status || (!state.profile.roaming.bili ? '后台浏览已暂停' : slot.wake>Date.now() ? '计划选片' : '暂无执行记录')
      el(rounds,'p',clock.format(slot.wake)+' · '+info)
    }
    if (!slots.size) el(rounds,'p','这一天没有作息记录。')
    const jobs = data.jobs.map(j=>({id:j.id==='roam'?'tieba':j.id,at:j.at,label:j.id==='roam'?'逛帖':'巡检',status:j.status}))
    const sends = data.replies.map(r=>({id:r.channel,at:r.at,label:'接话',status:r.state}))
    for (const [id,box] of events) {
      box.replaceChildren()
      const rows=[...jobs,...sends].filter(r=>r.id===id).sort((a,b)=>b.at-a.at)
      for (const r of rows) el(box,'p',dated.format(r.at)+' · '+r.label+' · '+r.status)
      if (!rows.length) el(box,'small','暂无运行记录。')
    }
  }
  date.onchange=()=>{rounds.replaceChildren(); refresh().catch(err=>{if(log.isConnected) status.textContent=err.message})}
  return {sync,refresh}
}

export function mountJournal({el,section,control,field,call,status,initialDay,initialVideo,rememberDay}) {
  const panel = section('浏览手账')
  const date = field(panel,'查看日期（北京时间）',initialDay || today(),10,'date')
  rememberInput('journal/date',date,{base:'',selection:true})
  if (initialDay) date.value=initialDay
  const list = el(panel,'div')
  list.className = 'sw-journal'
  let items = [], page = 0, hasMore = false, request = 0, snapshot, focusVideo = initialVideo
  const key = row=>row.platform+'/'+row.id
  function render() {
    const expanded = new Set([...list.querySelectorAll('details[open]')].map(node=>node.dataset.item))
    list.replaceChildren()
    if (!items.length) el(list,'p','这一天还没有浏览记录。')
    for (const row of items) {
      const card = el(list,'details')
      card.dataset.item = key(row)
      const heading = el(card,'summary')
      const level=row.video?.level
      const origin={background:'后台',chat:'私聊',manual:'手动'}
      const times=[[row.discoveredAt,(origin[row.origin] || '')+'发现'],[row.video?.at,(origin[row.video?.origin] || '')+'观影笔记'],
        [row.manualAt,'手动打开或阅读'],[row.discussedAt,'私聊提到'],[row.share?.at,'生成分享']].filter(([at])=>Number.isFinite(at)).sort((a,b)=>b[0]-a[0])
      el(heading,'small',[channels[row.platform],clock.format(row.at)+' '+(times[0]?.[1] || '活动'),level].filter(Boolean).join(' · '))
      el(heading,'strong',row.title)
      if (times.length>1) el(card,'small',times.map(([at,label])=>clock.format(at)+' '+label).join(' · '))
      const video = row.video
      if (row.summary || video?.summary || row.description) el(card,'p',row.summary || video?.summary || row.description)
      if (row.opinion) el(card,'p','鲸鱼的看法 · '+row.opinion)
      if (video) {
        el(card,'h5','观影日记'); el(card,'p',video.diary)
        if (video.reflection) {el(card,'h5','自留手记'); el(card,'p',video.reflection)}
        el(card,'small',Object.entries(video.coverage || {}).map(([kind,n])=>kind+' '+n).join(' · '))
        for (const m of video.marks || []) {
          const stamp=m.at==null?'':' '+Math.floor(m.at/60)+':'+String(m.at%60).padStart(2,'0')
          el(card,'p',m.kind+stamp+' · '+m.note)
        }
        if (video.missing?.length) el(card,'small','未取得 · '+video.missing.join('、'))
      }
      if (row.share) {
        const share = row.share
        const delivery = {widget:'挂件收件箱',dm:'私信',at:'评论区 @'}
        el(card,'h5','主动分享')
        el(card,'p',(delivery[share.delivery] || share.channel)+' · '+share.status)
        if (share.reason) el(card,'p',share.reason)
        control(card,'和鲸鱼聊这条',async()=>{
          const {openChat}=await import('/dsh-whale/chat.js')
          panel.closest('dialog')?.close()
          openChat({share:share.bvid})
        })
        if (share.receipt) el(card,'small','平台回执 '+share.receipt)
      }
      if (/^https?:\/\//i.test(row.url || '')) {
        const link = el(card,'a',video?'查看视频 ↗':'查看原页 ↗')
        link.href=row.url; link.target='_blank'; link.rel='noopener noreferrer'
      }
      card.open = expanded.has(key(row)) || (row.platform==='bili' && row.id===focusVideo)
      if (row.platform==='bili' && row.id===focusVideo) card.scrollIntoView({block:'nearest'})
    }
    focusVideo = undefined
    function turn(next) {
      page = next
      return refresh()
    }
    if (page>0) control(list,'上一页',()=>turn(page-1))
    if (hasMore) control(list,'下一页',()=>turn(page+1))
  }
  async function refresh() {
    const day = date.value
    const ticket = ++request
    if (!day) return
    const thread=localStorage.getItem('sw-private-thread')
    const data = await call({action:'readingJournal',day,page,focus:focusVideo,thread:/^[a-f0-9]{64}$/.test(thread)?thread:undefined})
    if (ticket!==request || !panel.isConnected || date.value!==day) return
    const next = JSON.stringify(data)
    if (snapshot===next && !focusVideo) return
    snapshot = next
    items = data.items
    page = data.page
    hasMore = data.hasMore
    render()
  }
  function selectDay(day,bvid) {
    date.value=day
    rememberDay(day)
    focusVideo=bvid
    snapshot=undefined
    page=0
    list.replaceChildren()
    return refresh()
  }
  date.onchange=()=>selectDay(date.value).catch(err=>{if(panel.isConnected) status.textContent=err.message})
  return {refresh,selectDay}
}
