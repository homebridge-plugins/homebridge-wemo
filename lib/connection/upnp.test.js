import { EventEmitter } from 'node:events'
import { request } from 'node:http'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import UpnpClient from './upnp.js'

vi.mock('node:http', () => ({
  request: vi.fn(),
}))

const SERVICE = 'urn:Belkin:service:basicevent:1'

/**
 * A device gets a new subscription when the address of this computer changes.
 * The answer to the one before can still be on its way then.
 */
describe('subscribing again while an answer is on its way', () => {
  let requests

  beforeEach(() => {
    vi.useFakeTimers()
    requests = []
    request.mockReset().mockImplementation((options, answer) => {
      const req = Object.assign(new EventEmitter(), {
        end: vi.fn(),
      })
      requests.push({ ...options, answer })
      return req
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('ignores the late answer, and renews only the new subscription', () => {
    const accessory = {
      UUID: 'plug',
      context: {
        cbURL: '192.168.1.10:2021',
        ipAddress: '192.168.1.2',
        port: 49153,
        serviceList: {
          [SERVICE]: { eventSubURL: '/upnp/event/basicevent1' },
        },
      },
      logDebug: vi.fn(),
      logDebugWarn: vi.fn(),
    }
    const client = new UpnpClient({
      config: { upnpInterval: 300 },
      disableUPNP: vi.fn(),
    }, accessory)

    client.startSubscriptions()
    client.stopSubscriptions()
    accessory.context.cbURL = '192.168.1.99:2021'
    client.startSubscriptions()
    expect(requests.map(req => req.headers.CALLBACK)).toEqual([
      '<http://192.168.1.10:2021/plug>',
      '<http://192.168.1.99:2021/plug>',
    ])

    requests[1].answer({
      headers: { sid: 'new' },
      statusCode: 200,
    })
    requests[0].answer({
      headers: { sid: 'old' },
      statusCode: 200,
    })
    vi.advanceTimersByTime(300000)

    expect(requests.slice(2).map(req => req.headers.SID)).toEqual(['new'])
  })
})
