export function loadWhaleTheme() {
  if (document.querySelector('link[data-whale-theme]')) return
  const sheet = document.createElement('link')
  sheet.rel = 'stylesheet'
  sheet.href = '/dsh-whale/social-ui.css'
  sheet.dataset.whaleTheme = ''
  document.head.appendChild(sheet)
}

export function el(parent, tag, text) {
  const node = document.createElement(tag)
  if (text) node.textContent = text
  parent.appendChild(node)
  return node
}

export function button(parent, label, action) {
  const node = el(parent, 'button', label)
  node.type = 'button'
  node.onclick = action
  return node
}

export function whaleDialog(kind, title) {
  loadWhaleTheme()
  const dialog = el(document.body, 'dialog')
  dialog.dataset[kind] = ''
  dialog.className = 'sw-dialog'
  dialog.setAttribute('aria-label', title)
  const header = el(dialog, 'header')
  header.className = 'sw-header'
  const pet = el(header, 'button')
  pet.type = 'button'
  pet.className = 'sw-pet'
  pet.setAttribute('aria-label', '摸摸鲸鱼')
  pet.title = '摸摸鲸鱼'
  const mark = el(pet, 'img')
  mark.className = 'sw-mark'
  mark.src = '/dsh-whale/avatar.png'
  mark.alt = ''
  mark.width = 42
  mark.height = 42
  const react = () => mark.dispatchEvent(new Event('dsh-whale:pet', { bubbles: true }))
  pet.onclick = react
  const heading = el(header, 'h2', title)

  // Native dialog backdrops target the dialog itself. Both ends of the
  // gesture must be outside so selecting text across the edge stays safe.
  function outside(event) {
    if (event.target !== dialog) return false
    const rect = dialog.getBoundingClientRect()
    return event.clientX < rect.left || event.clientX >= rect.right ||
      event.clientY < rect.top || event.clientY >= rect.bottom
  }
  let backdropPointer
  dialog.addEventListener('pointerdown', event => {
    backdropPointer = event.isPrimary && event.button === 0 && outside(event) ? event.pointerId : null
  })
  dialog.addEventListener('pointerup', event => {
    if (backdropPointer !== event.pointerId || !outside(event)) backdropPointer = null
  })
  dialog.addEventListener('pointercancel', () => { backdropPointer = null })
  dialog.addEventListener('click', event => {
    if (backdropPointer != null && outside(event)) dialog.close()
    backdropPointer = null
  })
  function show() {
    if (!dialog.open) dialog.showModal()
    react()
  }
  return { dialog, header, heading, react, show }
}

// Check the host when visible. Returning from a background tab checks immediately.
export function watchSnapshots(read, signal) {
  let busy = false
  async function check() {
    if (document.hidden || signal.aborted || busy) return
    busy = true
    try { await read() } finally { busy = false }
  }
  const timer = setInterval(check, 60_000)
  document.addEventListener('visibilitychange', check, { signal })
  signal.addEventListener('abort', () => clearInterval(timer), { once: true })
}
