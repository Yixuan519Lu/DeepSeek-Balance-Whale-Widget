import { createHash } from 'node:crypto'
import { beijingDay } from './accounting.mjs'

export const defaultRoutine = { windows: '11:30-13:00,20:00-22:00', sleep: '23:00-08:00', vision: true, share: true, channel: 'dm', owner: '' }
export function sleepWindow(value) {
  const match = typeof value === 'string' && /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/.exec(value)
  if (!match) return null
  const start = Number(match[1])*60 + Number(match[2]), end = Number(match[3])*60 + Number(match[4])
  return start === end ? null : { start, end }
}
export function chatPresence(now, sleep = defaultRoutine.sleep) {
  const { start, end } = sleepWindow(sleep) || sleepWindow(defaultRoutine.sleep)
  const midnight = Date.parse(beijingDay(now) + 'T00:00:00+08:00')
  const minutes = (now - midnight) / 60000
  const asleep = start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end
  const boundary = asleep ? end : start
  return { asleep, changesAt: midnight + (boundary + (minutes >= boundary ? 1440 : 0)) * 60000 }
}
export function calendarDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value
}
export function timeWindows(value) {
  if (typeof value !== 'string' || value.length > 64) return null
  const ranges = []
  const clock = (h, m) => Number(h) * 60 + Number(m)
  for (const word of value.split(/[,，]/)) {
    const m = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/.exec(word.trim())
    if (!m) return null
    const start = clock(m[1], m[2]), end = clock(m[3], m[4])
    if (end - start < 10 || ranges.some(r => start < r.end && end > r.start)) return null
    ranges.push({ start, end })
  }
  return ranges.length <= 3 ? ranges.sort((a,b) => a.start-b.start) : null
}
const beijingClock = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short'})
export function privatePresencePrompt(now,sleep,mail) {
  const {asleep,changesAt}=chatPresence(now,sleep)
  const midnight=Date.parse(beijingDay(now)+'T00:00:00+08:00')
  let wake=midnight+(sleepWindow(sleep) || sleepWindow(defaultRoutine.sleep)).end*60000
  if (wake>now) wake-=86400000
  const justWoke=!asleep && now-wake<30*60000
  const state=asleep?'睡眠中':justWoke?'刚睡醒':changesAt-now<=30*60000?'快到入睡时间':'清醒'
  const timing='北京时间 '+beijingClock.format(now)+'，作息 '+sleep+'，当前状态「'+state+'」。'
  let note=timing+'按人设自然说话，作息只在和当前话题有关时带一句。'
  if (mail) {
    note+= '你在起床后处理积下的留言。最近一次起床时间是 '+beijingClock.format(wake)+'。这批共 '+mail.count+' 条，'+
      '从 '+beijingClock.format(mail.first)+' 到 '+beijingClock.format(mail.last)+'，按发送顺序排列，结合最后的补充一起回。'
    note+=mail.continued?'已经回应过前一批，直接接着聊。':justWoke?
      '你刚醒，刚刚翻到主人的留言。可以用一句带着睡意的短反应接住其中一个细节，再认真回答。':
      '你起床已有一会儿，现在翻到了留言，直接接住主人说的具体事情。'
  }
  return note+'称呼跟着人设走。留意上文，避免重复问早、报时或播报状态，不虚构梦境和睡着期间的活动。'
}
export function agenda(now, windows, seed, sleep=defaultRoutine.sleep) {
  const day = beijingDay(now)
  const midnight = Date.parse(day + 'T00:00:00+08:00')
  const rest=sleepWindow(sleep) || sleepWindow(defaultRoutine.sleep)
  const awake=rest.start>rest.end ? [[rest.end,rest.start]] : [[0,rest.start],[rest.end,1440]]
  return timeWindows(windows).flatMap(({start,end}, i) => {
    const spans=awake.map(([a,b])=>[Math.max(start,a),Math.min(end,b)]).filter(([a,b])=>a<b)
    const length=spans.reduce((n,[a,b])=>n+b-a,0)
    if (!length) return []
    const n = createHash('sha256').update([seed,day,start,end].join('/')).digest().readUInt32BE(0)
    let offset=n%length
    for (const [a,b] of spans) {
      if (offset<b-a) return [{id:day+'/'+i,day,wake:midnight+(a+offset)*60000,end:midnight+b*60000}]
      offset-=b-a
    }
  })
}
