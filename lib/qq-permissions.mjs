export const qqRoles = { none: '未授权', chat: '可聊天', browse: '可浏览', owner: '主人' }
const roleIds = new Map(Object.entries(qqRoles).map(([key, label]) => [label, key]))
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value)
export const validQQScope = ({ appId, group, member }) => typeof appId === 'string' && /^\d{1,32}$/.test(appId) && validId(group) && validId(member)
export function qqGrant(state, identity) {
  return state.qqGrants?.find(row => row.appId === identity.appId && row.group === identity.group && row.member === identity.member)
}
const usage = '可发送「查看权限」「查看登记」「授权 成员ID 可聊天」「授权 成员ID 可浏览」「授权 成员ID 主人」或「撤销 成员ID」。群里也可以直接 @ 一位目标成员。'

// QQ callers always inherit their signed group. A DSH admin identifies the target scope explicitly.
export function permissionRequest(message, actor) {
  let scope = actor, words = message.trim()
  if (!actor) {
    if (words === 'QQ权限帮助' || words === 'QQ 权限帮助') return { help: '格式为「QQ群 AppID 群OpenID 操作」。' + usage }
    const match = /^QQ\s*群\s+(\d{1,32})\s+([A-Za-z0-9_-]{1,128})\s+(.+)$/i.exec(words)
    if (!match) return
    scope = { appId: match[1], group: match[2] }
    words = match[3].trim()
  }
  const listing = /^(?:查看|列出)(?:本群)?(权限|登记)(?:名单)?(?:\s+([1-9]\d{0,4}))?$/.exec(words)
  if (listing) return { scope, list: listing[1], page: Number(listing[2] || 1) }
  const grant = /^授权\s+(.*?)\s*(?:为\s*)?(未授权|可聊天|可浏览|主人)$/.exec(words) ||
    /^把\s*(.+?)\s*(?:的权限)?(?:改为|设为|改成)\s*(未授权|可聊天|可浏览|主人)$/.exec(words)
  const revoke = /^撤销\s*(.*?)\s*(?:的权限|权限)?$/.exec(words)
  if (grant || revoke) {
    let member = (grant || revoke)[1].trim()
    if (actor?.mentions?.length) {
      const [target] = actor.mentions
      const tags = [target?.member_nickname, target?.username, target?.member_openid, target?.id]
        .filter(Boolean).flatMap(name => ['@' + name, '<@' + name + '>', '<@!' + name + '>'])
      if (actor.mentions.length !== 1 || !target || target.bot || target.scope === 'all' || !validId(target.member_openid) ||
          (member && !tags.includes(member) && member !== target.member_openid)) return { help: '请在 QQ 中实际 @ 一位目标群友，或单独填写他的成员 OpenID。' }
      member = target.member_openid
    }
    if (!validId(member)) return { help: '请在 QQ 中实际 @ 一位目标群友，或填写成员 OpenID。' }
    return { scope, change: { action: 'qqGrant', appId: scope.appId, group: scope.group,
      member, role: grant ? roleIds.get(grant[2]) : 'none' } }
  }
  if (!actor || /^(?:授权|撤销|权限帮助|查看权限|查看登记)/.test(words)) return { help: usage }
}

export function manageQQ(request, profile, activity, actor) {
  const state = profile.read()
  if (actor) {
    const grant = qqGrant(state, actor)
    if (grant?.role !== 'owner' || grant.token !== actor.token || !state.activity.qq) return { text: '管理本群权限需要主人权限。' }
  }
  if (request.help) return { text: request.help }
  if (request.change) {
    profile.update({ ...request.change, revision: state.revision }, actor)
    return { text: '成员 ' + request.change.member + ' 的本群权限已设为「' + qqRoles[request.change.role] + '」。', settingsPage: 'QQ 群权限' }
  }
  const { scope, list, page } = request
  const rows = list === '登记' ? activity.qqRegistrations(scope) : state.qqGrants.filter(row => row.appId === scope.appId && row.group === scope.group)
  if (!rows.length) return { text: '本群暂无' + list + '记录。' }
  const pages = Math.ceil(rows.length / 5)
  if (page > pages) return { text: '本群共有 ' + pages + ' 页。' }
  return { text: ['本群' + list + '（' + page + '/' + pages + '）', ...rows.slice((page - 1) * 5, page * 5).map(row =>
    row.member + ' · ' + (list === '权限' ? qqRoles[row.role] : row.label || '已登记'))].join('\n') }
}
