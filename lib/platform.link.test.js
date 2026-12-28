import axios from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import WemoPlatform from './platform.js'

const poll = vi.hoisted(() => vi.fn())

vi.mock('axios', () => ({
  default: vi.fn(),
}))
vi.mock('./device/index.js', () => ({
  default: {
    deviceLinkHub: class {},
    deviceLinkBulb: class {
      constructor() {
        this.pollingInterval = setInterval(poll, 30000)
      }
    },
  },
}))

const DEVICE_LISTS = `<DeviceLists><DeviceList><DeviceInfos><DeviceInfo>
  <FriendlyName>Bulb</FriendlyName><DeviceID>94103EA2B27803ED</DeviceID>
  <CurrentState>1,255:0</CurrentState><CapabilityIDs>10006,10008</CapabilityIDs>
</DeviceInfo></DeviceInfos></DeviceList></DeviceLists>`

const LINK = {
  UDN: 'uuid:Bridge-1_0-231447B0100000',
  deviceType: 'urn:Belkin:device:bridge:1',
  friendlyName: 'Link',
  host: '192.168.1.2',
  port: 49153,
  serialNumber: '231447B0100000',
  serviceList: {
    service: { serviceType: 'urn:Belkin:service:bridge:1', controlURL: '/upnp/control/bridge1' },
  },
}

/**
 * A Link can answer one search more than once, and is then set up again along
 * with its bulbs. The bulbs' polls from the first time have to stop.
 */
describe('setting up a wemo link twice', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    axios.mockResolvedValue({
      data: `<s:Envelope xmlns:s="s"><s:Body><u:GetEndDevicesResponse xmlns:u="u"><DeviceLists>${
        DEVICE_LISTS.replaceAll('<', '&lt;').replaceAll('>', '&gt;')
      }</DeviceLists></u:GetEndDevicesResponse></s:Body></s:Envelope>`,
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('leaves each bulb with a single poll', async () => {
    const warnings = []
    const names = new Proxy({}, {
      get: (_target, prop) => prop,
    })
    const information = {
      setCharacteristic: () => information,
    }
    const platform = Object.create(WemoPlatform.prototype)
    Object.assign(platform, {
      api: {
        hap: {
          Characteristic: names,
          Service: names,
          uuid: {
            generate: id => id,
          },
        },
        platformAccessory: class {
          constructor(displayName, UUID) {
            Object.assign(this, {
              displayName,
              UUID,
              context: {},
              services: [],
            })
          }

          getService() {
            return information
          }
        },
        registerPlatformAccessories: () => {},
        updatePlatformAccessories: () => {},
      },
      config: { disableUPNP: true },
      deviceConf: {},
      ignoredDevices: [],
      log: Object.assign(() => {}, {
        debug: () => {},
        warn: (...args) => warnings.push(args),
      }),
    })

    for (let time = 0; time < 2; time += 1) {
      const done = platform.initialiseDevice(structuredClone(LINK))
      await vi.advanceTimersByTimeAsync(100)
      await done
    }
    expect(warnings).toEqual([])

    await vi.advanceTimersByTimeAsync(30000)
    expect(poll).toHaveBeenCalledTimes(1)

    // and shutting down stops that one too
    platform.pluginShutdown()
    await vi.advanceTimersByTimeAsync(90000)
    expect(poll).toHaveBeenCalledTimes(1)
  })
})
