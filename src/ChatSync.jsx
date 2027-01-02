import React,{useEffect,useRef,useState} from 'react';
import {Alert,App,Button,Checkbox,Flex,Input,Modal,Typography} from 'antd';
import CloudOutlined from '@ant-design/icons/es/icons/CloudOutlined';
import {t,useI18n} from './i18n';
import platform from './platform';
import {GATEWAY_ORIGIN,gatewayConfigured} from '../extension-next/model-client.js';
import {ACCOUNT_CHANGE_EVENT,OPEN_ACCOUNT_EVENT,createAccountClient} from './accountClient.js';
import {createChatSync} from './chatSync.js';
import {useBackLayer,confirmWithBack} from './backLayer.js';
const {Paragraph,Text}=Typography;

// The encrypted chat sync's screens (#1227): a row under the chat history and the dialog it opens. Web wallet only; the
// extension gets no interface of its own (#1112).
let shared=null;
export const chatSync=()=>platform.kind==='web'&&gatewayConfigured?shared||=createChatSync({gateway:GATEWAY_ORIGIN}):null;
const OFF={signedIn:false,on:false,syncedAt:null,error:null,canAddPasskey:false};
/** The sync's status, kept up to date; syncs when the chat opens, comes back to the front or online. `onChange` gets other devices' changes. */
export function useChatSync(onChange){
 const [status,setStatus]=useState(OFF),latest=useRef(onChange);latest.current=onChange;
 useEffect(()=>{
  const sync=chatSync();if(!sync)return;
  let live=true;const read=()=>sync.status().then(s=>live&&setStatus(s));
  const run=()=>{if(document.visibilityState!=='hidden')void sync.sync();void read();};
  const stop=sync.subscribe(d=>{void read();if(live&&(d.changed?.length||d.removed?.length))latest.current(d);});
  run();window.addEventListener('focus',run);window.addEventListener('online',run);window.addEventListener(ACCOUNT_CHANGE_EVENT,run);document.addEventListener('visibilitychange',run);
  return()=>{live=false;stop();window.removeEventListener('focus',run);window.removeEventListener('online',run);window.removeEventListener(ACCOUNT_CHANGE_EVENT,run);document.removeEventListener('visibilitychange',run);};
 },[]);
 return status;
}
const errorText=code=>({
 offline:t('连不上服务器。检查网络后再试。'),
 unauthorized:t('登录已失效，请重新登录。'),
 wrong_secret:t('恢复码不对。检查后再输入一次。'),
 prf_unsupported:t('这个浏览器或这个通行密钥不支持解锁对话，请用恢复码。'),
 chat_full:t('加密副本已满。删除一些旧对话后会继续同步。'),
 newer:t('另一台设备用了更新版本。请重新加载页面更新。'),
 replaced:t('服务器副本已在另一台设备上删除或重设，这台设备已停止同步。本机的对话还在。'),
 busy:t('请求太频繁，稍后会自动重试。'),
 unavailable:t('对话同步暂时不可用，稍后再试。'),
})[code]||t('出错了，请稍后再试。');
const when=at=>new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(at));
const line=s=>s.error?errorText(s.error):!s.on?t('未开启'):s.syncedAt?t('已同步 · {0}',[when(s.syncedAt)]):t('正在同步…');

export function ChatSyncRow({status,onOpen}){
 useI18n();
 return <button type="button" className="chat-side-row chat-side-sync" onClick={onOpen}><CloudOutlined aria-hidden="true"/><span>{t('同步对话')}<small className={status.error?'is-warning':''}>{line(status)}</small></span></button>;
}

export default function ChatSyncDialog({open,status,onClose}){
 useI18n();const {message,modal}=App.useApp(),sync=chatSync();
 // `found`: what the account already has. `draft`: a new key whose recovery code is on screen, sent only once the user says it is saved.
 const [found,setFound]=useState(null),[draft,setDraft]=useState(null),[saved,setSaved]=useState(false),[code,setCode]=useState(''),[busy,setBusy]=useState(false),[err,setErr]=useState(null),[passkeys,setPasskeys]=useState([]);
 const close=()=>{sync?.settle();setFound(null);setDraft(null);setSaved(false);setCode('');setErr(null);onClose();};
 useBackLayer(open,close);
 const run=async(fn,done)=>{setBusy(true);setErr(null);const r=await fn();setBusy(false);if(!r.ok){if(r.code!=='cancelled')setErr(r.code);return r;}done?.(r);return r;};
 const turnedOn=()=>{setDraft(null);setFound(null);setCode('');setSaved(false);message.success(t('对话同步已开启。'));};
 // A passkey can unlock the chats as well; offered only while the key is still in memory, right after turning sync on.
 useEffect(()=>{if(!open||!status.canAddPasskey)return;let live=true;const client=createAccountClient({gateway:GATEWAY_ORIGIN});client.passkeysAvailable().then(ok=>ok&&client.listPasskeys().then(r=>live&&r.ok&&setPasskeys(r.passkeys.map(p=>p.id)))).catch(()=>{});return()=>{live=false;};},[open,status.canAddPasskey]);
 const begin=()=>run(()=>sync.look(),r=>{if(r.exists)setFound(r);else setDraft(sync.draft());});
 const confirm=async()=>{const r=await run(()=>sync.turnOn(draft),turnedOn);if(r.code==='chat_key_exists'){setErr(null);setDraft(null);await begin();}};
 const copy=async()=>{try{await navigator.clipboard.writeText(draft.code);message.success(t('恢复码已复制。'));}catch{message.warning(t('暂时无法复制，请手动抄下来。'));}};
 const startOver=()=>confirmWithBack(modal,{title:t('删除服务器副本并重新开始？'),content:t('服务器上的加密对话会删除，无法恢复；其他设备会停止同步，各设备本机的对话还在。然后生成新的恢复码。'),centered:true,okText:t('删除并重新开始'),cancelText:t('取消'),okButtonProps:{danger:true,className:'chat-sync-restart-ok'},onOk:()=>run(()=>sync.startOver(),()=>{setFound(null);setCode('');setDraft(sync.draft());})});
 const turnOff=deleteServerCopy=>run(()=>sync.turnOff({deleteServerCopy}),()=>message.success(deleteServerCopy?t('已关闭，服务器副本已删除。'):t('对话同步已关闭。')));
 const askDelete=()=>confirmWithBack(modal,{title:t('关闭并删除服务器副本？'),content:t('服务器上的加密对话会删除，无法恢复；其他设备会停止同步，各设备本机的对话还在。'),centered:true,okText:t('关闭并删除'),cancelText:t('取消'),okButtonProps:{danger:true,className:'chat-sync-delete-ok'},onOk:()=>turnOff(true)});
 let body;
 if(!status.signedIn)body=<><Paragraph>{t('登录账号后，可以在你的设备间同步聊天助手的对话。')}</Paragraph><Button type="primary" block onClick={()=>{close();window.dispatchEvent(new Event(OPEN_ACCOUNT_EVENT));}}>{t('登录')}</Button></>;
 else if(status.on)body=<>
  <Text type={status.error?'danger':'secondary'} className="chat-sync-line">{line(status)}</Text>
  <Paragraph type="secondary">{t('在一台设备上删除的对话，会从所有开启了同步的设备上删除。')}</Paragraph>
  {status.canAddPasskey&&!!passkeys.length&&<Button block loading={busy} className="chat-sync-passkey-add" onClick={()=>run(()=>sync.addPasskey(passkeys),()=>message.success(t('以后可以用通行密钥解锁对话。')))}>{t('也用通行密钥解锁')}</Button>}
  <Button block loading={busy} className="chat-sync-off" onClick={()=>turnOff(false)}>{t('在这台设备上关闭同步')}</Button>
  <Button block danger loading={busy} className="chat-sync-delete" onClick={askDelete}>{t('关闭并删除服务器副本')}</Button></>;
 else if(draft)body=<>
  <Paragraph>{t('这是你的恢复码，只显示这一次。换新设备时要用它解锁对话。')}</Paragraph>
  <div className="chat-sync-code"><Text strong>{draft.code}</Text></div>
  <Button block onClick={copy}>{t('复制恢复码')}</Button>
  <Alert type="warning" showIcon title={t('我们没有这个恢复码，也帮不了你找回。丢了它，又没有能解锁的通行密钥，服务器上的对话就再也打不开；各设备本机的对话不受影响。')}/>
  <Checkbox className="chat-sync-saved" checked={saved} onChange={e=>setSaved(e.target.checked)}>{t('我已经保存好恢复码')}</Checkbox>
  <Button type="primary" block disabled={!saved} loading={busy} className="chat-sync-confirm" onClick={confirm}>{t('开启对话同步')}</Button></>;
 else if(found)body=<>
  <Paragraph>{t('这个账号已经有加密的对话副本。解锁后，这台设备就能看到并继续这些对话。')}</Paragraph>
  {found.passkey&&<Button type="primary" block loading={busy} className="chat-sync-passkey" onClick={()=>run(()=>sync.unlockWithPasskey(found),turnedOn)}>{t('用通行密钥解锁')}</Button>}
  <Input className="chat-sync-input" aria-label={t('恢复码')} placeholder={t('恢复码')} autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={60} value={code} onChange={e=>setCode(e.target.value)} onPressEnter={()=>run(()=>sync.unlockWithCode(found,code),turnedOn)}/>
  <Button type={found.passkey?'default':'primary'} block loading={busy} disabled={!code.trim()} className="chat-sync-unlock" onClick={()=>run(()=>sync.unlockWithCode(found,code),turnedOn)}>{t('用恢复码解锁')}</Button>
  <Button type="link" block className="chat-sync-restart" onClick={startOver}>{t('恢复码丢了')}</Button></>;
 else body=<>
  {status.error==='replaced'&&<Alert type="info" showIcon title={errorText('replaced')}/>}
  <Paragraph>{t('在你的其他设备上继续同一段对话。对话在这台设备上加密后才上传，服务器只存密文，我们读不到内容。')}</Paragraph>
  <Paragraph type="secondary">{t('开启后，这台设备上已有的对话也会加密上传到当前账号。最多 50 段、90 天，可随时关闭并删除服务器副本。')}</Paragraph>
  <Button type="primary" block loading={busy} className="chat-sync-begin" onClick={begin}>{t('继续')}</Button></>;
 return <Modal open={open} title={t('同步对话')} footer={null} onCancel={close} centered destroyOnHidden width={440} className="chat-sync">
  <Flex vertical gap={12}>{err&&<Alert type="error" showIcon role="alert" title={errorText(err)}/>}{body}</Flex></Modal>;
}
