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
})
