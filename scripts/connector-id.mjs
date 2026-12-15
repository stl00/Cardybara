// Which Chrome extension the PWA's connector bridge talks to (#1114). An unpacked extension's id comes from the folder it
// was loaded from, unless its manifest has a `key`: then the id is fixed by that public key. release.json's
// `connectorKey` (a base64 SubjectPublicKeyInfo, public by design) is that key: build-release.py writes it into the
// package's manifest and the web build derives the id from it here, so both artifacts agree from one value. With no key
// configured the web build has no connector id and the PWA never offers bank collection (absent, not faked).
// Overrides for local and test builds only: CARDYBARA_CONNECTOR_KEY (another public key) or CARDYBARA_CONNECTOR_ID.
import {createHash, createPublicKey} from 'node:crypto';
import {readFileSync} from 'node:fs';

export const CONNECTOR_ID = /^[a-p]{32}$/;

// Chrome's rule: the first 128 bits of SHA-256 over the key's DER bytes, each hex digit 0-f written as a letter a-p.
export function idFromKey(key) {
  const text = String(key || '').trim();
  const der = Buffer.from(text, 'base64');
  if (!der.length || der.toString('base64') !== text) throw new Error('the connector key must be base64 DER (a SubjectPublicKeyInfo)');
  createPublicKey({key: der, format: 'der', type: 'spki'});
  return [...createHash('sha256').update(der).digest('hex').slice(0, 32)].map(c => String.fromCharCode(97 + parseInt(c, 16))).join('');
}

const releaseConfig = () => JSON.parse(readFileSync(new URL('../release.json', import.meta.url), 'utf8'));

// The local dev build's own id (#1165): release.json's `devConnectorKey`, a second public key that build-dev-extension.mjs
// writes into the dev manifest, so cardybara.dev finds the owner's unpacked dev build. Never the release key.
export function devConnectorId(config = releaseConfig()) {
  if (!config.devConnectorKey) return null;
  if (config.devConnectorKey === config.connectorKey) throw new Error('release.json devConnectorKey must differ from connectorKey');
  return idFromKey(config.devConnectorKey);
}

export function connectorId(env = process.env, config = releaseConfig()) {
  const id = (env.CARDYBARA_CONNECTOR_ID || '').trim();
  if (id) {
    if (!CONNECTOR_ID.test(id)) throw new Error('CARDYBARA_CONNECTOR_ID must be a Chrome extension id: 32 letters a-p');
    return id;
  }
  const key = (env.CARDYBARA_CONNECTOR_KEY || '').trim() || config.connectorKey;
  return key ? idFromKey(key) : null;
}
