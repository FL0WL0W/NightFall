import { stride, weaponPose } from './pose.js'
import { BODY_SCALE, aimAngle, muzzle, spreadAt } from '../shared/shot.js'
import { SIZE, nearby, clamp, distance, weapons, REACH, HZ } from '../shared/world.js'
import { createLighting, PAD } from './lighting.js'

const art = {}
const parts = ['Body', 'LeftArm', 'RightArm', 'LeftForeArm', 'RightForeArm', 'LeftHand', 'RightHand']
export const ready = Promise.all(
  [
    'Grass',
    'Crate64x64',
    'Head',
    'CampFire',
    'streetlamp',
    ...['Deni', 'Zombie'].flatMap((s) => parts.map((k) => s + '/' + k)),
    ...Object.keys(weapons).flatMap((k) => [k + 'Top', k + 'Side']),
  ].map((k) => {
    const img = (art[k] = new Image())
    img.src = './client/assets/' + k + '.png'
    return img.decode()
  }),
)

function sprite(ctx, img, x, y, w = img.width, h = img.height) {
  ctx.drawImage(img, x - w / 2, y - h / 2, w, h)
}

function glow(ctx, x, y, r, color) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r)
  g.addColorStop(0, color)
  g.addColorStop(1, 'transparent')
  ctx.fillStyle = g
  ctx.fillRect(x - r, y - r, r * 2, r * 2)
}

// Store ground visibility in scene alpha. Opaque sprites drawn afterwards
// replace it, so contact shading can never darken a neighboring crate.
export function drawCrates(ctx, mask, blocks, actors, useLighting) {
  ctx.save()
  if (useLighting) ctx.globalCompositeOperation = 'destination-out'
  // Each band is a single filled union, even at concave corners. The
  // Canvas-only fallback draws the same bands as soft shadows on grass.
  ctx.fillStyle = '#050713'
  for (const [radius, opacity] of [
    [10, 0.04],
    [8, 0.06],
    [6, 0.09],
    [4, 0.14],
    [2, 0.2],
  ]) {
    ctx.beginPath()
    for (const { x, y, half } of blocks) {
      const r = half + radius
      ctx.roundRect(x - r, y - r, 2 * r, 2 * r, radius)
    }
    ctx.globalAlpha = opacity
    ctx.fill()
  }
  ctx.globalAlpha = 1
  for (const p of actors) {
    if (p.health > 0) glow(ctx, p.x, p.y + 6, 34, '#0a0310aa')
  }
  ctx.restore()
  for (const b of blocks) {
    sprite(ctx, art.Crate64x64, b.x, b.y)
    sprite(mask, art.Crate64x64, b.x, b.y)
  }
}

// The Clutch arm and body strips have a fixed cap at either end and a
// stretchable middle third. A hand strip contains two two-part poses.
function limb(ctx, img, x, y, angle, length, hand = false, grip = false) {
  const w = img.width / (hand ? 4 : 3),
    h = img.height,
    sx = grip ? w * 2 : 0
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  ctx.drawImage(img, sx, 0, w, h, -w, -h / 2, w, h)
  ctx.drawImage(img, sx + w, 0, w, h, 0, -h / 2, length, h)
  if (!hand) ctx.drawImage(img, 2 * w, 0, w, h, length, -h / 2, w, h)
  ctx.restore()
}

function character(ctx, p, zombie, sway, pose) {
  const skin = zombie ? 'Zombie/' : 'Deni/'
  ctx.save()
  ctx.translate(p.x, p.y)
  ctx.rotate(p.angle)
  ctx.scale(BODY_SCALE, BODY_SCALE)
  limb(ctx, art[skin + 'Body'], 0, 23.5, -Math.PI / 2, 47)
  for (const side of [-1, 1]) {
    const arm = skin + (side < 0 ? 'Left' : 'Right')
    let reach = 21 + side * sway * 2,
      lateral = side * 34
    if (zombie) {
      reach = 75 + side * sway * 3
      lateral = side * (18 + sway)
    } else if (pose) {
      const hand = side === 1 ? pose.trigger : pose.support
      reach = hand.x - 7
      lateral = hand.y + side * 4
      if (side < 0 && pose.reload) lateral -= 24
    }
    const elbowX = reach * 0.46 - 7
    const elbowY = (zombie ? 26 : pose?.long && side === 1 ? 44 : 34) * side + sway
    const a = Math.atan2(elbowY - side * 23, elbowX)
    const b = Math.atan2(lateral - elbowY, reach - elbowX)
    limb(ctx, art[arm + 'ForeArm'], elbowX, elbowY, b, Math.hypot(lateral - elbowY, reach - elbowX))
    limb(ctx, art[arm + 'Arm'], 0, side * 23, a, Math.hypot(elbowX, elbowY - side * 23))
    limb(ctx, art[arm + 'Hand'], reach, lateral, b, 18, true, !!p.kind)
  }
  if (p.kind) {
    const img = art[p.kind + 'Top']
    ctx.save()
    ctx.translate(pose.x, pose.y)
    ctx.rotate(pose.tilt)
    ctx.drawImage(img, 0, -img.height * 0.7, pose.width, img.height * 1.4)
    ctx.restore()
  }
  sprite(ctx, art.Head, 2, 0)
  if (zombie) {
    ctx.fillStyle = '#8baf66a8'
    ctx.beginPath()
    ctx.arc(3, 0, 21, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#ff372b'
    ctx.fillRect(15, -11, 7, 5)
    ctx.fillRect(15, 6, 7, 5)
  }
  ctx.restore()
}

export function camera(p) {
  const scale = clamp(Math.min(innerWidth / 1120, innerHeight / 680), 0.65, 1.65)
  const w = innerWidth / scale,
    h = innerHeight / scale
  return { scale, w, h, x: clamp(p.x - w / 2, 0, SIZE - w), y: clamp(p.y - h / 2, 0, SIZE - h) }
}

function label(ctx, text, x, y, color = '#fff', size = 14, align = 'left') {
  ctx.font = 'bold ' + size + 'px monospace'
  ctx.fillStyle = color
  ctx.textAlign = align
  ctx.fillText(text, x, y)
}

export function slotBoxes() {
  const size = Math.min(100, Math.floor((innerWidth - 32) / 5), Math.floor((innerHeight - 110) / 2))
  return Array.from({ length: 10 }, (_, i) => ({
    x: innerWidth / 2 + size * ((i % 5) - 2.5),
    y: innerHeight / 2 + size * (Math.floor(i / 5) - 1),
    size,
  }))
}

function inventory(ctx, state, selected) {
  const boxes = slotBoxes()
  ctx.fillStyle = '#030917d9'
  ctx.fillRect(0, 0, innerWidth, innerHeight)
  label(ctx, 'INVENTORY', boxes[0].x, boxes[0].y - 21, '#bbebff', 20)
  boxes.forEach(({ x, y, size }, i) => {
    const gun = state.inventory[i]
    ctx.fillStyle = i === selected ? '#b46133' : '#111d30'
    ctx.fillRect(x, y, size - 4, size - 4)
    ctx.strokeStyle = i === state.slot ? '#8fefff' : '#3b4c67'
    ctx.strokeRect(x, y, size - 4, size - 4)
    label(ctx, (i + 1) % 10, x + 7, y + 17, '#94c4df', 13)
    if (!gun) return
    const img = art[gun.kind + 'Side'],
      factor = Math.min((size - 15) / img.width, (size * 0.4) / img.height)
    sprite(ctx, img, x + size / 2, y + size / 2, img.width * factor, img.height * factor)
    label(ctx, weapons[gun.kind].name, x + size / 2, y + size - 12, 'white', 12, 'center')
  })
  label(
    ctx,
    'Click to swap  /  Outside to drop  /  E to close',
    innerWidth / 2,
    innerHeight - boxes[0].y + 25,
    '#c3d8f0',
    12,
    'center',
  )
}

function drawHud(ctx, me, state, remote, cam, ui, now) {
  const w = innerWidth,
    h = innerHeight
  ctx.clearRect(0, 0, w, h)
  const vignette = ctx.createRadialGradient(
    w / 2,
    h / 2,
    h * 0.24,
    w / 2,
    h / 2,
    Math.hypot(w, h) * 0.52,
  )
  vignette.addColorStop(0, 'transparent')
  vignette.addColorStop(1, '#02071f77')
  ctx.fillStyle = vignette
  ctx.fillRect(0, 0, w, h)
  const gun = state.inventory[state.slot]
  const closest = state.items
    .filter((i) => gun || i.kind !== 'ammo')
    .sort((a, b) => distance(me, a) - distance(me, b))[0]
  const px = (me.x - cam.x) * cam.scale,
    py = (me.y - cam.y) * cam.scale
  for (const p of remote.players) {
    if (p.id === me.id || !p.health) continue
    const x = (p.x - cam.x) * cam.scale,
      y = (p.y - cam.y) * cam.scale
    const ox = clamp(x, 76, w - 76),
      oy = clamp(y - 37, 32, h - 90)
    label(ctx, p.name, ox, oy, '#a8f3ff', 14, 'center')
    ctx.fillStyle = '#66e3bd'
    ctx.fillRect(ox - 25, oy + 5, p.health * 0.5, 3)
    if (ox !== x || oy !== y - 37)
      label(ctx, Math.round(distance(p, me)) + ' px', ox, oy + 21, '#a8f3ff', 11, 'center')
  }
  if (closest && distance(me, closest) <= REACH) {
    const text = '[F] ' + (weapons[closest.kind]?.name ?? 'Ammo')
    ctx.fillStyle = '#050c19df'
    ctx.fillRect(px - 81, py + 39, 162, 29)
    label(ctx, text, px, py + 59, '#ffda97', 15, 'center')
  }
  ctx.fillStyle = '#030a17d9'
  ctx.fillRect(22, h - 85, 206, 63)
  ctx.fillRect(w - 237, h - 85, 215, 63)
  ctx.fillRect(22, 21, 220, 35)
  label(ctx, '+ ' + me.health, 35, h - 57, '#9ff5cd', 20)
  label(ctx, me.name, 215, h - 57, '#c3d6e8', 13, 'right')
  ctx.fillStyle = '#3e4252'
  ctx.fillRect(36, h - 44, 178, 7)
  ctx.fillStyle = me.health > 30 ? '#7fe3be' : '#ff826c'
  ctx.fillRect(36, h - 44, (178 * me.health) / 100, 7)
  label(
    ctx,
    (ui.mode === 'solo' ? 'SOLO' : state.players.length + ' ONLINE') + '   /   ' + me.kills + ' KILLS',
    35,
    44,
    '#dbedff',
    14,
  )
  label(ctx, '[L] Lighting    [E] Inventory    [Esc] Menu', w - 24, 43, '#dceaff', 14, 'right')
  if (gun) {
    const img = art[gun.kind + 'Side']
    const factor = Math.min(77 / img.width, 36 / img.height)
    sprite(ctx, img, w - 187, h - 53, img.width * factor, img.height * factor)
    label(ctx, weapons[gun.kind].name, w - 36, h - 62, '#bedcf4', 14, 'right')
    label(
      ctx,
      me.reload ? 'RELOADING' : gun.mag + ' / ' + gun.reserve,
      w - 36,
      h - 37,
      me.reload ? '#ffda97' : 'white',
      18,
      'right',
    )
  } else label(ctx, 'UNARMED', w - 44, h - 45, 'white', 18, 'right')
  if (now - ui.hurt < 300) {
    ctx.fillStyle = 'rgba(255,28,18,' + 0.24 * (1 - (now - ui.hurt) / 300) + ')'
    ctx.fillRect(0, 0, w, h)
  }
  if (ui.inventory) inventory(ctx, state, ui.selected)
  else if (!me.health) {
    ctx.fillStyle = '#040713be'
    ctx.fillRect(0, 0, w, h)
    label(
      ctx,
      'Respawning in ' + Math.ceil((state.respawn - state.tick) / HZ),
      w / 2,
      h / 2,
      'white',
      25,
      'center',
    )
  } else {
    ctx.save()
    ctx.translate(ui.x, ui.y)
    ctx.fillStyle = '#fff'
    ctx.shadowBlur = 3
    ctx.shadowColor = 'black'
    if (gun) {
      const angle = aimAngle(gun.kind, (ui.x - px) / cam.scale, (ui.y - py) / cam.scale)
      const tip = muzzle({ ...me, angle }, remote.zombies)
      const forward =
        (ui.x - px) * Math.cos(angle) + (ui.y - py) * Math.sin(angle) - tip.length * cam.scale
      const half = spreadAt(gun.kind, forward)
      // Two transverse marks give the actual spread at this distance.
      ctx.save()
      ctx.rotate(angle)
      for (const side of [-1, 1]) {
        ctx.fillStyle = '#fff'
        ctx.fillRect(side < 0 ? -10 : 5, -0.8, 5, 1.6)
        ctx.fillStyle = tip.blocked ? '#ff8864' : '#b1ffce'
        ctx.fillRect(-4, side * half - 1, 8, 2)
        ctx.fillRect(-1, side * half + (side < 0 ? -5 : 0), 2, 5)
      }
      ctx.restore()
    }
    ctx.fillRect(-1, -1, 2, 2)
    if (now - ui.hit < 180) {
      ctx.rotate(Math.PI / 4)
      ctx.fillStyle = '#ff9365'
      for (let i = 0; i < 4; i++) {
        ctx.fillRect(7, -1, 9, 2)
        ctx.rotate(Math.PI / 2)
      }
    }
    ctx.restore()
  }
}

export function createRenderer(game, hud) {
  const screen = hud.getContext('2d')
  const world = document.createElement('canvas').getContext('2d')
  const mask = document.createElement('canvas').getContext('2d')
  let lighting = createLighting(game)
  game.addEventListener('webglcontextlost', (e) => e.preventDefault())
  game.addEventListener('webglcontextrestored', () => {
    lighting = createLighting(game)
  })
  const fallback = lighting ? null : game.getContext('2d')
  const grass = world.createPattern(art.Grass, 'repeat')
  let previousStrides = new Map()
  return (me, state, remote, ui, now) => {
    const w = innerWidth,
      h = innerHeight
    const cam = camera(me),
      s = cam.scale
    if (game.width !== w || game.height !== h || mask.canvas.width === 300) {
      game.width = hud.width = world.canvas.width = w
      game.height = hud.height = world.canvas.height = h
      mask.canvas.width = Math.ceil(w / 2) + PAD
      mask.canvas.height = Math.ceil(h / 2) + PAD
    }
    world.setTransform(s, 0, 0, s, -cam.x * s, -cam.y * s)
    mask.resetTransform()
    mask.clearRect(0, 0, mask.canvas.width, mask.canvas.height)
    mask.setTransform(s / 2, 0, 0, s / 2, (PAD - cam.x * s) / 2, (PAD - cam.y * s) / 2)
    world.imageSmoothingEnabled = false
    world.fillStyle = grass
    world.fillRect(cam.x - 1, cam.y - 1, cam.w + 2, cam.h + 2)
    const lights = []
    function add(x, y, r, color, sharpness = ui.lighting.sharpness) {
      lights.push({ x: (x - cam.x) * s, y: (y - cam.y) * s, r: r * s, color, sharpness })
    }
    const t = now * 0.001
    const camps = nearby(me, Math.max(cam.w, cam.h) + 500)
    const players = remote.players.filter((p) => p.id !== me.id)
    const blocks = camps
      .flatMap((c) => c.blocks)
      .filter(
        (b) =>
          b.x + 48 >= cam.x - PAD / s &&
          b.x - 48 <= cam.x + cam.w + PAD / s &&
          b.y + 48 >= cam.y - PAD / s &&
          b.y - 48 <= cam.y + cam.h + PAD / s,
      )
    drawCrates(world, mask, blocks, [...remote.zombies, ...players, me], !!lighting)
    for (const camp of camps) {
      const { x, y } = camp
      for (const pos of camp.lamps) {
        sprite(world, art.streetlamp, pos.x, pos.y)
        glow(world, pos.x, pos.y, 56, '#fff8ba')
        add(pos.x, pos.y, 370, [0.45, 0.48, 0.4])
      }
      const flicker = 0.9 + 0.07 * Math.sin(t * 17) + 0.04 * Math.sin(t * 31)
      // Stone ring, coals and sparks around the original log sprite.
      glow(world, x, y, 90, '#210e0cd9')
      for (let i = 0; i < 17; i++) {
        const a = (i * Math.PI * 2) / 17
        const dx = x + Math.cos(a) * 38,
          dy = y + Math.sin(a) * 38
        world.fillStyle = '#231c20'
        world.beginPath()
        world.ellipse(dx + 1, dy + 3, 7, 8, a, 0, Math.PI * 2)
        world.fill()
        world.fillStyle = i % 3 ? '#776459' : '#958372'
        world.beginPath()
        world.ellipse(dx, dy, 6, 7, a, 0, Math.PI * 2)
        world.fill()
      }
      sprite(world, art.CampFire, x, y, 58, 62)
      glow(world, x, y, 80, '#ff6210')
      glow(world, x, y, 26, '#fff6ab')
      for (let i = 0; i < 19; i++) {
        const f = (t * (0.67 + i * 0.031) + i * 0.37) % 1
        world.fillStyle = i % 3 ? '#ffa127' : '#ffe989'
        const size = 6 * (1 - f) + 1
        world.fillRect(x + Math.sin(i * 47 + f * 3) * 17, y + 12 - f * 55, size, size)
      }
      add(x + 4 * Math.cos(t * 17), y + 3 * Math.sin(t * 14), 442 * flicker, [
        0.76 * flicker,
        0.38,
        0.14,
      ])
    }
    for (const item of state.items) {
      const { x, y, kind } = item
      glow(world, x, y, 42, '#cce5ffe6')
      world.strokeStyle = '#c7eeff'
      world.lineWidth = 1.4
      world.beginPath()
      world.arc(x, y, 26, 0, Math.PI * 2)
      world.stroke()
      if (kind === 'ammo') {
        for (let i = -1; i <= 1; i++) {
          world.fillStyle = '#ffe09f'
          world.fillRect(x - 3 + i * 8, y - 10, 6, 20)
        }
      } else {
        const img = art[kind + 'Side'],
          f = Math.min(47 / img.width, 20 / img.height)
        sprite(world, img, x, y, img.width * f, img.height * f)
      }
    }
    const tips = new Map(),
      strides = new Map()
    function actor(p, zombie) {
      if (p.health <= 0) return
      const step = stride(previousStrides.get(p.id), p, now)
      strides.set(p.id, step)
      const elapsed = now - (ui.shots.get(p.id) ?? -1000)
      const pose = p.kind ? weaponPose(p, remote.zombies, elapsed) : null
      if (pose) tips.set(p.id, { kind: p.kind, tip: pose.tip })
      character(world, p, zombie, step.sway, pose)
      mask.globalAlpha = 0.42
      character(mask, p, zombie, step.sway, pose)
      mask.globalAlpha = 1
      if (zombie && p.health < 100) {
        world.fillStyle = '#fa6654'
        world.fillRect(p.x - 18, p.y - 32, p.health * 0.36, 3)
      }
    }
    for (const z of remote.zombies) actor(z, true)
    for (const p of players) actor(p, false)
    actor(me, false)
    previousStrides = strides
    for (const event of ui.traces) {
      // The confirmed world-space origin is already behind a moving shooter.
      // Attach only the visual tail to the barrel, preserving the hit endpoint.
      const actorTip = tips.get(event.player)
      if (actorTip?.kind !== event.kind) continue
      const { x, y } = actorTip.tip
      const age = now - event.time
      world.globalAlpha = clamp(1 - age / 140, 0, 1)
      glow(world, x, y, 19, '#ffb349')
      glow(world, x, y, 9, '#fffbcb')
      world.strokeStyle = '#ffce75'
      world.lineWidth = 1.6
      for (const ray of event.rays) {
        world.beginPath()
        world.moveTo(x, y)
        world.lineTo(ray.x, ray.y)
        world.stroke()
        if (ray.target !== null) glow(world, ray.x, ray.y, 20, '#ff2312')
      }
      add(
        x,
        y,
        200,
        [0.8, 0.58, 0.27].map((v) => v * world.globalAlpha),
        0.35,
      )
      world.globalAlpha = 1
    }
    if (lighting) lighting(world.canvas, mask.canvas, lights, ui.lighting)
    else fallback.drawImage(world.canvas, 0, 0)
    drawHud(screen, me, state, remote, cam, ui, now)
  }
}
