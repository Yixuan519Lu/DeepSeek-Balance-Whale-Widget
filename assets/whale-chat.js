import { settingsRequest, openSettings } from '/dsh-whale/social-settings.js'
import { el as add, button, whaleDialog, watchSnapshots } from '/dsh-whale/social-ui.js'

// One conversation per tab. Closing the modal leaves pending results and recent turns available on reopen.
let conversation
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

  const history = []
  let revision = -1
  function updateName(speaker) {
    if (!speaker?.name || speaker.revision < revision) return
    revision = speaker.revision
    heading.textContent = speaker.name
    if (typeof speaker.signature === 'string') signature.textContent = speaker.signature
  }
  async function readIdentity() {
    try { updateName(await settingsRequest('/dsh-whale/social-settings.json?view=speaker')) }
    catch { /* Keep the last displayed identity when the host is unavailable. */ }
  }
  function display(speaker, content) {
    const row = add(log, 'article')
    row.dataset.speaker = speaker
    row.setAttribute('aria-label', speaker === 'whale' ? '鲸鱼的消息' : '你的消息')
    const bubble = add(row, 'div')
    bubble.className = 'sw-bubble'
    add(bubble, 'p', content)
    while (log.childElementCount > 24) log.firstElementChild.remove()
    return row
  }
  display('whale', '想逛哪里？也可以问我今天读到了什么。')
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
      const answer = await settingsRequest('/dsh-whale/chat.json', { message, history })
      if (answer.settingsPage && !answer.localOnly && !answer.omitFromHistory) {
        document.dispatchEvent(new Event('dsh-whale:chat-settings-saved'))
      }
      if (answer.settingsPage === '人格与记忆') readIdentity()
      status.textContent = ''
      const bubble = display('whale', answer.text).querySelector('.sw-bubble')
      for (const source of answer.sources || []) {
        const link = add(bubble, 'a', '查看原页 · ' + source.title)
        link.href = source.url
        link.target = '_blank'
        link.rel = 'noopener noreferrer'
      }
      if (answer.settingsPage) button(bubble, '在「' + answer.settingsPage + '」查看', () => showSettings(answer.settingsPage))
      for (const suggestion of answer.suggestions || []) button(bubble, suggestion, () => submit(suggestion))
      if (answer.omitFromHistory) userRow.querySelector('p').textContent = '账号与连接'
      else if (!answer.localOnly) {
        history.push({ role: 'user', content: message }, { role: 'assistant', content: answer.text.slice(0, 2400) })
        if (history.length > 12) history.splice(0, 2)
      }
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
  dialog.addEventListener('close', () => { if (!dialog.open) watcher?.abort() })
  function open() {
    show()
    input.focus()
    readIdentity()
    watcher?.abort()
    watcher = new AbortController()
    watchSnapshots(readIdentity, watcher.signal)
  }
  return { dialog, updateName, open }
}
