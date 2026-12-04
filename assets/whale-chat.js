import { settingsRequest, openSettings } from '/dsh-whale/social-settings.js'
import { el as add, button, whaleDialog } from '/dsh-whale/social-ui.js'

// One conversation per tab. Closing the modal leaves pending results and recent turns available on reopen.
let conversation
document.addEventListener('dsh-whale:speaker', event => conversation?.updateName(event.detail))

export function openChat() {
  if (!conversation?.dialog.isConnected) conversation = createConversation()
  conversation.open()
}

function createConversation() {
  const { dialog, header: heading, react, show } = whaleDialog('whaleChat', '和鲸鱼聊天')
  function showSettings(tab) {
    if (document.querySelector('dialog[data-whale-settings][open]')) dialog.close()
    openSettings(tab)
  }
  button(heading, '小鲸鱼设置', () => showSettings())
  const log = add(dialog, 'div')
  log.className = 'sw-chat-log'
  log.setAttribute('role', 'log')
  log.setAttribute('aria-label', '聊天记录')
  const compose = add(dialog, 'div')
  compose.className = 'sw-compose'
  const shortcuts = add(compose, 'nav')
  shortcuts.className = 'sw-quick'
  shortcuts.setAttribute('aria-label', '快速提问')
  const form = add(compose, 'form')
  const input = add(form, 'textarea')
  input.rows = 2
  input.maxLength = 1200
  input.setAttribute('aria-label', '发给鲸鱼的消息')
  input.placeholder = '问问鲸鱼，或告诉它去做什么…'
  const status = add(compose, 'div')
  status.className = 'sw-status'
  status.setAttribute('role', 'status')
  const send = add(form, 'button', '发送')
  send.type = 'submit'
  send.className = 'sw-primary'

  const history = []
  let speakerName = ''
  let revision = -1
  function updateName(speaker) {
    if (!speaker?.name || speaker.revision < revision) return
    revision = speaker.revision
    speakerName = speaker.name
    for (const label of log.querySelectorAll('.sw-speaker')) label.textContent = speakerName
  }
  async function readName() {
    try { updateName(await settingsRequest('/dsh-whale/social-settings.json?view=speaker')) }
    catch { if (!speakerName) updateName({ name: '小鲸鱼', revision: -1 }) }
  }
  function display(speaker, content) {
    const row = add(log, 'article')
    row.dataset.speaker = speaker
    if (speaker === 'whale') add(row, 'span', speakerName).className = 'sw-speaker'
    else row.setAttribute('aria-label', '你的消息')
    const bubble = add(row, 'div')
    bubble.className = 'sw-bubble'
    add(bubble, 'p', content)
    while (log.childElementCount > 24) log.firstElementChild.remove()
    log.scrollTop = log.scrollHeight
    return row
  }
  display('whale', '想逛哪里？也可以问我今天读到了什么。')
  async function submit(message, fromInput = false) {
    if (send.disabled || !message) return
    send.disabled = true
    input.readOnly = true
    for (const shortcut of shortcuts.children) shortcut.disabled = true
    const userRow = display('user', message)
    react()
    if (fromInput) input.value = ''
    status.textContent = '正在回复…'
    try {
      const answer = await settingsRequest('/dsh-whale/chat.json', { message, history })
      if (answer.settingsPage && !answer.localOnly && !answer.omitFromHistory) {
        document.dispatchEvent(new Event('dsh-whale:chat-settings-saved'))
      }
      if (answer.settingsPage === '人格与记忆') readName()
      const bubble = display('whale', answer.text).querySelector('.sw-bubble')
      for (const source of answer.sources || []) {
        const link = add(bubble, 'a', '查看原页 · ' + source.title)
        link.href = source.url
        link.target = '_blank'
        link.rel = 'noopener noreferrer'
      }
      if (answer.settingsPage) button(bubble, '在「' + answer.settingsPage + '」查看', () => showSettings(answer.settingsPage))
      for (const suggestion of answer.suggestions || []) button(bubble, suggestion, () => submit(suggestion))
      log.scrollTop = log.scrollHeight
      if (answer.omitFromHistory) userRow.querySelector('p').textContent = '账号与连接'
      else if (!answer.localOnly) {
        history.push({ role: 'user', content: message }, { role: 'assistant', content: answer.text.slice(0, 2400) })
        if (history.length > 12) history.splice(0, 2)
      }
      status.textContent = ''
    } catch (err) {
      status.textContent = err.message
      userRow.remove()
      if (fromInput) input.value = message
    } finally {
      input.readOnly = false
      send.disabled = false
      for (const shortcut of shortcuts.children) shortcut.disabled = false
      if (dialog.matches(':modal') && !document.querySelector('dialog[data-whale-settings]:modal:focus-within')) input.focus()
    }
  }
  for (const question of ['今天逛了什么？', '去逛贴吧', '刷 B 站', '可以改哪些设置？']) {
    button(shortcuts, question, () => submit(question))
  }
  form.onsubmit = event => { event.preventDefault(); submit(input.value.trim(), true) }
  input.onkeydown = event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault()
      form.requestSubmit()
    }
  }
  function open() {
    show()
    input.focus()
    readName()
  }
  return { dialog, updateName, open }
}
