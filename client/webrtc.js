import { VERSION, CONTROL, STATE } from '../shared/protocol.js'

// No signaling server. Each code holds one complete SDP including ICE candidates.
// Keep the encoded and inflated sizes bounded when reading pasted text.
export async function packCode(type, payload) {
  const input = new Blob([JSON.stringify(payload)]).stream()
  const bytes = new Uint8Array(
    await new Response(input.pipeThrough(new CompressionStream('gzip'))).arrayBuffer(),
  )
  return (
    'NF' +
    VERSION +
    '-' +
    type +
    '-' +
    btoa(String.fromCharCode(...bytes))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replace(/=+$/, '')
  )
}

export async function unpackCode(type, text) {
  const code = text.replace(/\s/g, '')
  const prefix = 'NF' + VERSION + '-' + type + '-'
  if (!code.startsWith(prefix) || code.length > 32768)
    throw Error('Paste a complete NightFall ' + type.toLowerCase() + ' code.')
  try {
    const raw = atob(code.slice(prefix.length).replaceAll('-', '+').replaceAll('_', '/'))
    const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0))
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader()
    const chunks = []
    let length = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.length
      if (length > 65536) {
        await reader.cancel()
        throw Error()
      }
      chunks.push(value)
    }
    const data = JSON.parse(await new Blob(chunks).text())
    if (typeof data.id !== 'string' || typeof data.lan !== 'boolean' || !data.sdp?.startsWith('v=0'))
      throw Error()
    return data
  } catch {
    throw Error('Invalid or incomplete code. Copy the entire code and try again.')
  }
}

function gather(pc) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise((resolve, reject) => {
    // Some networks block STUN. Keep any usable host candidates on timeout.
    const timer = setTimeout(finish, 6500)
    function changed() {
      if (pc.iceGatheringState === 'complete') finish()
    }
    function finish() {
      clearTimeout(timer)
      pc.removeEventListener('icegatheringstatechange', changed)
      if (pc.localDescription?.sdp.includes('a=candidate:')) resolve()
      else reject(Error('No network address found. Check your connection and try again.'))
    }
    pc.addEventListener('icegatheringstatechange', changed)
  })
}

export function createPeer({ host, lan, onReady, onClose }) {
  const pc = new RTCPeerConnection({ iceServers: lan ? [] : [{ urls: 'stun:stun.l.google.com:19302' }] })
  // Reliable commands preserve single-frame taps, weapon changes and drops.
  // Full snapshots supersede each other and can skip ahead under packet loss.
  const commands = pc.createDataChannel('commands', { negotiated: true, id: 0 })
  const states = pc.createDataChannel('snapshots', {
    negotiated: true,
    id: 1,
    ordered: false,
    maxRetransmits: 0,
  })
  let id,
    closed = false,
    greeted = false,
    ready = false,
    timer,
    period = performance.now(),
    count = 0

  // Abrupt tab shutdown can leave ICE 'connected' for many seconds.
  let heartbeat, lastSeen
  function checkPeer() {
    if (performance.now() - lastSeen > 6000) return close('Peer timed out.')
    send(CONTROL, { type: 'heartbeat' })
  }
  function close(reason = 'Connection closed.') {
    if (closed) return
    closed = true
    clearTimeout(timer)
    clearInterval(heartbeat)
    if (ready && commands.readyState === 'open') {
      try {
        commands.send(JSON.stringify({ type: 'bye' }))
      } catch {
        /* transport already gone */
      }
    }
    peer.detach?.()
    pc.close()
    onClose(peer, reason)
  }
  function send(channel, data) {
    const pipe = channel === STATE ? states : commands
    if (closed || pipe.readyState !== 'open') return
    if (pipe.bufferedAmount > 131072) {
      if (pipe === commands) close('Connection stalled.')
      return
    }
    try {
      pipe.send(JSON.stringify(data))
    } catch {
      close('Could not send game data.')
    }
  }
  async function description(type) {
    await pc.setLocalDescription(type === 'INVITE' ? await pc.createOffer() : await pc.createAnswer())
    await gather(pc)
    return packCode(type, { id, lan, sdp: pc.localDescription.sdp })
  }
  const peer = {
    close,
    send,
    async invite() {
      id = Array.from(crypto.getRandomValues(new Uint32Array(3))).join('-')
      return description('INVITE')
    },
    async reply(offer) {
      id = offer.id
      await pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp })
      return description('REPLY')
    },
    async accept(reply) {
      if (reply.id !== id)
        throw Error('This reply belongs to another invite. Ask for the matching reply.')
      await pc.setRemoteDescription({ type: 'answer', sdp: reply.sdp })
      if (!ready && !closed)
        timer = setTimeout(() => close('Direct connection timed out. Try another network.'), 25000)
    },
  }
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') close('Direct connection failed. Try another network.')
    if (pc.connectionState === 'closed') close()
  }
  for (const pipe of [commands, states]) {
    pipe.onopen = () => {
      if (!greeted && commands.readyState === 'open' && states.readyState === 'open') {
        greeted = true
        send(CONTROL, { type: 'ready', version: VERSION })
      }
    }
    pipe.onclose = () => close()
    pipe.onerror = () => close('Peer disconnected.')
    pipe.onmessage = ({ data }) => {
      if (closed) return
      if (performance.now() - period > 1000) {
        period = performance.now()
        count = 0
      }
      if (typeof data !== 'string' || data.length > (host ? 1024 : 262144) || ++count > 160)
        return close()
      try {
        const m = JSON.parse(data)
        lastSeen = performance.now()
        if (m?.type === 'bye') return close()
        if (m?.type === 'heartbeat') return
        if (pipe === states) {
          if (host || m?.type !== STATE) return close()
          if (ready) peer.receive?.(m)
        } else if (!ready) {
          if (m?.type !== 'ready' || m.version !== VERSION) return close('Incompatible peer.')
          ready = true
          heartbeat = setInterval(checkPeer, 1000)
          clearTimeout(timer)
          onReady(peer)
        } else peer.receive?.(m)
      } catch {
        close('Invalid game data from peer.')
      }
    }
  }
  return peer
}
