import { beijingDay } from './accounting.mjs'
import { rankItems } from './social.mjs'
import { platforms } from './social-platforms.mjs'
import { ProfileError } from './whale-profile.mjs'
import { credentialText, parseCalls, privateTools, routingGuide, settingAction, settingSuggestion } from './chat-tools.mjs'
import { searchTopic } from './topic-search.mjs'
import { contextLimits, conversationMessages } from './chat-context.mjs'
import { watchText } from './whale-life.mjs'

const labels = { tieba: '贴吧', bili: 'B 站', qq: 'QQ 群', roam: '后台浏览' }
const settingsPages = { persona: '人格与记忆', platform: '浏览与发言', activity: '后台与聊天', pauseReplies: '后台与聊天', routine:'观影手账' }
const help = '可以让我逛逛、找指定话题的讨论，或发一个 BV 号让我看视频。你可以问「今天写了什么日记？」「哪些视频改变了你的喜好？」。私聊能调整昵称、兴趣、作息、分享方式和后台开关。QQ 成员权限在设置页管理。'

function activityStatus(state, id) {
  if (!state.activity[id]) return '已关闭'
  return state.platforms[id]?.drafts === false ? '开关已开启，草稿关闭期间暂停接话' : '已开启'
}
function describe(state, change) {
  if (change.action==='routine') return '鲸鱼作息（北京时间）：'+state.routine.windows+'。画面快照'+(state.routine.vision?'开启':'关闭')+'，主动分享'+(state.routine.share?'开启':'关闭')+'，B 站分享方式为'+(state.routine.channel==='dm'?'私信主人':'评论区 @ 主人')+'。'
  if (change.action === 'pauseReplies') return '贴吧、B 站和 QQ 群的自动回复已全部暂停。后台浏览' + activityStatus(state, 'roam') + '。'
  if (change.action === 'activity') return labels[change.channel] + (change.channel === 'roam' ? '' : '自动回复') + activityStatus(state, change.channel) + '。'
  if (change.action === 'persona') return '我叫' + state.persona.name + (state.persona.voice ? '，现在的语气是「' + state.persona.voice + '」。' : '，按「人格与记忆」里的人设说话。')
  const prefs = state.platforms[change.platform]
  return labels[change.platform] + '优先关键词：' + (prefs.interests || '无') + '。草稿' + (prefs.drafts ? '已开启。' : '已关闭，自动接话也会暂停。')
}
function statusText(state) {
  return [describe(state, { action: 'persona' }),describe(state,{action:'routine'}), ...Object.keys(labels).map(channel =>
    describe(state, { action: 'activity', channel })), ...Object.keys(platforms).map(platform =>
    describe(state, { action: 'platform', platform }))].join('\n')
}

function todayReadings(profile, activity, now) {
  const day = beijingDay(now)
  const byId = new Map()
  const since = Date.parse(day + 'T00:00:00+08:00')
  for (const row of [...activity.findsSince(since), ...profile.recent(5000, undefined, since)]) {
    if (beijingDay(row.at) !== day || !Object.hasOwn(platforms, row.platform)) continue
    const key = row.platform + '/' + row.id
    const prior = byId.get(key)
    byId.set(key, { ...prior, ...row, description: row.description || prior?.description,
      url: row.url || prior?.url, at: Math.max(prior?.at || 0, row.at) })
  }
  return [...byId.values()].sort((a, b) => b.at - a.at)
}
function readings(rows, heading) {
  const shown = rows.slice(0, 6)
  return {
    text: [heading, ...shown.map((row, i) => (i + 1) + '. ' + labels[row.platform] + ' · ' + row.title + (row.date ? '（' + row.date + '）' : '') +
      (row.description ? '\n' + row.description.slice(0, 150) : ''))].join('\n'),
    sources: shown.filter(row => row.url).map(row => ({ title: row.title, url: row.url })),
  }
}
function validateTurn(body) {
  if (typeof body?.message !== 'string' || !body.message.trim() || body.message.length > 1200) throw new ProfileError('请输入 1 至 1200 字的消息')
  const history = body.history ?? []
  if (!Array.isArray(history) || history.length > contextLimits.private.turns * 2 || history.length % 2 ||
      history.some((msg, i) => msg?.role !== (i % 2 ? 'assistant' : 'user') || typeof msg.content !== 'string' || msg.content.length > 24000)) {
    throw new ProfileError('聊天上下文格式无效')
  }
  return { message: body.message.trim(), history: history.map(({ role, content }) => ({ role, content })) }
}
export async function readWithTool(call, { profile, browse, list, remember, check = () => {}, request, key, day }) {
  const id = call.platform
  await check()
  if (call.name === 'search_topic') {
    let items
    try { items = await searchTopic(id, call.query, { key, request, check, day }) }
    catch { await check(); return { text: labels[id] + '关于「' + call.query + '」的搜索暂时不可用，请稍后再试。' } }
    await check()
    if (!items.length) return { text: '在' + labels[id] + '没有找到与「' + call.query + '」相关的讨论。' }
    for (const item of items) remember(id, item)
    return readings(items.map(item => ({ ...item, platform: id })), '在' + labels[id] + '找到关于「' + call.query + '」的讨论：')
  }
  let items
  try { items = rankItems(await browse(id), profile.read().platforms[id].interests) }
  catch { await check(); return { text: labels[id] + '暂时无法读取，请稍后再试。' } }
  await check()
  const prior = new Set(list(id).filter(row => row.platform === id).map(row => row.id))
  const item = items.find(row => !prior.has(row.id)) || items[0]
  if (!item) return { text: labels[id] + '暂时没有可读条目。' }
  remember(id, item)
  return readings([{ ...item, platform: id }], '刚逛了' + labels[id] + '，看到这条：')
}

export { readings }
export function whaleChat({ profile, activity, browse, life, resolveKey, request = fetch, now = Date.now }) {
  return async function turn(body) {
    const { message, history } = validateTurn(body)
    if (credentialText.test(message)) {
      return { text: '账号凭据请在「账号与连接」和「后台与聊天」中填写，DeepSeek Key 在 DSH 模型设置中配置。', settingsPage: '账号与连接', omitFromHistory: true }
    }
    const key = await resolveKey()
    if (!key) throw new ProfileError('鲸鱼需要 DeepSeek 判断这条消息的意思。请先在 DSH 模型设置中配置 API Key。', 422)
    const state = profile.read()
    const day = beijingDay(now())
    const today = todayReadings(profile, activity, now())
    const material = today.slice(0, 12).map(row => ({ platform: labels[row.platform], id:row.id, title: row.title, description: row.description?.slice(0, 350) || '' }))
    const response = await request('https://api.deepseek.com/chat/completions', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(45000),
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'deepseek-flash', thinking: { type: 'disabled' }, max_tokens: contextLimits.private.output, tools: privateTools,
        messages: conversationMessages({ scope: 'private', tools: privateTools, current: message, history,
          system: '你是 DSH 里和主人私聊的鲸鱼，按人设正文和主人设置的语气表达。推荐与搜索条目只有标题简介。主人要看片或问视频细节时使用 watch_video，按实际读到的字幕、画面及观众材料回答。问观影经历和作息查日记。' +
            routingGuide + '明确要求改一项设置用 change_setting，讨论偏好用 suggest_setting。QQ 成员权限一律去设置页，不能代改。',
          metadata: { 人设正文: state.persona.markdown, 当前设置: statusText(state), 今日日期: day, 观影心得: activity.life?.memories(4).map(m=>m.thought) }, materialName: '今日阅读摘录', materials: material }),
      }),
    })
    if (!response.ok) throw new ProfileError('DeepSeek 调用失败（HTTP ' + response.status + '）', 502)
    const reply = (await response.json()).choices?.[0]?.message
    if (!reply?.tool_calls?.length) {
      if (typeof reply?.content !== 'string' || !reply.content.trim()) throw new ProfileError('鲸鱼没有收到模型回复，请重试', 502)
      return { text: reply.content.trim().slice(0, 2400) }
    }
    const calls = parseCalls(reply.tool_calls, privateTools)
    const results = []
    for (const call of calls) {
      switch (call.name) {
        case 'watch_video': {
          try {
            const r=await life.watch(call.bvid)
            results.push({text:call.question ? await life.answer(r,call.question,key) : watchText(r),sources:[{title:r.title,url:r.url}]})
          } catch(err) {results.push({text:err.publicMessage || '这次视频深读暂时无法完成。'})}
          break
        }
        case 'read_whale_diary': {
          const b=life.book(call.day)
          const times=b.agenda.map(s=>new Date(s.wake).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit'})).join('、')
          results.push({text:call.day+' 的作息（北京时间）：'+(times || '没有活动时段记录')+'。\n'+(b.entries.slice(0,5).map(r=>r.title+'\n'+r.diary+'\n自留手记：'+r.reflection).join('\n') || '这天还没有观影日记。')+
            (b.shares.length?'\n分享：'+b.shares.map(s=>s.title+' · '+s.status).join('、'):''),
            sources:b.entries.slice(0,5).map(r=>({title:r.title,url:r.url}))})
          break
        }
        case 'recall_video_memories': {
          const rows=activity.life.memories(8)
          results.push({text:rows.map(m=>m.topic+'：'+m.thought+'（来自 '+m.count+' 条视频）').join('\n') || '还在积累；同一主题至少看过两条才会留下长期心得。',
            sources:rows.flatMap(m=>activity.life.sources(m.topic).map(s=>({title:s.title,url:'https://www.bilibili.com/video/'+s.bvid+'/'}))).slice(0,8)})
          break
        }
        case 'qq_permissions_page': return { text: '成员权限请在「小鲸鱼设置 → QQ 群权限」修改。', settingsPage: 'QQ 群权限', localOnly: true }
        case 'change_setting': {
          const change = settingAction(call, state)
          const saved = profile.update({ ...change, revision: state.revision })
          return { text: describe(saved, change), settingsPage: settingsPages[change.action] }
        }
        case 'suggest_setting': {
          const suggestion = settingSuggestion(call)
          results.push({ text: '可以这样调整，点击即可应用：' + suggestion, suggestions: [suggestion] })
          break
        }
        case 'show_settings': results.push({ text: statusText(state) }); break
        case 'show_help': results.push({ text: help }); break
        case 'today_readings': results.push(readings(today, today.length ? '今天的浏览记录有 ' + today.length + ' 条' + (today.length > 6 ? '，最近六条是：' : '：') : '今天还没有浏览记录。')); break
        default:
          results.push(await readWithTool(call, { key, request, day, profile, browse, list: p => activity.recentFinds(p, 5000),
            remember: (p, item) => activity.remember(p, item, now()) }))
      }
    }
    return { text: results.map(r => r.text).join('\n'), sources: results.flatMap(r => r.sources || []), suggestions: results.flatMap(r => r.suggestions || []) }
  }
}

export function chatHandler(options) {
  const turn = whaleChat(options)
  return async (req, res) => {
    let status = 200, result
    try {
      if (req.method !== 'POST') throw new ProfileError('请使用 POST 发送消息', 405)
      let body
      try { body = JSON.parse(await options.readBody(req, 120000)) } catch { throw new ProfileError('聊天请求无效或过长') }
      result = body?.thread !== undefined || body?.action === 'history'
        ? await options.activity.privateTurn(body, turn, options.now)
        : await turn(body)
    } catch (err) {
      status = err instanceof ProfileError ? err.status : 502
      result = { error: err instanceof ProfileError ? err.message : '鲸鱼未能完成请求，请检查服务连接后重试' }
    }
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify(result))
  }
}
