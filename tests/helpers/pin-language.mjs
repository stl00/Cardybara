// #942: the wallet follows navigator.languages when no language is saved, and Node reports the machine's (usually en-US).
// Tests written against the zh-CN default import this first, so they keep testing what they tested.
Object.defineProperty(globalThis.navigator, 'languages', {value: Object.freeze(['zh-CN']), configurable: true});
Object.defineProperty(globalThis.navigator, 'language', {value: 'zh-CN', configurable: true});
