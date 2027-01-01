import { CONTROL, MAX_PLAYERS } from '../shared/protocol.js'
import { createPeer, unpackCode } from './webrtc.js'

const $ = (s) => document.querySelector(s)
const dialog = $('#lobby'),
  code = $('#code'),
  paste = $('#paste'),
  exchange = $('#exchange')
const guests = new Set()
let host,
  active,
  pending,
  step,
  revision = 0,
  launch,
  onLost

function status(text, error = false) {
  $('#roomStatus').textContent = text
  $('#roomStatus').classList.toggle('error', error)
}

function show(stage, hint, button = '') {
  revision++
  step = stage
  $('#roomHint').textContent = hint
  if (stage !== 'accept' && stage !== 'waiting') code.value = ''
  $('#network').hidden = step !== 'create'
  $('#outgoing').hidden = !['accept', 'waiting'].includes(step)
  $('#incoming').hidden = !['accept', 'reply'].includes(step)
  $('#begin').hidden = step !== 'connected' || !!active
  $('#another').hidden = step !== 'connected' || guests.size >= MAX_PLAYERS - 1
  $('#retry').hidden = !['accept', 'waiting', 'failed'].includes(step)
  $('#retry').textContent = host ? 'New invite' : 'Try another invite'
  $('#copy').textContent = 'Copy'
  exchange.hidden = !button
  exchange.textContent = button
  exchange.disabled = false
  paste.value = ''
  status('')
}

function dropPending() {
  revision++
  const previous = pending
  pending = null
  previous?.close()
  code.value = paste.value = ''
}

function reset() {
  dropPending()
  if (host) {
    show(
      'create',
      active
        ? 'The game stays live as you invite another player.'
        : 'Invite one friend at a time. The game starts when you’re ready.',
      'Create invite',
    )
  } else {
    show(
      'reply',
      'Paste the invite from your host. Internet invites use Google STUN. Share codes only with people you trust.',
      'Create reply',
    )
  }
}

function connected() {
  const count = guests.size
  show(
    'connected',
    active
      ? 'Your friend is joining the game. Close this window to resume.'
      : 'All connected players will join when you start the game.',
  )
  status(count + (count === 1 ? ' guest connected' : ' guests connected'))
}

function attach(guest) {
  active.attach(guest)
  guest.send(CONTROL, { type: 'start' })
}

function onReady(link) {
  if (pending !== link) return link.close()
  if (host) {
    pending = null
    guests.add(link)
    if (active) attach(link)
    connected()
  } else {
    show('joined', 'You’re connected. The game will open when the host starts.')
    status('Waiting for host…')
    link.receive = (m) => {
      if (m.type !== 'start') return
      pending = null
      active = link
      dialog.close()
      launch('guest', link)
    }
  }
}

function onClose(link, reason) {
  if (pending === link) {
    pending = null
    show('failed', 'Try a fresh pair of codes. Some networks require a relay.')
    status(reason, true)
  } else if (guests.delete(link)) {
    if (dialog.open && step === 'connected') {
      if (guests.size) connected()
      else reset()
    }
  } else if (link === active) onLost('Lost connection to the host.')
}

export function closeRoom() {
  const previous = active
  active = null
  dropPending()
  for (const guest of guests) guest.close()
  guests.clear()
  if (!host) previous?.close()
  if (dialog.open) dialog.close()
}

function cancel() {
  // Abandoning an extra invite must keep the guests already in the lobby.
  if (!active && host && guests.size && step !== 'connected') {
    dropPending()
    connected()
    return
  }
  if (active) dropPending()
  else closeRoom()
  dialog.close()
}
dialog.oncancel = (e) => {
  e.preventDefault()
  cancel()
}
$('#cancelRoom').onclick = cancel
$('#retry').onclick = $('#another').onclick = reset

export function openRoom(asHost, start, lost) {
  host = asHost
  launch = start
  onLost = lost
  $('#roomTitle').textContent = host ? 'Host game' : 'Join game'
  $('#outLabel').textContent = host ? 'Your invite code' : 'Your reply code'
  $('#inLabel').textContent = host ? 'Friend’s reply code' : 'Host’s invite code'
  paste.placeholder = host ? 'Paste reply code here' : 'Paste invite code here'
  if (guests.size >= MAX_PLAYERS - 1) show('full', 'All player slots are occupied.')
  else reset()
  dialog.showModal()
  if (!host) paste.focus()
}

$('#begin').onclick = () => {
  if (!guests.size) return
  dialog.close()
  active = launch('host')
  if (active) for (const guest of guests) attach(guest)
}

code.onclick = () => code.select()
$('#copy').onclick = async () => {
  code.select()
  try {
    await navigator.clipboard.writeText(code.value)
    $('#copy').textContent = 'Copied'
  } catch {
    status('Code selected. Press Ctrl+C or ⌘C to copy.')
  }
}

exchange.onclick = async () => {
  const current = ++revision
  exchange.disabled = true
  status(step === 'accept' ? 'Checking reply…' : 'Preparing connection…')
  try {
    if (step === 'accept') {
      const answer = await unpackCode('REPLY', paste.value)
      if (current !== revision) return
      await pending.accept(answer)
      if (current === revision) {
        show('connecting', 'Connecting to your guest…')
        $('#retry').hidden = false
      }
      return
    }

    const offer = host ? null : await unpackCode('INVITE', paste.value)
    if (current !== revision) return
    const lan = host ? $('#lan').checked : offer.lan
    pending = createPeer({ host, lan, onReady, onClose })
    const result = host ? await pending.invite() : await pending.reply(offer)
    if (current !== revision) return
    code.value = result
    if (host) {
      show(
        'accept',
        'Send this invite to one friend. Keep this window open and paste their reply below.',
        'Connect guest',
      )
    } else {
      show('waiting', 'Send this reply back to the host. Keep this window open until they connect you.')
      status('Waiting for connection…')
    }
  } catch (error) {
    if (current !== revision) return
    if (step !== 'accept') dropPending()
    status(
      error.name === 'Error'
        ? error.message
        : 'Connection failed. Check the code or request a new invite.',
      true,
    )
    exchange.disabled = false
  }
}
