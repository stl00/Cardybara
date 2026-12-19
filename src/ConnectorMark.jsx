import React from 'react';
import {Tooltip} from 'antd';
import {t,useI18n} from './i18n';
// The one small connector mark in the desktop header (#1225): connected, not connected, or connected but an older
// version. It opens the Connections page. A plain status button, not an .ant-btn: it is a status, not an action, so it does not count against the density button budgets. No mark on a phone, which cannot have a connector.
const MARKS={connected:{label:'连接器已连接',tip:'连接器已连接，点击查看它能读取什么。'},older:{label:'连接器版本较旧',tip:'连接器已连接，但版本较旧，请更新。'},none:{label:'连接器未连接',tip:'连接器未连接，点击查看如何连接。'}};
export default function ConnectorMark({status,onOpen}){
 useI18n();
 const m=MARKS[status];
 if(!m)return null;
 return <Tooltip title={t(m.tip)}><button type="button" className={`connector-mark ${status}`} data-status={status} aria-label={t(m.label)} onClick={onOpen}><span className="connector-mark-dot" aria-hidden="true"/><span className="connector-mark-text">{t(m.label)}</span></button></Tooltip>;
}
