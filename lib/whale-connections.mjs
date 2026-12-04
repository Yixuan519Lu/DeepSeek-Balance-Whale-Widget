import { ProfileError, requirePlatform } from './whale-profile.mjs'
import { platforms } from './social-platforms.mjs'
import { qqRoles } from './qq-permissions.mjs'
import { readingJournal } from './reading-journal.mjs'
import { beijingDay } from './accounting.mjs'
import { calendarDay } from './whale-routine.mjs'
import { whaleActions } from './whale-actions.mjs'
import { personaTemplate, personaLimit, tonePreference } from './whale-persona.mjs'

export const deepseekBillingUrl = 'https://platform.deepseek.com/top_up'
const chatFields = {
  DSHW_BILI_CSRF: { label:'B 站 bili_jct', pattern:/^[a-f0-9]{32}$/i },
  DSHW_QQ_APP_ID: { label:'QQ 机器人 AppID', pattern:/^\d{1,32}$/ },
  DSHW_QQ_APP_SECRET: { label:'QQ 机器人 AppSecret', pattern:/^[!-~]{8,256}$/ },
}

export function connections(credentials, resolveKey, request = fetch) {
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
    throw new ProfileError('平台未确认登录，凭据可能已失效', 422)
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
    if (input.action === 'chatCredential') {
      if (!Object.hasOwn(chatFields,input.field)) throw new ProfileError('未知连接项')
      if (input.value === null && typeof credentials.unset === 'function') await credentials.unset(input.field)
      else if (typeof input.value === 'string' && chatFields[input.field].pattern.test(input.value)) await credentials.set(input.field,input.value)
      else throw new ProfileError('请检查凭据格式或在宿主设置中清除凭据')
      return {}
    }
    const spec = requirePlatform(input.platform)
    if (input.action === 'unlink') {
      if (typeof credentials.unset !== 'function') throw new ProfileError('当前 DSH 版本不支持清除凭据，请在宿主凭据设置中解绑', 422)
      await credentials.unset(spec.credential)
      return {}
    }
    const binding = input.action === 'bind'
    const identity = await check(input.platform, binding ? input.value : await session(input.platform))
    if (binding) await credentials.set(spec.credential, input.value)
    return { identity }
  }
  return { snapshot, change }
}

// Older settings clients can still read their short voice field. Markdown is the stored form.
function settingsProfile(state) {
  const {qqGrants, persona, ...profile} = state
  return {...profile, persona:{...persona, voice:tonePreference(persona.markdown)}}
}

export function settingsHandler({ store, accounts, readBody, activity, life, learned, qqStatus, cleanReadings, now=Date.now }) {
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
        return send(200, { profile, ...(view !== 'settings' && {recent:store.recent(), activity:activity?.snapshot()}), learned:interests(),
          signature: activity?.signature()?.text || '', personaEditor: { template:personaTemplate, maxLength:personaLimit },
          connections: await accounts.snapshot(), qqStatus:qqStatus?.() })
      }
      if (req.method !== 'POST') return send(405, { error: '请求方式错误' })
      let input
      try { input = JSON.parse(await readBody(req, 16384)) } catch { throw new ProfileError('无效请求') }
      if (!input || typeof input !== 'object') throw new ProfileError('无效请求')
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
      if (input.action === 'whaleMail') return send(200, {presence:actions.presence(),serverAt:now(),canReact:actions.allowed('widget'),share:actions.allowed('share.bili') ? activity.life.latestShare() : null})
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
      if (['bind', 'verify', 'unlink', 'chatCredential'].includes(input.action)) return send(200, await accounts.change(input))
      return send(200, { profile:settingsProfile(store.update(input)) })
    } catch (err) {
      send(err instanceof ProfileError ? err.status : 500, { error: err instanceof ProfileError ? err.message : '读取或保存小鲸鱼设置失败' })
    }
  }
}
