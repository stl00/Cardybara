// One platform for the whole page, chosen once at startup. Shared code asks it what the channel can do:
//   notifications  reminder permission and test notification; `worker` says whether a background worker fires them;
//                  `badge` sets the installed web app's icon badge (web only)
//   collection     read bank pages: the extension, dev, and the web once the connector answered (connect(), #1114)
//   connect        web only: ask the connector once before the first render; undefined when there is nothing to ask
//   connectorInstallable  web only: this browser could install the connector (desktop Chromium); asked while collection is absent
//   localService   dev only: the local debugging service (parser) can be connected in settings
//   assistant      the extension's assistant and parser transport; absent on the web
//   speech         voice input through the browser's recognizer; absent where the browser has none
//   commit         the web build's short commit SHA, sent to the gateway and read by ops; absent elsewhere. The user
//                  sees the product version instead (src/version.js)
//   plaid          open the gateway's Plaid Link page: a tab in the extension, this same window on the web (PWA)
import {runtimeKind} from '../runtime.js';
import extension from './extension.js';
import web,{dev} from './web.js';
export const platform={extension,dev,web}[runtimeKind()];
export default platform;
