import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { activityRunner, activityStore } from '../lib/social-activity.mjs'
import { profileStore } from '../lib/whale-profile.mjs'
import { settingsHandler } from '../lib/whale-connections.mjs'
import { whaleChat } from '../lib/whale-chat.mjs'
import { qqGroupChat } from '../lib/qq-group-chat.mjs'
import { qqGrant } from '../lib/qq-permissions.mjs'
import { callTool, completion } from './chat-model-fixture.mjs'

function fixture(t) {
  const dir=fs.mkdtempDisposableSync(path.join(os.tmpdir(),'whale-shells-'))
  const profile=profileStore(dir.path), activity=activityStore(dir.path)
  t.after(()=>{activity.close();dir.remove()})
  const clock={at:Date.parse('2026-12-05T12:00:00+08:00')}
  const prompts=[]
  const deps={profile,activity,now:()=>clock.at,resolveKey:async()=>'fixture',account:async()=>({binding:'robot'}),
    request:async(url,opts)=>{
      assert.equal(url,'https://api.deepseek.com/chat/completions')
      const prompt=JSON.parse(opts.body)
      prompts.push(prompt)
      if (prompt.response_format) {
        const row=JSON.parse(prompt.messages[1].content)['本次工具材料'][0]
        return completion({content:JSON.stringify({text:row.summary,cited:[]})})
      }
      const input=prompt.messages.at(-1).content
      return completion(callTool('tidepool_pick',{input}))
    }}
  const update=change=>profile.update({...change,revision:profile.read().revision})
  const toggle=enabled=>update({action:'plugin',id:'tidepool',enabled})
  const option=(key,value)=>update({action:'pluginOption',id:'tidepool',key,value})
  async function play(input,overrides={}) {
    const handler=settingsHandler({...deps,...overrides,store:profile,readBody:async()=>JSON.stringify({action:'playPlugin',command:'tidepool_pick',input})})
    const result={writeHead(code){this.code=code},end(raw){this.body=JSON.parse(raw)}}
    await handler({method:'POST'},result)
    return result
  }
  return {dir,profile,activity,clock,prompts,deps,update,toggle,option,play}
}

test('collect all eight shells on two coasts, share the personal album with chat, survive duplicate picks and restart',async t=>{
  const {dir,activity,deps,option,toggle,play,prompts}=fixture(t)
  toggle(true)
  const repeat=await Promise.all([play('蓝色'),play('蓝色')])
  assert.equal(repeat.filter(r=>r.body.text.includes('添了新的一种')).length,1)
  assert.equal(repeat.filter(r=>r.body.text.includes('已经有这一种')).length,1)
  for (const shore of ['东岸','西岸']) {
    option('shore',shore)
    for (const color of ['蓝色','白色','粉色','金色']) assert.equal((await play(color)).code,200)
  }
  assert.match((await play('随手捡')).body.text,/西岸.*8\/8/)
  assert.equal(prompts.length,11)
  const reply=await whaleChat(deps)({message:'翻图鉴'})
  assert.match(reply.text,/8\/8.*潮纹扇贝.*虎斑贝/)
  assert.ok(prompts.at(-2).tools.some(tool=>tool.function.name==='tidepool_pick'))
  toggle(false)
  activity.close()
  const reopened=activityStore(dir.path)
  try {assert.equal(reopened.collection('tidepool','private').list().length,8)} finally {reopened.close()}
  toggle(true)
  assert.match((await play('翻图鉴')).body.text,/8\/8/)
})

test('closed, asleep, invalid choice, missing model key and a toggle during key lookup leave an empty album',async t=>{
  const {activity,clock,prompts,toggle,play}=fixture(t)
  assert.equal((await play('白色')).code,403)
  toggle(true)
  assert.equal((await play('蓬莱')).code,400)
  assert.equal((await play('白色',{resolveKey:async()=>''})).code,422)
  clock.at+=12*3600000
  assert.equal((await play('白色')).code,409)
  clock.at+=12*3600000
  assert.equal((await play('白色',{resolveKey:async()=>{toggle(false);toggle(true);return 'fixture'}})).code,409)
  assert.deepEqual(activity.collection('tidepool','private').list(),[])
  assert.equal(prompts.length,0)
})

test('only QQ owners can play and group albums are scoped to bot and group',async t=>{
  const {deps,profile,prompts,toggle,update,play}=fixture(t)
  toggle(true)
  update({action:'activity',channel:'qq',enabled:true})
  const respond=qqGroupChat(deps)
  async function say(appId,group,member,text) {
    const event={appId,group,member,text,binding:'robot'}
    event.token=qqGrant(profile.read(),event).token
    event.scope=JSON.stringify([appId,group,member,event.token])
    return respond(event,[],()=>true)
  }
  for (const [appId,group] of [['42','a'],['42','b'],['43','a']]) update({action:'qqGrant',appId,group,member:'owner',role:'owner'})
  assert.match(await say('42','a','guest','金色'),/当前权限不支持/)
  assert.equal(prompts[0].tools,undefined)
  assert.match(await say('42','a','owner','蓝色'),/潮纹扇贝/)
  assert.match(await say('42','a','owner','翻图鉴'),/1\/8/)
  for (const [appId,group] of [['42','b'],['43','a']]) assert.match(await say(appId,group,'owner','翻图鉴'),/还是空的/)
  assert.match((await play('翻图鉴')).body.text,/还是空的/)
})

test('opt-in tide notes use the shared clock, stay local, and pause together with the game',async t=>{
  const {activity,profile,clock,deps,option,toggle}=fixture(t)
  const runner=activityRunner({profile,store:activity,adapters:{},now:deps.now,request:()=>assert.fail('unexpected tide traffic')})
  const note=()=>activity.snapshot(false).jobs.find(job=>job.id==='tidepool.job.tide')
  try {
    toggle(true)
    await runner.tick()
    assert.equal(note(),undefined)
    option('tides',true)
    await runner.tick()
    const first=note()
    assert.match(first.status,/东岸模拟退潮/)
    clock.at+=29*60000
    await runner.tick()
    assert.deepEqual(note(),first)
    clock.at+=60000
    await runner.tick()
    const latest=note()
    assert.match(latest.status,/低潮/)
    clock.at+=12*3600000
    await runner.tick()
    clock.at+=12*3600000
    toggle(false)
    await runner.tick()
    assert.deepEqual(note(),latest)
    assert.deepEqual(activity.collection('tidepool','private').list(),[])
  } finally {runner.stop()}
})
