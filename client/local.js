// Keep WebRTC on the main thread. The worker only sees game protocol messages.
export function local(callbacks) {
  const worker = new Worker(new URL('./simulation-worker.js', import.meta.url), { type: 'module' })
  worker.onerror = callbacks.disconnect
  function portFor(send, close) {
    const { port1, port2 } = new MessageChannel()
    worker.postMessage(null, [port2])
    port1.onmessage = ({ data }) => (data === null ? close() : send(data.channel, data.data))
    return port1
  }
  const own = portFor((channel, message) => callbacks.receive(message), callbacks.disconnect)
  queueMicrotask(callbacks.open)
  return {
    send(channel, message) {
      own.postMessage(message)
    },
    attach(remote) {
      const port = portFor(remote.send, remote.close)
      remote.receive = (m) => port.postMessage(m)
      remote.detach = () => {
        port.postMessage(null)
        port.close()
      }
    },
    close() {
      own.close()
      worker.terminate()
    },
  }
}
