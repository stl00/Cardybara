import release from '../release.json' with {type:'json'};
// The product version the user sees (#1137): MAJOR.MINOR.BUILD, the same for the PWA and the connector built from one
// commit. Every Vite build defines __PRODUCT_VERSION__ (scripts/version.mjs); code bundled without it (unit tests)
// shows release.json's MAJOR.MINOR with build 0. The short commit stays platform.commit, for the gateway and ops.
export const productVersion=typeof __PRODUCT_VERSION__==='string'&&__PRODUCT_VERSION__||release.version+'.0';
