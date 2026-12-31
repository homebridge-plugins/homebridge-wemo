import type { Sample } from '@bwp91/plugin-ui-kit/testing'

/** Made-up data for the tests and for `npm run ui:preview`. */
export default {
  config: {
    name: 'Wemo',
    mode: 'auto',
    pollingInterval: 45,
    wemoInsights: [
      { label: 'Kettle', serialNumber: '221517K0101769', showTodayTC: true },
    ],
    wemoLights: [
      { label: 'Hall', serialNumber: '231447B0100B8C' },
    ],
  },
  accessories: [
    {
      UUID: '1',
      displayName: 'Kettle',
      context: {
        serialNumber: '221517K0101769',
        deviceType: 'urn:Belkin:device:insight:1',
        ipAddress: '192.0.2.10',
        port: '49153',
        httpOnline: true,
        upnpOnline: false,
        macAddress: 'AA:BB:CC:DD:EE:01',
        firmware: 'WeMo_WW_2.00.11573',
        icon: 'icon.jpg',
      },
    },
    {
      UUID: '2',
      displayName: 'Hall Light',
      context: {
        serialNumber: '231447B0100B8C',
        deviceType: 'urn:Belkin:device:dimmer:1',
        ipAddress: '192.0.2.11',
        port: '49153',
        httpOnline: true,
        upnpOnline: true,
      },
    },
    {
      UUID: '3',
      displayName: 'Garage Sensor',
      context: {
        serialNumber: '221330L0300123',
        deviceType: 'urn:Belkin:device:sensor:1',
        ipAddress: '192.0.2.12',
        port: '49153',
        httpOnline: false,
        upnpOnline: false,
      },
    },
    {
      UUID: '4',
      displayName: 'Bulb',
      context: {
        serialNumber: '94103EA2B27751BD',
        deviceType: 'dimmableLight',
        linkSerialNumber: '231447B0100000',
        httpOnline: true,
        upnpOnline: true,
      },
    },
    {
      UUID: '5',
      displayName: 'New Thing',
      context: { serialNumber: '000000X0000000', deviceType: 'urn:Belkin:device:something:1' },
    },
  ],
} satisfies Sample
