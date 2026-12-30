import assert from 'node:assert/strict'
import { test } from 'node:test'
import { accelerator, address, allowedAddress, viewport } from '../desktop/native/policy.mjs'

test('browser navigation accepts HTTP(S) URLs and rejects privileged schemes and credentials', () => {
  assert.equal(address('  example.org/docs  ', { addScheme: true }), 'https://example.org/docs')
  assert.equal(address('http://127.0.0.1:8080'), 'http://127.0.0.1:8080/')
  for (const input of [
    'file:///C:/private',
    'javascript:alert(1)',
    'data:text/html,x',
    'https://a:b@example.org',
    'https://a\\b',
    'https://a\nb',
  ]) {
    assert.equal(allowedAddress(input), null, input)
  }
})

test('native surface scales and clips to the main content area', () => {
  assert.deepEqual(viewport({ x: 400, y: 56, width: 300, height: 500 }, [800, 600], 1.25), {
    x: 500,
    y: 70,
    width: 300,
    height: 530,
  })
  assert.equal(viewport({ x: 840, y: 9, width: 20, height: 50 }, [800, 600]), null)
  assert.equal(viewport({ x: 100, y: 9, width: NaN, height: 50 }, [800, 600]), null)
})

test('shortcuts normalize modifier names and require a non-shift modifier', () => {
  assert.equal(accelerator('ctrl+alt+space'), 'Control+Alt+Space')
  assert.equal(accelerator('Control+Shift+f1'), 'Control+Shift+F1')
  for (const input of ['F2', 'Shift+Space', 'Ctrl+Control+D', 'Ctrl+Unknown+D', 'Ctrl+F25'])
    assert.throws(() => accelerator(input))
})
