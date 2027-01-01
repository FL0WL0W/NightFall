// npm run test:browser after installing Chromium with Playwright.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { createNightFall } from '../server/index.js'

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
const app = createNightFall()
const errors = []
const game = app.session.game
async function waitFor(predicate) {
  for (let n = 0; n < 100; n++) {
    if (predicate()) return
    await delay(50)
  }
  assert.fail('Timed out waiting for ' + predicate)
}

async function join(name) {
  const page = await browser.newPage({ viewport: { width: 1050, height: 680 } })
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('response', (r) => {
    if (r.status() > 399) errors.push(r.url())
  })
  page.on('console', (m) => {
    if (m.type() === 'error' || m.text().includes('Shot replay mismatch')) errors.push(m.text())
  })
  await page.goto('http://127.0.0.1:' + app.server.address().port)
  await page.fill('#name', name)
  await page.click('#start')
  await page.waitForSelector('body.playing', { state: 'attached', timeout: 8000 })
  return page
}

try {
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  const a = await join('Player 1')
  const pixels = await a.evaluate(async () => {
    const { createLighting, PAD } = await import('/client/lighting.js')
    const mk = (size) => {
      const c = document.createElement('canvas')
      c.width = c.height = size
      return c
    }
    const c = mk(256),
      world = mk(256),
      caster = mk(128 + PAD)
    const draw = createLighting(c)
    const gl = c.getContext('webgl2')
    const ctx = world.getContext('2d')
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, 256, 256)
    const m = caster.getContext('2d')
    function sample() {
      draw(world, caster, [{ x: 128, y: 128, r: 127, color: [0.5, 0.5, 0.5], sharpness: 0.9 }])
      const bytes = new Uint8Array(4)
      gl.readPixels(200, 128, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
      if (gl.getError()) throw Error('GL error')
      return bytes[0]
    }
    const light = sample()
    m.fillRect(PAD / 2 + 80, PAD / 2 + 58, 8, 12)
    const shadow = sample()
    m.clearRect(0, 0, caster.width, caster.height)
    m.fillRect(PAD / 2 + 80, PAD / 2 + 90, 8, 12)
    return { light, shadow, moved: sample() }
  })
  console.log('light test', pixels)
  assert.ok(pixels.shadow < pixels.light - 10 && pixels.moved === pixels.light)
  const contacts = await a.evaluate(async () => {
    const { createLighting, PAD } = await import('/client/lighting.js')
    const { drawCrates } = await import('/client/renderer.js')
    function surface(size) {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = size
      return canvas
    }
    const canvas = surface(256)
    const render = createLighting(canvas),
      gl = canvas.getContext('webgl2')
    const scene = surface(256).getContext('2d')
    const mask = surface(128 + PAD).getContext('2d')
    const left = { x: 96, y: 128, half: 32 },
      right = { x: 160, y: 128, half: 32 }
    function paint(blocks) {
      scene.fillStyle = 'white'
      scene.fillRect(0, 0, 256, 256)
      mask.resetTransform()
      mask.clearRect(0, 0, mask.canvas.width, mask.canvas.height)
      mask.setTransform(0.5, 0, 0, 0.5, PAD / 2, PAD / 2)
      drawCrates(scene, mask, blocks, [], true)
      return scene.getImageData(128, 96, 64, 64).data
    }
    const isolated = paint([right])
    const adjacent = paint([right, left])
    const sameFace = isolated.every((v, i) => v === adjacent[i])
    const seam = scene.getImageData(0, 93, 256, 1).data
    const sameShade = seam[4 * 127 + 3] === seam[4 * 96 + 3]
    // Compare the same pixel with and without contact shading. Keep
    // the crate shadow mask and the distance to the light unchanged.
    function sample(lights) {
      const edge = scene.getImageData(128, 93, 1, 1)
      function read() {
        render(scene.canvas, mask.canvas, lights)
        const pixel = new Uint8Array(4)
        gl.readPixels(128, 255 - 93, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
        return Array.from(pixel.slice(0, 3))
      }
      const shaded = read()
      scene.fillStyle = 'white'
      scene.fillRect(128, 93, 1, 1)
      const clear = read()
      scene.putImageData(edge, 128, 93)
      return { edge: shaded, clear }
    }
    const dark = sample([])
    const fire = sample([{ x: 128, y: 60, r: 400, color: [0.68, 0.38, 0.14] }])
    const lamp = sample([{ x: 128, y: 60, r: 370, color: [0.45, 0.48, 0.4] }])
    return { sameFace, sameShade, dark, fire, lamp }
  })
  console.log('Adjacent crate lighting', contacts)
  assert.ok(contacts.sameFace && contacts.sameShade)
  assert.ok(contacts.dark.edge[0] < contacts.dark.clear[0] - 20)
  assert.ok(contacts.fire.edge[0] > contacts.dark.edge[0] + 50)
  assert.ok(contacts.fire.edge[0] > contacts.fire.edge[2])
  assert.deepEqual(contacts.lamp.edge, contacts.lamp.clear)
  assert.equal(contacts.lamp.edge[0], 255)
  // Measure the sprite and tracer independently in screen coordinates.
  // Delay snapshots while strafing to expose accidental use of the server muzzle.
  await a.evaluate(() => {
    const proto = CanvasRenderingContext2D.prototype
    const draw = proto.drawImage,
      move = proto.moveTo
    window.tracerErrors = []
    let tip
    proto.drawImage = function (img, x, y, w, h) {
      if (
        img.src?.endsWith('Top.png') &&
        this.canvas.width === innerWidth &&
        !this.imageSmoothingEnabled
      ) {
        tip = this.getTransform().transformPoint({ x: x + w, y: y + h / 2 })
      }
      return draw.apply(this, arguments)
    }
    proto.moveTo = function (x, y) {
      if (this.strokeStyle === '#ffce75' && tip) {
        const tail = this.getTransform().transformPoint({ x, y })
        window.tracerErrors.push(Math.hypot(tail.x - tip.x, tail.y - tip.y))
      }
      return move.apply(this, arguments)
    }
  })
  const [source] = app.session.peers.keys()
  const send = source.send
  source.send = (channel, data) => {
    const snapshot = structuredClone(data)
    setTimeout(() => send(channel, snapshot), 100)
  }
  const [player] = game.players.values()
  await a.keyboard.down('s')
  await waitFor(() => player.y > 525)
  await a.mouse.click(960, 340)
  await a.waitForFunction(() => window.tracerErrors.length >= 2, null, { timeout: 3000 })
  await a.keyboard.up('s')
  source.send = send
  const delta = await a.evaluate(() => Math.max(...window.tracerErrors))
  assert.ok(delta < 0.01, 'Tracer missed drawn muzzle by ' + delta + ' pixels')
  console.log('Moving shot, maximum offset in pixels', delta)
  const b = await join('Player 2')
  const [one, two] = [...game.players.values()]
  assert.notEqual(one.id, two.id)
  await b.keyboard.down('d')
  await waitFor(() => two.x > 602)
  await b.keyboard.up('d')
  await b.mouse.click(827, 380)
  await waitFor(() => two.inventory[0].mag === 6)
  assert.equal(one.inventory[0].mag, 6)
  await b.keyboard.press('l')
  await b.locator('#lights input[name="shadowFactor"]').fill('1.015')
  await b.click('#resetLights')
  await b.keyboard.press('l')
  await b.keyboard.press('e')
  await b.waitForFunction(() => document.querySelector('#hud').style.cursor === 'default')
  await b.mouse.click(322, 290)
  await b.mouse.click(15, 255)
  await waitFor(() => two.inventory[0] === null)
  await b.keyboard.press('e')
  await b.keyboard.press('f')
  await waitFor(() => two.inventory[0]?.mag === 6)
  await b.keyboard.press('Escape')
  await b.click('#leave', { timeout: 3000 })
  await waitFor(() => game.players.size === 1)
  await a.reload()
  await waitFor(() => game.players.size === 0)
  assert.deepEqual(errors, [])
  console.log('Two-client browser and WebGL checks passed')
} finally {
  await browser.close()
  app.stop()
}
