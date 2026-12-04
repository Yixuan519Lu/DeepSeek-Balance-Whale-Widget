// Section offsets refer to the original Markdown, so editing one section preserves the others.
export function soulSections(source) {
  const sections = []
  let fence = ''
  for (const match of source.matchAll(/[^\n]+|\n/g)) {
    const line = match[0]
    if (line === '\n') continue
    if (fence) {
      const close = /^ {0,3}(`+|~+)\s*$/.exec(line)
      if (close && close[1][0] === fence[0] && close[1].length >= fence.length) fence = ''
      continue
    }
    const opening = /^ {0,3}(`{3,}|~{3,})/.exec(line)
    if (opening) { fence = opening[1]; continue }
    const heading = /^ {0,3}##[ \t]+(.+?)\s*$/.exec(line)
    if (!heading) continue
    if (sections.length) sections.at(-1).end = match.index
    sections.push({title:heading[1], start:match.index + line.length, end:source.length})
  }
  return sections
}

export function mountPersonality(page, {el, section, field, control, call, save, state, status, preview, openJournal}) {
  const menu = el(page, 'nav')
  menu.className = 'sw-persona-nav'
  menu.setAttribute('aria-label', '人格与记忆模块')
  const modules = new Map()
  let refreshIdentity = () => {}
  let identityConflict = () => false
  function show(title) {
    for (const [name, item] of modules) {
      item.panel.hidden = name !== title
      item.button.setAttribute('aria-pressed', String(name === title))
    }
    if (title === '身份资料') refreshIdentity()
    const item = modules.get(title)
    if (!item.loaded) {
      item.loaded = true
      Promise.resolve().then(() => item.mount(item.panel)).catch(err => {
        if (item.panel.isConnected) {
          item.loaded=false
          item.panel.replaceChildren()
          el(item.panel,'p',err.message)
          control(item.panel,'重试',()=>{item.panel.replaceChildren(); show(title)})
        }
      })
    }
  }
  function module(title, mount) {
    const button = control(menu, title, () => show(title))
    const panel = el(page,'div')
    panel.hidden = true
    modules.set(title,{button,panel,mount,loaded:false})
  }

  const persona = state.profile.persona
  let source = persona.markdown
  let editSource
  module('身份资料', panel => {
    const group = section('公开身份',panel)
    const name = field(group,'名字',persona.name,32)
    const voice = field(group,'补充语气和表达习惯',persona.voice,500,'textarea')
    voice.placeholder = '可选，例如：回答技术问题时更简短'
    const heading = el(group,'strong')
    const excerpt = el(group,'p')
    excerpt.className = 'sw-persona-excerpt'
    function publicStyle() {
      const markdown = state.profile.persona.markdown || ''
      const sections = soulSections(markdown)
      const part = sections.find(s => s.title === '称呼与语气') || sections[0]
      heading.textContent = part ? '核心人设 · '+part.title : '核心人设'
      excerpt.textContent = part ? markdown.slice(part.start,part.end).trim() : markdown
      return part ? sections.indexOf(part) : 'all'
    }
    let baseline = state.profile.persona
    identityConflict = next =>
      (name.value !== baseline.name && next.name !== baseline.name) ||
      (voice.value !== baseline.voice && next.voice !== baseline.voice)
    refreshIdentity = () => {
      const latest = state.profile.persona
      if (name.value === baseline.name) name.value = latest.name
      if (voice.value === baseline.voice) voice.value = latest.voice
      baseline = latest
      publicStyle()
    }
    refreshIdentity()
    control(group,'保存身份资料',async()=>{
      await save({action:'persona',name:name.value,voice:voice.value})
      name.value = state.profile.persona.name
      voice.value = state.profile.persona.voice
      refreshIdentity()
    })
    if (state.personaEditor) control(group,'编辑这段人设',async()=>{
      const index = publicStyle()
      show('核心人设')
      await Promise.resolve()
      // A previously edited full document may have renamed or removed the section.
      const parts = soulSections(source)
      editSource(source,parts[index] ? index : 'all')
    })
    control(group,'试一句已保存的人设',preview)
  })
  if (state.personaEditor) module('核心人设', panel => {
    const group = section('核心人设',panel)
    const editor = state.personaEditor
    const select = el(el(group,'label','编辑章节'),'select')
    const area = field(group,'人设正文（Markdown）','',editor.maxLength,'textarea')
    area.rows = 9
    let range
    function selectSection() {
      range = select.value === 'all' ? null : soulSections(source)[Number(select.value)]
      area.value = range ? source.slice(range.start,range.end).trim() : source
    }
    function options(mode) {
      select.replaceChildren()
      const parts = soulSections(source)
      parts.forEach((part,i)=>{el(select,'option',part.title).value=String(i)})
      el(select,'option','完整 Markdown').value='all'
      select.value = mode === 'all' || !parts.length ? 'all' : String(mode)
    }
    editSource = (next,mode='all') => { source=next; options(mode); selectSection() }
    editSource(source,0)
    select.onchange = selectSection
    area.oninput = () => {
      if (!range) { source=area.value; options('all'); return }
      const replacement = '\n\n'+area.value+(range.end===source.length?'':'\n\n')
      source = source.slice(0,range.start) + replacement + source.slice(range.end)
      range.end = range.start + replacement.length
    }
    el(group,'small','按章节修改，或切到完整 Markdown 添加自定义二级标题。保存后用于各平台。')
    control(group,'保存人设',async()=>{
      await save({action:'personaDocument',markdown:source})
    })
    control(group,'载入初始人设',()=>{
      editSource(editor.template,0)
      status.textContent='已载入初始正文，点「保存人设」后生效。'
    })
    control(group,'试一句已保存的人设',preview)
  })
  async function addTrait(value) {
    const line = '- '+value.replace(/\s+/g,' ').trim()
    const heading='后来养成的习惯'
    const sections=soulSections(source)
    const index=sections.findIndex(s=>s.title===heading)
    const prior=index<0?'':source.slice(sections[index].start,sections[index].end)
    let next=source
    if (!prior.split('\n').includes(line)) {
      if (index<0) next=source.trimEnd()+'\n\n## '+heading+'\n\n'+line
      else next=source.slice(0,sections[index].start)+'\n\n'+line+'\n'+source.slice(sections[index].start)
    }
    if (next.length>state.personaEditor.maxLength) throw Error('正文空间不足，请先精简人设。')
    show('核心人设')
    await Promise.resolve()
    editSource(next,index<0?sections.length:index)
    status.textContent='已带入公开人设草稿，可编辑，点「保存人设」后生效。'
  }

  module('平台习惯',panel=>{
    const group=section('已确认的风格记忆',panel)
    const empty=()=>{if (!group.querySelector('article')) el(group,'small','修改平台草稿后，可用「记住这次改法」留下习惯。')}
    for(const m of [...state.profile.memories].reverse()) {
      const row=el(group,'article')
      el(row,'strong',(state.connections.platforms[m.platform]?.label || m.platform)+' · '+m.rule)
      el(row,'p',m.date.slice(0,10)+' · 来自「'+m.source+'」')
      if (state.personaEditor) control(row,'加入公开人设草稿',()=>addTrait(m.rule))
      control(row,'忘记',async()=>{await save({action:'forget',id:m.id}); row.remove();empty()})
    }
    empty()
  })
  if (state.personaEditor) module('长期心得',async panel=>{
    const group=section('从观影中形成的兴趣',panel)
    const {interests}=await call({action:'personaInterests'})
    const empty=()=>{if (!group.querySelector('article')) el(group,'small','同一主题积累了长期观影心得后，会出现在这里。')}
    for(const {topic,count,thought,sources} of interests) {
      const row=el(group,'article')
      el(row,'strong',topic+' · '+count+' 条观影记录')
      el(row,'p',thought)
      for (const s of sources) {
        const link=el(el(row,'p'),'a',s.title)
        link.href='https://www.bilibili.com/video/'+s.bvid+'/'
        link.target='_blank'; link.rel='noopener noreferrer'
      }
      control(row,'将主题加入公开人设草稿',()=>addTrait('最近常留意「'+topic+'」。'))
      control(row,'忘记这条心得',async()=>{await call({action:'forgetVideoMemory',topic});row.remove();empty()})
    }
    empty()
  })
  module('阅读足迹',panel=>{
    const cleanPanel = state.personaEditor && section('清理浏览记录',panel)
    const group = el(panel,'details')
    el(group,'summary','最近读过的简介')
    const list=el(group,'ol')
    control(panel,'打开观影手账',openJournal)
    function renderRecent(rows) {
      list.replaceChildren()
      for (const entry of rows) {
        const row=el(list,'li')
        const detail=el(row,'details')
        el(detail,'summary',state.connections.platforms[entry.platform].label+' · '+entry.title)
        if (entry.summary || entry.description) el(detail,'p',entry.summary || entry.description)
        if (entry.opinion) el(detail,'p',entry.opinion)
        if (entry.url) {
          const link=el(detail,'a','查看原页 ↗')
          link.href=entry.url; link.target='_blank'; link.rel='noopener noreferrer'
        }
      }
    }
    renderRecent(state.recent)
    if (cleanPanel) return mountReadingCleanup(cleanPanel, { el, field, control, call, status,
      refresh: async removedVideo => {
        if (removedVideo) {
          const memory = modules.get('长期心得')
          memory.loaded = false
          memory.panel.replaceChildren()
        }
        const snapshot = await call()
        state.recent = snapshot.recent
        state.learned = snapshot.learned
        state.activity = snapshot.activity
        renderRecent(state.recent)
      },
    })
  })
  if (state.personaEditor) module('每日签名',async panel=>{
    const group=section('每日签名',panel)
    let {history,current} = await call({action:'signatureHistory'})
    const signature = field(group,'当前签名',current,48)
    const earlier = el(group,'details')
    function renderHistory(rows) {
      earlier.replaceChildren()
      const past = rows[0]?.text === current ? rows.slice(1) : rows
      earlier.hidden = !past.length
      el(earlier,'summary','以往的签名')
      for (const row of past) el(earlier,'p',row.day+' · '+row.text)
    }
    renderHistory(history)
    el(group,'small','最多 24 个字。手动保存立即显示，次日起按偏好自动更新。')
    control(group,'保存当前签名',async()=>{
      let result
      try {
        result = await call({action:'editSignature',value:signature.value,expected:current})
      } catch (err) {
        if (err.status !== 409) throw err
        const latest = await call({action:'signatureHistory'})
        current = latest.current
        renderHistory(latest.history)
        status.textContent = '签名已更新为「'+current+'」。如要采用输入框里的文字，请再次保存。'
        return
      }
      signature.value = current = result.current
      renderHistory(result.history)
      document.dispatchEvent(new CustomEvent('dsh-whale:signature',{detail:current}))
      status.textContent = '已保存当前签名'
    })
    const voice = field(group,'签名的补充偏好',state.profile.signatureStyle,240,'textarea')
    control(group,'保存签名偏好',async()=>{
      await save({action:'signatureStyle',value:voice.value})
      voice.value = state.profile.signatureStyle
    })
  })
  show('身份资料')
  return profile => {
    if (state.profile.persona.markdown !== profile.persona.markdown || identityConflict(profile.persona)) {
      status.textContent = '人设已从其他位置更新。请重新打开设置，核对后再保存。'
      return
    }
    state.profile = profile
    refreshIdentity()
  }
}

function mountReadingCleanup(group, {el, field, control, call, status, refresh}) {
  const today = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date())
  const day = field(group,'日期（北京时间）',today,10,'date')
  const results = el(group,'div')
  el(group,'small','删除观影条目也会清理关联的本地分享和心得。')
  const time = new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hour12:false})
  let version = 0
  day.onchange = () => loadDay(0).catch(err => { status.textContent = err.message })
  async function loadDay(page) {
    const ticket = ++version
    const query = {day:day.value,page}
    results.replaceChildren()
    if (!query.day) return
    const data = await call({action:'previewReadCleanup',...query})
    if (ticket !== version || !results.isConnected) return
    const chosen = new Set()
    if (!data.rows.length) el(results,'p','这一天没有浏览记录。')
    for (const row of data.rows) {
      const label = el(results,'label')
      label.className = 'sw-reading-choice'
      const box = el(label,'input')
      box.type = 'checkbox'
      el(label,'span',time.format(row.at)+' · '+(row.platform==='bili'?'B 站':'贴吧')+' · '+row.title)
      box.onchange = () => {
        if (box.checked) chosen.add(row.key)
        else chosen.delete(row.key)
        remove.disabled = !chosen.size
      }
    }
    const remove = data.rows.length && control(results,'删除选中的记录',async()=>{
      day.disabled = true
      try {
        const result = await call({action:'deleteReadCleanup',...query,selected:[...chosen]})
        await loadDay(0)
        await refresh(result.removedVideo)
        status.textContent = '已删除 '+result.deleted+' 条记录。'
      } catch (err) {
        if (err.status === 409) await loadDay(0)
        throw err
      } finally { day.disabled = false }
    })
    if (remove) remove.disabled = true
    if (page) control(results,'上一页',()=>loadDay(page-1))
    if (data.hasMore) control(results,'下一页',()=>loadDay(page+1))
  }
  return loadDay(0)
}
