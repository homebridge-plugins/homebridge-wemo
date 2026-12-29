import { EventEmitter } from 'node:events'
import { createServer } from 'node:net'
import { networkInterfaces } from 'node:os'

import axios from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { searches, subscriptions } = vi.hoisted(() => ({ searches: [], subscriptions: [] }))

vi.mock('node:os', async importOriginal => ({
  ...await importOriginal(),
  networkInterfaces: vi.fn(),
}))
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
vi.mock('./connection/upnp.js', () => ({
  default: class {
    constructor(_platform, accessory) {
      this.accessory = accessory
    }

    startSubscriptions() {
      subscriptions.push(`start ${this.accessory.context.cbURL}`)
    }

    stopSubscriptions() {
      subscriptions.push('stop')
    }
  },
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
  subscriptions.length = 0
  networkInterfaces.mockReset().mockReturnValue({})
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

/**
 * After a power cut, Homebridge can be faster than the network. The plugin then
 * turned itself off, and no device worked until the next restart.
 */
describe('a chosen network interface that is not ready at start', () => {
  const ready = {
    eth0: [
      {
        address: '127.0.0.1',
        family: 'IPv4',
        internal: false,
        netmask: '255.0.0.0',
      },
    ],
  }
  const waiting = expect.stringContaining('[eth0]')

  function warnings(log) {
    return log.warn.mock.calls.map(args => args.join(' '))
  }

  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ['setInterval', 'clearInterval'],
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('is tried again at the next search, and a device can then be set up', async () => {
    const { api, log } = await start({
      discoveryInterval: 30,
      wemoClient: { listen_interface: 'eth0' },
    })
    expect(warnings(log)).toEqual([waiting])
    expect(searches[0].search).toHaveBeenCalledTimes(1)

    networkInterfaces.mockReturnValue(ready)
    await vi.advanceTimersByTimeAsync(30000)
    expect(searches[0].search).toHaveBeenCalledTimes(2)
    await vi.waitFor(() => expect(log.debug).toHaveBeenCalledWith('%s [%s].', 'Listener server port', expect.any(Number)))
    const port = log.debug.mock.calls.find(([, text]) => text === 'Listener server port')[2]

    axios.get.mockResolvedValue({
      data: `<root><device><deviceType>urn:Belkin:device:controllee:1</deviceType>
        <friendlyName>Plug</friendlyName><serialNumber>${PLUG_SERIAL}</serialNumber><UDN>uuid:plug</UDN>
        <serviceList><service><serviceType>urn:Belkin:service:basicevent:1</serviceType></service></serviceList>
      </device></root>`,
    })
    const [listener] = searches[0].listeners('response')
    await listener({
      LOCATION: 'http://127.0.0.2:49153/setup.xml',
      ST: 'urn:Belkin:service:basicevent:1',
      USN: 'uuid:plug::urn:Belkin:service:basicevent:1',
    })
    const [, , [plug]] = api.registerPlatformAccessories.mock.calls[0]
    expect(plug.context.cbURL).toBe(`127.0.0.1:${port}`)
  })

  it('is not tried again once it listens', async () => {
    networkInterfaces.mockReturnValue(ready)
    const { log } = await start({
      discoveryInterval: 30,
      wemoClient: { listen_interface: 'eth0' },
    })
    await vi.advanceTimersByTimeAsync(90000)
    expect(log.warn).not.toHaveBeenCalled()
  })

  it('is reported now and then while it stays away, and not at each search', async () => {
    const { log } = await start({
      discoveryInterval: 30,
      wemoClient: { listen_interface: 'eth0' },
    })
    await vi.advanceTimersByTimeAsync(30000 * 6)
    expect(searches[0].search).toHaveBeenCalledTimes(7)
    expect(warnings(log)).toEqual([waiting, waiting, waiting])
  })

  /** The search is not awaited, so an error there would stop homebridge. */
  it('does not stop homebridge when the port cannot be used either', async () => {
    const { log, platform } = await start({
      wemoClient: { listen_interface: 'eth0', port: 99999 },
    })
    networkInterfaces.mockReturnValue(ready)
    await expect(platform.discoverDevices()).resolves.toBeUndefined()
    expect(warnings(log)).toEqual([
      waiting,
      expect.stringContaining('Listener server error'),
    ])
  })
})

/** Another program can have the port when Homebridge starts, and free it later. */
describe('a chosen port that is in use at start', () => {
  const listening = ['%s [%s].', 'Listener server port']
  let other
  let port

  function warnings(log) {
    return log.warn.mock.calls.map(args => args.join(' '))
  }

  beforeEach(async () => {
    vi.useFakeTimers({
      toFake: ['setInterval', 'clearInterval'],
    })
    other = createServer()
    await new Promise(resolve => other.listen(0, resolve))
    port = other.address().port
  })

  afterEach(() => {
    vi.useRealTimers()
    other.close()
  })

  async function search(times) {
    for (let time = 0; time < times; time += 1) {
      await vi.advanceTimersByTimeAsync(30000)
      // The error of a port in use comes from the system, a little later
      await new Promise(resolve => setTimeout(resolve, 10))
    }
  }

  it('is tried again at the next search, and is then used', async () => {
    const { log } = await start({
      discoveryInterval: 30,
      wemoClient: { port },
    })
    await vi.waitFor(() => expect(warnings(log)).toEqual([
      expect.stringContaining('EADDRINUSE'),
    ]))

    await new Promise(resolve => other.close(resolve))
    await search(1)
    await vi.waitFor(() => expect(log.debug).toHaveBeenCalledWith(...listening, port))
    expect(warnings(log)).toHaveLength(1)
  })

  it('reports the port once, also after many tries', async () => {
    const { log } = await start({
      discoveryInterval: 30,
      wemoClient: { port },
    })
    await vi.waitFor(() => expect(warnings(log)).toHaveLength(1))
    await search(12)

    await new Promise(resolve => other.close(resolve))
    await search(1)
    await vi.waitFor(() => expect(log.debug).toHaveBeenCalledWith(...listening, port))
    expect(log.debug.mock.calls.filter(([, text]) => text === listening[1])).toHaveLength(1)
  })

  it('is reported now and then while it stays in use, and not at each search', async () => {
    const { log } = await start({
      discoveryInterval: 30,
      wemoClient: { port },
    })
    await vi.waitFor(() => expect(warnings(log)).toHaveLength(1))
    await search(6)
    expect(warnings(log)).toHaveLength(3)
    expect(log.debug).not.toHaveBeenCalledWith(...listening, port)
  })

  it('is not tried again once it is used', async () => {
    await new Promise(resolve => other.close(resolve))
    const { log } = await start({
      discoveryInterval: 30,
      wemoClient: { port },
    })
    await vi.waitFor(() => expect(log.debug).toHaveBeenCalledWith(...listening, port))
    await search(3)
    expect(log.warn).not.toHaveBeenCalled()
    expect(log.debug.mock.calls.filter(([, text]) => text === listening[1])).toHaveLength(1)
  })
})

/**
 * A device sends its status messages to the address that it was given at first.
 * With a new address of this computer, they went nowhere until a restart.
 */
describe('a device when the address of the homebridge computer changes', () => {
  const PORT = 'Listener server port'

  function useAddress(address, family = 'IPv4') {
    networkInterfaces.mockReturnValue({
      eth0: [
        {
          address,
          family,
          internal: false,
          netmask: '255.255.255.0',
        },
      ],
    })
  }

  /** Starts with one connected plug, and gives the port for the status messages. */
  async function connect(config) {
    const { log, platform } = await start({
      disableUPNP: false,
      discoveryInterval: 30,
      wemoOutlets: [
        { label: 'Plug', serialNumber: PLUG_SERIAL },
      ],
      ...config,
    })
    const ports = () => log.debug.mock.calls.filter(([, text]) => text === PORT).map(([, , port]) => port)
    await vi.waitFor(() => expect(ports()).toHaveLength(1))
    await platform.connectDevice('uuid:plug', {
      UDN: 'uuid:plug',
      cbURL: platform.getCallbackUrl('192.168.1.2'),
      deviceType: 'urn:Belkin:device:controllee:1',
      friendlyName: 'Plug',
      host: '192.168.1.2',
      port: 49153,
      serialNumber: PLUG_SERIAL,
      serviceList: {
        service: { serviceType: 'urn:Belkin:service:basicevent:1' },
      },
    })
    expect(subscriptions).toHaveLength(1)
    subscriptions.length = 0
    return { log, platform, ports }
  }

  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ['setInterval', 'clearInterval'],
    })
    useAddress('192.168.1.10')
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it.each(['auto', 'semi'])('is given the new address in %s mode', async (mode) => {
    const { ports } = await connect({ mode })
    useAddress('192.168.1.99')
    await vi.advanceTimersByTimeAsync(30000)
    expect(subscriptions).toEqual(['stop', `start 192.168.1.99:${ports()[0]}`])

    // and only once
    await vi.advanceTimersByTimeAsync(60000)
    expect(subscriptions).toHaveLength(2)
  })

  it('is left alone while the address is the same', async () => {
    await connect({})
    await vi.advanceTimersByTimeAsync(90000)
    expect(subscriptions).toEqual([])
  })

  it('is left alone while this computer has no address at all', async () => {
    await connect({})
    networkInterfaces.mockReturnValue({})
    await vi.advanceTimersByTimeAsync(30000)
    useAddress('192.168.1.10')
    await vi.advanceTimersByTimeAsync(30000)
    expect(subscriptions).toEqual([])
  })

  it('is left alone when the user has set the address', async () => {
    await connect({
      wemoClient: { callback_url: 'http://192.168.1.5:2021' },
    })
    useAddress('192.168.1.99')
    await vi.advanceTimersByTimeAsync(30000)
    expect(subscriptions).toEqual([])
  })

  it('is left to the search when its connection is lost', async () => {
    const { platform } = await connect({})
    platform.disableUPNP(platform.api.registerPlatformAccessories.mock.calls[0][2][0], new Error('gone'))
    useAddress('192.168.1.99')
    await vi.advanceTimersByTimeAsync(30000)
    expect(subscriptions).toEqual([])
  })

  /** The plugin listens on the address of the chosen interface, so it moves too. */
  it('is given the new address once the plugin listens on it', async () => {
    // Without an IPv4 address yet, the plugin listens on all addresses
    useAddress('::1', 'IPv6')
    const { log, ports } = await connect({
      wemoClient: { listen_interface: 'eth0' },
    })
    useAddress('127.0.0.1')
    await vi.advanceTimersByTimeAsync(30000)
    await vi.waitFor(() => expect(ports()).toHaveLength(2))
    expect(subscriptions).toEqual(['stop', `start 127.0.0.1:${ports()[1]}`])

    // and stays there while the interface is gone for a moment
    networkInterfaces.mockReturnValue({})
    await vi.advanceTimersByTimeAsync(30000)
    useAddress('127.0.0.1')
    await vi.advanceTimersByTimeAsync(30000)
    expect(ports()).toHaveLength(2)
    expect(subscriptions).toHaveLength(2)
    expect(log.warn).not.toHaveBeenCalled()
  })
})
