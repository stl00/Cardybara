import React,{useEffect,useState} from 'react';
import {useBackLayer} from './backLayer.js';
import {Alert,App,Button,Checkbox,Descriptions,Flex,Form,Input,Modal,Select,Space,Tag,Typography} from 'antd';
import NumberInput from './NumberInput.jsx';
import {t,useI18n} from './i18n';
import {BankIdentity,RegionLabel} from './Identity';
import {CARD_EDITS_KEY,readCardEdits,withCardEdit,regionBanks,validCardName,cleanBill} from './cardEdits.js';
import {anniversaryPeriod,cleanFeeDate,feeDateText} from './feeDate.js';
import {matchCardProduct} from './productCatalog.js';
import {withCardProductChoice} from './cardProductChoice.js';
import {loadCardProductChoices,saveCardProductChoices} from './CardProductPicker.jsx';
import {anniversaryCredits,walletDay} from './personalBenefits.js';
import {datesPatch,localToday} from './closedCardForm.js';
import {writeStored} from './walletStorage.js';
import {CHANGE_LOG_EVENT,readChangeLog} from './changeLog.js';
import {valueSource} from './changeReview.js';
import {WrittenBy} from './ChangeReview.jsx';
const {Text,Paragraph}=Typography;
export const CARD_EDITS_CHANGE='cardybara-card-edits-change';
const CHANGE=CARD_EDITS_CHANGE;
export function loadCardEdits(){try{return readCardEdits(localStorage)}catch{return []}}
export function saveCardEdits(edits){if(!writeStored(CARD_EDITS_KEY,edits))return false;window.dispatchEvent(new Event(CHANGE));return true;}
/** The log of changes written through change sets, kept current (#1394): Edit card names who wrote a value. */
export function useChangeLog(){
 const read=()=>{try{return readChangeLog(localStorage)}catch{return {schema:1,sets:[]}}},[log,setLog]=useState(read);
 useEffect(()=>{const load=()=>setLog(read());window.addEventListener(CHANGE_LOG_EVENT,load);window.addEventListener('storage',load);return()=>{window.removeEventListener(CHANGE_LOG_EVENT,load);window.removeEventListener('storage',load)}},[]);
 return log;
}
export function useCardEdits(){
 const [edits,setEdits]=useState(loadCardEdits);
 useEffect(()=>{const load=()=>setEdits(loadCardEdits());window.addEventListener(CHANGE,load);window.addEventListener('storage',load);return()=>{window.removeEventListener(CHANGE,load);window.removeEventListener('storage',load)}},[]);
 return edits;
}
/**
 * Renames one card from its drawer title (#678). A manual card is renamed where the wallet keeps it; a bank-page card
 * gets an overlay, and the bank's own words clear it. A card type recognised only from the old name is kept.
 * Answers false when the device refused to save the name.
 */
export function renameCard(card,name,{onManualEdit}){
 if(!validCardName(name))throw Error('invalid_card_name');
 const next=name.trim();if(next===card.name)return true;
 if(card.identitySource!=='bank-page'&&/^\d{4,5}$/.test(card.tail||'')){
  const before=matchCardProduct(card);
  const lost=!card.productChosen&&before.status==='matched'&&matchCardProduct({...card,name:next}).product?.id!==before.product.id;
  if(onManualEdit(card,{name:next})===false)return false;
  if(lost)saveCardProductChoices(withCardProductChoice(loadCardProductChoices(),card,before.product.id));
 }else return saveCardEdits(withCardEdit(loadCardEdits(),card,{name:card.detected?.name===next?null:next}));
 return true;
}
/**
 * Month and day, and the year only if the user knows it. Empty means not set: nothing is filled in for the
 * user, so an unknown fee date never turns into the 1st of a month.
 */
export function FeeDateInput({value,onChange,id}){
 useI18n();const v=value||{},set=patch=>{const next={...v,...patch};for(const k of Object.keys(next))if(next[k]==null)delete next[k];onChange?.(Object.keys(next).length?next:null);};
 return <Space wrap id={id}>
  <NumberInput aria-label={t('年费日的月份')} className="fee-month" min={1} max={12} precision={0} value={v.month??null} onChange={month=>set({month})} style={{width:92}} suffix={t('月')}/>
  <NumberInput aria-label={t('年费日的日期')} className="fee-day" min={1} max={31} precision={0} value={v.day??null} onChange={day=>set({day})} style={{width:92}} suffix={t('日')}/>
  <NumberInput aria-label={t('开卡年份（可不填）')} className="fee-year" min={1950} max={2100} precision={0} placeholder={t('年份（可不填）')} value={v.year??null} onChange={year=>set({year})} style={{width:150}}/>
 </Space>;
}
/** A fee date is optional, but a partly filled or impossible one is an error rather than a guess. */
export const feeDateRule={validator:(_,value)=>!value||cleanFeeDate(value)?Promise.resolve():Promise.reject(Error(t('请填写有效的月份和日期；年份可以不填。')))};
const UserTag=()=><Tag color="blue" style={{marginInlineStart:6}}>{t('你设置的')}</Tag>;
/** In card details: the card's own facts the user can correct, its annual fee date, and the edit form. */
export function CardEditSection({card,cards,onSave,onManualEdit,openFeeDate=false,openBill:billRequest=0}){
 useI18n();const {message}=App.useApp(),[open,setOpen]=useState(false),[form]=Form.useForm(),[busy,setBusy]=useState(false);
 const log=useChangeLog(),by=(kind,now)=><WrittenBy from={valueSource(log,card.id,kind,now)}/>;
 const manual=card.identitySource!=='bank-page',set=f=>card.userSet?.includes(f),day=walletDay(),credits=anniversaryCredits(card,day);
 const period=anniversaryPeriod(card.feeDate,day),banks=manual?regionBanks(card.detected?.bank??card.bank):[];
 const save=patch=>{try{if(!saveCardEdits(withCardEdit(loadCardEdits(),card,patch)))return false;onSave?.();return true;}catch{message.error(t('保存失败，刚才的设置没有生效。'));return false;}};
 const reset=field=>{if(save({[field]:null}))message.success(t('已恢复为银行读取的值。'));};
 const edit=()=>{form.setFieldsValue({name:card.name,tail:card.tail||'',bank:card.bank,feeDate:card.feeDate||null,openedOn:card.openedOn||'',bonusOn:card.bonusOn||'',closedOn:card.closed?.on||'',closedUnknown:!!card.closed&&!card.closed.on});setOpen(true);};
 // Asking for the fee date opens the editor straight away. `openFeeDate` is the number of the request, so asking again after a cancel opens it again.
 useEffect(()=>{if(openFeeDate&&!card.feeDate)edit();},[openFeeDate,card.id]);
 const submit=async()=>{
  let v;try{v=await form.validateFields()}catch{return;}
  const patch={};
  if(v.name.trim()!==card.name)patch.name=v.name.trim();
  if((v.tail||'')!==(card.tail||''))patch.tail=v.tail||null;
  if(manual&&v.bank!==card.bank)patch.bank=v.bank;
  // Saving the date again, even unchanged, confirms it and settles a migration's conflict note.
  const fee=cleanFeeDate(v.feeDate);if(JSON.stringify(fee)!==JSON.stringify(card.feeDate||null)||fee&&card.feeDateConflict)patch.feeDate=fee;
  // A field set back to what the bank showed is no longer a correction.
  for(const f of ['name','tail','bank'])if(f in patch&&card.detected?.[f]===patch[f])patch[f]=null;
  // A manual card's own facts are edited where the wallet keeps the card; only its fee date is an overlay.
  const own=manual?Object.fromEntries(['name','tail','bank'].filter(f=>f in patch).map(f=>[f,patch[f]??card.detected?.[f]??card[f]])):{};
  // The dates are always overlays, whoever reads the card.
  const dates=datesPatch(card,{closedOn:v.closedOn,unknown:v.closedUnknown,openedOn:v.openedOn,bonusOn:v.bonusOn});
  const overlay={...(manual?('feeDate' in patch?{feeDate:patch.feeDate}:{}):patch),...dates};
  setBusy(true);
  try{
   if(Object.keys(own).length&&onManualEdit(card,own)===false)return;
   if(!Object.keys(overlay).length||save(overlay)){setOpen(false);if(Object.keys(patch).length||Object.keys(dates).length)message.success(t(card.bank!==(own.bank??card.bank)?'卡片信息已保存；换了地区，请重新选择卡种。':'卡片信息已保存。'));}
  }catch(e){message.error(t(e.message==='duplicate_card'?'这家银行的同一尾号卡片已经在钱包里。':/^invalid_card_(closed|opened|bonus)$/.test(e.message)?'日期不对：不能晚于今天，销卡日期也不能早于开卡日期。':'保存失败，刚才的设置没有生效。'));}finally{setBusy(false)}
 };
 const [billOpen,setBillOpen]=useState(false),[billForm]=Form.useForm(),mb=card.manualBill||{};
 useBackLayer(open,()=>setOpen(false));useBackLayer(billOpen,()=>setBillOpen(false));
 const openBill=()=>{billForm.setFieldsValue({statement:card.statement??null,minimum:card.minimum??null,due:/^\d{4}-\d{2}-\d{2}$/.test(card.due||'')?card.due:''});setBillOpen(true);};
 // "Fill in by hand" elsewhere in the drawer opens this editor; `billRequest` is the number of the request (#1340).
 useEffect(()=>{if(billRequest)openBill();},[billRequest,card.id]);
 // Everything left empty is cleared: unknown stays unknown, never zero. The entry time is stamped on what remains.
 const submitBill=async()=>{
  let v;try{v=await billForm.validateFields()}catch{return;}
  const bill=cleanBill({statement:v.statement??undefined,minimum:v.minimum??undefined,due:v.due||undefined,at:new Date().toISOString()});
  if(save({bill})){setBillOpen(false);message.success(t(bill?'账单信息已保存。':'已清除你填写的账单信息。'));}
 };
 const clearBill=()=>{if(save({bill:null})){setBillOpen(false);message.success(t('已清除你填写的账单信息。'));}};
 const mine=key=>key in mb&&<Tag color="blue" className="manual-bill-tag" style={{marginInlineStart:6}}>{t('你填写的 · {0}',[String(mb[key]).slice(0,10)])}</Tag>;
 const money=v=>v==null?<Text type="secondary">{t('未知')}</Text>:<Text>{card.currency?`${card.currency} `:''}{Number(v).toLocaleString()}</Text>;
 const tailTaken=(bank,tail)=>cards.some(c=>c.id!==card.id&&c.bank===bank&&(c.tail===tail||c.detected?.tail===tail));
 const resetLink=field=>!manual&&set(field)&&<Button size="small" type="link" onClick={()=>reset(field)}>{t('恢复银行显示的值')}</Button>;
 return <div className="card-edit-section" style={{margin:'12px 0'}}>
  <Descriptions size="small" column={1} title={t('卡片信息')} extra={<Button size="small" onClick={edit}>{t('编辑卡片信息')}</Button>} items={[
   {key:'name',label:t('显示名称'),children:<Flex align="center" wrap gap={4}><Text>{card.name}</Text>{!manual&&set('name')&&<UserTag/>}{resetLink('name')}</Flex>},
   {key:'tail',label:t('尾号'),children:<Flex align="center" wrap gap={4}><Text>{card.tail?`•••• ${card.tail}`:t('待识别')}</Text>{!manual&&set('tail')&&<><UserTag/><Text type="secondary">{t('银行显示：{0}',[card.detected.tail?`•••• ${card.detected.tail}`:t('待识别')])}</Text></>}{resetLink('tail')}</Flex>},
   {key:'opened',label:t('开卡日期'),children:card.openedOn?<Flex align="center" wrap gap={4}><Text>{card.openedOn}</Text>{by('opened_on',card.openedOn)}</Flex>:<Text type="secondary">{t('未设置')}</Text>},
   {key:'bonus',label:t('开卡奖励入账日'),children:card.bonusOn?<Flex align="center" wrap gap={4}><Text>{card.bonusOn}</Text>{by('bonus_on',card.bonusOn)}</Flex>:<Text type="secondary">{t('未设置')}</Text>},
   ...(card.closed?[{key:'closed',label:t('销卡日期'),children:<Flex align="center" wrap gap={4}>{card.closed.on?<Text>{card.closed.on}</Text>:<Text type="secondary">{t('日期不记得')}</Text>}{by('closed',{on:card.closed.on??null})}</Flex>}]:[]),
   {key:'region',label:t('地区'),children:<RegionLabel region={card.region}/>},
   {key:'fee',label:t('年费日'),children:<Flex align="center" wrap gap={4}>{card.feeDate?<><Text>{feeDateText(card.feeDate)}</Text><UserTag/>{by('fee_date',card.feeDate)}</>:<><Text type="secondary">{t('未设置')}</Text><Button className="fee-date-set" size="small" type="link" onClick={edit}>{t('去设置')}</Button></>}</Flex>},
  ]}/>
  <Descriptions className="manual-bill-section" size="small" column={1} title={t('账单信息')} extra={<Button size="small" className="manual-bill-edit" onClick={openBill}>{t('手动填写账单')}</Button>} items={[
   {key:'statement',label:t('账单金额'),children:<Flex align="center" wrap gap={4}>{money(card.statement)}{mine('statement')}</Flex>},
   {key:'minimum',label:t('最低还款额'),children:<Flex align="center" wrap gap={4}>{money(card.minimum)}{mine('minimum')}</Flex>},
   {key:'due',label:t('到期还款日'),children:<Flex align="center" wrap gap={4}>{card.due?<Text>{card.due}</Text>:card.duePartial?<Text>{String(card.duePartial)}</Text>:<Text type="secondary">{t('未知')}</Text>}{mine('due')}</Flex>},
  ]}/>
  {Object.keys(mb).length>0&&<Paragraph type="secondary" style={{fontSize:12,margin:'4px 0 0'}}>{t('带“你填写的”标记的是你手动填的；银行之后读到更新的值就会换成银行的，不会混在一起。')}</Paragraph>}
  <Modal className="manual-bill-modal" title={t('手动填写账单')} open={billOpen} onCancel={()=>setBillOpen(false)} onOk={submitBill} okText={t('保存')} cancelText={t('取消')} destroyOnHidden footer={(_,{OkBtn,CancelBtn})=>[<Button key="clear" danger onClick={clearBill}>{t('清除')}</Button>,<CancelBtn key="cancel"/>,<OkBtn key="ok"/>]}>
   <Form form={billForm} layout="vertical">
    <Form.Item name="statement" label={t('账单金额')} extra={t('不知道就留空，留空表示未知，不会当作 0。')}><NumberInput min={0} max={1000000000} style={{width:'100%'}}/></Form.Item>
    <Form.Item name="minimum" label={t('最低还款额')}><NumberInput min={0} max={1000000000} style={{width:'100%'}}/></Form.Item>
    <Form.Item name="due" label={t('到期还款日')}><Input type="date"/></Form.Item>
   </Form>
  </Modal>
  {card.feeDate&&period&&<Paragraph type="secondary" style={{fontSize:12,margin:'4px 0 0'}}>{t('当前持卡年度：{0} — {1}；周年福利、年费提醒和持卡成本都按它计算。',[period.start,period.end])}</Paragraph>}
  {card.feeDate&&card.feeDateConflict&&<Paragraph type="secondary" className="fee-date-conflict" style={{fontSize:12,margin:'4px 0 0'}}>{t('年费日取自你以前记录的持卡年度（最新一条）；那些记录用过不同的日期：{0}。请核对。',[card.feeDateConflict.join(' / ')])}</Paragraph>}
  {!card.feeDate&&credits.length>0&&<Alert className="fee-date-prompt" type="info" showIcon style={{marginTop:8}} title={t('填年费日，周年福利才能算周期')} action={<Button size="small" type="link" onClick={edit}>{t('设置年费日')}</Button>}/>}
  <Modal className="card-edit-modal" title={t('编辑卡片信息')} open={open} onCancel={()=>setOpen(false)} onOk={submit} confirmLoading={busy} okText={t('保存')} cancelText={t('取消')} destroyOnHidden>
   {!manual&&<Alert type="info" showIcon style={{marginBottom:16}} title={t('你的修改会保留，之后刷新银行也不会被覆盖；随时可以恢复银行显示的值。')}/>}
   <Form form={form} layout="vertical">
    <Form.Item name="name" label={t('显示名称')} rules={[{required:true,whitespace:true},{validator:(_,v)=>!v||validCardName(v)?Promise.resolve():Promise.reject(Error(t('名称不能超过 100 个字，也不能包含卡号。')))}]}><Input maxLength={100}/></Form.Item>
    <Form.Item name="tail" label={t('卡片尾号（4 或 5 位）')} dependencies={['bank']} rules={[{required:!!(card.detected?.tail??card.tail),pattern:/^\d{4,5}$/,message:t('请填写 4 或 5 位数字，不要填写完整卡号。')},({getFieldValue})=>({validator:(_,v)=>v&&tailTaken(getFieldValue('bank')||card.bank,v)?Promise.reject(Error(t('这家银行的同一尾号卡片已经在钱包里。'))):Promise.resolve()})]}><Input inputMode="numeric" maxLength={5} autoComplete="off"/></Form.Item>
    {manual&&banks.length>1&&<Form.Item name="bank" label={t('地区')}><Select options={banks.map(b=>({value:b,label:<BankIdentity bank={b}/>}))}/></Form.Item>}
    <Form.Item name="feeDate" label={t('年费日（持卡周年日）')} rules={[feeDateRule]} extra={t('每张卡只填这一个日期：周年福利、年费提醒和持卡成本都按它计算。银行页面不显示年费日，按你的账单或年费扣款记录填写；不知道可以留空。')}><FeeDateInput/></Form.Item>
    <Form.Item name="openedOn" label={t('开卡日期')} extra={t('不知道可以留空。')}><Input type="date" max={localToday()}/></Form.Item>
    <Form.Item name="bonusOn" label={t('开卡奖励入账日')}><Input type="date" max={localToday()}/></Form.Item>
    {card.closed&&<><Form.Item noStyle shouldUpdate={(a,b)=>a.closedUnknown!==b.closedUnknown}>{({getFieldValue})=><Form.Item name="closedOn" label={t('销卡日期')}><Input type="date" max={localToday()} disabled={!!getFieldValue('closedUnknown')}/></Form.Item>}</Form.Item><Form.Item name="closedUnknown" valuePropName="checked"><Checkbox>{t('不记得')}</Checkbox></Form.Item></>}
   </Form>
  </Modal>
 </div>;
}
