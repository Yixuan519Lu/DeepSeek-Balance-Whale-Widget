import { beijingDay } from './accounting.mjs'
import { requestJson, unavailable } from './social-messages.mjs'
import { qqGrant } from './qq-permissions.mjs'
import { credentialText, parseCalls, readingTools, routingGuide } from './chat-tools.mjs'
import { readings, readWithTool } from './whale-chat.mjs'
import { contextLimits, conversationMessages } from './chat-context.mjs'

export function qqGroupChat({ profile, activity, browse, account, resolveKey, request = fetch, now = Date.now }) {
  return async function respond(event, history, active) {
    async function check() {
      const binding = (await account()).binding
      const grant = qqGrant(profile.read(), event)
      if (!active() || !['chat', 'owner'].includes(grant.role) || grant.token !== event.token || binding !== event.binding) throw unavailable('QQ 权限或连接已变更')
      return grant.role
    }
    const owner = (await check()) === 'owner'
    if (credentialText.test(event.text)) return '请在 DSH 设置页管理凭据。'
    const state = profile.read()
    const list = () => activity.groupFinds(event)
    const day = beijingDay(now())
    const today = owner ? list().filter(row => beijingDay(row.at) === day) : []
    const key = await resolveKey()
    if (!key) throw unavailable('鲸鱼对话需要在 DSH 设置中配置 DeepSeek Key')
    await check()
    const result = await requestJson(request, 'https://api.deepseek.com/chat/completions', {
      method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'deepseek-flash', max_tokens: contextLimits.qq.output, thinking: { type: 'disabled' }, ...(owner ? { tools: readingTools } : {}),
        messages: conversationMessages({ scope: 'qq', current: event.text, tools: owner ? readingTools : [],
          system: '你在 QQ 群公开接话，按人设简短回答。只有标题和简介。' + routingGuide +
            '所有设置、授权、撤销等请求都提示去 DSH 小鲸鱼设置页。' +
            (owner ? '此成员是本群主人，可发起浏览和查看本群记录。' : '对这位普通群友用平辈称呼。此成员可以聊天，要求浏览、搜索或看记录时告知需要本群鲸鱼主人权限。'),
          metadata: { 公开人设: state.persona, 今日日期: day }, materialName: '本群今日摘录',
          materials: today.slice(0, 6).map(row => [row.title, row.description]),
          history: history.flatMap(row => [{ role: 'user', content: row.incoming }, { role: 'assistant', content: row.outgoing }]),
        }) }),
    })
    await check()
    const reply = result.choices?.[0]?.message
    if (reply?.tool_calls?.length) {
      if (!owner || reply.tool_calls.some(c => !readingTools.some(t => t.function.name === c?.function?.name))) return '当前权限不支持这项操作。'
      const results = []
      for (const call of parseCalls(reply.tool_calls, readingTools)) {
        if (call.name === 'today_readings') {
          results.push(readings(today, today.length ? '今天应本群请求逛到的内容：' : '今天还没有本群的浏览记录。').text)
        } else {
          const result = await readWithTool(call, { key, request, day, profile, browse: p => browse(p, event), list, check,
            remember: (p, item) => activity.rememberGroup(event, p, item, now()) })
          results.push(result.text + (result.sources || []).map(s => '\n' + s.url).join(''))
        }
      }
      return results.join('\n')
    }
    if (typeof reply?.content !== 'string' || !reply.content.trim()) throw unavailable('模型没有返回 QQ 回复')
    return reply.content.trim().slice(0, 500)
  }
}
