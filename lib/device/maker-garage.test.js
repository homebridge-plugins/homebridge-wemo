import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import platformLang from '../utils/lang-en.js'
import MakerGarage from './maker-garage.js'

const OPEN = 0
const CLOSED = 1
const CLOSING = 3

function makeDoor(isMoving, current) {
  const values = {
    CurrentDoorState: current,
    TargetDoorState: CLOSED,
    TimesOpened: 0,
  }
  const names = new Proxy({}, {
    get: (_target, prop) => prop,
  })
  const door = Object.assign(Object.create(MakerGarage.prototype), {
    accessory: {
      context: {},
      eveService: {
        addEntry: vi.fn(),
        getInitialTime: () => 0,
      },
      log: vi.fn(),
      logDebug: vi.fn(),
      logWarn: vi.fn(),
    },
    eveChar: names,
    gStates: {
      Open: OPEN,
      Closed: CLOSED,
      Opening: 2,
      Closing: CLOSING,
      Stopped: 4,
    },
    hapChar: names,
    isMoving,
    sendDeviceUpdate: vi.fn(async () => {}),
    sensorPresent: true,
    service: {
      getCharacteristic: name => ({ value: values[name] }),
      updateCharacteristic: (name, value) => {
        values[name] = value
      },
    },
  })
  return { door, values }
}

/**
 * A door opened while Homebridge was off was shown as closed, and closing it in
 * Home then did nothing.
 */
describe('a garage door that was closed when homebridge stopped', () => {
  it('is shown as open at the first check, and can be closed', async () => {
    const { door, values } = makeDoor(false, CLOSED)

    door.externalSensorUpdate(1)
    expect(door.accessory.logWarn).not.toHaveBeenCalled()
    expect(values).toMatchObject({ CurrentDoorState: OPEN, TargetDoorState: OPEN })

    await door.internalStateUpdate(CLOSED)
    clearTimeout(door.movingTimer)
    expect(door.sendDeviceUpdate).toHaveBeenCalledWith({ BinaryState: 1 })
  })

  it('does not miss the next opening by hand when a command failed', async () => {
    vi.useFakeTimers()
    try {
      const { door, values } = makeDoor(false, CLOSED)
      door.sensorPresent = false
      door.hapErr = Error
      door.setDoorMoving = vi.fn()
      door.sendDeviceUpdate.mockRejectedValueOnce(new Error('timeout'))

      await expect(door.internalStateUpdate(OPEN)).rejects.toThrow()
      await vi.advanceTimersByTimeAsync(3000)
      door.externalStateUpdate()

      expect(values.TargetDoorState).toBe(OPEN)
    } finally {
      vi.useRealTimers()
    }
  })

  it('leaves the state of a moving door alone', () => {
    const { door, values } = makeDoor(true, CLOSING)
    door.externalSensorUpdate(1)
    expect(values.CurrentDoorState).toBe(CLOSING)
  })
})

/**
 * When the first request to the maker failed, the plugin did not know about the
 * sensor, and showed the door as closed after a timer while it was still open.
 */
describe('a garage door whose first request failed', () => {
  const TIMER = 20

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function makeUnknownDoor(attributes) {
    const { door, values } = makeDoor(false, OPEN)
    values.TargetDoorState = OPEN
    door.sensorPresent = undefined
    door.doorOpenTimer = TIMER
    door.accessory.logDebugWarn = vi.fn()
    door.platform = {
      httpClient: {
        sendDeviceUpdate: vi.fn(async () => {
          if (!attributes) {
            throw new Error('timeout')
          }
          return {
            attributeList: Object.entries(attributes)
              .map(([name, value]) => `<attribute><name>${name}</name><value>${value}</value></attribute>`)
              .join(''),
          }
        }),
      },
    }
    return { door, values }
  }

  async function close(door, values) {
    // Home sets the target state itself
    values.TargetDoorState = CLOSED
    await door.internalStateUpdate(CLOSED)
    expect(values.CurrentDoorState).toBe(CLOSING)
    await vi.advanceTimersByTimeAsync(TIMER * 1000 + 100)
  }

  it('is still shown as open when the sensor says that it did not close', async () => {
    const { door, values } = makeUnknownDoor({
      Sensor: 1,
      SensorPresent: 1,
      Switch: 0,
      SwitchMode: 1,
    })
    await close(door, values)
    expect(values).toMatchObject({ CurrentDoorState: OPEN, TargetDoorState: OPEN })
  })

  it('is shown as closed when the sensor says so', async () => {
    const { door, values } = makeUnknownDoor({
      Sensor: 0,
      SensorPresent: 1,
      Switch: 0,
      SwitchMode: 1,
    })
    await close(door, values)
    expect(values).toMatchObject({ CurrentDoorState: CLOSED, TargetDoorState: CLOSED })
  })

  it.each([
    [
      'there is no sensor',
      { SensorPresent: 0, Switch: 0, SwitchMode: 1 },
    ],
    ['the maker does not answer', undefined],
  ])('does not stay on closing when %s', async (_name, attributes) => {
    const { door, values } = makeUnknownDoor(attributes)
    await close(door, values)
    expect(values.CurrentDoorState).toBe(CLOSED)
  })

  it('leaves the door alone when it is moved again while the maker is asked', async () => {
    const { door, values } = makeUnknownDoor({ SensorPresent: 0, Switch: 0, SwitchMode: 1 })
    const { sendDeviceUpdate } = door.platform.httpClient
    const answer = sendDeviceUpdate.getMockImplementation()
    sendDeviceUpdate.mockImplementation(async () => {
      door.isMoving = true
      values.CurrentDoorState = CLOSING
      return answer()
    })
    await close(door, values)
    expect(values.CurrentDoorState).toBe(CLOSING)
  })

  it('warns once that the state is a guess when there is no sensor', async () => {
    const { door, values } = makeUnknownDoor({ SensorPresent: 0, Switch: 0, SwitchMode: 1 })
    await door.requestDeviceUpdate()
    await door.requestDeviceUpdate()
    await close(door, values)
    expect(door.accessory.logWarn.mock.calls).toEqual([
      [platformLang.makerNoSensor],
    ])
  })

  it('warns that the state is a guess when the maker does not answer', async () => {
    const { door, values } = makeUnknownDoor()
    await close(door, values)
    expect(door.accessory.logWarn.mock.calls).toEqual([
      [platformLang.makerNoSensor],
    ])
  })

  it('does not warn when there is a sensor', async () => {
    const { door, values } = makeUnknownDoor({
      Sensor: 0,
      SensorPresent: 1,
      Switch: 0,
      SwitchMode: 1,
    })
    await close(door, values)
    expect(door.accessory.logWarn).not.toHaveBeenCalled()
  })
})
