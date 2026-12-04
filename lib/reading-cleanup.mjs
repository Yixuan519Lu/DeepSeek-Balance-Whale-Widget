import { existsSync } from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { ProfileError } from './whale-profile.mjs'
import { calendarDay } from './whale-routine.mjs'

const require = createRequire(import.meta.url)
const scopes = {
  manual: { file:'whale-social.sqlite', table:'reading' },
  background: { file:'whale-activity.sqlite', table:'finds' },
  group: { file:'whale-activity.sqlite', table:'qq_reads' },
  video: { file:'whale-activity.sqlite', table:'life_watch' },
}
const pageSize = 50
const stale = () => new ProfileError('所选记录已变动，请重新预览后再删除', 409)

function clearVideo(db, bvid) {
  // A retained conclusion may have been inferred from both this video and other videos.
  const topics = 'SELECT topic FROM life_memory WHERE bvid=?'
  db.prepare("UPDATE life_watch SET report=json_set(report,'$.memory','') WHERE bvid IN (SELECT bvid FROM life_memory WHERE topic IN (" + topics + '))').run(bvid)
  db.prepare("UPDATE life_memory SET thought='' WHERE topic IN (" + topics + ')').run(bvid)
  db.prepare('DELETE FROM life_memory WHERE bvid=?').run(bvid)
  // Retain only delivery bookkeeping so a later rediscovery cannot send twice or reset the daily quota.
  db.prepare("UPDATE life_share SET title='',reason='',aid='',owner='',receipt='',status='已清理' WHERE bvid=?").run(bvid)
}

export function readingCleanup(dir) {
  return function clean({action, scope, platform='all', dayFrom='', dayTo='', keyword='', page=0, selected}) {
    if (!Object.hasOwn(scopes,scope) || !['all','bili','tieba'].includes(platform) ||
        typeof keyword !== 'string' || keyword.length > 120 ||
        ![dayFrom,dayTo].every(d=>d === '' || calendarDay(d)) || (dayFrom && dayTo && dayFrom>dayTo) ||
        !Number.isSafeInteger(page) || page<0 || page>100000) throw new ProfileError('请检查记录类型、日期和标题')
    const deleting = action === 'deleteReadCleanup'
    if (!deleting && action !== 'previewReadCleanup') throw new ProfileError('未知清理操作')
    if (deleting && (!Array.isArray(selected) || !selected.length || selected.length>pageSize ||
        selected.some(k=>typeof k!=='string' || !/^[a-f0-9]{64}$/.test(k)) ||
        new Set(selected).size!==selected.length)) throw new ProfileError('请先预览并勾选要删除的记录')
    const spec = scopes[scope]
    const file = path.join(dir,spec.file)
    const empty = () => { if (deleting) throw stale(); return {rows:[],hasMore:false} }
    if (!existsSync(file)) return empty()
    const { DatabaseSync } = require('node:sqlite')
    const db = new DatabaseSync(file, {readOnly:!deleting})
    try {
      db.exec('PRAGMA busy_timeout=3000')
      if (deleting) db.exec('BEGIN IMMEDIATE')
      if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(spec.table)) return empty()
      const video = scope==='video'
      const channel = video ? "'bili'" : 'platform'
      const terms = [], params = []
      function filter(sql,value) { terms.push(sql); params.push(value) }
      if (platform!=='all') filter(channel+'=?',platform)
      if (dayFrom) filter('at>=?',Date.parse(dayFrom+'T00:00:00+08:00'))
      if (dayTo) filter('at<?',Date.parse(dayTo+'T00:00:00+08:00')+86400000)
      if (keyword.trim()) filter('instr(lower(title),lower(?))>0',keyword.trim())
      const fields = 'rowid AS rowKey,at,title,'+channel+' AS platform,'+(video?'bvid':'id')+' AS itemId'+(scope==='group'?',appId,"group" AS groupId':'')
      const where = terms.length ? ' WHERE '+terms.join(' AND ') : ''
      const matches = db.prepare('SELECT '+fields+' FROM '+spec.table+where+' ORDER BY at DESC,rowid DESC LIMIT ? OFFSET ?')
        .all(...params,pageSize+1,page*pageSize)
      const rows = matches.slice(0,pageSize).map(r=>({...r,key:createHash('sha256').update(JSON.stringify([scope,r])).digest('hex')}))
      if (!deleting) return { rows:rows.map(({key,title,at,platform})=>({key,title,at,platform})), hasMore:matches.length>pageSize }
      const chosen = rows.filter(r=>selected.includes(r.key))
      if (chosen.length!==selected.length) throw stale()
      const remove = db.prepare('DELETE FROM '+spec.table+' WHERE rowid=?')
      for (const r of chosen) {
        if (video) clearVideo(db,r.itemId)
        remove.run(r.rowKey)
      }
      db.exec('COMMIT')
      return {deleted:chosen.length}
    } finally { db.close() }
  }
}
