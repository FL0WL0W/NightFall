import { nearby, RANGE, RADIUS, weapons } from './world.js'
import { rayBox, rayCircle } from './collision.js'

// Authored in the same pixel coordinates as the Clutch top-view sprites.
export const BODY_SCALE = 0.56

export function barrelLength(kind) {
  const gun = weapons[kind]
  return (gun.mount.back + gun.spriteWidth) * BODY_SCALE
}

// The barrel runs parallel to the facing direction, offset to the right.
// Solve for the facing angle that puts the cursor on that line.
export function aimAngle(kind, dx, dy) {
  const angle = Math.atan2(dy, dx)
  if (!kind) return angle
  const offset = weapons[kind].mount.lateral * BODY_SCALE
  const range = Math.max(Math.hypot(dx, dy), Math.hypot(barrelLength(kind), offset))
  const corrected = angle - Math.asin(offset / range)
  return corrected < -Math.PI ? corrected + 2 * Math.PI : corrected
}

function barrelBase(p) {
  const offset = weapons[p.kind].mount.lateral * BODY_SCALE
  return { x: p.x - Math.sin(p.angle) * offset, y: p.y + Math.cos(p.angle) * offset }
}

function firstHit(origin, dx, dy, limit, covers, targets) {
  let length = limit,
    target = null
  for (const box of covers) length = Math.min(length, rayBox(origin, dx, dy, box))
  for (const actor of targets) {
    const d = rayCircle(origin, dx, dy, actor, RADIUS)
    if (d < length) {
      length = d
      target = actor.id
    }
  }
  return { x: origin.x + dx * length, y: origin.y + dy * length, target, length }
}

// The barrel itself cannot bypass a thin wall or a walker at point-blank range.
export function muzzle(p, targets = []) {
  const reach = barrelLength(p.kind)
  const base = barrelBase(p)
  const blocks = nearby(base, reach + 32).flatMap((c) => c.blocks)
  const hit = firstHit(base, Math.cos(p.angle), Math.sin(p.angle), reach, blocks, targets)
  return { ...hit, blocked: hit.length < reach }
}

// Project the edge rays onto the plane through the cursor, perpendicular
// to the aim line. Units here are world pixels, independent of camera zoom.
export function spreadAt(kind, forward) {
  return Math.max(0, forward) * Math.tan(weapons[kind].spread / 2)
}

// Both runtimes reconstruct the muzzle from the authorized pose and rewound
// targets. No client-provided muzzle coordinates participate in hit detection.
export function resolveShot({ shooter, kind, angle, rolls, targets }) {
  const origin = muzzle({ ...shooter, kind, angle }, targets)
  const gun = weapons[kind]
  const count = gun.pellets ?? 1
  const covers = nearby(origin, RANGE + 32).flatMap((c) => c.blocks)
  const rays = Array.from({ length: count }, (_, i) => {
    const theta = angle + ((i + rolls[i]) / count - 0.5) * gun.spread
    const { x, y, target } = origin.blocked
      ? origin
      : firstHit(origin, Math.cos(theta), Math.sin(theta), RANGE, covers, targets)
    return { x, y, target }
  })
  return { x: origin.x, y: origin.y, rays }
}

// Only the shooter's receipt needs the candidate list. Cull targets that
// can't be hit by ANY pellet in the spread cone, including their radius.
export function inShotCone(origin, actor) {
  const base = barrelBase(origin)
  const dx = actor.x - base.x,
    dy = actor.y - base.y
  const x = Math.cos(origin.angle),
    y = Math.sin(origin.angle)
  const along = dx * x + dy * y,
    across = Math.abs(dx * y - dy * x)
  const half = weapons[origin.kind].spread / 2
  return (
    Math.hypot(dx, dy) <= RANGE + RADIUS + barrelLength(origin.kind) &&
    along >= -RADIUS &&
    across * Math.cos(half) - along * Math.sin(half) <= RADIUS
  )
}

export function verifyShot(receipt) {
  const gun = weapons[receipt?.kind]
  if (
    !gun ||
    !receipt.shooter ||
    !Array.isArray(receipt.rolls) ||
    !Array.isArray(receipt.rays) ||
    !Array.isArray(receipt.targets) ||
    receipt.rolls.length !== (gun.pellets ?? 1) ||
    receipt.rolls.some((n) => !Number.isFinite(n) || n < 0 || n >= 1)
  )
    return false
  const { x, y, rays } = resolveShot(receipt)
  return (
    Math.hypot(receipt.x - x, receipt.y - y) < 0.001 &&
    rays.length === receipt.rays.length &&
    rays.every((ray, i) => {
      const other = receipt.rays[i]
      return (
        !!other && ray.target === other.target && Math.hypot(ray.x - other.x, ray.y - other.y) < 0.001
      )
    })
  )
}
