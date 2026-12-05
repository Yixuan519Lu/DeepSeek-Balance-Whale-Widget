import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { comparePokemon } from '../lib/plugins/pokedex.mjs'
import records from '../lib/data/pokemon-dex.json' with {type:'json'}
import { activityStore } from '../lib/social-activity.mjs'
import { profileStore } from '../lib/whale-profile.mjs'
import { settingsHandler } from '../lib/whale-connections.mjs'
import { whaleChat } from '../lib/whale-chat.mjs'
import { qqGroupChat } from '../lib/qq-group-chat.mjs'
import { qqGrant } from '../lib/qq-permissions.mjs'
import { completion,callTool } from './chat-model-fixture.mjs'

const first='第一世代', all='全国图鉴'
function fixture(t) {
  const dir=fs.mkdtempDisposableSync(path.join(os.tmpdir(),'whale-puzzle-'))
  const profile=profileStore(dir.path),activity=activityStore(dir.path)
  const clock={at:Date.parse('2026-12-05T12:00:00+08:00')}
  const update=change=>profile.update({...change,revision:profile.read().revision})
  const toggle=enabled=>update({action:'plugin',id:'pokedex',enabled})
  const state=(scope='private')=>activity.updateRound('pokedex',scope,current=>({result:current}))
  const seed=(target,scope='private')=>activity.updateRound('pokedex',scope,()=>({state:{range:all,target,guesses:[]}}))
  function host(db) {
    const handle=settingsHandler({store:profile,activity:db,now:()=>clock.at,
      readBody:async req=>JSON.stringify({action:'playPlugin',command:'pokedex_guess',input:req.input}),
      resolveKey:()=>assert.fail('local game requested a key'),request:()=>assert.fail('local game made network request')})
    return async input=>{
      const response={writeHead(code){this.code=code},end(raw){this.data=JSON.parse(raw)}}
      await handle({method:'POST',input},response)
      return response
    }
  }
  const play=host(activity)
  t.after(()=>{activity.close();dir.remove()})
  return {activity,profile,dir,clock,host,state,seed,play,update,toggle}
}

test('the factual snapshot is complete and contains exactly six current base stats per default species',()=>{
  assert.equal(records.length,1025)
  assert.equal(new Set(records.map(r=>r[0])).size,records.length)
  for (const [id,zh,tw,en,gen,types,values] of records) {
    assert.ok(id>=1 && zh && tw && en && gen>=1 && gen<=9)
    assert.ok(types.length>=1 && types.length<=2 && new Set(types).size===types.length)
    assert.ok(values.length===6 && values.every(n=>Number.isInteger(n) && n>0))
  }
  assert.deepEqual(records[24],[25,'皮卡丘','皮卡丘','Pikachu',1,['电'],[35,55,40,50,50,90]])
})

test('nine comparisons apply inclusive near thresholds, target direction and order-independent typing',()=>{
  const reference={types:['水','地面'],generation:4,total:500,values:[50,80,100,70,90,110]}
  const candidate={types:['地面','水'],generation:3,total:470,values:[50,70,111,81,80,120]}
  const clues=comparePokemon(candidate,reference)
  assert.deepEqual(clues.map(c=>c.label),['属性','世代','总和','HP','攻击','防御','特攻','特防','速度'])
  assert.deepEqual(clues.map(c=>c.state),['命中','近似','近似','命中','近似','不符','不符','近似','近似'])
  assert.deepEqual(clues.slice(1).map(c=>c.direction),['↑','↑','','↑','↓','↓','↑','↓'])
  const different=comparePokemon({...candidate,generation:6,total:531,types:['地面']},reference)
  assert.equal(different[0].detail,'含「地面」')
  assert.deepEqual(different.slice(0,3).map(c=>c.state),['近似','不符','不符'])
  assert.equal(comparePokemon({...candidate,types:['火']},reference)[0].state,'不符')
})

test('unknown guesses, alternatives and duplicate aliases preserve a hidden round across clients and restarts',async t=>{
  const {activity,dir,clock,host,state,seed,play,toggle}=fixture(t)
  assert.equal((await play('Pikachu')).code,403)
  assert.equal(state(),null)
  toggle(true)
  seed(6)
  const suggestions=(await play('尼多')).data.board
  assert.ok(suggestions.suggestions.includes('尼多兰') && suggestions.suggestions.includes('尼多朗'))
  assert.deepEqual(state().guesses,[])
  const second=activityStore(dir.path)
  try {
    const out=await Promise.all([play('＃００２５'),host(second)('pIkAcHu')])
    assert.deepEqual(state().guesses,[25])
    assert.equal(out.filter(r=>r.data.text.includes('不计数')).length,1)
    for (const {data} of out) {
      assert.doesNotMatch(JSON.stringify(data),/喷火龙|Charizard|"target"/)
      assert.equal(data.board.history[0].clues.length,9)
      assert.equal(data.board.history[0].clues[2].value,'320')
    }
    clock.at+=12*3600000
    assert.equal((await play('妙蛙种子')).code,409)
    clock.at+=12*3600000
    toggle(false);toggle(true)
    activity.close()
    assert.equal((await host(second)('查看进度')).data.board.history.length,1)
    assert.equal((await play('下一题')).data.board.history.length,1)
    assert.match((await play('噴火龍')).data.text,/猜中了，就是喷火龙/)
    assert.equal((await play('皮卡丘')).data.board.next,'下一题')
  } finally {second.close()}
})

test('species with identical clues are distinct guesses',async t=>{
  const {play,toggle,seed}=fixture(t)
  toggle(true);seed(266)
  const {data:{board}}=await play('盾甲茧')
  assert.ok(board.history[0].clues.every(clue=>clue.state==='命中'))
  assert.equal(board.next,undefined)
  assert.doesNotMatch(board.caption,/甲壳茧/)
  assert.match((await play('甲壳茧')).data.board.caption,/猜中了，就是甲壳茧/)
})

test('tenth distinct miss reveals the solution and the next round adopts the saved answer range',async t=>{
  const {play,toggle,seed,state,update}=fixture(t)
  toggle(true);seed(1025)
  update({action:'pluginOption',id:'pokedex',key:'range',value:first})
  for (let id=1;id<=10;id++) {
    const {data:{board}}=await play(String(id))
    assert.equal(board.range,all)
    assert.equal(board.history.length,id)
    assert.equal(Boolean(board.next),id===10)
    assert.equal(board.caption.includes(records.at(-1)[1]),id===10)
  }
  const {data:{board}}=await play('下一题')
  assert.equal(board.range,first)
  assert.deepEqual(board.history,[])
  assert.ok(state().target>=1 && state().target<=151)
  const chosen=state().target
  await play('下一题')
  assert.equal(state().target,chosen)
})

test('private and QQ turns return accurate clues, isolate different bots and groups, and withhold the hidden answer from the model',async t=>{
  const {activity,profile,clock,toggle,seed,state,update}=fixture(t)
  toggle(true)
  const prompts=[]
  const deps={profile,activity,now:()=>clock.at,account:async()=>({binding:'bot'}),resolveKey:async()=>'fixture',
    request:async(url,{body})=>{
      assert.equal(url,'https://api.deepseek.com/chat/completions')
      const payload=JSON.parse(body);prompts.push(payload)
      if (payload.response_format) return completion({content:JSON.stringify({text:'看看速度这一格。',cited:[]})})
      return completion(callTool('pokedex_guess',{input:'皮卡丘'}))
    }}
  seed(6)
  const answer=await whaleChat(deps)({message:'玩猜宝可梦，我猜皮卡丘'})
  assert.match(answer.text,/速度 90 近似↑/)
  assert.doesNotMatch(JSON.stringify(prompts),/喷火龙|Charizard/)
  update({action:'activity',channel:'qq',enabled:true})
  const group=qqGroupChat(deps)
  async function say(appId,room,member) {
    const event={appId,group:room,member,text:'我猜皮卡丘',binding:'bot'}
    event.token=qqGrant(profile.read(),event).token
    event.scope=JSON.stringify([appId,room,member,event.token])
    return group(event,[],()=>true)
  }
  assert.match(await say('42','a','guest'),/当前权限不支持/)
  assert.equal(prompts.at(-1).tools,undefined)
  const scopes=[['42','a'],['42','b'],['43','a']]
  for (const [index,[appId,room]] of scopes.entries()) {
    const scope=JSON.stringify([appId,room])
    assert.equal(state(scope),null)
    update({action:'qqGrant',appId,group:room,member:'owner',role:'owner'})
    seed(index+1,scope)
    assert.match(await say(appId,room,'owner'),/皮卡丘｜属性 电 不符/)
    assert.deepEqual(state(scope).guesses,[25])
  }
  assert.deepEqual(state().guesses,[25])
})
