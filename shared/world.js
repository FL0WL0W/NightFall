import { slide, circleBox } from './collision.js'
// Shared by the server and client prediction. Coordinates are in world pixels.
export const HZ = 60,
  STEP = 1000 / HZ,
  SNAPSHOT_INTERVAL = 3
export const SIZE = 50000,
  RADIUS = 18,
  SPEED = 250,
  RANGE = 2205
export const CELL = 1500,
  REACH = 67
export const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n))
export const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)

// Sprite-space position of the back of the weapon, relative to the body.
// Positive Y is the shooter's right. Long guns seat against the right shoulder.
const shoulder = { back: 5, lateral: 23 }
const sidearm = { back: 48, lateral: 8 }
export const weapons = {
  // Times in ticks. Semi, held automatic, three-round burst and single-shell reloads.
  eagle: {
    spriteWidth: 30,
    grip: 8,
    mount: sidearm,
    name: 'Desert Eagle',
    capacity: 7,
    reserve: 49,
    damage: 80,
    spread: Math.PI / 100,
    delay: 17,
    reload: 84,
  },
  ak: {
    spriteWidth: 108,
    grip: 32,
    mount: shoulder,
    name: 'AK-47',
    capacity: 30,
    reserve: 30,
    damage: 40,
    spread: Math.PI / 130,
    delay: 9,
    reload: 120,
    auto: true,
  },
  m16: {
    spriteWidth: 103,
    grip: 32,
    mount: shoulder,
    name: 'M16',
    capacity: 30,
    reserve: 30,
    damage: 35,
    spread: Math.PI / 110,
    delay: 3,
    reload: 120,
    burst: 3,
  },
  colt: {
    spriteWidth: 24,
    grip: 8,
    mount: sidearm,
    name: 'Colt',
    capacity: 8,
    reserve: 12,
    damage: 52,
    spread: Math.PI / 90,
    delay: 18,
    reload: 90,
  },
  shotgun: {
    spriteWidth: 144,
    grip: 32,
    mount: shoulder,
    name: 'Shotgun',
    capacity: 8,
    reserve: 8,
    damage: 24,
    spread: Math.PI / 20,
    delay: 45,
    reload: 45,
    pellets: 8,
  },
}

export function makeGun(kind) {
  const { capacity, reserve } = weapons[kind]
  return { kind, mag: capacity, reserve }
}

export const camps = []
const buckets = new Map()
const index = (x, y) => Math.floor(x / CELL) + 100 * Math.floor(y / CELL)
for (let y = 550; y < SIZE - 500; y += CELL) {
  for (let x = 550; x < SIZE - 500; x += CELL) {
    const camp = { x, y, blocks: [], lamps: [], spawns: [] }
    camps.push(camp)
    buckets.set(index(x, y), camp)
    const mirror = camps.length % 2 ? 1 : -1
    for (const [dx, dy] of [
      [-295, -156],
      [-231, -156],
      [-295, -92],
      [263, 154],
      [327, 154],
      [-420, 348],
      [411, -356],
      [415, -420],
      [490, 511],
      [178, 736],
    ]) {
      camp.blocks.push({ x: x + dx * mirror, y: y + dy, half: 32 })
    }
    camp.lamps.push({ x: x - 318, y: y + 242 }, { x: x + 355, y: y - 220 })
    for (const [kind, dx, dy] of [
      ['eagle', -450, -450],
      ['ak', -163, 94],
      ['m16', 197, -118],
      ['colt', -290, 300],
      ['shotgun', 324, 235],
    ]) {
      camp.spawns.push({ kind, x: x + dx * mirror, y: y + dy })
    }
  }
}

// All camp objects lie within their 1500px cell.
export function nearby(pos, range) {
  const result = []
  for (let y = Math.floor((pos.y - range) / CELL); y <= Math.floor((pos.y + range) / CELL); y++) {
    for (let x = Math.floor((pos.x - range) / CELL); x <= Math.floor((pos.x + range) / CELL); x++) {
      const camp = buckets.get(x + 100 * y)
      if (camp) result.push(camp)
    }
  }
  return result
}

export function blocked(x, y) {
  if (x < RADIUS || y < RADIUS || x > SIZE - RADIUS || y > SIZE - RADIUS) return true
  for (const camp of nearby({ x, y }, RADIUS + 32)) {
    for (const b of camp.blocks) {
      if (circleBox({ x, y }, b, RADIUS)) return true
    }
  }
  return false
}

export function move(actor, dx, dy, speed = SPEED) {
  const scale = speed / HZ / (Math.hypot(dx, dy) || 1)
  const boxes = nearby(actor, RADIUS + 32 + speed / HZ).flatMap((c) => c.blocks)
  slide(actor, dx * scale, dy * scale, boxes, RADIUS, SIZE)
}

export function predict(player, input) {
  if (player.health <= 0) return
  player.angle = input.angle
  move(player, input.dx, input.dy)
}
