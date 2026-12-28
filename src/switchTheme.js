// Phone switches (#1496): track and knob are sized together through the Switch tokens, so the knob stays centred with an equal gap
// (a CSS height on the track left the default knob in its corner). The 44 px tap target is the row or label, not the track.
// Default 28/24/52 and small 22/18/40, both with 2 px padding; desktop keeps antd's own sizes.
export const PHONE_SWITCH = {trackHeight:28, trackMinWidth:52, handleSize:24, trackPadding:2, trackHeightSM:22, trackMinWidthSM:40, handleSizeSM:18};
export function withPhoneSwitch(base, phone) {
  return phone ? {...base, components:{...base.components, Switch:PHONE_SWITCH}} : base;
}
