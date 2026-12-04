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

const sleepScenes = [
  { image:'/dsh-whale/sleep-moon.webp', caption:'枕着小月牙，已经睡熟啦。' },
  { image:'/dsh-whale/sleep-rice.webp', caption:'在梦里给自己留了个饭团。' },
  { image:'/dsh-whale/sleep-tail.webp', caption:'抱着尾巴，睡成了软乎乎的一团。' },
]
const wakeClock = new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})

// Choose once when a sleep notice appears. Status polls and renames keep the same scene.
export function sleepNotice(parent) {
  const scene=sleepScenes[Math.floor(Math.random()*sleepScenes.length)]
  const box=el(parent,'div')
  box.className='sw-sleep'
  const picture=el(box,'img')
  picture.alt=''
  picture.src=scene.image
  picture.onerror=()=>{picture.hidden=true}
  const copy=el(box,'div')
  const caption=el(copy,'strong')
  const detail=el(copy,'small')
  const action=el(detail,'span')
  const clock=el(detail,'span')
  return {
    update(name,wakeAt,hint) {
      const title=name+scene.caption
      const time=Number.isFinite(wakeAt)?wakeClock.format(wakeAt)+' 起床（北京时间）':''
      if (title!==caption.textContent) caption.textContent=title
      if (action.textContent!==hint) action.textContent=hint
      if (clock.textContent!==time) clock.textContent=time
    },
    remove:()=>box.remove(),
  }
}

// Only explicitly registered, non-secret editor fields get browser drafts.
// A draft applies to the saved value it was edited from, including false and ''.
export function rememberInput(id, input, options = {}) {
  const key = 'sw-setting-draft/' + id
  const prop = input.type === 'checkbox' ? 'checked' : 'value'
  const read = options.read || (() => input[prop])
  const apply = options.apply || (value => { input[prop] = value })
  let base = options.base ?? read()
  let owned
  try {
    owned = localStorage.getItem(key)
    const draft = JSON.parse(owned)
    if (draft?.base === base && typeof draft.value === typeof read()) {
      apply(draft.value)
      const status=input.closest('.whale-settings')?.querySelector('[role=status]')
      if (!options.selection && read()!==base && status) status.textContent='已恢复未保存的草稿。点保存后生效。'
    } else if (owned !== null) localStorage.removeItem(key)
  } catch { /* The saved server setting is available without browser storage. */ }
  function clear() {
    try { if (localStorage.getItem(key)===owned) localStorage.removeItem(key) } catch { /* Storage disabled. */ }
  }
  function capture() {
    const value = read()
    try {
      if (value !== base) {
        owned = JSON.stringify({base,value})
        localStorage.setItem(key,owned)
      } else clear()
    } catch { /* Saving explicitly still writes to the host. */ }
  }
  input.addEventListener('input',capture)
  input.addEventListener('change',capture)
  return {capture, clear, saved(value) { base=value; if (input.isConnected) capture() }}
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
