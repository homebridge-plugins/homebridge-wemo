import { openPage } from '@bwp91/plugin-ui-kit/testing'
import { afterEach, describe, expect, it } from 'vitest'

import ui from './main.js'
import sample from './sample.js'

afterEach(() => {
  document.body.innerHTML = ''
})

const MARK = '"><img src=x onerror=alert(1)>'

/** Shows one device with these details. */
async function openDevice(displayName: string, context: Record<string, unknown>) {
  const opened = await openPage(ui, {
    accessories: [
      {
        UUID: '1',
        displayName,
        context: {
          ipAddress: '192.168.1.2',
          port: 49153,
          serialNumber: '221517K0101769',
          ...context,
        },
      },
    ],
    config: { name: 'Wemo' },
  }, 'Wemo')
  await opened.click('My Devices')
  return opened
}

describe('the settings', () => {
  it('stay as they were when a user looks around and saves', async () => {
    const { click, host } = await openPage(ui, sample, 'Wemo')
    await click('My Devices')
    await click('Support')
    await click('Settings')
    expect(host.save()).toEqual([
      { platform: 'Wemo', ...sample.config },
    ])
  })

  it('get each device in the list for its type', async () => {
    const { click, host } = await openPage(ui, sample, 'Wemo')
    await click('My Devices')
    await click('Add all devices to the config')
    expect(host.save()).toEqual([
      {
        platform: 'Wemo',
        ...sample.config,
        wemoLights: [
          ...sample.config.wemoLights,
          { label: 'Bulb', serialNumber: '94103EA2B27751BD' },
        ],
        wemoMotions: [
          { label: 'Garage Sensor', serialNumber: '221330L0300123' },
        ],
        wemoOthers: [
          { label: 'New Thing', serialNumber: '000000X0000000' },
        ],
      },
    ])
  })

  it('have no devices any more after "Remove All Devices" and Save', async () => {
    const { click, host } = await openPage(ui, sample, 'Wemo')
    await click('My Devices')
    await click('Remove all devices from the config')
    await click('Confirm: Remove all devices from the config')
    expect(host.save()).toEqual([
      {
        platform: 'Wemo',
        name: 'Wemo',
        mode: 'auto',
        pollingInterval: 45,
      },
    ])
  })

  it('hide a device with ignoreDevice', async () => {
    const { choose, click, host } = await openPage(ui, sample, 'Wemo')
    await click('My Devices')
    await choose('Device', 'Hall Light')
    await click('Hide this device from Apple Home')
    expect(host.save()[0].wemoLights).toEqual([
      { label: 'Hall', serialNumber: '231447B0100B8C', ignoreDevice: true },
    ])
  })
})

/**
 * A device in the home network can say anything about itself, so all of it has to be put on the page as text, and never as html.
 */
describe('the device details', () => {
  it.each([
    'firmware',
    'ipAddress',
    'macAddress',
    'port',
    'serialNumber',
  ])('show the %s as text', async (key) => {
    const { page, text } = await openDevice(MARK, { [key]: MARK, icon: 'icon.jpg' })
    expect(page.find('thead').text()).toContain(MARK)
    expect(page.find('tbody').text()).toContain(MARK)
    expect(text()).toContain(MARK)
    expect(page.find('img[src="x"]').exists()).toBe(false)
  })

  it('link to the device and show its picture', async () => {
    const { page } = await openDevice('Plug', { icon: 'icon.jpg' })
    expect(page.find('tbody a').attributes()).toMatchObject({ href: 'http://192.168.1.2:49153/setup.xml', target: '_blank' })
    expect(page.find('tbody a').text()).toBe('Visit XML →')
    expect(page.find('tbody img').attributes('src')).toBe('http://192.168.1.2:49153/icon.jpg')
  })

  it.each([
    MARK,
    '//example.com/x.png',
    'https://example.com/x.png',
    '@example.com/x.png',
    'javascript:alert(1)',
  ])('only take a picture from the device itself, also for %s', async (icon) => {
    const { page } = await openDevice('Plug', { icon })
    expect(new URL(page.find('tbody img').attributes('src')!).origin).toBe('http://192.168.1.2:49153')
    expect(page.findAll('tbody img')).toHaveLength(1)
  })

  it.each([
    { ipAddress: 'user@example.com' },
    { ipAddress: 'example.com/x?' },
    { ipAddress: MARK },
    { port: '80@example.com' },
    { port: '1/x' },
    { port: MARK },
  ])('have no link and no picture when the address is not valid: %o', async (context) => {
    const { page } = await openDevice('Plug', { icon: 'icon.jpg', ...context })
    expect(page.findAll('tbody tr').find(row => row.text().startsWith('UPnP Info'))!.text()).toBe('UPnP InfoN/A')
    expect(page.find('tbody a').exists()).toBe(false)
    expect(page.find('tbody img').exists()).toBe(false)
  })

  it('have no picture when the device has none', async () => {
    const { page } = await openDevice('Plug', { icon: false })
    expect(page.find('tbody img').exists()).toBe(false)
    expect(page.find('tbody a').exists()).toBe(true)
  })
})
