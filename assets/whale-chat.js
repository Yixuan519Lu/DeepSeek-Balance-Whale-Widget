import { settingsRequest, openSettings } from '/dsh-whale/social-settings.js'
import { el as add, button, whaleDialog } from '/dsh-whale/social-ui.js'

// One conversation per tab. Closing the modal leaves pending results and recent turns available on reopen.
export function openChat() {
  const existing = document.querySelector('dialog[data-whale-chat]')
  if (existing) {
    if (!existing.open) existing.showModal()
    existing.querySelector('textarea').focus()
    return
  }
  const { dialog, header: heading } = whaleDialog('whaleChat', '和鲸鱼聊天')
  button(heading, '小鲸鱼设置', () => openSettings())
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
  function display(label, content) {
    const row = add(log, 'article')
    row.dataset.speaker = label === '我' ? 'user' : 'whale'
    add(row, 'strong', label)
    add(row, 'p', content)
    while (log.childElementCount > 24) log.firstElementChild.remove()
    log.scrollTop = log.scrollHeight
    return row
  }
  display('鲸鱼', '想逛哪里？也可以问我今天读到了什么。')
  async function submit(message, fromInput = false) {
    if (send.disabled || !message) return
    send.disabled = true
    input.readOnly = true
    for (const shortcut of shortcuts.children) shortcut.disabled = true
    const userRow = display('我', message)
    if (fromInput) input.value = ''
    status.textContent = '鲸鱼正在回应…'
    try {
      const answer = await settingsRequest('/dsh-whale/chat.json', { message, history })
      const row = display('鲸鱼', answer.text)
      for (const source of answer.sources || []) {
        const link = add(row, 'a', '查看原页 · ' + source.title)
        link.href = source.url
        link.target = '_blank'
        link.rel = 'noopener noreferrer'
      }
      if (answer.settingsPage) button(row, '在「' + answer.settingsPage + '」查看', () => openSettings(answer.settingsPage))
      for (const suggestion of answer.suggestions || []) button(row, suggestion, () => submit(suggestion))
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
      if (dialog.open) input.focus()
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
  dialog.showModal()
  input.focus()
}
