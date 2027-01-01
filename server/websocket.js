import { WebSocketServer, WebSocket } from 'ws'
import { STATE, MAX_PLAYERS } from '../shared/protocol.js'

export function attachWebSockets(server, session) {
  const sockets = new WebSocketServer({
    server,
    path: '/play',
    maxPayload: 1024,
    perMessageDeflate: false,
  })
  sockets.on('connection', (ws, req) => {
    if (sockets.clients.size > MAX_PLAYERS * 2) return ws.close(1013)
    if (req.headers.origin) {
      try {
        if (new URL(req.headers.origin).host !== req.headers.host) return ws.close(1008)
      } catch {
        return ws.close(1008)
      }
    }
    const peer = {
      send(channel, data) {
        if (ws.readyState !== WebSocket.OPEN) return
        if (channel === STATE && ws.bufferedAmount > 65536) return
        ws.send(JSON.stringify(data))
      },
      close: () => ws.close(1008),
    }
    const { receive, disconnect } = session.connect(peer)
    const joinTimer = setTimeout(() => ws.close(1008), 5000)
    let period = Date.now(),
      count = 0
    ws.alive = true
    ws.on('pong', () => {
      ws.alive = true
    })
    ws.on('error', () => ws.terminate())
    ws.on('message', (bytes, binary) => {
      if (Date.now() - period >= 1000) {
        period = Date.now()
        count = 0
      }
      if (binary || ++count > 150) return ws.close(1008)
      let message
      try {
        message = JSON.parse(bytes.toString())
      } catch {
        return ws.close(1007)
      }
      clearTimeout(joinTimer)
      receive(message)
    })
    ws.on('close', () => {
      clearTimeout(joinTimer)
      disconnect()
    })
  })
  const heartbeat = setInterval(() => {
    for (const ws of sockets.clients) {
      if (!ws.alive) ws.terminate()
      else {
        ws.alive = false
        ws.ping()
      }
    }
  }, 15000)
  return () => {
    clearInterval(heartbeat)
    for (const ws of sockets.clients) ws.terminate()
    sockets.close()
  }
}
