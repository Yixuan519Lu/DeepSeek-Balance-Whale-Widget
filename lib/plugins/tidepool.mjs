import { randomInt } from 'node:crypto'

// A shell's ID is its permanent album key. Names and descriptions may change.
const shores = {
  东岸: [
    {id:'east_fan', color:'蓝色', name:'潮纹扇贝', detail:'壳面有三道蓝纹，合起来像一朵小浪花'},
    {id:'east_rice', color:'白色', name:'米粒螺', detail:'白壳圆滚滚，壳尖却翘起一点'},
    {id:'east_peach', color:'粉色', name:'桃花蛤', detail:'两片淡粉色的壳，边沿像沾了一圈胭脂'},
    {id:'east_honey', color:'金色', name:'蜂蜜螺', detail:'小小的螺塔透着蜂蜜色，凹槽里还夹着细沙'},
  ],
  西岸: [
    {id:'west_moon', color:'蓝色', name:'月牙贝', detail:'银蓝色的壳缘缺了一角，正好像弯月'},
    {id:'west_cloud', color:'白色', name:'云帽螺', detail:'奶白色的尖顶歪向一边，底下拖着一点海藻'},
    {id:'west_rose', color:'粉色', name:'玫瑰扇贝', detail:'凸起的粉纹一道叠一道，摸起来像小折扇'},
    {id:'west_tiger', color:'金色', name:'虎斑贝', detail:'金褐色的斑点藏在湿沙里，冲一下水才看得清'},
  ],
}
const shells = Object.values(shores).flat()
const choices = ['随手捡', ...shores.东岸.map(s=>s.color), '翻图鉴']
const tides = ['退潮，礁石脚下露出一片湿沙','低潮，小水洼之间露出窄窄的沙道','涨潮，浪花正在漫过第一排石头','高潮，碎贝沿着岸边排成一条弧线']
function tide(shore, at) {
  const halfHours=Math.floor(at / 1_800_000)
  return tides[(halfHours + (shore==='西岸'?2:0)) % tides.length]
}

async function play({input, options, collection, check, at}) {
  await check()
  if (input==='翻图鉴') {
    const owned=new Set(collection.list())
    const entries=shells.filter(shell=>owned.has(shell.id))
    return entries.length
      ? '翻开贝壳图鉴，已经收集 '+entries.length+'/8 种：'+entries.map(s=>s.name).join('、')+'。'
      : '贝壳图鉴还是空的，两片海岸各有四种可以找。'
  }
  const shore=options.shore, pool=shores[shore]
  const shell=input==='随手捡' ? pool[randomInt(pool.length)] : pool.find(s=>s.color===input)
  if (!shell) throw Error('请选择想找的贝壳颜色')
  const fresh=collection.add(shell.id)
  const count=collection.list().length
  return '在'+shore+'的游戏潮池拾到'+shell.name+'。'+shell.detail+'。'+
    (fresh?'图鉴里添了新的一种':'图鉴里已经有这一种')+'，现有 '+count+'/8 种。此刻模拟'+tide(shore,at)+'。'
}

export default {
  schema:1, id:'tidepool', category:'game', name:'赶海拾贝', description:'陪鲸鱼在潮池找贝壳，集齐东西两岸的八种收藏。',
  defaultEnabled:false, entry:'command', panels:[], actions:[], tools:[],
  access:['本地模拟潮池','当前个人或 QQ 群的贝壳图鉴'],
  data:'海岸与潮汐开关存入设置。每份 SQLite 图鉴只保存已发现的贝壳编号。',
  acceptance:'清醒时能按颜色拾贝或翻图鉴。重复发现只占一格，群收藏独立，停用后保留记录。',
  test:'tidepool-plugin-test.mjs',
  fields:[
    {key:'shore',type:'select',label:'海岸',choices:Object.keys(shores),default:'东岸'},
    {key:'tides',type:'boolean',label:'每半小时记录模拟潮汐',default:false},
  ],
  commands:[{name:'tidepool_pick',description:'在当前海岸玩赶海拾贝。按主人想找的颜色拾贝，没指定选“随手捡”；问已收集哪些贝壳时选“翻图鉴”。',choices,audiences:['private','qq-owner'],run:play}],
  jobs:[{id:'tide',label:'记录模拟潮汐',enabledBy:'tides',intervalMinutes:30,
    run({options,at}) {return options.shore+'模拟'+tide(options.shore,at)+'。'}}],
}
