import type { Device } from '@bwp91/plugin-ui-kit'

import { definePluginUi, devicesTab, settingsTab, supportTab } from '@bwp91/plugin-ui-kit'

import logo from '../branding/Homebridge_x_Wemo.png'

/** Which list a device goes to, from what it says it is. The platform does the same with these types. */
const listOfType: Record<string, string> = {
  'urn:Belkin:device:bridge:1': 'wemoLinks',
  'urn:Belkin:device:controllee:1': 'wemoOutlets',
  'urn:Belkin:device:dimmer:1': 'wemoLights',
  'urn:Belkin:device:insight:1': 'wemoInsights',
  'urn:Belkin:device:lightswitch:1': 'wemoOutlets',
  'urn:Belkin:device:Maker:1': 'makerTypes',
  'urn:Belkin:device:NetCamSensor:1': 'wemoMotions',
  'urn:Belkin:device:outdoor:1': 'wemoOutlets',
  'urn:Belkin:device:sensor:1': 'wemoMotions',
}

/** The address of a device in the home network. A device can say anything, so a link or picture only ever goes to the device itself. */
function deviceUrl({ context: { ipAddress, port } }: Device): string | null {
  return /^[a-z0-9.-]+$/i.test(ipAddress || '') && /^\d+$/.test(port || '')
    ? `http://${ipAddress}:${port}/`
    : null
}

export default definePluginUi({
  name: 'homebridge-wemo',
  logo: { src: logo, width: '60%' },
  firstConfig: { name: 'Wemo' },
  tabs: [
    settingsTab(),
    devicesTab({
      fields: [
        {
          label: 'HTTP Status',
          status: device => device.context.httpOnline,
        },
        {
          label: 'UPnP Status',
          status: device => device.context.upnpOnline,
        },
        {
          label: 'IP Address',
          value: device => device.context.ipAddress,
        },
        {
          label: 'Port',
          value: device => device.context.port,
        },
        {
          label: 'UPnP Info',
          link: (device) => {
            const url = deviceUrl(device)
            return url
              ? { text: 'Visit XML →', url: `${url}setup.xml` }
              : null
          },
        },
        {
          label: 'Serial Number',
          value: device => device.context.serialNumber,
        },
        {
          label: 'MAC Address',
          value: device => device.context.macAddress,
        },
        {
          label: 'Firmware',
          value: device => device.context.firmware,
        },
        {
          label: 'Picture',
          picture: (device) => {
            const url = deviceUrl(device)
            return url && device.context.icon
              ? url + device.context.icon
              : null
          },
        },
      ],
      config: {
        lists: [
          'makerTypes',
          'wemoInsights',
          'wemoLights',
          'wemoLinks',
          'wemoMotions',
          'wemoOutlets',
          'wemoOthers',
        ],
        idKey: 'serialNumber',
        idOf: device => device.context.serialNumber,
        newEntry: device => ({ label: device.displayName, serialNumber: device.context.serialNumber }),
        // The bulbs of a link have the serial number of their link too, and belong to the lights.
        // The platform puts all lists together, so a device of a type that we do not know is safe in wemoOthers
        listFor: ({ context }) => context.linkSerialNumber
          ? 'wemoLights'
          : listOfType[context.deviceType] ?? 'wemoOthers',
        hideKey: 'ignoreDevice',
      },
    }),
    supportTab(),
  ],
})
