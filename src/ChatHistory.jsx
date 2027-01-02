import React from 'react';
import {Button,Dropdown,Tooltip,Typography} from 'antd';
import FormOutlined from '@ant-design/icons/es/icons/FormOutlined';
import EllipsisOutlined from '@ant-design/icons/es/icons/EllipsisOutlined';
import DeleteOutlined from '@ant-design/icons/es/icons/DeleteOutlined';
import MenuFoldOutlined from '@ant-design/icons/es/icons/MenuFoldOutlined';
import {t} from './i18n';
import {chatGroups} from './chatHistoryGroups.js';

// The chat sidebar (#1546): the left drawer on a phone, a panel beside the chat on a wide screen. Same look as Ant Design X's
// Conversations, but the rows are real buttons: X 2.10 renders plain `li` items a keyboard cannot reach (docs/UI.md).
export default function ChatHistory({items,activeId,busy,onNew,onPick,onRemove,onRemoveAll,onClose,full=false}){
 const more=(label,item,trigger)=><Dropdown trigger={['click']} placement="bottomRight" menu={{items:[item],onClick:({domEvent})=>{domEvent.stopPropagation();item.run();}}}><Button type="text" className={trigger} aria-label={label} icon={<EllipsisOutlined/>}/></Dropdown>;
 return <nav className="chat-side" aria-label={t('历史对话')}>
  <div className="chat-side-top">
   <Tooltip title={t('收起历史对话')}><Button type="text" className="chat-history-close" aria-label={t('收起历史对话')} icon={<MenuFoldOutlined/>} onClick={onClose}/></Tooltip>
   {!!items.length&&more(t('更多操作'),{key:'all',danger:true,disabled:busy,icon:<DeleteOutlined/>,label:<span className="chat-history-clear">{t('全部删除')}</span>,run:onRemoveAll},'chat-history-menu')}
  </div>
  <button type="button" className="chat-side-row chat-side-new" disabled={busy} onClick={onNew}><FormOutlined aria-hidden="true"/><span>{t('新对话')}</span></button>
  <div className="chat-side-list">
   {chatGroups(items).map(g=><section key={g.label} aria-label={t(g.label)}><div className="chat-side-group">{t(g.label)}</div>
    <ul>{g.items.map(h=><li key={h.id} className={'chat-history-item'+(h.id===activeId?' is-active':'')}>
     <button type="button" className="chat-side-row chat-history-pick" title={h.title} disabled={busy} aria-current={h.id===activeId?'true':undefined} onClick={()=>onPick(h.id)}><span>{h.title}</span></button>
     {more(t('{0} 的更多操作',[h.title]),{key:'remove',danger:true,disabled:busy,icon:<DeleteOutlined/>,label:<span className="chat-history-remove">{t('删除')}</span>,run:()=>onRemove(h)},'chat-history-more')}
    </li>)}</ul></section>)}
   {!items.length&&<Typography.Text type="secondary" className="chat-side-empty">{t('还没有对话')}</Typography.Text>}
  </div>
  {full&&<Typography.Text type="warning" className="chat-side-full">{t('账号里的对话已存满，新对话只留在这台设备上。删除一些旧对话后会继续同步。')}</Typography.Text>}
 </nav>;
}
