import assert from 'node:assert/strict'
import { test } from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import { activityStore, activityRunner } from '../lib/social-activity.mjs'
import { profileStore } from '../lib/whale-profile.mjs'
import { feedReader } from '../lib/social.mjs'
import { biliAdapter, replyGenerator } from '../lib/social-messages.mjs'
import { qqAdapter, qqCallback } from '../lib/qq-messages.mjs'
import { tiebaAdapter } from '../lib/tieba-messages.mjs'

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'whale-activity-test-'))
  const profile = profileStore(dir)
  const store = activityStore(dir)
  function toggle(channel,enabled) {
    return profile.update({ action:'activity', revision:profile.read().revision, channel, enabled })
  }
  t.after(() => { store.close(); fs.rmSync(dir,{recursive:true,force:true}) })
  return {dir,profile,store,toggle}
}

test('idle by default, roaming persists, ranks items and coalesces simultaneous requests', async t => {
  const {profile,store,toggle,dir} = fixture(t)
  let calls = 0
  const browse = feedReader(async url => {
    calls++
    await new Promise(resolve => setImmediate(resolve))
    return Response.json(url.includes('bilibili') ? {code:0,data:{list:[
      {bvid:'BV1234567890',title:'other'}, {bvid:'BV1234567891',title:'cats'},
    ]}} : {data:{bang_topic:{topic_list:[{topic_id:42,topic_name:'hello'}]}}})
  })
  const runner = activityRunner({profile,store,browse,adapters:{}})
  try {
    await runner.tick()
    assert.equal(calls,0)
    toggle('roam',true)
    profile.update({action:'platform',revision:profile.read().revision,platform:'bili',interests:'cats',drafts:true})
    await Promise.all([runner.tick(),runner.tick(),browse('tieba')])
    assert.equal(calls,2)
    assert.deepEqual(new Set(store.snapshot().finds.map(f => f.title)),new Set(['hello','cats']))
    const afterRestart = activityStore(dir)
    try { assert.equal(afterRestart.due('roam',1800000,Date.now()),false) } finally { afterRestart.close() }
  } finally { runner.stop() }
})

test('only fresh events are answered, once across restarts, in the same conversation', async t => {
  const {profile,store,toggle,dir} = fixture(t)
  const start = toggle('qq',true).activity.qq
  for (const member of ['a', 'b']) profile.update({ action: 'qqGrant', revision: profile.read().revision, appId: '42', group: 'g', member, role: 'chat' })
  let at = start + 1000
  const event = { channel:'qq',id:'e1',scope:'42/g/a', appId:'42',group:'g',member:'a',at,text:'hi' }
  const prompts = [], sent = []
  const adapter = { send: async (e,text) => sent.push([e.id,text]), respond: async (e,h) => { prompts.push(h); return 'hello' } }
  const runner = activityRunner({profile,store,adapters:{},now:()=>at})
  try {
    await runner.reply({...event,id:'stale',at:start-1},adapter)
    await Promise.all([runner.reply(event,adapter),runner.reply(event,adapter)])
    at += 6000
    await runner.reply({...event,at,id:'e2'},adapter)
    await runner.reply({...event,at,id:'e3',member:'b',scope:'42/g/b'},adapter)
    assert.equal(prompts[1][0].incoming,'hi')
    assert.deepEqual(prompts[2],[])
    assert.equal(sent.length,3)
    const reopened = activityStore(dir)
    try { assert.equal(reopened.reserve(event,at+10000),false) } finally { reopened.close() }
  } finally { runner.stop() }
})

test('disabling a channel during generation cancels sending; rolling quota survives concurrent attempts', async t => {
  const {profile,store,toggle} = fixture(t)
  const at = toggle('bili',true).activity.bili+1000
  const event = {channel:'bili',id:'e',scope:'a',at,text:'x'}
  const runner = activityRunner({profile,store,adapters:{},now:()=>at,generate:async () => { toggle('bili',false); return 'draft' }})
  try {
    await runner.reply(event,{send:()=>assert.fail('disabled')})
    assert.equal(store.snapshot().replies[0].state,'已取消')
    for (let i=0;i<19;i++) {
      const e={...event,id:String(i),scope:String(i)}
      assert.equal(store.reserve(e,at),true)
      store.finish(e,'已发送','OK')
    }
    assert.equal(store.reserve({...event,id:'over',scope:'over'},at),false)
  } finally { runner.stop() }
})

test('Bilibili routes mentions and replies to the received video comment; account changes block delivery', async () => {
  const row = {at_time:10,user:{mid:2},item:{source_content:'hello',subject_id:50,source_id:12,root_id:11,business_id:1}}
  const result = []
  let value='session'
  const adapter = biliAdapter(async k => k.endsWith('CSRF') ? 'f'.repeat(32) : value, async (url,options) => {
    if (url.endsWith('/nav')) return Response.json({code:0,data:{isLogin:true,mid:1}})
    if (url.includes('/msgfeed/')) return Response.json({code:0,data:{items:[row,{...row,user:{mid:1}}]}})
    result.push(Object.fromEntries(options.body))
    return Response.json({code:0,data:{rpid:23}})
  })
  const events=await adapter.poll(1)
  assert.equal(events.length,2)
  assert.equal(events[0].id,events[1].id)
  await adapter.send(events[0],'OK')
  assert.deepEqual([result[0].oid,result[0].root,result[0].parent],['50','11','12'])
  value='another'
  await assert.rejects(adapter.send(events[0],'oops'),/更换/)
  assert.equal(result.length,1)
})

test('QQ verifies signed callbacks, ignores plain group messages and replies to the original message ID', async () => {
  const appId='42', appSecret='a'.repeat(32)
  const time=Date.now(), stamp=String(Math.floor(time/1000))
  const privateKey=createPrivateKey({key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),Buffer.from(appSecret)]),format:'der',type:'pkcs8'})
  const outgoing=[], received=[]
  const qq=qqAdapter(async name => name.endsWith('APP_ID') ? appId : appSecret,async (url,opts) => {
    if (url.includes('getAppAccessToken')) return Response.json({access_token:'token',expires_in:600})
    outgoing.push([url,JSON.parse(opts.body)])
    return Response.json({id:'result'})
  })
  function callback(body,valid=true) {
    const raw=Buffer.from(JSON.stringify(body))
    return qqCallback({account:qq.account,enabled:()=>true,now:()=>time,reply:e=>received.push(e),raw,
      headers:{'x-signature-timestamp':stamp,'x-signature-ed25519':valid?sign(null,Buffer.concat([Buffer.from(stamp),raw]),privateKey).toString('hex'):''}})
  }
  const challenge={op:13,d:{event_ts:stamp,plain_token:'xyz'}}
  assert.equal((await callback(challenge,false))[0],403)
  const [,answer]=await callback(challenge)
  assert.ok(verify(null,Buffer.from(stamp+'xyz'),createPublicKey(privateKey),Buffer.from(answer.signature,'hex')))
  const d={id:'m1',group_openid:'g',author:{member_openid:'p'},timestamp:new Date(time).toISOString(),content:'hi'}
  await callback({op:0,t:'GROUP_MESSAGE_CREATE',d})
  assert.equal(received.length,0)
  const mentions = [{ member_openid: 'target', member_nickname: '小明', scope: 'single' }]
  await callback({op:0,t:'GROUP_AT_MESSAGE_CREATE',d:{ ...d, mentions }})
  assert.deepEqual(received[0].mentions, mentions)
  assert.equal(received[0].member, 'p')
  await qq.send(received[0],'hello')
  assert.deepEqual(outgoing,[['https://api.bot.qq.com/v2/groups/g/messages',{content:'hello',msg_type:0,msg_id:'m1',msg_seq:1}]])
})

test('Tieba threads, floors and sub-replies select distinct targets and require a post receipt', async () => {
  const encoded=[]
  const encode = name => args => { encoded.push([name,args]); return Buffer.from('data') }
  const codec = async () => ({encodeAddPost:encode('post'),encodeAddFloor:encode('floor'),parseAddPostResponse:()=>({errno:0,pid:'73'})})
  const row={channel:'tieba',tid:'70',fid:'42',kw:'test',root:'71',pid:'72',uid:'6',nickname:'m',portrait:'p'}
  const adapter=tiebaAdapter(async ()=>'session',async url => url.endsWith('/tbs') ?
    Response.json({is_login:1,tbs:'t'}) : new Response('data'),async ()=>['THREAD','POST','COMMENT'].map(kind=>({...row,kind})),codec)
  for(const e of await adapter.poll(0)) await adapter.send(e,'hello')
  assert.deepEqual(encoded.map(([name,args])=>[name,args.subPostId]),[['floor',''],['post',''],['post','72']])
  assert.equal(encoded[2][1].quoteId,'71')
  assert.match(encoded[2][1].content,/回复.*hello/)
})

test('public reply generation supplies only same-platform style rules and public reading extracts',async()=>{
  let payload
  const generate=replyGenerator(async()=>'test',async (_url,opts)=>{
    payload=JSON.parse(opts.body)
    return Response.json({choices:[{message:{content:'hello'}}]})
  })
  const output=await generate({persona:{name:'W'},memories:[{platform:'bili',rule:'bilibili only'},{platform:'qq',rule:'be brief'}]},
    {channel:'qq',text:'hey'},[],[{title:'cats',description:'news',private:'hidden'}])
  assert.equal(output,'【AI鲸鱼】hello')
  assert.match(JSON.stringify(payload),/be brief/)
  assert.doesNotMatch(JSON.stringify(payload),/bilibili only|hidden/)
})

test('published Tieba codec encodes a reply and decodes a post receipt', {skip: !process.env.DSHW_TEST_TIEBA_CODEC}, async () => {
  const row = {channel:'tieba',kind:'POST',tid:'70',fid:'42',kw:'test',root:'71',pid:'71',uid:'6'}
  const adapter = tiebaAdapter(async () => 'fixture', async (url, opts) => {
    if (url.endsWith('/tbs')) return Response.json({is_login:1,tbs:'fixture'})
    assert.equal(url, 'https://tiebac.baidu.com/c/c/post/add?cmd=309731&format=protobuf')
    assert.ok(opts.body.get('data').size > 0)
    return new Response(Uint8Array.from([18,4,26,2,55,51]))
  }, async () => [row])
  const [event] = await adapter.poll(0)
  await adapter.send(event,'test only')
})
