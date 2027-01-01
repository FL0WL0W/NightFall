// Only the adapters encode these messages. Control is reliable and ordered.
// Input and snapshot streams are sequenced, so late duplicates can be ignored.
export const VERSION = 1
export const CONTROL = 'control',
  INPUT = 'input',
  STATE = 'state'
export const MAX_PLAYERS = 16

export function validAction(a) {
  if (a == null) return true
  const slot = (n) => Number.isInteger(n) && n >= 0 && n < 10
  switch (a.type) {
    case 'pickup':
    case 'previous':
    case 'reload':
      return true
    case 'equip':
    case 'drop':
      return slot(a.slot)
    case 'swap':
      return slot(a.slot) && slot(a.to)
    default:
      return false
  }
}

export function validInput(m) {
  return (
    m?.type === INPUT &&
    Number.isSafeInteger(m.seq) &&
    m.seq > 0 &&
    [-1, 0, 1].includes(m.dx) &&
    [-1, 0, 1].includes(m.dy) &&
    Number.isFinite(m.angle) &&
    Math.abs(m.angle) <= Math.PI &&
    (m.viewTick === undefined || Number.isFinite(m.viewTick)) &&
    typeof m.fire === 'boolean' &&
    validAction(m.action)
  )
}
