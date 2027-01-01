import { Session, startClock } from '../shared/session.js'

// A separate MessagePort for each player keeps identity out of game messages.
const session = new Session()
startClock(session)
self.onmessage = ({ ports: [port] }) => {
  const { receive, disconnect } = session.connect({
    send(channel, data) {
      port.postMessage({ channel, data })
    },
    close() {
      port.postMessage(null)
      closePort()
    },
  })
  function closePort() {
    disconnect()
    port.close()
  }
  port.onmessage = ({ data }) => (data === null ? closePort() : receive(data))
}
