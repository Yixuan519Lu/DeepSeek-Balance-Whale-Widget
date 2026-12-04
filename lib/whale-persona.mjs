import { readFileSync } from 'node:fs'

export const personaTemplate = readFileSync(new URL('../SOUL.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n').trim()
export const personaLimit = 3000

export function platformPersona(profile, platform) {
  const rules = profile.memories.filter(memory => memory.platform === platform).map(memory => memory.rule)
  return { ...profile.persona, rules }
}
