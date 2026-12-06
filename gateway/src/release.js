// Release identity of the running Worker (stl00/Cardybara#854). Every upload and deploy tags its Worker version with the
// commit it was built from (`scripts/gateway-release.mjs tag`: 12 hex, plus `-dirty` for uncommitted changes), and the
// Worker reads it back from the version metadata binding. Only a tag of that exact shape is shown; anything else, or no
// tag, is `untagged`, so no free text set at upload time reaches an issue or comment. docs/GATEWAY.md ("Deploy").
export const TAG=/^[0-9a-f]{7,40}(-dirty)?$/;
const ID=/^[0-9a-f][0-9a-f-]{7,39}$/;

/** The commit of a version tag, or null when the tag is missing or malformed. */
export function commitOf(tag){return typeof tag==='string'&&TAG.test(tag)?tag:null;}

/** `commit <sha>` or `untagged`. */
export function commitLabel(tag){const c=commitOf(tag);return c?'commit '+c:'untagged';}

/** `<id> (commit <sha>)` or `<id> (untagged)` for CF_VERSION_METADATA ({id, tag}); an id of another shape is `unknown`. */
export function describeVersion(meta){
 const id=typeof meta?.id==='string'&&ID.test(meta.id)?meta.id:'unknown';
 return `${id} (${commitLabel(meta?.tag)})`;
}

/**
 * The public identity of the running version (GET /v1/version, #962): {commit, versionId, uploadedAt}, each null when
 * missing or of another shape, so no free text set at upload time is echoed. `timestamp` is the field Cloudflare's
 * version metadata binding documents for when the version was created; it is shown as ISO 8601.
 */
export function versionInfo(meta){
 const id=typeof meta?.id==='string'&&ID.test(meta.id)?meta.id:null;
 const ms=typeof meta?.timestamp==='string'&&meta.timestamp.length<=64?Date.parse(meta.timestamp):NaN;
 return {commit:commitOf(meta?.tag),versionId:id,uploadedAt:Number.isFinite(ms)&&Math.abs(ms)<=8.64e15?new Date(ms).toISOString():null};
}
