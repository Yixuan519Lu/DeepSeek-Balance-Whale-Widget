import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'

import { platforms } from './social-platforms.mjs'
import { qqGrant, qqRoles, validQQScope } from './qq-permissions.mjs'

export class ProfileError extends Error {
  constructor(message, status = 400) { super(message); this.status = status }
}
export function defaults() {
  return {
    version: 1, revision: 0, persona: { name: '小鲸鱼', voice: '好奇，言简意赅，偶尔吐槽。' },
    platforms: Object.fromEntries(Object.keys(platforms).map(id => [id, { interests: '', drafts: true }])),
    memories: [],
    qqGrants: [],
    activity: { roam: 0, bili: 0, tieba: 0, qq: 0 },
  }
}
function field(value, max, empty = false) {
  if (typeof value !== 'string' || (!empty && !value.trim()) || value.length > max) throw new ProfileError('请检查必填内容和长度')
  return value.trim()
}
export function requirePlatform(id) {
  if (typeof id !== 'string' || !Object.hasOwn(platforms, id)) throw new ProfileError('未知平台')
  return platforms[id]
}

export function profileStore(dir) {
  const file = path.join(dir, 'whale-social.sqlite')
  const require = createRequire(import.meta.url)
  function open() {
    const { DatabaseSync } = require('node:sqlite')
    const db = new DatabaseSync(file)
    try {
      db.exec('PRAGMA busy_timeout=2000; CREATE TABLE IF NOT EXISTS profile (id INTEGER PRIMARY KEY, data TEXT NOT NULL)')
      return db
    } catch (err) { db.close(); throw err }
  }
  function get(db) {
    const row = db.prepare('SELECT data FROM profile WHERE id = 1').get()
    if (!row) return defaults()
    const saved = JSON.parse(row.data)
    if (saved.version !== 1 || !Number.isSafeInteger(saved.revision) || !saved.persona || !Array.isArray(saved.memories)) {
      throw new ProfileError('人格存档格式无法读取', 500)
    }
    const base = defaults()
    return { ...base, ...saved, platforms: { ...base.platforms, ...saved.platforms } }
  }
  function read() {
    if (!fs.existsSync(file)) return defaults()
    const db = open()
    try { return get(db) } finally { db.close() }
  }
  function recent() {
    if (!fs.existsSync(file)) return []
    const db = open()
    try {
      if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='reading'").get()) return []
      return db.prepare('SELECT platform, id, title, author, at FROM reading ORDER BY at DESC, rowid DESC LIMIT 40').all()
    } finally { db.close() }
  }
  function recordRead(platform, item) {
    fs.mkdirSync(dir, { recursive: true })
    const db = open()
    try {
      db.exec('BEGIN IMMEDIATE; CREATE TABLE IF NOT EXISTS reading (platform TEXT, id TEXT, title TEXT, author TEXT, at INTEGER, PRIMARY KEY(platform,id))')
      db.prepare('INSERT OR REPLACE INTO reading VALUES (?,?,?,?,?)').run(platform, item.id, item.title, item.author, Date.now())
      db.exec('DELETE FROM reading WHERE rowid NOT IN (SELECT rowid FROM reading ORDER BY at DESC, rowid DESC LIMIT 40); COMMIT')
    } finally { db.close() }
  }
  function update(input, actor) {
    fs.mkdirSync(dir, { recursive: true })
    const db = open()
    try {
      db.exec('BEGIN IMMEDIATE')
      const state = get(db)
      if (actor) {
        const grant = qqGrant(state, actor)
        if (grant?.role !== 'owner' || grant.token !== actor.token || !state.activity.qq || state.activity.qq !== actor.enabledSince ||
            !['qqGrant', 'persona', 'platform', 'activity', 'pauseReplies'].includes(input.action) ||
            (input.action === 'qqGrant' && (input.group !== actor.group || input.appId !== actor.appId))) {
          throw new ProfileError('当前群成员没有此操作权限', 403)
        }
      }
      if (input.revision !== state.revision && input.action !== 'remember') throw new ProfileError('配置已更新，请重新载入后再保存', 409)
      switch (input.action) {
        case 'qqGrant': {
          if (!validQQScope(input) || typeof input.role !== 'string' || !Object.hasOwn(qqRoles, input.role)) throw new ProfileError('请核对 QQ 机器人、群、成员 ID 和权限')
          const old = qqGrant(state, input)
          if (old?.role === input.role || (!old && input.role === 'none')) return state
          state.qqGrants = state.qqGrants.filter(row => row !== old)
          if (input.role !== 'none') state.qqGrants.push({ appId: input.appId, group: input.group, member: input.member,
            role: input.role, token: randomUUID(), since: Date.now() })
          break
        }
        case 'pauseReplies':
          for (const channel of ['bili', 'tieba', 'qq']) state.activity[channel] = 0
          break
        case 'activity': {
          if (!Object.hasOwn(defaults().activity, input.channel) || typeof input.enabled !== 'boolean') throw new ProfileError('后台开关无效')
          state.activity[input.channel] = input.enabled ? state.activity[input.channel] || Date.now() : 0
          break
        }
        case 'persona':
          state.persona = { name: field(input.name, 32), voice: field(input.voice, 500) }
          break
        case 'platform':
          requirePlatform(input.platform)
          if (typeof input.drafts !== 'boolean') throw new ProfileError('发言模式无效')
          state.platforms[input.platform] = { interests: field(input.interests, 160, true), drafts: input.drafts }
          break
        case 'remember': {
          requirePlatform(input.platform)
          const rule = field(input.rule, 180)
          const source = field(input.source, 200)
          if (state.memories.some(m => m.platform === input.platform && m.rule === rule)) return state
          if (state.memories.length >= 60) throw new ProfileError('记忆已满，请先移除旧规则')
          state.memories.push({ id: randomUUID(), platform: input.platform, rule, source, date: new Date().toISOString() })
          break
        }
        case 'forget':
          state.memories = state.memories.filter(m => m.id !== input.id)
          break
        default: throw new ProfileError('未知设置操作')
      }
      state.revision++
      db.prepare('INSERT OR REPLACE INTO profile (id, data) VALUES (1, ?)').run(JSON.stringify(state))
      db.exec('COMMIT')
      return state
    } finally {
      db.close()
    }
  }
  return { read, update, recent, recordRead }
}
