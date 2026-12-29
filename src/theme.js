// Capybara brown (owner 2026-12-29). The app's colours as Ant Design tokens; what antd has no token for is a --cb- variable
// at the top of style.css. The same brown is in scripts/web-build.mjs (THEME), index.html and web/shell.js.
import {theme} from 'antd';

export const LIGHT_THEME = {algorithm:theme.defaultAlgorithm, token:{
  colorPrimary:'#6b4529', colorInfo:'#6b4529', colorLink:'#6b4529', colorLinkHover:'#8a5c39', colorLinkActive:'#4d301b',
  colorError:'#c2261c', colorErrorBg:'#fdecea', colorErrorBorder:'#f3b8b2',
  colorTextBase:'#1e1610', colorTextDescription:'rgba(30,22,16,.62)', colorTextTertiary:'rgba(30,22,16,.62)', colorBgLayout:'#f8f4ee', colorBorderSecondary:'#ebe3d9',
  // antd mixes pale tints from the main colour; from a dark brown they come out grey, so they are given.
  colorInfoBg:'#f3e7da', colorInfoBorder:'#dcc4ab', colorPrimaryBg:'#f3e7da', colorPrimaryBgHover:'#e9d7c4', colorPrimaryBorder:'#dcc4ab',
  controlItemBgActive:'#f3e7da', controlItemBgActiveHover:'#e9d7c4', controlOutline:'rgba(107,69,41,.18)',
}, components:{Button:{primaryShadow:'none'}}};

// The main colour and the red are light here, so what sits on them is dark.
const ON_PRIMARY = '#2a1a0d';
export const DARK_THEME = {algorithm:theme.darkAlgorithm, token:{
  colorPrimary:'#d9ab83', colorInfo:'#d9ab83', colorLink:'#d9ab83', colorLinkHover:'#e8c3a2', colorLinkActive:'#c2936a',
  colorError:'#ff7f75',
  colorTextBase:'#fff8f0', colorTextDescription:'rgba(255,248,240,.6)', colorTextTertiary:'rgba(255,248,240,.6)', colorBgLayout:'#161310', colorBgContainer:'#211c18', colorBgElevated:'#2b2520', colorBorderSecondary:'#352d27',
  colorInfoBg:'#392b20', colorInfoBorder:'#5f4836', colorPrimaryBg:'#392b20', colorPrimaryBgHover:'#4a3829', colorPrimaryBorder:'#5f4836',
  controlItemBgActive:'#392b20', controlItemBgActiveHover:'#4a3829', controlOutline:'rgba(217,171,131,.25)',
}, components:{Menu:{itemSelectedColor:'#e8c3a2'}, Button:{primaryColor:ON_PRIMARY, dangerColor:ON_PRIMARY, primaryShadow:'none'}, Tag:{colorTextLightSolid:ON_PRIMARY},
  Dropdown:{colorTextLightSolid:ON_PRIMARY}, Badge:{colorTextLightSolid:ON_PRIMARY}, Checkbox:{colorWhite:ON_PRIMARY}, Radio:{radioColor:ON_PRIMARY}}};
