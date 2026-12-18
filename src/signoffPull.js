// Pull tuning. A pull shorter than DEAD_ZONE past the end shows nothing, so an ordinary fling that lands on the bottom
// never reveals it; past that, each pixel opens less than the last (pulling TIGHTNESS times its height past the dead zone
// opens it about 63%). A pull released nearly fully open stays up for HOLD_MS so it can be read.
export const DEAD_ZONE=48, TIGHTNESS=1.4, HOLD_MS=1500;
export function revealFor(raw,full){return raw<=DEAD_ZONE?0:full*(1-Math.exp(-(raw-DEAD_ZONE)/(full*TIGHTNESS)))}
