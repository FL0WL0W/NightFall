import test from 'node:test'
import assert from 'node:assert/strict'
import { packCode, unpackCode } from '../client/webrtc.js'

test('connection codes round-trip across wrapped lines and reject the wrong direction', async () => {
  const description = { id: '0123', sdp: 'v=0\r\na=candidate:example\r\n', lan: true }
  const code = await packCode('INVITE', description)
  assert.deepEqual(await unpackCode('INVITE', code.replace(/(.{32})/g, '$1\n')), description)
  await assert.rejects(unpackCode('REPLY', code))
  await assert.rejects(unpackCode('INVITE', code.slice(0, -5)))
  await assert.rejects(unpackCode('INVITE', 'x'.repeat(33000)))
  const large = await packCode('INVITE', { ...description, sdp: 'v=0' + 'x'.repeat(66000) })
  await assert.rejects(unpackCode('INVITE', large))
})
