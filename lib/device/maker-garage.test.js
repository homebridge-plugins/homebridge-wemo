import { describe, expect, it, vi } from 'vitest'

import MakerGarage from './maker-garage.js'

const OPEN = 0
const CLOSED = 1
const CLOSING = 3

/**
 * A door opened while Homebridge was off was shown as closed, and closing it in
 * Home then did nothing.
 */
describe('a garage door that was closed when homebridge stopped', () => {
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
