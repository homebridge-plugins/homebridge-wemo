import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import platformLang from '../utils/lang-en.js'
import MakerGarage from './maker-garage.js'

const OPEN = 0
const CLOSED = 1
const OPENING = 2
const CLOSING = 3
const STOPPED = 4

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
      Opening: OPENING,
      Closing: CLOSING,
      Stopped: STOPPED,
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
 * When the requests to the maker failed, the plugin did not know about the
 * sensor, and showed the door as closed after a timer while it was still open.
 */
describe('a garage door whose first request failed', () => {
  const TIMER = 20
  const POLL = 30
  const SENSOR_OPEN = {
    Sensor: 1,
    SensorPresent: 1,
    Switch: 0,
    SwitchMode: 1,
  }
  const SENSOR_CLOSED = { ...SENSOR_OPEN, Sensor: 0 }
  const NO_SENSOR = { SensorPresent: 0, Switch: 0, SwitchMode: 1 }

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
      config: { pollingInterval: POLL },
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
    const answerWith = (newAttributes) => {
      attributes = newAttributes
    }
    return { answerWith, door, values }
  }

  async function close(door, values) {
    await door.internalStateUpdate(CLOSED)
    // HAP saves the new target once the command is done
    values.TargetDoorState = CLOSED
    expect(values.CurrentDoorState).toBe(CLOSING)
    await vi.advanceTimersByTimeAsync(TIMER * 1000 + 100)
  }

  it('is still shown as open when the sensor says that it did not close', async () => {
    const { door, values } = makeUnknownDoor(SENSOR_OPEN)
    await close(door, values)
    expect(values).toMatchObject({ CurrentDoorState: OPEN, TargetDoorState: OPEN })
  })

  it('is shown as closed when the sensor says so', async () => {
    const { door, values } = makeUnknownDoor(SENSOR_CLOSED)
    await close(door, values)
    expect(values).toMatchObject({ CurrentDoorState: CLOSED, TargetDoorState: CLOSED })
  })

  it('is shown as closed, as a guess, when there is no sensor', async () => {
    const { door, values } = makeUnknownDoor(NO_SENSOR)
    await close(door, values)
    expect(values.CurrentDoorState).toBe(CLOSED)
  })

  it('leaves the door alone when it is moved again while the maker is asked', async () => {
    const { door, values } = makeUnknownDoor(NO_SENSOR)
    const { sendDeviceUpdate } = door.platform.httpClient
    const answer = sendDeviceUpdate.getMockImplementation()
    sendDeviceUpdate.mockImplementationOnce(async () => {
      await door.internalStateUpdate(OPEN)
      return answer()
    })
    await close(door, values)
    expect(values.CurrentDoorState).toBe(OPENING)
  })

  it('warns once that the state is a guess when there is no sensor', async () => {
    const { door, values } = makeUnknownDoor(NO_SENSOR)
    await door.requestDeviceUpdate()
    await door.requestDeviceUpdate()
    await close(door, values)
    expect(door.accessory.logWarn.mock.calls).toEqual([
      [platformLang.makerNoSensor],
    ])
  })

  it('does not warn when there is a sensor', async () => {
    const { door, values } = makeUnknownDoor(SENSOR_CLOSED)
    await close(door, values)
    expect(door.accessory.logWarn).not.toHaveBeenCalled()
  })

  describe('and that keeps failing', () => {
    it.each([
      ['the maker does not answer', undefined],
      [
        'the answer has no value for the sensor',
        { ...SENSOR_OPEN, Sensor: '' },
      ],
    ])('is shown as stopped, and not as closed, when %s', async (_name, attributes) => {
      const { door, values } = makeUnknownDoor(attributes)
      await close(door, values)
      expect(values.CurrentDoorState).toBe(STOPPED)

      // which is only said once, however often it asks
      await vi.advanceTimersByTimeAsync(POLL * 5000)
      expect(values.CurrentDoorState).toBe(STOPPED)
      expect(door.accessory.logWarn.mock.calls).toEqual([
        [platformLang.makerUnknown],
      ])
    })

    it('is shown as stopped too when it had a sensor before', async () => {
      const { door, values } = makeUnknownDoor()
      door.sensorPresent = true
      await close(door, values)
      expect(values.CurrentDoorState).toBe(STOPPED)
    })

    it.each([
      [
        'open',
        SENSOR_OPEN,
        { CurrentDoorState: OPEN, TargetDoorState: OPEN },
      ],
      [
        'closed',
        SENSOR_CLOSED,
        { CurrentDoorState: CLOSED, TargetDoorState: CLOSED },
      ],
      [
        'closed as a guess without a sensor',
        NO_SENSOR,
        { CurrentDoorState: CLOSED, TargetDoorState: CLOSED },
      ],
    ])('is shown as %s once the maker answers, and is not asked again', async (_name, attributes, expected) => {
      const { answerWith, door, values } = makeUnknownDoor()
      await close(door, values)
      answerWith(attributes)
      await vi.advanceTimersByTimeAsync(POLL * 1000)
      expect(values).toMatchObject(expected)

      const { sendDeviceUpdate } = door.platform.httpClient
      sendDeviceUpdate.mockClear()
      await vi.advanceTimersByTimeAsync(POLL * 5000)
      expect(sendDeviceUpdate).not.toHaveBeenCalled()
    })

    it('goes by a message of the sensor, and is not asked again', async () => {
      const { door, values } = makeUnknownDoor()
      await close(door, values)
      door.receiveDeviceUpdate({ name: 'Sensor', value: 0 })
      await vi.advanceTimersByTimeAsync(POLL * 5000)
      expect(values.CurrentDoorState).toBe(CLOSED)
    })

    /** The maker has one button for both ways, so a second close can open the door. */
    it('does not send the same command again, but does send the other one', async () => {
      const { door, values } = makeUnknownDoor()
      await close(door, values)
      door.sendDeviceUpdate.mockClear()

      await door.internalStateUpdate(CLOSED)
      expect(door.sendDeviceUpdate).not.toHaveBeenCalled()

      await door.internalStateUpdate(OPEN)
      expect(door.sendDeviceUpdate).toHaveBeenCalledTimes(1)
      expect(values.CurrentDoorState).toBe(OPENING)
    })
  })

  it.each([
    [true, 6],
    [false, 1],
  ])('is asked again after a restart when its state was not known (%s)', async (doorUnknown, requests) => {
    const sendDeviceUpdate = vi.fn(async () => {
      throw new Error('timeout')
    })
    const names = new Proxy({}, {
      get: (_target, prop) => prop,
    })
    const characteristic = {
      onSet: () => characteristic,
      removeOnSet: () => characteristic,
      value: STOPPED,
    }
    const service = {
      getCharacteristic: () => characteristic,
      testCharacteristic: () => false,
      updateCharacteristic: () => {},
    }
    const door = new MakerGarage({
      api: {
        hap: { Characteristic: names, Service: names },
      },
      config: { pollingInterval: POLL },
      deviceConf: {},
      eveChar: names,
      eveService: class {
        addEntry() {}
      },
      httpClient: { sendDeviceUpdate },
      log: () => {},
    }, {
      context: { connection: 'upnp', doorUnknown },
      getService: name => name === 'GarageDoorOpener'
        ? service
        : undefined,
      logDebugWarn: () => {},
      logWarn: () => {},
    })
    await vi.advanceTimersByTimeAsync(POLL * 5000)
    clearTimeout(door.movingTimer)
    expect(sendDeviceUpdate).toHaveBeenCalledTimes(requests)
  })

  it('shows what the sensor says when the maker is not in momentary mode', async () => {
    const { door, values } = makeUnknownDoor({ ...SENSOR_OPEN, SwitchMode: 0 })
    await close(door, values)
    expect(values).toMatchObject({ CurrentDoorState: OPEN, TargetDoorState: OPEN })
    expect(door.accessory.logWarn).toHaveBeenCalledWith(platformLang.makerNeedMMode)
  })
})
