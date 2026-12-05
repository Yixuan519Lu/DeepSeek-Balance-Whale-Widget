import assert from 'node:assert/strict'
import { test } from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { activityStore } from '../lib/social-activity.mjs'
import { profileStore } from '../lib/whale-profile.mjs'
import { dailyInterestReview } from '../lib/interest-learning.mjs'
import { readingCleanup } from '../lib/reading-cleanup.mjs'
import { beijingDay } from '../lib/accounting.mjs'

const noon=Date.parse('2026-12-04T12:00:00+08:00'),day=86400000
function fixture(t) {
  t.mock.timers.enable({apis:['Date'],now:noon})
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'whale-interests-'))
  const profile=profileStore(dir),activity=activityStore(dir),calls=[]
  let key='fixture',reply
  const request=async(_,opts)=>{
    const messages=JSON.parse(opts.body).messages
    const input=JSON.parse(messages[1].content)
    calls.push(input)
    const out=reply?await reply(input):{decisions:input.readings.map((r,index)=>({index,tags:[{
      topic:r.platform==='bili'?'冬季认星':'拍星轨',reason:'我想再看看换个角度怎么找到北极星。'}]}))}
    return Response.json({choices:[{message:{content:JSON.stringify(out)}}]})
  }
  const reviewer=()=>dailyInterestReview({profile,activity,resolveKey:async()=>key,request})
  const post=(id,description,origin='background')=>{
    const row={id,title:'第'+id+'篇观星笔记',topic:'摄影',description,url:'https://tieba.baidu.com/p/'+id}
    if (origin==='manual') profile.recordRead('tieba',row)
    else activity.remember('tieba',row,Date.now(),origin)
  }
  const video=(id,origin,legacy=false)=>{
    const data={bvid:id,title:'冬夜的星星',marks:[{kind:'字幕',note:'用猎户座定位。',at:12}],
      topic:'冬季认星',insight:'试着看星座',origin}
    if (!legacy) data.interestCandidates=[{topic:data.topic,reason:'我想照着星图去看。',evidence:'用猎户座定位。'}]
    activity.life.save(data,beijingDay(Date.now()),Date.now())
  }
  t.after(()=>{activity.close();fs.rmSync(dir,{recursive:true,force:true})})
  return {profile,activity,calls,reviewer,post,video,clean:readingCleanup(dir),
    setKey:v=>{key=v},setReply:v=>{reply=v},advance:ms=>t.mock.timers.tick(ms)}
}

test('short Tieba excerpts wait, discoveries and group work stay out; one awake batch per Beijing day survives restart',async t=>{
  const f=fixture(t),ledger=f.activity.interests
  const review=f.reviewer()
  await review()
  f.post('1','')
  f.post('2','主人搜索结果'.repeat(20),'chat')
  f.activity.rememberGroup({appId:'42',group:'g'},'tieba',{id:'5',title:'群里的线索',description:'只在群里出现'.repeat(20),url:''},Date.now())
  for (const [i,word] of ['星轨方向','快门时间'].entries()) f.post(String(i+10),word.repeat(8))
  f.post('10','聊天搜索再次命中的帖子标题','chat')
  await review()
  assert.equal(f.calls.length,0)
  f.post('12','寻找北极星'.repeat(8),'manual')
  f.setKey('')
  await review()
  assert.equal(ledger.attempted(beijingDay(noon)),false)
  f.setKey('fixture')
  f.advance(12*3600000)
  await review()
  assert.equal(f.calls.length,0)
  f.advance(8*3600000)
  await Promise.all([review(),f.reviewer()()])
  assert.equal(f.calls.length,1)
  assert.match(f.calls[0].persona.markdown,/性格与日常/)
  assert.deepEqual(f.calls[0].readings.map(r=>r.title).sort(),['第10篇观星笔记','第11篇观星笔记','第12篇观星笔记'])
  assert.ok(f.calls[0].readings.some(r=>r.material==='星轨方向'.repeat(8) && r.autonomous))
  assert.equal(ledger.topics('tieba')[0].count,3)
  f.video('BV1234567890','background',true)
  f.video('BV1234567891','chat')
  f.activity.close()
  await f.reviewer()()
  assert.equal(f.calls.length,1)
  f.advance(day)
  await f.reviewer()()
  assert.equal(f.calls.length,2)
  assert.deepEqual(ledger.topics('bili').map(t=>[t.topic,t.count]),[['冬季认星',2]])
  f.advance(day)
  await review()
  assert.equal(f.calls.length,2)
  const dayOfVideos=beijingDay(Date.now()-2*day)
  const preview=f.clean({action:'previewReadCleanup',day:dayOfVideos})
  f.clean({action:'deleteReadCleanup',day:dayOfVideos,selected:[preview.rows.find(r=>r.platform==='bili').key]})
  assert.deepEqual(ledger.topics('bili'),[])
})

test('manual repeats cannot promote a topic; suppression persists, and removing evidence during review cannot restore it',async t=>{
  const f=fixture(t),ledger=f.activity.interests,review=f.reviewer()
  const long='在同一地点比较不同曝光时间记录的星轨。'.repeat(5)
  f.post('10',long,'manual')
  f.post('10',long)
  await review()
  assert.equal(f.calls[0].readings.length,1)
  assert.deepEqual(ledger.topics('tieba'),[])
  f.post('11',long+'再去山上试。','manual')
  f.advance(day)
  await review()
  assert.equal(ledger.topics('tieba')[0].count,2)
  ledger.hide('tieba','拍星轨',true)
  f.activity.close()
  assert.deepEqual(ledger.topics('tieba'),[])
  ledger.hide('tieba','拍星轨',false)
  const remove=id=>{
    const filter={scope:'manual',platform:'tieba',keyword:'第'+id+'篇'}
    const {rows}=f.clean({action:'previewReadCleanup',...filter})
    f.clean({action:'deleteReadCleanup',...filter,selected:[rows[0].key]})
  }
  remove('11')
  assert.deepEqual(ledger.topics('tieba'),[])
  f.post('12',long,'manual')
  f.advance(day)
  f.setReply(({readings})=>{
    remove('12')
    return {decisions:readings.map((_,index)=>({index,tags:[{topic:'拍星轨',reason:'想看星星。'}]}))}
  })
  await review()
  assert.deepEqual(ledger.topics('tieba'),[])
})

test('an interrupted or malformed review consumes one attempt, retains pending evidence and never publishes while asleep',async t=>{
  const f=fixture(t),review=f.reviewer(),ledger=f.activity.interests
  f.video('BV1234567890','background')
  f.video('BV1234567891','manual')
  f.setReply(()=>({decisions:[]}))
  await review();await review()
  assert.equal(f.calls.length,1)
  assert.deepEqual(ledger.topics('bili'),[])
  f.advance(day)
  f.setReply(({readings})=>{
    f.advance(12*3600000)
    return {decisions:readings.map((_,index)=>({index,tags:[{topic:'冬季认星',reason:'想继续看。'}]}))}
  })
  await assert.rejects(review(),/小被窝/)
  assert.deepEqual(ledger.topics('bili'),[])
  f.advance(8*3600000)
  f.setReply(null)
  await review()
  assert.equal(f.calls.length,3)
  assert.equal(ledger.topics('bili')[0].count,2)
})
