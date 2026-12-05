// Admission drill only. This file is neither registered nor packaged.
export default {
  schema:1,id:'shellprobe',category:'game',name:'拾贝接口样例',description:'陪鲸鱼挑一枚贝壳。',
  defaultEnabled:false,entry:'command',panels:[],actions:[],tools:[],access:['测试潮汐数据'],
  data:'偏好存入插件设置。',acceptance:'关闭后停止拾贝，重开时记得此前选好的海岸。',
  test:'shellprobe-plugin-test.mjs',
  fields:[
    {key:'shore',type:'select',label:'海岸',choices:['东岸','西岸'],default:'东岸'},
    {key:'tides',type:'boolean',label:'记录潮汐',default:false},
  ],
  commands:[{name:'shellprobe_pick',description:'按海岸和颜色挑贝壳',audiences:['private','qq-owner'],
    async run({input,options,request,check}) {
      const shell=await (await request('https://tide.example/shell')).text()
      await check()
      return [options.shore,input,shell].join(' · ')
    }}],
  jobs:[{id:'tide',label:'记录潮汐',enabledBy:'tides',intervalMinutes:30,
    async run({request,check}) {await request('https://tide.example/tide');await check()}}],
}
