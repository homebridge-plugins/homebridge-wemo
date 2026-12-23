import { describe, expect, it, vi } from 'vitest'

import Platform from './platform.js'
import platformLang from './utils/lang-en.js'

/**
 * The upnp error used to depend on `accessory.context.enableLogging`, which
 * nothing sets any more, so a lost upnp connection never reached the log.
 */
describe('losing the upnp connection to a wemo', () => {
  function lose() {
    const host = Object.create(Platform.prototype)
    host.saveAccessoryUpdate = vi.fn()
    const accessory = {
      context: { serialNumber: '221517K0101769', upnpOnline: true },
      control: {
        requestDeviceUpdate: vi.fn(),
      },
      logWarn: vi.fn(),
    }
    host.disableUPNP(accessory, new Error('connect EHOSTUNREACH 192.168.1.2:49153'))
    return accessory
  }

  it('logs the error', () => {
    const accessory = lose()
    expect(accessory.logWarn).toHaveBeenCalledWith(
      `${platformLang.upnpFail} [connect EHOSTUNREACH 192.168.1.2:49153]`,
    )
  })

  it('marks upnp as offline and checks the device over http', () => {
    const accessory = lose()
    expect(accessory.context.upnpOnline).toBe(false)
    expect(accessory.control.requestDeviceUpdate).toHaveBeenCalled()
  })
})
