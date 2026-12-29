import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

import { describe, expect, it, vi } from 'vitest'

/**
 * The My Devices tab shows what the devices say about themselves. A device in
 * the home network can say anything, so all of it has to be put on the page as
 * text, and never as html.
 *
 * This runs the real script of the settings page, with a small stand-in for the
 * page that keeps what was written as text apart from what was written as html.
 */

const page = readFileSync(new URL('./public/index.html', import.meta.url), 'utf8')
const script = page.slice(page.lastIndexOf('<script>') + '<script>'.length, page.lastIndexOf('</script>'))

class FakeElement {
  constructor() {
    this.children = []
    this.classList = {
      add() {},
      remove() {},
    }
    this.dataset = {}
    this.html = []
    this.listeners = {}
    this.style = {}
  }

  get innerHTML() {
    return this.html.at(-1) ?? ''
  }

  set innerHTML(value) {
    this.html.push(String(value))
  }

  add(child) {
    this.children.push(child)
  }

  addEventListener(name, listener) {
    this.listeners[name] = listener
  }

  appendChild(child) {
    this.children.push(child)
  }

  setAttribute() {}
}

async function showDevice(displayName, context) {
  const elements = new Map()
  const byId = (id) => {
    if (!elements.has(id)) {
      elements.set(id, new FakeElement())
    }
    return elements.get(id)
  }
  const accessory = {
    context: {
      ipAddress: '192.168.1.2',
      port: 49153,
      serialNumber: '221517K0101769',
      ...context,
    },
    displayName,
  }
  const homebridge = {
    getCachedAccessories: async () => [accessory],
    getPluginConfig: async () => [
      { name: 'Wemo' },
    ],
    hideSchemaForm() {},
    hideSpinner() {},
    showSchemaForm() {},
    showSpinner() {},
    toast: {
      error: vi.fn(),
    },
  }
  runInNewContext(script, {
    clearTimeout,
    document: {
      createElement: () => new FakeElement(),
      getElementById: byId,
    },
    homebridge,
    menuDevices: byId('menuDevices'),
    menuHome: byId('menuHome'),
    menuSettings: byId('menuSettings'),
    setTimeout,
  })
  await vi.waitFor(() => expect(byId('menuDevices').listeners.click).toBeDefined())
  byId('menuDevices').listeners.click()
  await vi.waitFor(() => expect(byId('configActionList').style.display).toBe('block'))
  return {
    byId,
    html: [
      ...elements.values(),
    ].flatMap(element => element.html),
  }
}

const MARK = '"><img src=x onerror=alert(1)>'

describe('the device details in the settings page', () => {
  it('shows the name as text', async () => {
    const { byId, html } = await showDevice(MARK, {})
    expect(byId('displayName').textContent).toBe(MARK)
    expect(html.filter(value => value.includes(MARK))).toEqual([])
  })

  it.each([
    'firmware',
    'ipAddress',
    'macAddress',
    'port',
    'serialNumber',
  ])('shows the %s as text', async (id) => {
    const { byId, html } = await showDevice('Plug', { icon: 'icon.jpg', [id]: MARK })
    expect(byId(id).textContent).toBe(MARK)
    expect(html.filter(value => value.includes(MARK))).toEqual([])
  })

  it('links to the device and shows its picture', async () => {
    const { byId } = await showDevice('Plug', { icon: 'icon.jpg' })
    expect(byId('upnpInfo').children).toMatchObject([
      { href: 'http://192.168.1.2:49153/setup.xml', target: '_blank', textContent: 'Visit XML →' },
    ])
    expect(byId('imgIcon').children.map(image => image.src)).toEqual(['http://192.168.1.2:49153/icon.jpg'])
  })

  it.each([
    MARK,
    '//example.com/x.png',
    'https://example.com/x.png',
    '@example.com/x.png',
    'javascript:alert(1)',
  ])('only takes a picture from the device itself, also for %s', async (icon) => {
    const { byId, html } = await showDevice('Plug', { icon })
    const [image] = byId('imgIcon').children
    expect(new URL(image.src).origin).toBe('http://192.168.1.2:49153')
    expect(html.filter(value => value.includes(icon))).toEqual([])
  })

  it.each([
    { ipAddress: 'user@example.com' },
    { ipAddress: 'example.com/x?' },
    { ipAddress: MARK },
    { port: '80@example.com' },
    { port: '1/x' },
    { port: MARK },
  ])('has no link and no picture when the address is not valid: %o', async (context) => {
    const { byId } = await showDevice('Plug', { icon: 'icon.jpg', ...context })
    expect(byId('upnpInfo').textContent).toBe('N/A')
    expect(byId('upnpInfo').children).toEqual([])
    expect(byId('imgIcon').children).toEqual([])
  })

  it('has no picture when the device has none', async () => {
    const { byId } = await showDevice('Plug', { icon: false })
    expect(byId('imgIcon').children).toEqual([])
    expect(byId('upnpInfo').children).toHaveLength(1)
  })
})
