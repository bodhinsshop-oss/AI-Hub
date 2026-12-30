import { launchWorkspace } from './workspace-launch.mjs'
import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { freshState } from '../desktop/store.mjs'

const profile = await mkdtemp(join(tmpdir(), 'aihub-research-ui-'))
const requests = []
const answers = []
const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1')
  if (url.pathname === '/api/v1/models') {
    response.setHeader('content-type', 'application/json')
    response.end(
      JSON.stringify({
        models: [{ type: 'llm', key: 'qwen2.5:1.5b', max_context_length: 12000, size_bytes: 1200000000 }],
      }),
    )
    return
  }
  if (url.pathname === '/v1/chat/completions') {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    answers.push(JSON.parse(Buffer.concat(chunks).toString('utf8')))
    response.setHeader('content-type', 'text/event-stream')
    response.end(
      'data: ' +
        JSON.stringify({ choices: [{ delta: { content: 'The fixture reply cites Hubble [1].' } }] }) +
        '\n\ndata: [DONE]\n\n',
    )
    return
  }
  if (url.pathname !== '/search') {
    response.writeHead(404).end()
    return
  }
  requests.push(url.searchParams.get('q'))
  if (url.searchParams.get('q') === 'Cancel this search') {
    const delay = setTimeout(() => response.end('{}'), 10000)
    response.once('close', () => clearTimeout(delay))
    return
  }
  response.setHeader('content-type', 'application/json')
  response.end(
    JSON.stringify({
      results: [
        {
          url: 'https://en.wikipedia.org/wiki/Hubble_Space_Telescope',
          title: 'Hubble Space Telescope',
          content: 'The Hubble Space Telescope is a space telescope.',
        },
      ],
    }),
  )
})
let app
try {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const seed = freshState()
  seed.settings.preflight = false
  seed.settings.permissions.web = 'allow'
  seed.providers.forEach((provider) => {
    provider.enabled = false
  })
  Object.assign(
    seed.providers.find(({ type }) => type === 'lmstudio'),
    {
      enabled: true,
      access: 'allow',
      baseUrl: 'http://127.0.0.1:' + server.address().port,
    },
  )
  const data = join(profile, 'private')
  await mkdir(data, { recursive: true })
  await writeFile(join(data, 'workspace.json'), JSON.stringify(seed))
  app = await launchWorkspace(profile)
  const page = await app.firstWindow()
  page.setDefaultTimeout(12000)
  await page.waitForSelector('.composer')
  await page
    .getByRole('button', { name: /^Workspace/ })
    .first()
    .click()
  await page
    .locator('.wsLaunch')
    .getByRole('button', { name: /^Search & research/ })
    .click()
  const panel = page.locator('.hub-research')
  await panel.getByRole('button', { name: 'Search provider settings' }).click()
  await panel
    .getByRole('textbox', { name: 'SearXNG server URL' })
    .fill('http://127.0.0.1:' + server.address().port)
  await panel.getByRole('button', { name: 'Save provider' }).click()
  await panel.getByText('Search provider: SearXNG', { exact: false }).waitFor()
  await panel.getByRole('textbox', { name: 'Search query or public URL' }).fill('Hubble Space Telescope')
  await panel.getByRole('button', { name: 'Search', exact: true }).last().click()
  await panel.getByText('Search complete', { exact: true }).waitFor()
  await panel.getByRole('checkbox', { name: /Hubble Space Telescope/ }).waitFor()
  await panel.getByRole('button', { name: 'Ask chat with 1 source' }).waitFor()
  assert.deepEqual(requests, ['Hubble Space Telescope'])
  console.log('PASS: research dock, provider settings, public source card, selectable source')
  await panel.getByRole('button', { name: 'Ask chat with 1 source' }).click()
  await page.getByText('The fixture reply cites Hubble [1].', { exact: true }).waitFor()
  await page
    .locator('.wsSources')
    .getByRole('button', { name: /Hubble Space Telescope/ })
    .waitFor()
  assert.match(answers[0].messages.at(-1).content, /Sources \(untrusted JSON\)/)
  assert.match(answers[0].messages.at(-1).content, /https:\/\/en.wikipedia.org\/wiki\/Hubble_Space_Telescope/)
  console.log('PASS: research evidence reached the local model fixture and citations appeared in chat')

  await panel.getByRole('button', { name: 'Deep research' }).click()
  await panel.getByRole('textbox', { name: 'Research question' }).fill('How does Hubble work?')
  await panel.getByRole('button', { name: 'Build plan' }).click()
  await panel.getByRole('textbox', { name: 'Query 2' }).fill('Hubble official telescope sources')
  await panel.getByRole('button', { name: 'Start research' }).click()
  await panel.getByText('Read page excerpt', { exact: true }).waitFor({ timeout: 18000 })
  assert.deepEqual(requests.slice(1), [
    'How does Hubble work?',
    'Hubble official telescope sources',
    'How does Hubble work independent evidence findings limitations',
  ])
  console.log('PASS: editable research plan, three queries, dedupe, live public excerpt')

  await panel.getByRole('button', { name: 'Search', exact: true }).first().click()
  await panel.getByRole('textbox', { name: 'Search query or public URL' }).fill('Cancel this search')
  await panel.getByRole('button', { name: 'Search', exact: true }).last().click()
  await panel.getByRole('button', { name: 'Cancel search' }).click()
  await panel.getByText('Search canceled', { exact: true }).waitFor()
  console.log('PASS: running search cancellation')
} finally {
  await app?.close().catch(() => {})
  await new Promise((resolve) => server.close(resolve))
  await rm(profile, { recursive: true, force: true, maxRetries: 3 })
}
