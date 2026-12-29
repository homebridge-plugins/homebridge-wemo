import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import Crockpot from './crockpot.js'
import Heater from './heater.js'
import Humidifier from './humidifier.js'
import Purifier from './purifier.js'

const names = new Proxy({}, {
  get: (_target, prop) => (typeof prop === 'string'
    ? prop
    : undefined),
})

/** Handles a value as HAP-NodeJS does: it is only kept when the handler did not throw */
function makeService(values) {
  const characteristics = new Map()
  const service = {
    getCharacteristic: (name) => {
      if (!characteristics.has(name)) {
        const characteristic = {
          value: values[name] ?? 0,
          onSet: (handler) => {
            characteristic.handler = handler
            return characteristic
          },
          removeOnSet: () => characteristic,
          setProps: () => characteristic,
          updateValue: (value) => {
            characteristic.value = value
            return characteristic
          },
          // What a tap in the Home app does
          tap: async (value) => {
            await characteristic.handler?.(value)
            characteristic.value = value
          },
        }
        characteristics.set(name, characteristic)
      }
      return characteristics.get(name)
    },
    // An error in the handler does not come back to who called this
    setCharacteristic: (name, value) => {
      service.getCharacteristic(name).tap(value).catch(() => {})
      return service
    },
    updateCharacteristic: (name, value) => {
      service.getCharacteristic(name).updateValue(value)
      return service
    },
    testCharacteristic: () => true,
  }
  return service
}

/**
 * Home said that a heater was off when the command to switch it off never
 * reached it, and tapping off again then did nothing at all.
 */
describe.each([
  [
    'heater',
    Heater,
    66,
    { cacheLastOnMode: 3 },
    'Mode</name><value>1<',
  ],
  [
    'slow cooker',
    Crockpot,
    66,
    { cacheTime: 120 },
    '"#text":0',
  ],
  [
    'humidifier',
    Humidifier,
    60,
    { cacheLastOnMode: 3 },
    'FanMode</name><value>0<',
  ],
  [
    'air purifier',
    Purifier,
    50,
    { cacheLastOnMode: 2, cacheIonizerOn: 1 },
    'Mode</name><value>0<',
  ],
])('switching a wemo %s off and on', (_name, Device, speed, context, off) => {
  let accessory
  let device
  let send
  let service

  beforeEach(async () => {
    vi.useFakeTimers()
    service = makeService({ Active: 1, RotationSpeed: speed, HeatingThresholdTemperature: 20 })
    const others = makeService({ On: true })
    accessory = {
      displayName: 'Device',
      context: { connection: 'upnp', ...context },
      getService: name => (['Switch', 'AirQualitySensor'].includes(name)
        ? others
        : service),
      log: vi.fn(),
      logDebug: vi.fn(),
      logDebugWarn: vi.fn(),
      logWarn: vi.fn(),
    }
    send = vi.fn(async () => {
      throw new Error('not in a test')
    })
    device = new Device({
      api: {
        hap: {
          Characteristic: names,
          Service: names,
          HapStatusError: class extends Error {},
        },
      },
      config: {},
      httpClient: { sendDeviceUpdate: send },
      log: () => {},
    }, accessory)
    device.cacheMode = 51
    await vi.advanceTimersByTimeAsync(100)
    send.mockReset().mockResolvedValue({})
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  const value = name => service.getCharacteristic(name).value
  const tap = async (on) => {
    const done = service.getCharacteristic('Active').tap(on).then(() => 'done', () => 'no response')
    await vi.advanceTimersByTimeAsync(1500)
    return done
  }

  it('sends the command, and shows the device as off', async () => {
    expect(await tap(0)).toBe('done')
    expect(send).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(send.mock.calls[0])).toContain(off)
    expect(value('Active')).toBe(0)
    expect(value('RotationSpeed')).toBe(0)
  })

  it('reports a failed command, keeps showing the device as on, and can be tried again', async () => {
    send.mockRejectedValueOnce(new Error('timeout'))

    expect(await tap(0)).toBe('no response')
    await vi.advanceTimersByTimeAsync(3000)
    expect(value('Active')).toBe(1)
    expect(value('RotationSpeed')).toBe(speed)
    expect(value('HeatingThresholdTemperature')).toBe(20)

    expect(await tap(0)).toBe('done')
    expect(send).toHaveBeenCalledTimes(2)
    expect(value('Active')).toBe(0)
  })

  it('switches off a device that was shown as off with the speed of an earlier failure', async () => {
    await tap(0)
    send.mockClear()
    service.updateCharacteristic('RotationSpeed', speed)

    expect(await tap(1)).toBe('done')
    expect(send).toHaveBeenCalledTimes(1)
    expect(await tap(0)).toBe('done')
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('sends nothing for off and on again right after each other', async () => {
    const first = service.getCharacteristic('Active').tap(0)
    await vi.advanceTimersByTimeAsync(200)
    expect(await tap(1)).toBe('done')
    await first
    expect(value('Active')).toBe(1)
  })

  it('sends off when it comes while on is still on its way', async () => {
    await tap(0)
    send.mockReset().mockResolvedValue({}).mockImplementationOnce(() => new Promise(resolve => setTimeout(resolve, 3000, {})))

    const on = service.getCharacteristic('Active').tap(1)
    await vi.advanceTimersByTimeAsync(1500)
    expect(send).toHaveBeenCalledTimes(1)
    const done = service.getCharacteristic('Active').tap(0)
    await vi.advanceTimersByTimeAsync(5000)
    await Promise.all([on, done])

    expect(send).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(send.mock.calls[1])).toContain(off)
    expect(value('Active')).toBe(0)
    expect(value('RotationSpeed')).toBe(0)
  })

  it('stays off when off works right after it failed the first time', async () => {
    send.mockRejectedValueOnce(new Error('timeout'))
    expect(await tap(0)).toBe('no response')
    expect(await tap(0)).toBe('done')
    await vi.advanceTimersByTimeAsync(3000)
    expect(value('Active')).toBe(0)
    expect(value('RotationSpeed')).toBe(0)
  })

  it('shows the device as off after it was switched off without home', async () => {
    device.externalModeUpdate(0)
    expect(value('Active')).toBe(0)
    expect(value('RotationSpeed')).toBe(0)

    expect(await tap(1)).toBe('done')
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('removes no response from a device that is still off, without a line in the log each time', async () => {
    await tap(0)
    accessory.log.mockClear()
    device.cacheMode = undefined // as after a restart
    const update = vi.spyOn(service, 'updateCharacteristic')
    device.externalModeUpdate(0)
    expect(update).toHaveBeenCalledWith('Active', 0)
    if (['heater', 'air purifier'].includes(_name)) {
      expect(accessory.log).not.toHaveBeenCalled()
    }
  })

  it('shows the device as on after it was switched on with the speed', async () => {
    await tap(0)
    const done = service.getCharacteristic('RotationSpeed').tap(speed)
    await vi.advanceTimersByTimeAsync(1500)
    await done
    expect(value('Active')).toBe(1)
    send.mockClear()
    expect(await tap(0)).toBe('done')
    expect(send).toHaveBeenCalledTimes(1)
  })
})

it('shows a wemo heater in frost protection as off, and says so once', () => {
  const service = makeService({ Active: 1, RotationSpeed: 33 })
  const heater = Object.assign(Object.create(Heater.prototype), {
    accessory: {
      context: {},
      log: vi.fn(),
      logWarn: vi.fn(),
    },
    hapChar: names,
    modeLabels: {},
    service,
  })
  heater.externalModeUpdate(1)
  heater.externalModeUpdate(1)
  expect(service.getCharacteristic('Active').value).toBe(0)
  expect(heater.accessory.log).toHaveBeenCalledTimes(1)
})
