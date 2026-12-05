import bili from './plugins/bili.mjs'
import tieba from './plugins/tieba.mjs'
import privateChat from './plugins/private.mjs'
import qq from './plugins/qq.mjs'
import ledger from './plugins/ledger.mjs'
import tidepool from './plugins/tidepool.mjs'
import pokedex from './plugins/pokedex.mjs'

export const categories = { game:'游玩吧', chat:'聊天', utility:'实用工具' }
const builtins = [bili, tieba, privateChat, qq, ledger]
const native = new Map(builtins.map(p => [p.id, p]))
const validId = s => typeof s === 'string' && /^[a-z][a-z0-9_]{0,39}$/.test(s) && !Object.hasOwn(Object.prototype,s) && s !== 'prototype'
const nonempty = s => typeof s === 'string' && Boolean(s.trim())
const distinct = a => Array.isArray(a) && new Set(a).size === a.length
const knownFields=(value,keys)=>value && typeof value==='object' && Object.keys(value).every(k=>keys.includes(k))
const manifestFields=['schema','id','name','description','category','defaultEnabled','entry','panels','actions','tools','access','data','acceptance','test','fields','commands','jobs']
const reservedTools = ['discuss_video','search_topic','browse_feed','today_readings','read_whale_diary','recall_video_memories','show_settings','show_help','qq_permissions_page','change_setting','suggest_setting']

export function validOption(field, value) {
  if (field?.type === 'boolean') return typeof value === 'boolean'
  return field?.type === 'select' && Array.isArray(field.choices) && field.choices.includes(value)
}

export function buildCatalog(list) {
  const ids=new Set(), names=new Set(), actions=new Set(), tools=new Set(reservedTools)
  function claim(set, key) {
    if (set.has(key)) throw Error('插件注册冲突 '+key)
    set.add(key)
  }
  for (const p of list) {
    const fail = field => { throw Error('插件准入失败 '+(p?.id || '?')+' / '+field) }
    if (!knownFields(p,manifestFields) || p.schema !== 1 || !validId(p.id) || !Object.hasOwn(categories,p.category) || typeof p.defaultEnabled !== 'boolean') fail('manifest')
    for (const k of ['name','description','data','acceptance','test']) if (!nonempty(p[k])) fail(k)
    if (!/^[a-z0-9-]+-test\.mjs$/.test(p.test)) fail('test')
    claim(ids,p.id)
    claim(names,p.name)
    for (const k of ['panels','actions','tools','access']) if (!distinct(p[k]) || !p[k].every(nonempty)) fail(k)
    if (!p.access.length) fail('access')
    const adapter=native.get(p.id)
    if (adapter) {
      if (!['feed','chat','settings','ledger'].includes(p.entry) || p.panels.some(k=>!['account','browsing','tasks','permissions','private','ledger'].includes(k))) fail('native entry')
      if (p.entry!==adapter.entry || p.category!==adapter.category || p.panels.some(k=>!adapter.panels.includes(k))) fail('native adapter')
    } else {
      if (p.defaultEnabled || p.entry!=='command' || p.panels.length || p.actions.length || p.tools.length) fail('extension entry')
      if (p.test!==p.id.replaceAll('_','-')+'-plugin-test.mjs') fail('独立验收文件')
    }
    for (const a of p.actions) claim(actions,a)
    for (const t of p.tools) claim(tools,t)
    const fields=new Map()
    if (!Array.isArray(p.fields ?? [])) fail('fields')
    for (const f of p.fields ?? []) {
      if (!knownFields(f,['key','label','type','choices','default']) || !validId(f.key) || fields.has(f.key) || !nonempty(f.label) || !validOption(f,f.default)) fail('field')
      if (f.type==='select' && (!distinct(f.choices) || f.choices.length>20 || !f.choices.every(v=>nonempty(v) && v.length<=64))) fail('choices')
      fields.set(f.key,f)
    }
    if (!Array.isArray(p.commands ?? []) || (p.entry==='command' && !p.commands?.length)) fail('commands')
    for (const cmd of p.commands ?? []) {
      if (!knownFields(cmd,['name','description','audiences','choices','presentation','controls','run']) || !validId(cmd.name) || !cmd.name.startsWith(p.id+'_') || !nonempty(cmd.description) || typeof cmd.run!=='function' ||
          !distinct(cmd.audiences) || !cmd.audiences.includes('private') || cmd.audiences.some(a=>!['private','qq-owner'].includes(a))) fail('command')
      claim(tools,cmd.name)
      if (cmd.presentation!==undefined && cmd.presentation!=='scorecard') fail('command presentation')
      if (cmd.presentation==='scorecard' && (!knownFields(cmd.controls,['label','placeholder','submit']) || !['label','placeholder','submit'].every(k=>nonempty(cmd.controls[k])))) fail('scorecard controls')
      if (cmd.choices!==undefined && (!distinct(cmd.choices) || !cmd.choices.length || cmd.choices.length>20 || !cmd.choices.every(v=>nonempty(v) && v.length<=64))) fail('command choices')
      claim(actions,p.id+'.'+cmd.name)
    }
    if (!Array.isArray(p.jobs ?? [])) fail('jobs')
    for (const job of p.jobs ?? []) {
      const flag=fields.get(job?.enabledBy)
      if (!knownFields(job,['id','label','enabledBy','intervalMinutes','run']) || !validId(job.id) || !nonempty(job.label) || typeof job.run!=='function' || !Number.isInteger(job.intervalMinutes) ||
          job.intervalMinutes<1 || job.intervalMinutes>10080 || flag?.type!=='boolean' || flag.default!==false) fail('job')
      claim(actions,p.id+'.job.'+job.id)
    }
  }
  return list
}

// Imports and this reviewed list are the only way to ship executable modules.
const extensions = [tidepool,pokedex]
export const plugins=buildCatalog([...builtins,...extensions])
export const pluginById=new Map(plugins.map(p=>[p.id,p]))
export const pluginCommands=new Map(plugins.flatMap(p=>(p.commands ?? []).map(cmd=>[cmd.name,{...cmd,id:p.id,action:p.id+'.'+cmd.name}])))
export const pluginJobs=plugins.flatMap(p=>(p.jobs ?? []).map(job=>({...job,owner:p.id,action:p.id+'.job.'+job.id})))
export const ownsAction=new Map(plugins.flatMap(p=>p.actions.map(a=>[a,p.id])).concat([...pluginCommands.values()].map(c=>[c.action,c.id]),pluginJobs.map(j=>[j.action,j.owner])))
export const ownsTool=new Map(plugins.flatMap(p=>p.tools.map(t=>[t,p.id])).concat([...pluginCommands.values()].map(c=>[c.name,c.id])))
export const enabled=(state,id)=>state.plugins?.[id]?.enabled ?? pluginById.get(id)?.defaultEnabled ?? false
export const generation=(state,id)=>state.plugins?.[id]?.generation || 0
export const roamSince=(state,id)=>state.roaming?.[id] ?? state.activity.roam
export function pluginOptions(state,id) {
  return Object.fromEntries((pluginById.get(id)?.fields ?? []).map(f=>[f.key,state.plugins?.[id]?.options?.[f.key] ?? f.default]))
}
export function catalogView(state) {
  return plugins.map(({id,name,category,description,entry,panels,access,data,commands,fields})=>({
    id,name,category,description,entry,panels,access,data,enabled:enabled(state,id),command:commands?.[0]?.name,
    fields:fields ?? [],options:pluginOptions(state,id),choices:commands?.[0]?.choices,presentation:commands?.[0]?.presentation,controls:commands?.[0]?.controls
  }))
}
