export function connect({ open, receive, disconnect }) {
  const url = new URL('/play', location.href)
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  const socket = new WebSocket(url)
  socket.onopen = open
  socket.onmessage = (e) => receive(JSON.parse(e.data))
  socket.onclose = disconnect
  return {
    send(channel, message) {
      if (socket.readyState === WebSocket.OPEN && socket.bufferedAmount < 32768)
        socket.send(JSON.stringify(message))
    },
    close() {
      socket.close()
    },
  }
}
