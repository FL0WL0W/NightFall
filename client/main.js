import { defaults } from './lighting.js'
import { aimAngle, verifyShot } from '../shared/shot.js'
import { STEP, distance } from '../shared/world.js'
import { VERSION, CONTROL, INPUT, STATE } from '../shared/protocol.js'
import { local } from './local.js'
import { openRoom, closeRoom } from './lobby.js'
import { connect } from './websocket.js'
import { Timeline } from './timeline.js'
import { ready, createRenderer, slotBoxes, camera } from './renderer.js'

const $ = (s) => document.querySelector(s)
const menu = $('#menu'),
  dialog = $('#controls'),
  canvas = $('#hud'),
  name = $('#name')
name.value = localStorage.nightfallName || ''
const rain = new Audio('./client/assets/rain.mp3')
rain.loop = true
rain.volume = 0.15
const sounds = new Map()
let muted = localStorage.nightfallMuted === 'true'
function soundButton() {
  $('#sound').classList.toggle('muted', muted)
  $('#sound').ariaLabel = muted ? 'Enable sound' : 'Mute sound'
  rain.muted = muted
}
soundButton()
$('#sound').onclick = () => {
  muted = !muted
  localStorage.nightfallMuted = muted
  soundButton()
  if (!muted) rain.play().catch(() => {})
}
function effect(e) {
  if (muted) return
  const kind = e.kind === 'shotgun' ? 'eagle' : e.kind === 'ak' && e.type === 'shot' ? 'm16' : e.kind
  const file = kind + { shot: 'Shoot', reload: 'Reload', cock: 'Cock' }[e.type]
  if (!sounds.has(file)) sounds.set(file, new Audio('./client/assets/' + file + '.wav'))
  const sound = sounds.get(file).cloneNode()
  sound.volume = 0.4 / (1 + distance(e, timeline.me) / 400)
  sound.play().catch(() => {})
}

$('#full').onclick = () => {
  if (document.fullscreenElement) document.exitFullscreen()
  else document.documentElement.requestFullscreen()
}
const dedicated = document.documentElement.hasAttribute('data-dedicated')
$('header').hidden = $('#start').hidden = !dedicated
async function status() {
  if (!dedicated) return
  try {
    const { players, max } = await (await fetch('/status')).json()
    $('header').classList.add('online')
    $('#status').textContent = 'Dedicated server'
    $('#population').textContent = players + ' / ' + max
  } catch {
    $('header').classList.remove('online')
    $('#status').textContent = 'Offline'
    $('#population').textContent = ''
  }
}
status()
setInterval(() => {
  if (!menu.hidden) status()
}, 5000)
const sky = $('#weather').getContext('2d')
const drops = Array.from({ length: 310 }, () => [Math.random(), Math.random(), Math.random()])
function weather(t) {
  const w = innerWidth,
    h = innerHeight
  if (sky.canvas.width !== w || sky.canvas.height !== h) {
    sky.canvas.width = w
    sky.canvas.height = h
  }
  sky.clearRect(0, 0, w, h)
  sky.strokeStyle = '#a7dfff'
  for (const [a, b, c] of drops) {
    const y = (h * b + t * (0.28 + 0.46 * c)) % (h + 40)
    const x = (a * w - y * 0.28 + w) % w
    sky.globalAlpha = c * 0.18
    sky.beginPath()
    sky.moveTo(x, y)
    sky.lineTo(x + 4 * c, y - 15 * c)
    sky.stroke()
  }
}

let render,
  peer,
  id,
  timeline,
  seq,
  lastFrame = 0,
  carry = 0,
  deadline = 0
const keys = new Set(),
  actions = []
const ui = {
  lighting: { ...defaults },
  x: innerWidth * 0.68,
  y: innerHeight * 0.5,
  inventory: false,
  selected: null,
  held: false,
  tap: false,
  hit: -500,
  hurt: -500,
  shots: new Map(),
  traces: [],
}

const lights = $('#lights')
function updateLights() {
  for (const field of lights.querySelectorAll('input')) {
    ui.lighting[field.name] = field.valueAsNumber
    field.previousElementSibling.textContent = field.value
  }
}
lights.oninput = updateLights
$('#hideLights').onclick = () => {
  lights.hidden = true
}
$('#resetLights').onclick = () => {
  for (const field of lights.querySelectorAll('input')) field.value = field.defaultValue
  updateLights()
}
updateLights()

function resetInput() {
  keys.clear()
  actions.length = 0
  ui.held = ui.tap = false
}
function showControls() {
  resetInput()
  $('#inviteMore').hidden = !menu.hidden || ui.mode !== 'host'
  $('#leave').hidden = !menu.hidden
  $('#back').textContent = menu.hidden ? 'Resume' : 'Back'
  dialog.showModal()
}
$('#help').onclick = showControls
$('#inviteMore').onclick = () => {
  dialog.close()
  openRoom(true, startGame, leave)
}
$('#back').onclick = () => dialog.close()
$('#leave').onclick = () => {
  dialog.close()
  leave()
}
function leave(message = '') {
  const previous = peer
  peer = null
  closeRoom()
  previous?.close()
  if (dialog.open) dialog.close()
  lights.hidden = true
  menu.hidden = false
  document.body.classList.remove('playing')
  busy(false)
  $('#notice').textContent = message
  resetInput()
  status()
}

function receive(m) {
  if (m.type === 'welcome' && m.version === VERSION) id = m.id
  if (m.type !== STATE || !id) return
  const oldTick = timeline.newest?.tick
  const hp = timeline.me?.health
  if (!timeline.accept(m, id)) return
  const now = performance.now()
  deadline = now + 8000
  if (hp > timeline.me.health) ui.hurt = now
  if (!timeline.me.health) toggleInventory(false)
  if (!menu.hidden) {
    menu.hidden = true
    document.body.classList.add('playing')
    lastFrame = now
  }
  for (const e of m.events) {
    if (oldTick === undefined || e.tick <= oldTick) continue
    effect(e)
    if (e.type === 'shot') {
      if (e.receipt && !verifyShot({ ...e, ...e.receipt })) {
        // Server results remain authoritative, even on mismatched builds.
        console.warn('Shot replay mismatch', e.tick, e.receipt.seq)
      } else if (e.receipt && e.rays.some((ray) => ray.target !== null)) {
        ui.hit = now
      }
      ui.shots.set(e.player, now)
      ui.traces.push({ ...e, time: now })
    }
  }
}

function busy(value) {
  for (const button of $('#join').querySelectorAll('button')) button.disabled = value
}

$('#join').onsubmit = async (e) => {
  e.preventDefault()
  const mode = e.submitter?.value || 'solo'
  busy(true)
  $('#notice').textContent = ''
  rain.play().catch(() => {})
  try {
    await ready
    render ??= createRenderer($('#game'), canvas)
  } catch (err) {
    console.error(err)
    return leave('Could not load graphics. Reload to retry.')
  }
  localStorage.nightfallName = name.value
  if (mode === 'host' || mode === 'guest') {
    busy(false)
    if (!window.RTCPeerConnection || !window.CompressionStream || !window.DecompressionStream)
      return leave('This browser does not support connection codes. Try a current browser.')
    openRoom(mode === 'host', startGame, leave)
  } else startGame(mode)
}

function startGame(mode, guest) {
  busy(true)
  $('#notice').textContent = 'Joining…'
  ui.mode = mode
  seq = id = carry = 0
  ui.shots.clear()
  ui.traces = []
  toggleInventory(false)
  timeline = new Timeline()
  deadline = performance.now() + 8000
  let link
  const callbacks = {
    open: () => link.send(CONTROL, { type: 'join', name: name.value, version: VERSION }),
    receive: (m) => {
      if (peer === link) receive(m)
    },
    disconnect: () => {
      if (peer === link) leave('Connection closed. Join again to retry.')
    },
  }
  try {
    if (guest) {
      link = guest
      link.receive = callbacks.receive
      queueMicrotask(callbacks.open)
    } else link = mode === 'server' ? connect(callbacks) : local(callbacks)
    peer = link
    return link
  } catch (error) {
    console.error(error)
    leave('Could not start this session. Reload and try again.')
  }
}

function toggleInventory(open) {
  ui.inventory = open
  ui.selected = null
  ui.held = ui.tap = false
  canvas.style.cursor = open ? 'default' : 'none'
}
function action(type, slot, to) {
  if (actions.length < 10) actions.push({ type, slot, to })
}

window.addEventListener('pagehide', () => {
  if (peer || $('#lobby').open) leave()
})
window.addEventListener('blur', resetInput)
window.addEventListener('keydown', (e) => {
  if (!menu.hidden || $('dialog[open]') || e.repeat) return
  keys.add(e.code)
  switch (e.code) {
    case 'Escape':
      e.preventDefault()
      if (!lights.hidden) lights.hidden = true
      else if (ui.inventory) toggleInventory(false)
      else showControls()
      break
    case 'KeyE':
      toggleInventory(!ui.inventory)
      break
    case 'KeyR':
      action('reload')
      break
    case 'KeyF':
      action('pickup')
      break
    case 'KeyQ':
      action('previous')
      break
    case 'KeyL':
      lights.hidden = !lights.hidden
      break
    case 'KeyM':
      $('#sound').click()
      break
    default:
      if (/^Digit[0-9]$/.test(e.code)) action('equip', (Number(e.code.at(-1)) + 9) % 10)
  }
})
window.addEventListener('keyup', (e) => keys.delete(e.code))
canvas.onpointermove = (e) => {
  ui.x = e.clientX
  ui.y = e.clientY
}
window.addEventListener('pointerup', () => {
  ui.held = false
})
canvas.onpointerdown = (e) => {
  if (e.button !== 0 || !menu.hidden || dialog.open) return
  ui.x = e.clientX
  ui.y = e.clientY
  if (!ui.inventory) {
    ui.held = ui.tap = true
    return
  }
  const slot = slotBoxes().findIndex(
    ({ x, y, size }) => ui.x >= x && ui.y >= y && ui.x < x + size && ui.y < y + size,
  )
  if (ui.selected === null) {
    if (timeline.newest.inventory[slot]) ui.selected = slot
  } else {
    if (slot < 0) action('drop', ui.selected)
    else if (slot === ui.selected) action('equip', slot)
    else action('swap', ui.selected, slot)
    ui.selected = null
  }
}

function input() {
  const m = {
    type: INPUT,
    viewTick: timeline.cursor,
    seq: ++seq,
    dx: keys.has('KeyD') - keys.has('KeyA'),
    dy: keys.has('KeyS') - keys.has('KeyW'),
    angle: timeline.me.angle,
    fire: ui.held || ui.tap,
    action: actions.shift(),
  }
  ui.tap = false
  timeline.apply(m)
  // Resolve aim after this input's movement, including when the camera
  // is clamped to the map edge. The pending input is replayed on ack.
  const p = timeline.me,
    cam = camera(p)
  m.angle = aimAngle(p.kind, ui.x / cam.scale + cam.x - p.x, ui.y / cam.scale + cam.y - p.y)
  p.angle = m.angle
  peer.send(INPUT, m)
}

function frame(now) {
  requestAnimationFrame(frame)
  if (peer && now > deadline) leave('Server timed out. Join again to retry.')
  if (!menu.hidden) return weather(now)
  const elapsed = Math.max(0, Math.min(now - lastFrame, STEP * 8))
  lastFrame = now
  carry += elapsed
  while (carry >= STEP) {
    input()
    carry -= STEP
  }
  ui.traces = ui.traces.filter((e) => now - e.time < 140)
  for (const [actor, time] of ui.shots) if (now - time > 200) ui.shots.delete(actor)
  render(timeline.me, timeline.newest, timeline.sample(elapsed), ui, now)
}
requestAnimationFrame(frame)
