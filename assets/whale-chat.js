import { settingsRequest, openSettings } from '/dsh-whale/social-settings.js'

// One conversation per tab. Closing the modal leaves pending results and recent turns available on reopen.
export function openChat() {
  const existing = document.querySelector('dialog[data-whale-chat]')
  if (existing) {
    if (!existing.open) existing.showModal()
    existing.querySelector('textarea').focus()
    return
  }
  const dialog = document.createElement('dialog')
  dialog.dataset.whaleChat = ''
  dialog.setAttribute('aria-label', '和鲸鱼聊天')
  document.body.appendChild(dialog)
  function add(parent, tag, text) {
    const node = document.createElement(tag)
    if (text) node.textContent = text
    parent.appendChild(node)
    return node
  }
  function button(parent, label, action) {
    const node = add(parent, 'button', label)
    node.type = 'button'
    node.onclick = action
    return node
  }
  add(dialog, 'style').textContent = [
    'dialog[data-whale-chat]{box-sizing:border-box;width:min(520px,94vw);max-height:86dvh;overflow:auto;padding:18px;border:1px solid #8795a5;border-radius:12px;background:Canvas;color:CanvasText;font:15px/1.5 system-ui}',
    '[data-whale-chat] header,[data-whale-chat] footer,[data-whale-chat] nav{display:flex;align-items:center;flex-wrap:wrap;gap:8px}',
    '[data-whale-chat] h3{margin:0 auto 0 0;font-size:18px}',
    '[data-whale-chat] button{font:inherit;color:inherit;cursor:pointer;padding:4px 10px}',
    '[data-whale-chat] [role=log]{margin:12px 0;max-height:42dvh;overflow:auto;overflow-wrap:anywhere}',
    '[data-whale-chat] article{padding:8px 0;border-top:1px solid #8884}',
    '[data-whale-chat] article p{white-space:pre-wrap;margin:3px 0}',
    '[data-whale-chat] article a{display:block}',
    '[data-whale-chat] textarea{box-sizing:border-box;width:100%;padding:8px;margin:10px 0 4px;font:inherit;resize:vertical}',
    '[data-whale-chat] [role=status]{flex:1}',
  ].join('\n')
  const heading = add(dialog, 'header')
  add(heading, 'h3', '和鲸鱼聊天')
  button(heading, '小鲸鱼设置', () => openSettings())
  button(heading, '关闭', () => dialog.close())
  const log = add(dialog, 'div')
  log.setAttribute('role', 'log')
  log.setAttribute('aria-label', '聊天记录')
  const shortcuts = add(dialog, 'nav')
  shortcuts.setAttribute('aria-label', '快速提问')
  const form = add(dialog, 'form')
  const input = add(form, 'textarea')
  input.rows = 2
  input.maxLength = 1200
  input.setAttribute('aria-label', '发给鲸鱼的消息')
  input.placeholder = '问问鲸鱼，或告诉它去做什么…'
  const footer = add(form, 'footer')
  const status = add(footer, 'span')
  status.setAttribute('role', 'status')
  const send = add(footer, 'button', '发送')
  send.type = 'submit'

  const history = []
  function display(label, content) {
    const row = add(log, 'article')
    add(row, 'strong', label)
    add(row, 'p', content)
    while (log.childElementCount > 24) log.firstElementChild.remove()
    log.scrollTop = log.scrollHeight
    return row
  }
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
