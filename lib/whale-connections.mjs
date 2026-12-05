import { ProfileError, requirePlatform } from './whale-profile.mjs'
import { platforms } from './social-platforms.mjs'
import { qqRoles } from './qq-permissions.mjs'
import { readingJournal } from './reading-journal.mjs'
import { beijingDay } from './accounting.mjs'
import { calendarDay } from './whale-routine.mjs'
import { whaleActions } from './whale-actions.mjs'
import { credentialId } from './social-messages.mjs'
import { catalogView, pluginById, pluginCommands, pluginOptions } from './whale-plugins.mjs'
import { readForConversation, speakFromEvidence } from './conversation-reading.mjs'
import { credentialText } from './chat-tools.mjs'
import { personaTemplate, personaLimit, tonePreference } from './whale-persona.mjs'

export const deepseekBillingUrl = 'https://platform.deepseek.com/top_up'
const chatFields = {
  DSHW_BILI_CSRF: { label:'B 站 bili_jct', pattern:/^[a-f0-9]{32}$/i },
  DSHW_QQ_APP_ID: { label:'QQ 机器人 AppID', pattern:/^\d{1,32}$/ },
  DSHW_QQ_APP_SECRET: { label:'QQ 机器人 AppSecret', pattern:/^[!-~]{8,256}$/ },
}

export function connections(credentials, resolveKey, request = fetch, store) {
  const pending=new Map()
  async function session(platform) {
    const ref = requirePlatform(platform).credential
    return (await credentials.resolve(ref))?.value || ''
  }
  async function check(platform, value) {
    const spec = requirePlatform(platform)
    if (!value) throw new ProfileError('尚未绑定平台账号')
    if (typeof value !== 'string' || !/^[!-~]{1,4096}$/.test(value) || /[;,]/.test(value)) throw new ProfileError('请只填写指定凭据的值')
    let payload
    try {
      const result = await request(spec.identityUrl, {
        headers: { Cookie: spec.cookie + '=' + value }, signal: AbortSignal.timeout(10000), redirect: 'error',
      })
      if (!result.ok) throw new Error()
      payload = await result.json()
    } catch { throw new ProfileError('平台身份服务暂时不可用', 502) }
    const identity = spec.identity(payload)
    if (identity) return identity
    if (spec.loggedOut(payload)) throw new ProfileError('平台未确认登录，凭据可能已失效',422)
    throw new ProfileError('平台身份服务暂时不可用',502)
  }
  async function snapshot() {
    const entries = await Promise.all(Object.entries(platforms).map(async ([id, spec]) =>
      [id, { label: spec.label, scope: spec.scope, credentialName: spec.cookie, configured: Boolean(await session(id)) }]))
    const chat = {}
    for (const [key, spec] of Object.entries(chatFields)) {
      chat[key] = { label:spec.label, configured:Boolean((await credentials.resolve(key))?.value) }
    }
    return { model: { label: 'DeepSeek', configured: Boolean(await resolveKey()), billingUrl: deepseekBillingUrl }, platforms: Object.fromEntries(entries), chat }
  }
  async function change(input) {
    if (input.action==='qqAppId') {
      const id=(await credentials.resolve('DSHW_QQ_APP_ID'))?.value
      return {appId:typeof id==='string' && chatFields.DSHW_QQ_APP_ID.pattern.test(id)?id:''}
    }
    if (input.action === 'chatCredential') {
      if (!Object.hasOwn(chatFields,input.field)) throw new ProfileError('未知连接项')
      if (input.value === null && typeof credentials.unset === 'function') await credentials.unset(input.field)
      else if (typeof input.value === 'string' && chatFields[input.field].pattern.test(input.value)) await credentials.set(input.field,input.value)
      else throw new ProfileError('请检查凭据格式或在宿主设置中清除凭据')
      const stored=(await credentials.resolve(input.field))?.value
      if (input.value===null ? Boolean(stored) : stored!==input.value) throw new ProfileError('请在 DSH 凭据设置中核对当前生效的值',422)
      return {configured:Boolean(stored)}
    }
    requirePlatform(input.platform)
    // Serialize checks with credential changes for this platform. A second opening can
    // then reuse the first result, and an old check cannot undo an unlink.
    const task=(pending.get(input.platform) || Promise.resolve()).catch(()=>{}).then(()=>accountChange(input))
    pending.set(input.platform,task)
    try { return await task } finally { if (pending.get(input.platform)===task) pending.delete(input.platform) }
  }
  async function accountChange(input) {
    const {platform,action}=input
    const spec=requirePlatform(platform)
    const current=await session(platform)
    if (input.action === 'unlink') {
      if (typeof credentials.unset !== 'function') throw new ProfileError('当前 DSH 版本不支持清除凭据，请在宿主凭据设置中解绑', 422)
      await credentials.unset(spec.credential)
      if (await session(platform)) throw new ProfileError('凭据仍由宿主提供，请在 DSH 凭据设置中清除',422)
      store?.clearAccountVerification(platform)
      return {configured:false}
    }
    const binding=action==='bind'
    if (!binding && !current && action==='accountStatus') return {configured:false}
    const value=binding?input.value:current
    if (typeof value!=='string' || !value) throw new ProfileError('请填写平台凭据')
    const fingerprint=credentialId(value)
    const previous=store?.accountVerification(platform,fingerprint)
    if (action==='accountStatus' && previous &&
        (previous.status!=='unavailable' || Date.now()-previous.checkedAt<5*60000)) return {configured:true,verification:previous}
    let identity
    try { identity=await check(platform,value) }
    catch (err) {
      // A rejected replacement must leave the working account and its result intact.
      if (!binding && (err.status===422 || err.status===502) && await session(platform)===value) {
        const verification={status:err.status===422?'invalid':'unavailable',checkedAt:Date.now()}
        if (err.status===502 && previous?.identity) {
          verification.identity=previous.identity
          verification.verifiedAt=previous.verifiedAt
        }
        store?.saveAccountVerification(platform,fingerprint,verification)
        if (action==='accountStatus') return {configured:true,verification}
      }
      throw err
    }
    if (binding) await credentials.set(spec.credential,value)
    if (await session(platform)!==value) throw new ProfileError('账号凭据已变更，请重新查看连接状态',409)
    const verification={status:'verified',identity,verifiedAt:Date.now()}
    store?.saveAccountVerification(platform,fingerprint,verification)
    return action==='accountStatus'?{configured:true,verification}:{configured:true,identity,verification}
  }
  return { snapshot, change }
}

// Older settings clients can still read their short voice field. Markdown is the stored form.
function settingsProfile(state) {
  const {qqGrants, persona, ...profile} = state
  return {...profile, persona:{...persona, voice:tonePreference(persona.markdown)}}
}

export function settingsHandler({ store, accounts, readBody, activity, life, learned, qqStatus, cleanReadings, resolveKey, request, now=Date.now }) {
  const actions=whaleActions(store,now)
  const interests=()=>learned && Object.fromEntries(Object.keys(platforms).map(id=>[id,learned(id)]))
  return async (req, res) => {
    function send(code, data) {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(data))
    }
    try {
      if (req.method === 'GET') {
        const query = new URL(req.url || '/', 'http://localhost').searchParams
        const view = query.get('view')
        if (view==='plugins') return send(200,{plugins:catalogView(store.read())})
        if (view==='interests') return send(200,{learned:interests()})
        if (view === 'speaker') {
          const { persona, revision } = store.read()
          return send(200, { name: persona.name, revision, signature: activity?.signature()?.text || '' })
        }
        if (view === 'tasks') {
          const day = query.get('day') ?? beijingDay()
          if (!calendarDay(day)) throw new ProfileError('日期无效')
          const {jobs,replies} = activity.snapshot(false)
          return send(200, {jobs,replies,...life.schedule(day),...actions.list()})
        }
        if (view === 'activity') {
          return send(200, { activity: activity?.snapshot() })
        }
        const profile = settingsProfile(store.read())
        return send(200, { profile, plugins:catalogView(profile), ...(view !== 'settings' && {recent:store.recent(), activity:activity?.snapshot()}), learned:interests(),
          signature: activity?.signature()?.text || '', personaEditor: { template:personaTemplate, maxLength:personaLimit },
          connections: await accounts.snapshot(), qqStatus:qqStatus?.() })
      }
      if (req.method !== 'POST') return send(405, { error: '请求方式错误' })
      let input
      try { input = JSON.parse(await readBody(req, 16384)) } catch { throw new ProfileError('无效请求') }
      if (!input || typeof input !== 'object') throw new ProfileError('无效请求')
      if (input.action==='playPlugin') {
        const cmd=pluginCommands.get(input.command)
        const plugin=pluginById.get(cmd?.id)
        if (plugin?.entry!=='command' || plugin.commands[0].name!==input.command || typeof input.input!=='string' || input.input.length>300 || credentialText.test(input.input)) throw new ProfileError('无效的插件入口')
        if (cmd.choices && !cmd.choices.includes(input.input)) throw new ProfileError('请选择有效的玩法')
        return await actions.run(cmd.action,async check=>{
          const scorecard=cmd.presentation==='scorecard'
          const key=scorecard?undefined:await resolveKey()
          check()
          if (!scorecard && !key) throw new ProfileError('请先配置 DeepSeek Key',422)
          const rows=await readForConversation({name:cmd.name,input:input.input},{request,check,options:pluginOptions(store.read(),cmd.id),day:beijingDay(now()),at:now(),collectionFor:id=>activity.collection(id,'private'),updateRound:(id,fn)=>activity.updateRound(id,'private',fn)})
          const answer=scorecard?{text:rows[0].board.caption,board:rows[0].board}:await speakFromEvidence(rows,{message:input.input || cmd.description,persona:store.read().persona.markdown,history:[],request,key,check})
          check()
          return send(200,answer)
        })
      }
      if (input.action==='interestDetails' || input.action==='interestVisibility') {
        requirePlatform(input.platform)
        const ledger=activity.interests
        if (input.action==='interestVisibility') {
          if (typeof input.topic!=='string' || !input.topic.trim() || input.topic.length>32 || typeof input.hidden!=='boolean') throw new ProfileError('请选择有效的兴趣')
          ledger.hide(input.platform,input.topic.trim(),input.hidden)
        }
        return send(200,{topics:ledger.topics(input.platform,now()),hidden:ledger.hidden(input.platform)})
      }
      if (input.action === 'editSignature') {
        const value = typeof input.value === 'string' ? input.value.trim() : ''
        if (!value || Array.from(value).length > 24 || /[\r\n]/u.test(value) || typeof input.expected !== 'string') {
          throw new ProfileError('请填写 1 到 24 个字的单行签名')
        }
        if (!activity.saveSignature(beijingDay(),value,input.expected)) throw new ProfileError('签名已更新，请重新打开每日签名再编辑',409)
        return send(200, {current:value, history:activity.signatureHistory()})
      }
      if (input.action === 'signatureHistory') return send(200, { history:activity.signatureHistory(), current:activity.signature()?.text || '' })
      if (input.action === 'previewReadCleanup' || input.action === 'deleteReadCleanup') return send(200, cleanReadings(input))
      if (input.action === 'personaInterests') {
        const interests = activity.life.memories().map(({topic, thought, count}) => ({
          topic, thought, count, sources:activity.life.sources(topic),
        }))
        return send(200, { interests })
      }
      if (input.action === 'whaleMail') return send(200, {plugins:catalogView(store.read()),presence:actions.presence(),serverAt:now(),canReact:actions.allowed('widget'),share:actions.allowed('share.bili') ? activity.life.latestShare() : null})
      if (input.action === 'readingJournal') {
        if (!calendarDay(input.day)) throw new ProfileError('日期无效')
        if (input.page !== undefined && (!Number.isSafeInteger(input.page) || input.page<0)) throw new ProfileError('页码无效')
        if (input.focus !== undefined && (typeof input.focus!=='string' || input.focus.length>64)) throw new ProfileError('条目无效')
        return send(200, readingJournal(store, activity, input.day, input))
      }
      if (input.action === 'lifeBook') {
        if (input.day !== undefined && !calendarDay(input.day)) throw new ProfileError('日期无效')
        return send(200, life.book(input.day))
      }
      if (input.action === 'watchVideo') {
        actions.check('watch.bili')
        try { return send(200, {report:await life.watch(input.bvid)}) }
        catch (err) { if (err instanceof ProfileError) throw err; throw new ProfileError(err.publicMessage || '视频深读暂时无法完成，请检查账号和模型连接',502) }
      }
      if (input.action === 'forgetVideoMemory') {
        if (typeof input.topic!=='string' || !input.topic || input.topic.length>32) throw new ProfileError('记忆主题无效')
        activity.life.forget(input.topic)
        return send(200,{})
      }
      if (input.action === 'qqAccessInfo') {
        const { revision, qqGrants } = store.read()
        return send(200, { revision, roles: qqRoles, defaultRole: 'chat',
          grants: qqGrants.map(({ appId, group, member, role }) => ({ appId, group, member, role })), registrations: activity.qqRegistrations() })
      }
      if (['bind', 'verify', 'unlink', 'accountStatus', 'qqAppId', 'chatCredential'].includes(input.action)) return send(200, await accounts.change(input))
      return send(200, { profile:settingsProfile(store.update(input)) })
    } catch (err) {
      if (err instanceof ProfileError) return send(err.status,{error:err.message,rest:err.rest})
      send(500,{error:'读取或保存小鲸鱼设置失败'})
    }
  }
}
