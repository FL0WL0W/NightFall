import { BODY_SCALE, muzzle } from '../shared/shot.js'
import { weapons, clamp } from '../shared/world.js'

// Advance on distance traveled, including interpolated remote motion. A
// stationary actor (even one pushing against a wall) has no idle cycle.
export function stride(previous, p, now) {
  const travel = previous ? Math.hypot(p.x - previous.x, p.y - previous.y) : Infinity
  if (!previous || p.life !== previous.life || travel > 100)
    return { x: p.x, y: p.y, life: p.life, time: now, phase: 0, sway: 0 }
  if (travel < 0.001) {
    // Multiple display frames can share a single simulation tick.
    if (now - previous.time > 32) previous.sway = 0
    return previous
  }
  const phase = previous.phase + travel / 25
  return { x: p.x, y: p.y, life: p.life, time: now, phase, sway: 3 * Math.sin(phase) }
}

// The hands, weapon, shadow pass and effects all use this frame's pose.
// Recoil and reload are cosmetic. The simulation checks the resting muzzle.
export function weaponPose(p, targets, elapsed) {
  const gun = weapons[p.kind]
  const contact = muzzle(p, targets)
  const reload = p.reload && elapsed > 100 ? 1 : 0
  const kick = elapsed < 25 ? 0 : clamp(1 - (elapsed - 25) / 95, 0, 1)
  const long = gun.mount.back < gun.grip
  const tilt = -reload * 0.56 - kick * (long ? 0.055 : 0.14)
  const back = gun.mount.back - kick * (long ? 3 : 10) - reload * (long ? 0 : 22)
  const y = gun.mount.lateral
  // Foreshorten the barrel at contact instead of pushing the hands behind the body.
  const x = Math.min(back, contact.length / BODY_SCALE)
  const width = Math.min(gun.spriteWidth, contact.length / BODY_SCALE - x)
  function along(fraction) {
    return { x: x + Math.cos(tilt) * width * fraction, y: y + Math.sin(tilt) * width * fraction }
  }
  const end = along(1)
  const c = Math.cos(p.angle) * BODY_SCALE,
    s = Math.sin(p.angle) * BODY_SCALE
  const tip = { x: p.x + end.x * c - end.y * s, y: p.y + end.x * s + end.y * c }
  const trigger = along(gun.grip / gun.spriteWidth)
  const support = along(long ? 0.6 : gun.grip / gun.spriteWidth)
  return { x, y, width, tilt, tip, trigger, support, long, reload }
}
