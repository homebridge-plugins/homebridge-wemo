import { describe, expect, it, vi } from 'vitest'

import MakerSwitch from './maker-switch.js'

const DETECTED = 0
const NOT_DETECTED = 1

/**
 * A poll skipped every value of 0. With http polling nothing else reports the
 * state, so an opened door or a switch turned off never reached HomeKit.
 */
describe('polling a maker that is shown as a switch', () => {
  function makeMaker(reversePolarity) {
    const values = {}
    const names = new Proxy({}, {
      get: (_target, prop) => prop,
    })
    const service = {
      updateCharacteristic: (name, value) => {
        values[name] = value
      },
    }
    let answer
    const maker = Object.assign(Object.create(MakerSwitch.prototype), {
      accessory: {
        addService: () => service,
        getService: () => service,
        log: vi.fn(),
        logDebugWarn: vi.fn(),
        logWarn: vi.fn(),
      },
      hapChar: names,
      hapServ: names,
      platform: {
        httpClient: {
          sendDeviceUpdate: async () => ({
            attributeList: Object.entries(answer)
              .map(([name, value]) => `<attribute><name>${name}</name><value>${value}</value></attribute>`)
              .join(''),
          }),
        },
      },
      reversePolarity,
      service,
    })
    const poll = async (attributes) => {
      answer = { SensorPresent: 1, ...attributes }
      await maker.requestDeviceUpdate()
      expect(maker.accessory.logDebugWarn).not.toHaveBeenCalled()
      expect(maker.accessory.logWarn).not.toHaveBeenCalled()
    }
    return { poll, values }
  }

  it('shows an open door with reverse polarity', async () => {
    const { poll, values } = makeMaker(true)
    await poll({ Sensor: 1, Switch: 0 })
    expect(values.ContactSensorState).toBe(DETECTED)
    await poll({ Sensor: 0, Switch: 0 })
    expect(values.ContactSensorState).toBe(NOT_DETECTED)
  })

  it('shows a closed door again without reverse polarity', async () => {
    const { poll, values } = makeMaker(false)
    await poll({ Sensor: 1, Switch: 0 })
    expect(values.ContactSensorState).toBe(NOT_DETECTED)
    await poll({ Sensor: 0, Switch: 0 })
    expect(values.ContactSensorState).toBe(DETECTED)
  })

  it('shows the switch as off when it is turned off on the device', async () => {
    const { poll, values } = makeMaker(false)
    await poll({ Sensor: 0, Switch: 1 })
    expect(values.On).toBe(true)
    await poll({ Sensor: 0, Switch: 0 })
    expect(values.On).toBe(false)
  })

  it('leaves the state alone when a value is missing or empty', async () => {
    const { poll, values } = makeMaker(false)
    await poll({ Sensor: 1, Switch: 1 })
    await poll({ Sensor: '', Switch: '' })
    await poll({ SwitchMode: 0 })
    expect(values).toEqual({ ContactSensorState: NOT_DETECTED, On: true })
  })
})
