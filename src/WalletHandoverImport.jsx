import React,{useEffect,useState} from 'react';
import {Modal,Button,Result} from 'antd';
import {t,useI18n} from './i18n';
import platform from './platform';
import {readBenefitEvents,importBenefitEvents} from './personalStore.js';
import {readCostEvents,importCostEvents} from './costStore';
import {handoverId,receivedHandover,importHandover,ask} from './walletHandover.js';
import {useBackLayer} from './backLayer.js';

// #1118: the PWA's side of the wallet hand-over. The extension's wallet page opens this address with its own extension
// id; the PWA asks that install for the wallet, imports it with the backup's merge rules after the user agrees, and
// confirms to the extension only when every card arrived. Without a hand-over it says so instead of showing an empty
// wallet as if nothing were missing.
export default function WalletHandoverImport({knownCard}){
 useI18n();
 const [id]=useState(()=>typeof location==='undefined'?null:handoverId(location.hash));
 const [step,setStep]=useState(id?{kind:'asking'}:null);
 const [connector,setConnector]=useState(null);
 useEffect(()=>{if(!id||!platform.handover)return;let live=true;void(async()=>{
  const c=await platform.handover(id);if(!live)return;
  if(!c){setStep({kind:'unreachable'});return;}
  setConnector(c);
  // No answer at all (a refused or failed request) is not the same as an extension with nothing to hand over.
  const answer=await ask(c,{type:'wallet-handover'});if(!live)return;
  if(!answer){setStep({kind:'unreachable'});return;}
  const h=receivedHandover(answer);
  setStep(h?{kind:'ready',handover:h}:{kind:'empty'});
 })();return()=>{live=false;};},[id]);
 const close=()=>{setStep(null);history.replaceState(null,'',location.pathname+location.search);};
 const done=()=>{location.replace(location.pathname+location.search);};
 useBackLayer(!!id&&!!step&&step.kind!=='asking',step?.kind==='moved'?done:close);
 if(!id||!step)return null;
 const move=async()=>{setStep(s=>({...s,busy:true}));try{
  const r=await importHandover(step.handover,{storage:localStorage,importBenefitEvents,importCostEvents,readBenefitEvents,readCostEvents,knownCard});
  if(r.missing.length){setStep({kind:'partial',cards:r.cards,want:step.handover.cards});return;}
  const confirmed=await ask(connector,{type:'wallet-handover-done',cards:r.cards});
  setStep({kind:'moved',cards:r.cards,confirmed:!!confirmed?.confirmed});
 }catch(e){setStep({kind:e.message==='wallet_format_newer'?'newer':'failed'});}};
 if(step.kind==='asking')return null;
 const result={
  unreachable:{status:'warning',title:t('没有连上存着钱包的那个扩展'),sub:t('请让旧扩展保持安装并在 Chrome 中启用，回到它的钱包页再按一次“交给应用”。交接完成之前，不要删除或替换旧扩展。')},
  empty:{status:'warning',title:t('那个扩展还没有交出钱包'),sub:t('请在扩展的钱包页按“交给应用”。交接完成之前，不要删除或替换旧扩展。')},
  partial:{status:'error',title:t('只搬入了 {0}/{1} 张卡',[step.cards,step.want]),sub:t('扩展里的钱包保留不动，请重试。')},
  newer:{status:'warning',title:t('这份钱包来自更新版本的卡疲扒拉'),sub:t('请先重新加载页面更新，再交接；这次没有写入任何数据。')},
  failed:{status:'error',title:t('搬入失败'),sub:t('这次没有确认交接，扩展里的钱包保留不动，请重试。')},
  moved:{status:'success',title:t('已搬入 {0} 张卡',[step.cards]),sub:step.confirmed?t('扩展已记下交接完成；它那份数据仍然保留。'):t('扩展没有记下交接完成；它那份数据仍然保留，可以之后再交接一次。')},
 }[step.kind];
 return <Modal open title={t('从扩展搬入钱包')} onCancel={step.kind==='moved'?done:close} footer={step.kind==='ready'
  ?[<Button key="later" onClick={close}>{t('以后再说')}</Button>,<Button key="move" type="primary" loading={!!step.busy} onClick={move}>{t('搬入')}</Button>]
  :[<Button key="ok" type="primary" onClick={step.kind==='moved'?done:close}>{t('知道了')}</Button>]}>
  {step.kind==='ready'?t('扩展里的钱包有 {0} 张卡。搬入后会和这个应用里已有的数据合并，扩展里的那份保留不动。',[step.handover.cards]):<Result status={result.status} title={result.title} subTitle={result.sub}/>}
 </Modal>;
}
