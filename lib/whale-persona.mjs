import { readFileSync } from 'node:fs'

import { scanMarkdown } from '../assets/persona-markdown.js'

export const personaTemplate = readFileSync(new URL('../SOUL.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n').trim()
// Also fits a full legacy document plus its separately stored multiline voice.
export const personaLimit = 5000

function toneSection(markdown) {
  const markers = []
  const {sections, appendAt} = scanMarkdown(markdown, (line, offset) => {
    if (line.startsWith('> 表达偏好：')) markers.push(offset)
  })
  const section = sections.find(part => part.title === '称呼与语气')
  const start = section?.start ?? appendAt
  // A user can move the editable preference block within the chapter.
  const marker = section && markers.find(offset => offset >= start && offset < section.end)
  if (marker === undefined) return {section,start,end:start,value:''}
  const quote = /^> 表达偏好：([^\n]*(?:\n> [^\n]*)*)/.exec(markdown.slice(marker,section.end))
  const spacing = /(?:\r?\n){1,2}$/.exec(markdown.slice(start,marker))?.[0].length || 0
  return {section, start:marker-spacing, end:marker+quote[0].length, value:quote[1].replace(/\r?\n> /g,'\n').trim()}
}

export function tonePreference(markdown) {
  return toneSection(markdown).value
}

export function setTonePreference(markdown, value) {
  const {section, start, end, value:previous} = toneSection(markdown)
  if (previous === value) return markdown
  const quote = value ? '> 表达偏好：'+value.replace(/\r\n?|\n/g,'\n> ') : ''
  if (!section) {
    const rest = markdown.slice(start)
    return markdown.slice(0,start)+'\n\n## 称呼与语气\n\n'+quote+(rest?'\n\n'+rest:'')
  }
  const tail = markdown.slice(end)
  const join = tail && !/^\s*\n/.test(tail) ? '\n\n' : ''
  return markdown.slice(0,start)+(quote?'\n\n'+quote:'')+join+tail
}

export function platformPersona(profile, platform) {
  const rules = profile.memories.filter(memory => memory.platform === platform).map(memory => memory.rule)
  return { ...profile.persona, rules }
}
