import { describe, expect, it, vi } from 'vitest'

import WemoPlatform from './platform.js'

/**
 * A Wemo Link is a hidden accessory that Homebridge does not know about, and
 * handing one over makes every later save of the accessory cache fail. That
 * happened each time a Link stopped answering, and again once it was back.
 */
describe('a wemo going offline and coming back', () => {
  function makePlatform() {
    const platform = Object.create(WemoPlatform.prototype)
    platform.api = {
      updatePlatformAccessories: vi.fn(),
    }
    return platform
  }

  function makeAccessory(hidden) {
    return {
      UUID: hidden ? 'link' : 'outlet',
      context: {
        connection: 'http',
        hidden,
        httpOnline: true,
        serialNumber: '1',
      },
      log: vi.fn(),
      logWarn: vi.fn(),
    }
  }

  it.each([false, true])('does not hand a link to homebridge (online: %s)', (online) => {
    const platform = makePlatform()
    const link = makeAccessory(true)

    platform.updateHTTPStatus(link, online)

    expect(link.context.httpOnline).toBe(online)
    expect(platform.api.updatePlatformAccessories).not.toHaveBeenCalled()
  })

  it.each([false, true])('still saves any other device (online: %s)', (online) => {
    const platform = makePlatform()
    const outlet = makeAccessory(false)

    platform.updateHTTPStatus(outlet, online)

    expect(outlet.context.httpOnline).toBe(online)
    expect(platform.api.updatePlatformAccessories).toHaveBeenCalledWith([outlet])
  })

  it('finds a device again on its new address, also without a upnp client', async () => {
    const platform = makePlatform()
    platform.initialiseDevice = vi.fn()
    const outlet = makeAccessory(false)
    Object.assign(outlet.context, { initialised: true, ipAddress: '192.168.1.2', udn: 'uuid:outlet' })
    platform.updateHTTPStatus(outlet, false)

    await platform.connectDevice('uuid:outlet', { host: '192.168.1.3', port: 49154, serialNumber: '1' })

    expect(outlet.context).toMatchObject({ httpOnline: true, ipAddress: '192.168.1.3', port: 49154 })
    expect(platform.initialiseDevice).not.toHaveBeenCalled()
  })

  it('renews the link itself, and not one of its bulbs', async () => {
    const platform = makePlatform()
    platform.initialiseDevice = vi.fn()
    const bulb = makeAccessory(false)
    Object.assign(bulb, { UUID: 'bulb' })
    Object.assign(bulb.context, {
      initialised: true,
      linkSerialNumber: '9',
      serialNumber: '2',
      udn: 'uuid:link',
    })
    const link = makeAccessory(true)
    link.client = {
      startSubscriptions: vi.fn(),
    }
    Object.assign(link.context, {
      connection: 'upnp',
      initialised: true,
      serialNumber: '9',
      udn: 'uuid:link',
    })
    platform.configureAccessory(Object.assign(bulb, { services: [] }))
    platform.configureAccessory(Object.assign(link, { services: [] }))
    platform.disableUPNP(link, new Error('gone'))

    await platform.connectDevice('uuid:link', { host: '192.168.1.3', port: 49154, serialNumber: '9' })

    expect(link.client.startSubscriptions).toHaveBeenCalledTimes(1)
    expect(link.context.ipAddress).toBe('192.168.1.3')
  })
})
