import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { existsSync } from 'node:fs'
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import { chromium } from 'playwright-core'
import { orchestrate } from '../server/orchestrator.js'

test(
  'create a trip in the wizard, edit a day, reload and read the saved conversation',
  { timeout: 90000 },
  async (t) => {
    const fixture = path.resolve('tests/fixtures/firebase.js')
    const built = await build({
      configFile: false,
      logLevel: 'error',
      plugins: [react()],
      resolve: {
        alias: [
          { find: '@/service/firebaseConfig', replacement: fixture },
          { find: 'firebase/firestore', replacement: fixture },
          { find: '@', replacement: path.resolve('src') },
        ],
      },
      build: { write: false, minify: false, rollupOptions: { input: path.resolve('index.html') } },
    })
    const assets = new Map(built.output.map((f) => [f.fileName, f.type === 'asset' ? f.source : f.code]))
    const browserPath =
      process.env.TRIPCORTEX_BROWSER ||
      [
        'C:/Program Files/Google/Chrome/Application/chrome.exe',
        '/usr/bin/chromium',
        '/usr/bin/google-chrome',
      ].find(existsSync)
    const browser = await chromium.launch({ executablePath: browserPath, headless: true })
    t.after(() => browser.close())
    const page = await browser.newPage()
    page.setDefaultTimeout(12000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const dest = { formatted: 'Jaipur, India', country: 'India', lat: 26.92, lon: 75.8 }
    const api = {
      destinations: async () => [dest],
      places: async (_, kind) =>
        (kind === 'attraction'
          ? ['City Palace', 'Hawa Mahal', 'Albert Hall']
          : kind === 'hotel'
            ? ['Guest house']
            : ['Dining room']
        ).map((name, i) => ({
          id: kind + i,
          name,
          kind,
          address: name + ', Jaipur',
          category: kind,
          openingHours: '24/7',
          geoCoordinates: { latitude: 26.92, longitude: 75.8 + i / 100 },
        })),
      weather: async () => null,
      rate: async () => 1,
    }
    const records = new Map()
    const store = {
      read: async (id) => records.get(id),
      save: async (id, document, version) => {
        assert.equal(records.get(id)?.version, version)
        records.set(id, { document, version: String(Number(version || 0) + 1) })
      },
    }
    const account = { uid: 'demo', email: 'demo@example.test' }
    const fc = (name, args) => ({ role: 'model', parts: [{ functionCall: { name, args } }] })
    const stop = (id) => ({ id, minutes: 60 })
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url()),
        p = url.pathname
      if (url.hostname !== 'trip.test') return route.abort()
      if (p.startsWith('/test-record/'))
        return route.fulfill({ json: records.get(p.split('/').at(-1))?.document || null })
      if (p === '/api/lookup')
        return route.fulfill({
          json: { result: route.request().postDataJSON().kind === 'destination' ? [dest] : [] },
        })
      if (p === '/api/planner') {
        const body = route.request().postDataJSON(),
          events = []
        const calls =
          body.action === 'create'
            ? [
                fc('proposeChanges', {
                  days: [
                    { day: 1, stops: [stop('p1')] },
                    { day: 2, stops: [stop('p2')] },
                  ],
                  hotels: ['p5'],
                }),
              ]
            : [
                fc('searchAttractions', {}),
                fc('proposeChanges', { days: [{ day: 2, stops: [stop('p3')] }] }),
              ]
        const result = await orchestrate(body, {
          account,
          api,
          store,
          model: async () => calls.shift(),
          progress: (stage) => events.push({ stage }),
        })
        return route.fulfill({
          contentType: 'application/x-ndjson',
          body: [...events, { result }].map((e) => JSON.stringify(e)).join('\n') + '\n',
        })
      }
      const key = p.slice(1)
      if (assets.has(key))
        return route.fulfill({
          contentType: key.endsWith('.js') ? 'application/javascript' : 'text/css',
          body: assets.get(key),
        })
      if (route.request().resourceType() === 'document')
        return route.fulfill({ contentType: 'text/html', body: assets.get('index.html') })
      return route.fulfill({ status: 404, body: '' })
    })
    await page.goto('https://trip.test/create-trip')
    await page.getByRole('textbox', { name: 'Destination', exact: true }).fill('Jaipur')
    await page.getByRole('button', { name: 'Jaipur, India' }).click()
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await page.getByRole('button', { name: '2d', exact: true }).click()
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await page.getByRole('heading', { name: 'Cheap', exact: true }).click()
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await page.getByRole('heading', { name: 'A Couple', exact: true }).click()
    await page.getByRole('button', { name: 'Generate My Trip' }).click()
    await page.getByRole('heading', { name: /Estimated trip budget.*220/ }).waitFor()
    await page.getByText('Edit or regenerate a day', { exact: true }).click()
    await page.getByRole('combobox', { name: 'Day to edit' }).selectOption('2')
    await page.getByLabel('Requested change').fill('Replace the day with a museum visit')
    await page.getByRole('button', { name: 'Update day' }).click()
    await page.getByText('Albert Hall', { exact: true }).first().waitFor()
    const doc = [...records.values()][0].document
    assert.equal(doc.tripData.tripData.itinerary[0].activities[0].placeName, 'City Palace')
    await page.reload()
    await page.getByRole('button', { name: 'AI Chat', exact: true }).click()
    await page.getByRole('button', { name: /Trip AI Assistant/ }).click()
    await page.getByText('Replace the day with a museum visit', { exact: true }).waitFor()
    assert.deepEqual(errors, [])
  },
)
