import { ProfileError, requirePlatform } from './whale-profile.mjs'
import { platforms } from './social-platforms.mjs'

export const deepseekBillingUrl = 'https://platform.deepseek.com/top_up'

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
    return { model: { label: 'DeepSeek', configured: Boolean(await resolveKey()), billingUrl: deepseekBillingUrl }, platforms: Object.fromEntries(entries) }
  }
  async function change(input) {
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

export function settingsHandler({ store, accounts, readBody }) {
  return async (req, res) => {
    function send(code, data) {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(data))
    }
    try {
      if (req.method === 'GET') return send(200, { profile: store.read(), recent: store.recent(), connections: await accounts.snapshot() })
      if (req.method !== 'POST') return send(405, { error: '请求方式错误' })
      let input
      try { input = JSON.parse(await readBody(req, 16384)) } catch { throw new ProfileError('无效请求') }
      if (!input || typeof input !== 'object') throw new ProfileError('无效请求')
      if (['bind', 'verify', 'unlink'].includes(input.action)) return send(200, await accounts.change(input))
      return send(200, { profile: store.update(input) })
    } catch (err) {
      send(err instanceof ProfileError ? err.status : 500, { error: err instanceof ProfileError ? err.message : '读取或保存小鲸鱼设置失败' })
    }
  }
}
