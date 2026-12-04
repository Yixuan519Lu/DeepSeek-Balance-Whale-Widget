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
export function agenda(now, windows, seed) {
  const day = beijingDay(now)
  const midnight = Date.parse(day + 'T00:00:00+08:00')
  return timeWindows(windows).map(({start,end}, i) => {
    const n = createHash('sha256').update([seed,day,start,end].join('/')).digest().readUInt32BE(0)
    return { id: day + '/' + i, day, wake: midnight + (start + n % (end-start)) * 60000, end: midnight + end * 60000 }
  })
}
