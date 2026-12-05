import { randomInt } from 'node:crypto'
import records from '../data/pokemon-dex.json' with { type: 'json' }

const stats=['HP','攻击','防御','特攻','特防','速度']
const limit=10
const national='全国图鉴', kanto='第一世代'
const rules='属性组合相同算命中，只重合一项算近似。单项种族值相差 10 以内、总和相差 30 以内、世代相邻算近似。箭头指向谜底。'
const welcome='我藏好了一只宝可梦。先报个名字试试？你有 10 次机会。'
const dex=new Map(records.map(([id,name,traditional,english,generation,types,values])=>[id,{
  id,name,traditional,english,generation,types,values,total:values.reduce((sum,n)=>sum+n,0)
}]))
const key=s=>s.normalize('NFKD').toLowerCase().replace(/\p{M}/gu,'').replace(/[ .’'‐‑-]/gu,'')
const names=new Map()
for (const entry of dex.values()) {
  for (const name of [entry.name,entry.traditional,entry.english]) names.set(key(name),entry)
}

function identify(text) {
  const number=/^#?(\d{1,4})$/.exec(text.normalize('NFKC'))
  return number?dex.get(Number(number[1])):names.get(key(text))
}
function suggest(text) {
  const prefix=key(text)
  if (!prefix) return []
  return [...dex.values()].filter(p=>[p.name,p.traditional,p.english].some(n=>key(n).includes(prefix))).slice(0,5).map(p=>p.name)
}
function numeric(label,value,target,tolerance) {
  const delta=target-value
  return {label,value:String(value),state:delta===0?'命中':Math.abs(delta)<=tolerance?'近似':'不符',direction:delta>0?'↑':delta<0?'↓':''}
}
export function comparePokemon(guess,target) {
  const common=guess.types.filter(t=>target.types.includes(t))
  const exact=common.length===guess.types.length && common.length===target.types.length
  const typing={label:'属性',value:guess.types.join(' / '),state:exact?'命中':common.length?'近似':'不符',
    detail:!exact && common.length?'含「'+common.join('、')+'」':''}
  return [typing,numeric('世代',guess.generation,target.generation,1),numeric('总和',guess.total,target.total,30),
    ...stats.map((name,i)=>numeric(name,guess.values[i],target.values[i],10))]
}
function fresh(range,previous) {
  const pool=records.filter(row=>row[0]!==previous && (range!==kanto || row[4]===1))
  return {target:pool[randomInt(pool.length)][0],range,guesses:[]}
}
function finished(round) {
  return round && (round.guesses.includes(round.target) || round.guesses.length>=limit)
}
function board(round,caption,suggestions=[],focusId) {
  const target=round && dex.get(round.target)
  const history=(round?.guesses ?? []).map(id=>({name:dex.get(id).name,clues:comparePokemon(dex.get(id),target)}))
  const focus=focusId===undefined?history.at(-1):history.find(row=>row.name===dex.get(focusId).name)
  const marks=focus ? focus.clues.map(c=>c.label+' '+c.value+' '+c.state+(c.detail?'（'+c.detail+'）':'')+c.direction).join('；') : ''
  const comparison=focus?focus.name+'｜'+marks:''
  return {caption,rules,history,comparison,focus:focus?.name,suggestions,progress:'已猜 '+history.length+'/'+limit,
    range:round?.range,next:finished(round)?'下一题':undefined}
}
function reply(round,caption,suggestions,focusId) {
  const card=board(round,caption,suggestions,focusId)
  return {summary:[caption,card.comparison,...card.suggestions].filter(Boolean).join('\n'),board:card}
}
function ending(round) {
  const name=dex.get(round.target).name
  return round.guesses.includes(round.target)?'猜中了，就是'+name+'！一共用了 '+round.guesses.length+' 次。':'十次机会用完了，这题我藏的是'+name+'。'
}
async function play({input,options,round,check}) {
  await check()
  const text=input.trim()
  return round(current=>{
    if (!text || text==='查看进度') {
      if (!current) {
        const state=fresh(options.range)
        return {state,result:reply(state,welcome)}
      }
      const caption=finished(current)?ending(current):current?.guesses.length?'接着猜吧，上次的线索还在。':welcome
      return {result:reply(current,caption)}
    }
    if (text==='下一题') {
      if (current && !finished(current)) return {result:reply(current,'这题还在，接着猜一个名字吧。')}
      const state=fresh(options.range,current?.target)
      return {state,result:reply(state,'新题准备好了，你想先猜谁？')}
    }
    if (finished(current)) return {result:reply(current,ending(current)+' 想再玩可以选「下一题」。')}
    const guess=identify(text)
    if (!guess) return {result:reply(current,'我没认出这个名字。可以用简繁中文、英文或全国图鉴编号，这次不计数。',suggest(text))}
    if (current?.guesses.includes(guess.id)) return {result:reply(current,'你已经猜过'+guess.name+'了，这次不计数。',[],guess.id)}
    const state=current ?? fresh(options.range)
    state.guesses.push(guess.id)
    const caption=finished(state)?ending(state):'我把'+guess.name+'和谜底对过了，还剩 '+(limit-state.guesses.length)+' 次。'
    return {state,result:reply(state,caption)}
  })
}

export default {
  schema:1,id:'pokedex',category:'game',name:'猜宝可梦',description:'报一个宝可梦名字，从属性和六项种族值里找出谜底。',
  entry:'command',defaultEnabled:false,panels:[],actions:[],tools:[],access:['本地宝可梦图鉴','当前个人或 QQ 群的猜谜进度'],
  data:'每个范围仅在 SQLite 保存当前谜底、题库范围和最多十个已猜编号。',
  acceptance:'双属性按集合比对；数值显示方向和接近程度；刷新续局，群与个人谜底各自保存。',
  test:'pokedex-plugin-test.mjs',
  fields:[{key:'range',label:'新题的谜底范围',type:'select',choices:[national,kanto],default:national}],
  commands:[{name:'pokedex_guess',presentation:'scorecard',controls:{label:'宝可梦名字或全国图鉴编号',placeholder:'皮卡丘、Pikachu 或 #25',submit:'猜一只'},description:'玩猜宝可梦。把玩家猜的单个宝可梦名字或全国图鉴编号交给工具；开场或回顾传“查看进度”，明确想再玩一题传“下一题”。',
    audiences:['private','qq-owner'],run:play}],
}
