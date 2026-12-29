import { EventEmitter } from 'node:events'

import axios from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { searches } = vi.hoisted(() => ({ searches: [] }))

vi.mock('axios', () => ({
  default: Object.assign(vi.fn(), {
    get: vi.fn(),
  }),
}))
vi.mock('./connection/ssdp.js', () => ({
  default: class extends EventEmitter {
    constructor() {
      super()
      this.search = vi.fn(async () => {})
      this.stop = vi.fn()
      searches.push(this)
    }
  },
  discoveryOptions: () => ({}),
}))
vi.mock('./device/index.js', () => ({
  default: {
    deviceLinkBulb: class {},
    deviceLinkHub: class {},
    deviceOutlet: class {},
  },
}))
vi.mock('./fakegato/fakegato-history.js', () => ({
  default: () => class {},
}))
vi.mock('./utils/eve-chars.js', () => ({
  currentConsumptionUUID: 'power',
  default: class {},
}))

const LINK_SERIAL = '231447B0100000'
const BULB_SERIAL = '94103EA2B27803ED'
const PLUG_SERIAL = '221517K0101769'

const names = new Proxy({}, {
  get: (_target, prop) => prop,
})

let running = []

/** Starts the plugin like Homebridge does: settings, saved accessories, launch. */
async function start(config, saved = []) {
  // The plugin keeps its accessories outside the class, so load it anew
  vi.resetModules()
  const { default: Platform } = await import('./platform.js')
  const events = {}
  const api = {
    hap: {
      Characteristic: names,
      HAPLibraryVersion: () => '2.0.0',
      Service: names,
      uuid: {
        generate: id => id,
      },
    },
    on: (event, handler) => {
      events[event] = handler
    },
    platformAccessory: class {
      constructor(displayName, UUID) {
        Object.assign(this, {
          context: {},
          displayName,
          services: [],
          UUID,
        })
      }

      getService() {
        const information = {
          setCharacteristic: () => information,
        }
        return information
      }
    },
    registerPlatformAccessories: vi.fn(),
    serverVersion: '2.0.0',
    unregisterPlatformAccessories: vi.fn(),
    updatePlatformAccessories: vi.fn(),
    versionGreaterOrEqual: () => true,
  }
  const log = Object.assign(vi.fn(), {
    debug: vi.fn(),
    warn: vi.fn(),
  })
  const platform = new Platform(log, { disableUPNP: true, platform: 'Wemo', ...config }, api)
  saved.forEach(accessory => platform.configureAccessory(accessory))
  running.push(events.shutdown)
  events.didFinishLaunching()
  return {
    api,
    log,
    platform,
    removed: api.unregisterPlatformAccessories.mock.calls.map(([, , [accessory]]) => accessory.displayName),
  }
}

beforeEach(() => {
  searches.length = 0
  axios.mockReset()
  axios.get.mockReset().mockRejectedValue(new Error('refused'))
})

afterEach(() => {
  running.forEach(shutdown => shutdown())
  running = []
})

/**
 * The bulbs of a Wemo Link are added when only the Link is in the settings, but
 * were removed again at each restart, along with their rooms and automations.
 */
describe('restarting in semi mode with a saved link bulb', () => {
  const link = { label: 'My Link', serialNumber: LINK_SERIAL }

  function makeBulb() {
    return {
      UUID: BULB_SERIAL,
      context: { linkSerialNumber: LINK_SERIAL, serialNumber: BULB_SERIAL, udn: 'uuid:link' },
      displayName: 'Bulb',
      services: [],
    }
  }

  function makePlug() {
    return {
      UUID: 'uuid:plug',
      context: { serialNumber: PLUG_SERIAL, udn: 'uuid:plug' },
      displayName: 'Plug',
      services: [],
    }
  }

  it('keeps the bulb when its link is in the settings', async () => {
    const { removed } = await start({
      mode: 'semi',
      wemoLinks: [link],
    }, [
      makeBulb(),
    ])
    expect(removed).toEqual([])
  })

  it('keeps the bulb when its link is in the settings in small letters', async () => {
    const { removed } = await start({
      mode: 'semi',
      wemoLinks: [
        {
          ...link,
          serialNumber: LINK_SERIAL.toLowerCase(),
        },
      ],
    }, [
      makeBulb(),
    ])
    expect(removed).toEqual([])
  })

  it('uses the saved bulb again once the link answers', async () => {
    const bulb = makeBulb()
    const { api, log, platform } = await start({
      mode: 'semi',
      wemoLinks: [link],
    }, [bulb])
    const list = `<DeviceLists><DeviceList><DeviceInfos><DeviceInfo>
      <FriendlyName>Bulb</FriendlyName><DeviceID>${BULB_SERIAL}</DeviceID>
      <CurrentState>1,255:0</CurrentState><CapabilityIDs>10006,10008</CapabilityIDs>
    </DeviceInfo></DeviceInfos></DeviceList></DeviceLists>`
    axios.mockResolvedValue({
      data: `<s:Envelope xmlns:s="s"><s:Body><u:GetEndDevicesResponse xmlns:u="u"><DeviceLists>${
        list.replaceAll('<', '&lt;').replaceAll('>', '&gt;')
      }</DeviceLists></u:GetEndDevicesResponse></s:Body></s:Envelope>`,
    })

    await platform.initialiseDevice({
      UDN: 'uuid:link',
      deviceType: 'urn:Belkin:device:bridge:1',
      friendlyName: 'Link',
      host: '192.168.1.2',
      port: 49153,
      serialNumber: LINK_SERIAL,
      serviceList: {
        service: { controlURL: '/upnp/control/bridge1', serviceType: 'urn:Belkin:service:bridge:1' },
      },
    })

    expect(log.warn).not.toHaveBeenCalled()
    expect(bulb.context.initialised).toBe(true)
    expect(api.registerPlatformAccessories).not.toHaveBeenCalled()
  })

  it('removes the bulb when the user has taken its link out of the settings', async () => {
    const { removed } = await start({
      mode: 'semi',
      wemoOutlets: [
        { label: 'My Plug', serialNumber: PLUG_SERIAL },
      ],
    }, [
      makeBulb(),
      makePlug(),
    ])
    expect(removed).toEqual(['Bulb'])
  })

  it('removes a bulb that the user has hidden, and keeps the others', async () => {
    const other = makeBulb()
    Object.assign(other, { UUID: 'other', displayName: 'Other Bulb' })
    other.context.serialNumber = '94103EA2B2780000'
    const { removed } = await start({
      mode: 'semi',
      wemoLights: [
        { ignoreDevice: true, serialNumber: BULB_SERIAL },
      ],
      wemoLinks: [link],
    }, [
      makeBulb(),
      other,
    ])
    expect(removed).toEqual(['Bulb'])
  })

  it('removes the bulb when the user has hidden its link', async () => {
    const { removed } = await start({
      mode: 'semi',
      wemoLinks: [
        { ...link, ignoreDevice: true },
      ],
    }, [
      makeBulb(),
    ])
    expect(removed).toEqual(['Bulb'])
  })

  it('removes the bulb that the user has set to be removed by name', async () => {
    const { removed } = await start({
      mode: 'semi',
      removeByName: 'Bulb',
      wemoLinks: [link],
    }, [
      makeBulb(),
    ])
    expect(removed).toEqual(['Bulb'])
  })

  it('removes any other device that is not in the settings', async () => {
    const { removed } = await start({
      mode: 'semi',
      wemoLinks: [link],
    }, [
      makeBulb(),
      makePlug(),
    ])
    expect(removed).toEqual(['Plug'])
  })
})

describe('an answer to the search for devices', () => {
  const WEMO = 'urn:Belkin:service:basicevent:1'

  function answer(location, usn = `uuid:Socket-1_0-${PLUG_SERIAL}::${WEMO}`) {
    // The plugin listens with an async function, so its error is in the promise
    const [listener] = searches[0].listeners('response')
    return listener({ LOCATION: location, ST: WEMO, USN: usn })
  }

  /** An error here is one that nothing catches, and that stops homebridge. */
  it.each([
    'abc',
    'http://',
    '/setup.xml',
    'abc:49153',
  ])('is ignored when its address is %s', async (location) => {
    const { log } = await start({})
    await expect(answer(location)).resolves.toBeUndefined()
    expect(axios.get).not.toHaveBeenCalled()
    expect(log.warn).not.toHaveBeenCalled()
  })

  it('is used when its address is valid', async () => {
    await start({})
    await answer('http://192.168.1.10:49155/setup.xml')
    expect(axios.get.mock.calls[0][0]).toBe('http://192.168.1.10:49155/setup.xml')
  })

  /** 192.168.1.10 is also a part of the text 192.168.1.105 */
  it.each([
    '192.168.1.105',
    'http://192.168.1.105:49153/setup.xml',
  ])('is used when its address is only a part of the manual address %s', async (manualIP) => {
    await start({
      wemoOutlets: [
        { manualIP, serialNumber: '221517K0101111' },
      ],
    })
    await answer('http://192.168.1.10:49155/setup.xml')
    expect(axios.get).toHaveBeenCalledWith('http://192.168.1.10:49155/setup.xml', expect.anything())
  })

  it.each([
    '192.168.1.10',
    'http://192.168.1.10:49153/setup.xml',
  ])('is skipped when its address is the manual address %s', async (manualIP) => {
    await start({
      wemoOutlets: [
        { manualIP, serialNumber: PLUG_SERIAL },
      ],
    })
    await answer('http://192.168.1.10:49155/setup.xml')
    expect(axios.get).not.toHaveBeenCalledWith('http://192.168.1.10:49155/setup.xml', expect.anything())
  })
})
