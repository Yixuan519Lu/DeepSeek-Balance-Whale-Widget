import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { stageExample } from './fixtures/stage-plugin.mjs'
import { DatabaseSync } from 'node:sqlite'
import { buildCatalog, plugins, catalogView, pluginOptions } from '../lib/whale-plugins.mjs'
import { profileStore, defaults } from '../lib/whale-profile.mjs'
import { activityStore } from '../lib/social-activity.mjs'
import { actionRequest, whaleActions } from '../lib/whale-actions.mjs'
import { availableTools, parseCalls, privateTools } from '../lib/chat-tools.mjs'
import { readForConversation } from '../lib/conversation-reading.mjs'
import example from './fixtures/plugins/shellprobe-example.mjs'

const root=path.resolve(import.meta.dirname,'..')
const noon=Date.parse('2026-12-05T12:00:00+08:00')
const set=(store,change)=>store.update({...change,revision:store.read().revision})
const toggle=(store,id,enabled)=>set(store,{action:'plugin',id,enabled})
const names=tools=>tools.map(t=>t.function.name)
const testDir=()=>fs.mkdtempDisposableSync(path.join(os.tmpdir(),'whale-admission-'))

// Every new module contributes deterministic input, mocked transport and expected evidence.
// Run all declared commands through the real dispatcher, even when their feature suite passes.
async function checkExamples(plugin,cases,{store,actions,dispatch,options,activity}) {
  assert.ok(Array.isArray(cases) && cases.length)
  assert.deepEqual([...new Set(cases.map(c=>c.command))].sort(),plugin.commands.map(c=>c.name).sort())
  for (const c of cases) {
    assert.equal(typeof c.input,'string')
    assert.ok(c.expectedEvidence?.trim())
    const action=plugin.id+'.'+c.command
    let calls=0
    const request=async(...args)=>{calls++;assert.ok(c.request,'unexpected external request');return c.request(...args)}
    const execute=()=>actions.run(action,check=>dispatch({name:c.command,input:c.input},{
      request,check,day:'2026-12-05',at:noon,options:options(store.read(),plugin.id),collectionFor:id=>activity.collection(id,'private'),updateRound:(id,fn)=>activity.updateRound(id,'private',fn)
    }))
    toggle(store,plugin.id,false)
    assert.throws(execute)
    assert.equal(calls,0)
    toggle(store,plugin.id,true)
    const rows=await execute()
    assert.equal(rows[0].summary,c.expectedEvidence)
    assert.equal(calls,c.requests,'declared request count')
  }
}
for (const plugin of plugins.filter(p=>p.entry==='command')) {
  test(plugin.id+' command acceptance examples',async()=>{
    const dir=testDir()
    const activity=activityStore(dir.path)
    try {
      const {default:cases}=await import('./fixtures/plugins/'+plugin.id+'-cases.mjs')
      const store=profileStore(dir.path)
      await checkExamples(plugin,cases,{store,activity,actions:whaleActions(store,()=>noon),dispatch:readForConversation,options:pluginOptions})
    } finally {activity.close();dir.remove()}
  })
}

test('every shipped module has an owner, an implementation and an executable acceptance file',()=>{
  const files=fs.readdirSync(path.join(root,'lib/plugins')).sort()
  assert.deepEqual(files,plugins.map(p=>p.id+'.mjs').sort())
  const actions=whaleActions({read:defaults},()=>noon).list().actions
  for (const plugin of plugins) {
    assert.ok(fs.statSync(path.join(root,'tools',plugin.test)).isFile())
    for (const action of plugin.actions) assert.ok(actions.some(a=>a.id===action),action)
    for (const tool of plugin.tools) assert.ok(names(privateTools).includes(tool),tool)
    if (plugin.entry==='command') {
      const spec=fs.readFileSync(path.join(root,'docs/plugins',plugin.id+'.md'),'utf8')
      for (const heading of ['用户场景','入口与设置','权限与资源','数据与升级','验收场景']) assert.ok(spec.includes('## '+heading),heading)
    }
  }
})

test('invalid, conflicting and implicitly activated candidates fail admission',()=>{
  assert.doesNotThrow(()=>buildCatalog([...plugins,example]))
  for (const bad of [
    {id:undefined},{id:'constructor'},{schema:2},{description:''},{access:[]},{entry:'feed'},{category:'other'},{backgroudJobs:[]},
    {defaultEnabled:true},{test:'whale-life-test.mjs'},{panels:['account']},{actions:['diary']},{tools:['search_topic']},
    {commands:[]},{commands:[{...example.commands[0],name:'browse_feed'}]},
    {commands:[{...example.commands[0],audiences:['private','qq-member']}]},
    {commands:[{...example.commands[0],choices:[]}]},{commands:[{...example.commands[0],choices:['蓝色','蓝色']}]},
    {commands:[{...example.commands[0],presentation:'scorecard'}]},
    {fields:[{key:'mode',type:'select',label:'海岸',choices:['东岸'],default:'西岸'}]},
    {jobs:[{...example.jobs[0],enabledBy:'shore'}]},{jobs:[{...example.jobs[0],intervalMinutes:0}]},
  ]) assert.throws(()=>buildCatalog([...plugins,{...example,...bad}]),/插件/)
  for (const collision of [{...example,id:'bili'},example]) {
    assert.throws(()=>buildCatalog([...plugins,example,collision]),/插件/)
  }
})

test('a legacy SQLite profile retains independent platform controls, history and stale-run protection',async()=>{
  const dir=testDir()
  try {
    const db=new DatabaseSync(path.join(dir.path,'whale-social.sqlite'))
    const old=defaults()
    delete old.plugins
    delete old.roaming
    old.activity.roam=123
    old.persona.name='小圆'
    db.exec('CREATE TABLE profile (id INTEGER PRIMARY KEY,data TEXT NOT NULL)')
    db.prepare('INSERT INTO profile VALUES(1,?)').run(JSON.stringify(old))
    db.close()
    const store=profileStore(dir.path),other=profileStore(dir.path),actions=whaleActions(store,()=>noon)
    assert.ok(catalogView(store.read()).filter(p=>['private','qq','ledger','bili','tieba'].includes(p.id)).every(p=>p.enabled))
    assert.deepEqual(store.read().roaming,{bili:123,tieba:123})
    set(store,{action:'roaming',platform:'tieba',enabled:false})
    assert.deepEqual(other.read().roaming,{bili:123,tieba:0})
    store.recordRead('bili',{id:'BV1234567890',title:'潮汐'})
    const paused=Promise.withResolvers()
    const oldRun=actions.run('watch.bili',async check=>{await paused.promise;check()})
    toggle(other,'bili',false)
    assert.equal(actions.allowed('watch.bili'),false)
    assert.equal(actions.allowed('diary'),true)
    assert.equal(actions.allowed('browse.tieba'),true)
    assert.equal(other.recent()[0].title,'潮汐')
    assert.equal(other.read().persona.name,'小圆')
    const tools=availableTools(other.read(),'private')
    assert.ok(!names(tools).includes('browse_game_chart'))
    assert.ok(names(tools).includes('discuss_video'))
    assert.throws(()=>parseCalls([{function:{name:'search_topic',arguments:JSON.stringify({platform:'bili',query:'潮汐'})}}],tools))
    toggle(other,'bili',true)
    paused.resolve()
    await assert.rejects(oldRun,/已停止/)
    let signal
    const hold=Promise.withResolvers()
    const active=actions.run('watch.bili',()=>actionRequest(async(_,opts)=>{signal=opts.signal;await hold.promise;signal.throwIfAborted()})('mock'))
    toggle(store,'bili',false)
    assert.ok(signal.aborted)
    hold.resolve()
    await assert.rejects(active)
    toggle(store,'tieba',false)
    assert.ok(!names(availableTools(store.read(),'qq-owner')).includes('search_topic'))
    assert.deepEqual(availableTools(store.read(),'qq-member'),[])
    toggle(store,'private',false)
    assert.deepEqual(availableTools(store.read(),'private'),[])
    assert.equal(actions.allowed('chat'),false)
  } finally { dir.remove() }
})

// Stage the candidate in an isolated copy and exercise the same imports the DSH host uses.
// No runtime registry injection or production menu special case is needed.
test('admit an example game from registration through settings, retelling, scheduler, cancellation and restart',async()=>{
  const dir=testDir()
  let runner
  try {
    const load=stageExample(dir.path)
    const [{profileStore},{settingsHandler},{activityStore,activityRunner},{availableTools},{actionRequest}]=await Promise.all(
      ['whale-profile','whale-connections','social-activity','chat-tools','whale-actions'].map(load))
    const store=profileStore(dir.path),activity=activityStore(dir.path)
    const [{whaleActions},{readForConversation},{pluginOptions}]=await Promise.all(['whale-actions','conversation-reading','whale-plugins'].map(load))
    await checkExamples(example,[{command:'shellprobe_pick',input:'蓝',request:async()=>new Response('虎斑贝'),requests:1,expectedEvidence:'东岸 · 蓝 · 虎斑贝'}],
      {store,activity,actions:whaleActions(store,()=>noon),dispatch:readForConversation,options:pluginOptions})
    toggle(store,'shellprobe',false)
    let at=noon, hold
    const hits=[]
    const request=actionRequest(async(url,opts)=>{
      hits.push(url)
      if (url.includes('deepseek.com')) {
        assert.match(opts.body,/西岸 · 蓝 · 虎斑贝/)
        return Response.json({choices:[{message:{content:JSON.stringify({text:'主人，我在西岸捡到了虎斑贝。',cited:[]})}}]})
      }
      if (hold) {hold.started.resolve();await hold.end.promise;opts.signal.throwIfAborted()}
      return new Response('虎斑贝')
    })
    const handler=settingsHandler({store,activity,now:()=>at,request,readBody:async r=>JSON.stringify(r.input),resolveKey:async()=>'fixture'})
    async function invoke(input) {
      const result={writeHead(code){this.code=code},end(data){this.body=JSON.parse(data)}}
      await handler({method:input?'POST':'GET',url:'/?view=plugins',input},result)
      return result
    }
    const play=()=>invoke({action:'playPlugin',command:'shellprobe_pick',input:'蓝'})
    const update=async change=>{
      const res=await invoke({...change,revision:store.read().revision})
      assert.equal(res.code,200,JSON.stringify(res.body))
    }
    const card=() => invoke().then(r=>r.body.plugins.find(p=>p.id==='shellprobe'))
    assert.equal((await card()).category,'game')
    assert.equal((await card()).enabled,false)
    assert.equal((await play()).code,403)
    assert.deepEqual(hits,[])
    await update({action:'plugin',id:'shellprobe',enabled:true})
    for (const audience of ['private','qq-owner']) assert.ok(names(availableTools(store.read(),audience)).includes('shellprobe_pick'))
    assert.ok(!names(availableTools(store.read(),'qq-member')).includes('shellprobe_pick'))
    const option=(key,value)=>({action:'pluginOption',id:'shellprobe',key,value})
    for (const bad of [option('shore','北岸'),option('tides','true'),option('unknown',true)]) {
      assert.equal((await invoke({...bad,revision:store.read().revision})).code,400)
    }
    await update(option('shore','西岸'))
    assert.deepEqual((await play()).body,{text:'主人，我在西岸捡到了虎斑贝。',sources:[],mentions:[]})
    runner=activityRunner({profile:store,store:activity,adapters:{},now:()=>at,request})
    await runner.tick()
    assert.equal(hits.length,2)
    await update(option('tides',true))
    await Promise.all([runner.tick(),runner.tick()])
    assert.equal(hits.filter(h=>h.endsWith('/tide')).length,1)
    at=noon+12*3600000
    await runner.tick()
    assert.equal((await play()).code,409)
    assert.equal(hits.length,3)
    at=noon+24*3600000
    hold={started:Promise.withResolvers(),end:Promise.withResolvers()}
    const pending=play()
    await hold.started.promise
    await update({action:'plugin',id:'shellprobe',enabled:false})
    await update({action:'plugin',id:'shellprobe',enabled:true})
    hold.end.resolve()
    assert.notEqual((await pending).code,200)
    hold=undefined
    assert.equal(hits.length,4)
    await update({action:'plugin',id:'shellprobe',enabled:false})
    await runner.tick()
    assert.equal((await play()).code,403)
    assert.equal(hits.length,4)
    assert.deepEqual(profileStore(dir.path).read().plugins.shellprobe.options,{shore:'西岸',tides:true})
  } finally {runner?.stop();dir.remove()}
})
