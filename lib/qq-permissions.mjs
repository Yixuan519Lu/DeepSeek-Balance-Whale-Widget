export const qqRoles = { chat: '可对话', owner: '主人', none: '不回应' }
const defaultGrant = Object.freeze({ role: 'chat', since: 0, token: 'default-chat' })
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value)
export const validQQScope = ({ appId, group, member }) => typeof appId === 'string' && /^\d{1,32}$/.test(appId) && validId(group) && validId(member)

export function qqGrant(state, identity) {
  return state.qqGrants.find(row => row.appId === identity.appId && row.group === identity.group && row.member === identity.member) ?? defaultGrant
}

export function qqSettingsRequest(words) {
  return /^QQ\s*(?:权限|群权限|群\s+\d+\s+\S+\s+)/i.test(words) ||
    /^(?:授权\s|撤销\s|权限帮助|(?:查看|列出)(?:本群)?(?:权限|登记)|把.+(?:设为|改为|改成)\s*(?:主人|可浏览|可聊天|可对话|未授权|不回应))/.test(words)
}
