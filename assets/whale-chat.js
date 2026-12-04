import { settingsRequest, openSettings } from '/dsh-whale/social-settings.js'
import { el as add, button, whaleDialog, watchSnapshots } from '/dsh-whale/social-ui.js'

const randomId = bytes => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), value => value.toString(16).padStart(2, '0')).join('')
function threadKey() {
  let key = localStorage.getItem('sw-private-thread')
  if (!key || !/^[a-f0-9]{64}$/.test(key)) {
    key = randomId(32)
    localStorage.setItem('sw-private-thread', key)
  }
  return key
}
let conversation
document.addEventListener('dsh-whale:signature', event => conversation?.updateSignature(event.detail))
document.addEventListener('dsh-whale:speaker', event => conversation?.updateName(event.detail))

export function openChat() {
  if (!conversation?.dialog.isConnected) conversation = createConversation()
  conversation.open()
}

function createConversation() {
  const { dialog, header, heading, react, show } = whaleDialog('whaleChat', '小鲸鱼')
  const identity = add(header, 'div')
  identity.className = 'sw-chat-identity'
  identity.appendChild(heading)
  heading.id = 'sw-chat-name'
  dialog.removeAttribute('aria-label')
  dialog.setAttribute('aria-labelledby', heading.id)
  const signature = add(identity, 'span')
  signature.className = 'sw-signature'
  function showSettings(tab) {
    if (document.querySelector('dialog[data-whale-settings][open]')) dialog.close()
    openSettings(tab)
  }
  button(header, '小鲸鱼设置', () => showSettings())
  const thread = add(dialog, 'div')
  thread.className = 'sw-chat-thread'
  const older = button(thread, '查看更早的消息', () => restore(true))
  older.hidden = true
  const log = add(thread, 'div')
  log.className = 'sw-chat-log'
  log.setAttribute('role', 'log')
  log.setAttribute('aria-label', '聊天记录')
  const status = add(thread, 'div')
  status.className = 'sw-status'
  status.setAttribute('role', 'status')
  const compose = add(dialog, 'div')
  compose.className = 'sw-compose'
  const form = add(compose, 'form')
  const input = add(form, 'textarea')
  input.rows = 2
  input.maxLength = 1200
  input.setAttribute('aria-label', '发给鲸鱼的消息')
  input.placeholder = '问问鲸鱼，或告诉它去做什么…'
  const send = add(form, 'button', '发送')
  send.type = 'submit'
  send.className = 'sw-primary'

  let cursor, retry, refreshTimer
  let loading = false
  let revision = -1
  function updateName(speaker) {
    if (!speaker?.name || speaker.revision < revision) return
    revision = speaker.revision
    heading.textContent = speaker.name
    if (typeof speaker.signature === 'string') signature.textContent = speaker.signature
  }
  let identityRequest = 0
  function updateSignature(text) {
    identityRequest++
    signature.textContent = text
  }
  async function readIdentity() {
    const request = ++identityRequest
    try {
      const speaker = await settingsRequest('/dsh-whale/social-settings.json?view=speaker')
      if (request === identityRequest) updateName(speaker)
    }
    catch { /* Keep the last displayed identity when the host is unavailable. */ }
  }
  function display(speaker, content) {
    const row = add(log, 'article')
    row.dataset.speaker = speaker
    row.setAttribute('aria-label', speaker === 'whale' ? '鲸鱼的消息' : '你的消息')
    const bubble = add(row, 'div')
    bubble.className = 'sw-bubble'
    add(bubble, 'p', content)
    return row
  }
  function showAnswer(answer) {
    const bubble = display('whale', answer.text).querySelector('.sw-bubble')
    for (const source of answer.sources || []) {
      const link = add(bubble, 'a', '查看原页 · ' + source.title)
      link.href = source.url
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
    }
    if (answer.settingsPage) button(bubble, '在「' + answer.settingsPage + '」查看', () => showSettings(answer.settingsPage))
    for (const suggestion of answer.suggestions || []) button(bubble, suggestion, () => submit(suggestion))
  }
  async function restore(previous = false) {
    if (loading || send.disabled) return
    clearTimeout(refreshTimer)
    loading = true
    send.disabled = true
    older.disabled = true
    try {
      const page = await settingsRequest('/dsh-whale/chat.json', { action: 'history', thread: threadKey(), before: previous ? cursor : undefined })
      const height = thread.scrollHeight
      const oldRows = previous ? [...log.children] : []
      log.replaceChildren()
      for (const row of page.turns) { display('user', row.question); showAnswer(row.answer) }
      log.append(...oldRows)
      if (!log.childElementCount) display('whale', '想逛哪里？也可以问我今天读到了什么。')
      cursor = page.turns[0]?.id
      older.hidden = !page.more
      status.textContent = page.pending ? '正在回复…' : ''
      if (page.pending && dialog.open) refreshTimer = setTimeout(() => restore(), 2500)
      if (previous) thread.scrollTop += thread.scrollHeight - height
      else thread.scrollTop = thread.scrollHeight
    } catch (err) { status.textContent = err.message }
    finally { loading = false; send.disabled = false; older.disabled = false }
  }
  async function submit(message, fromInput = false) {
    if (send.disabled || !message) return
    send.disabled = true
    input.readOnly = true
    status.textContent = '正在回复…'
    const userRow = display('user', message)
    thread.scrollTop = thread.scrollHeight
    react()
    if (fromInput) input.value = ''
    try {
      if (retry?.message !== message) retry = { message, requestId: randomId(16) }
      const answer = await settingsRequest('/dsh-whale/chat.json', { ...retry, thread: threadKey() })
      retry = undefined
      if (answer.settingsPage && !answer.localOnly && !answer.omitFromHistory) {
        document.dispatchEvent(new Event('dsh-whale:chat-settings-saved'))
      }
      if (answer.settingsPage === '人格与记忆') readIdentity()
      status.textContent = ''
      showAnswer(answer)
      if (answer.omitFromHistory) userRow.querySelector('p').textContent = '账号与连接'
      if (answer.localOnly) userRow.querySelector('p').textContent = 'QQ 群权限'
    } catch (err) {
      status.textContent = err.message
      userRow.remove()
      if (fromInput) input.value = message
    } finally {
      input.readOnly = false
      send.disabled = false
      thread.scrollTop = thread.scrollHeight
      if (fromInput && dialog.matches(':modal') && document.activeElement === document.body) input.focus({ preventScroll: true })
    }
  }
  form.onsubmit = event => { event.preventDefault(); submit(input.value.trim(), true) }
  input.onkeydown = event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault()
      form.requestSubmit()
    }
  }
  let watcher
  dialog.addEventListener('close', () => { if (!dialog.open) { watcher?.abort(); clearTimeout(refreshTimer) } })
  function open() {
    show()
    input.focus()
    readIdentity()
    restore()
    watcher?.abort()
    watcher = new AbortController()
    watchSnapshots(readIdentity, watcher.signal)
  }
  return { dialog, updateName, updateSignature, open }
}
