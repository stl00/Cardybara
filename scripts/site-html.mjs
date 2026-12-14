// Fills build-time values into the product site (stl00/Cardybara#818). site/index.html links the web wallet as
// {{APP_ORIGIN}}; the origin comes from src/extensionSignIn.js, the one constant the PWA and the gateway's
// APP_ORIGIN / PASSKEY_ORIGIN already agree on, so the site never types it a second time.
import {APP_ORIGIN} from '../src/extensionSignIn.js';

export const APP_ORIGIN_PLACEHOLDER='{{APP_ORIGIN}}';

export function renderSiteHtml(html,{appOrigin=APP_ORIGIN}={}){
  if(!/^https:\/\/[a-z0-9.-]+$/.test(appOrigin))throw Error('app origin must be a bare https origin: '+appOrigin);
  if(!html.includes(APP_ORIGIN_PLACEHOLDER))throw Error('site/index.html no longer links the web wallet ('+APP_ORIGIN_PLACEHOLDER+')');
  const out=html.replaceAll(APP_ORIGIN_PLACEHOLDER,appOrigin);
  const left=out.match(/\{\{[A-Z_]+\}\}/);
  if(left)throw Error('unfilled site placeholder: '+left[0]);
  return out;
}
