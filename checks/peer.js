import { chromium } from 'playwright-core'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import assert from 'node:assert/strict'

// Serve only the Pages artifact from a project subpath. No /status or /play.
const files = new URL('../dist/', import.meta.url)
const errors = []
const server = createServer(async (req, res) => {
  const path = req.url.replace(/^\/NightFall\//, '') || 'index.html'
  const types = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.png': 'image/png',
    '.wav': 'audio/wav',
    '.mp3': 'audio/mpeg',
  }
  try {
    if (!/^[\w/-]+\.\w+$/.test(path)) throw Error()
    const file = await readFile(new URL(path, files))
    res.writeHead(200, { 'Content-Type': types[extname(path)] }).end(file)
  } catch {
    errors.push(req.url)
    res.writeHead(404).end()
  }
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
const url = 'http://127.0.0.1:' + server.address().port + '/NightFall/'
async function open(name) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 720 } })
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || m.text().includes('Shot replay mismatch')) errors.push(m.text())
  })
  page.on('websocket', () => errors.push('Unexpected WebSocket'))
  await page.addInitScript(() => {
    // Observe rendered HUD text without adding hooks to the production client.
    const original = CanvasRenderingContext2D.prototype.fillText
    const rect = CanvasRenderingContext2D.prototype.fillRect
    CanvasRenderingContext2D.prototype.fillRect = function (x, y, w, h) {
      if (this.canvas.id === 'hud' && w === 8 && h === 2 && this.fillStyle === '#b1ffce')
        window.halfWidth = Math.abs(y + 1)
      return rect.apply(this, arguments)
    }
    window.labels = {}
    CanvasRenderingContext2D.prototype.fillText = function (...args) {
      if (this.canvas.id === 'hud') window.labels[args[0]] = args[1]
      return original.apply(this, args)
    }
  })
  await page.goto(url)
  await page.fill('#name', name)
  assert.equal(await page.isVisible('#start'), false)
  return page
}

async function waitLabel(page, text) {
  await page.waitForFunction((key) => Object.hasOwn(window.labels, key), text)
}

async function exchange(host, guest) {
  await host.check('#lan')
  await host.click('#exchange')
  await host.waitForSelector('#code:visible')
  const invite = await host.inputValue('#code')
  assert.match(invite, /^NF1-INVITE-/)
  await guest.click('#guest')
  await guest.fill('#paste', 'invalid')
  await guest.click('#exchange')
  await guest.waitForSelector('#roomStatus.error')
  await guest.fill('#paste', invite)
  await guest.click('#exchange')
  await guest.waitForSelector('#code:visible')
  const reply = await guest.inputValue('#code')
  assert.match(reply, /^NF1-REPLY-/)
  await host.fill('#paste', reply)
  await host.click('#exchange')
  await host.waitForSelector('#another:visible')
  console.log('Connected via invite and reply', invite.length, reply.length)
}

let host, guest, second
try {
  host = await open('Host')
  await host.click('#solo')
  await waitLabel(host, 'SOLO   /   0 KILLS')
  await host.mouse.move(970, 360)
  await host.waitForFunction(() => window.halfWidth > 6)
  await host.mouse.move(650, 360)
  await host.waitForFunction(() => window.halfWidth < 2 && window.halfWidth > 1)
  await host.mouse.click(800, 380)
  await waitLabel(host, '6 / 49')
  await host.keyboard.press('Escape')
  await host.click('#leave')
  await host.click('#host')
  guest = await open('Guest')
  await exchange(host, guest)
  await host.click('#another')
  await host.click('#cancelRoom')
  await host.waitForSelector('#begin:visible')
  second = await open('Second')
  await host.click('#another')
  await exchange(host, second)
  await host.click('#begin')
  await waitLabel(second, 'Guest')
  await waitLabel(guest, 'Second')
  await waitLabel(host, '3 ONLINE   /   0 KILLS')
  await host.evaluate(() => (window.labels = {}))
  await second.close()
  second = null
  await waitLabel(host, '2 ONLINE   /   0 KILLS')
  await waitLabel(host, 'Guest')
  await waitLabel(guest, 'Host')
  const x = await host.evaluate(() => window.labels.Guest)
  await guest.keyboard.down('d')
  await host.waitForFunction((x) => window.labels.Guest > x + 40, x)
  await guest.keyboard.up('d')
  await guest.mouse.click(800, 380)
  await waitLabel(guest, '6 / 49')
  await guest.keyboard.press('Escape')
  await guest.click('#leave')
  await waitLabel(host, '1 ONLINE   /   0 KILLS')
  await host.keyboard.press('Escape')
  await host.click('#inviteMore')
  await guest.evaluate(() => (window.labels = {}))
  await exchange(host, guest)
  await waitLabel(guest, 'Host')
  await host.click('#cancelRoom')
  await host.keyboard.press('Escape')
  await host.click('#leave')
  await guest.waitForSelector('#menu:visible')
  assert.deepEqual(errors, [])
  console.log('Static solo, WebRTC play, rejoin and shutdown passed')
} catch (e) {
  console.log(errors)
  for (const p of [host, guest, second]) {
    if (p) console.log(await p.evaluate(() => [document.body.innerText, window.labels]))
  }
  throw e
} finally {
  await browser.close()
  server.close()
}
