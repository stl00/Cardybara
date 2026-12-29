import React,{useEffect,useMemo,useRef,useState} from 'react';
import {manualCardName} from './frictionDefaults.js';
import {Alert,Button,Dropdown,Flex,Form,Input,Modal,Select,Space,Typography} from 'antd';
import {DownOutlined} from '@ant-design/icons';
import {ADDABLE_BANKS,CONNECTABLE_BANKS,SCOPED,bankOrder,connectable} from '../extension-next/providers.js';
import {BankIdentity,bankName} from './Identity';
import {t,useI18n} from './i18n';
import {cardProducts} from './productCatalog';
import {MANUAL_BANK_NAMES,bankProfile} from './manualBanks.js';
import {fieldReason} from './fieldReason.js';
import {productDisplayName} from './cardName';
import ProductPickerPanel,{ChosenProduct} from './ProductPickerPanel.jsx';
import {FeeDateInput,feeDateRule} from './CardEditor.jsx';
import usePlaidLink from './usePlaidLink.js';
import InfoTip from './InfoTip.jsx';
import {useBackLayer} from './backLayer.js';
import {runtimeKind} from './runtime.js';
import {gatewayConfigured} from '../extension-next/model-client.js';
import {ACCOUNT_CHANGE_EVENT,OPEN_ACCOUNT_EVENT,SYNC_CHANGE_EVENT,SYNC_STATUS_EVENT,readAccount,syncIsOn} from './accountClient.js';
import {readEmptyAccount} from './walletSync.js';
const {Text}=Typography;
// "Not in the list": the user names the card themself and it stays unrecognised.
export const OTHER_PRODUCT='other';
/**
 * Adds a card. With `plaidGateway` (the web wallet with Plaid on its gateway) the button itself starts Plaid Link, the only
 * automatic import there, and typing the product and tail moves to the menu beside it; otherwise it adds a card the bank
 * pages did not show. The product comes from the same catalogue the detected-card picker
 * uses, so a manual card gets the same art, benefits and credits; a free-text name covers anything else.
 */
export function AddWalletCard({onAdd,onImport,plaidGateway=null,headless=false,startSignal=0,primaryOnly=false,short=false}){
 const {language}=useI18n();const plaid=usePlaidLink({gateway:plaidGateway,active:!!plaidGateway});const [open,setOpen]=useState(false),[picking,setPicking]=useState(false),[form]=Form.useForm(),[error,setError]=useState('');const lastField=useRef(null);
 // undefined until the user picks a tile or "not listed"; the product decides the bank, so only "not listed" asks for one.
 const [choice,setChoice]=useState(),[otherBank,setOtherBank]=useState();
 const products=useMemo(()=>cardProducts.filter(p=>[...ADDABLE_BANKS,...MANUAL_BANK_NAMES].includes(p.bank)&&p.region===bankProfile(p.bank)?.region),[]);
 const product=choice&&choice!==OTHER_PRODUCT?products.find(p=>p.id===choice):null;
 // A scoped build (the beta) can still hold a card of another bank, but says it won't be read.
 const typedBank=Form.useWatch('bank',form),chosenBank=product?product.bank:typedBank;
 const start=()=>{lastField.current=null;setError('');setChoice(undefined);setOtherBank(undefined);setOpen(true);setPicking(true);};
 const close=()=>{setOpen(false);setPicking(false);};
 useBackLayer(open&&choice!==undefined,close);
 // The first-launch guide's "Add a card" button opens the form through a headless instance.
 useEffect(()=>{if(startSignal)start();},[startSignal]);
 // Runs when the dialog's open animation (or the catalogue's close animation) ends. By then antd has also moved focus (the
 // catalogue returns it to its trigger, the dialog to its close button), and on a slow phone the user may already be typing
 // the fee date. So go back to the field they last used and fall back to the tail only when they have not used one.
 const focusTail=()=>{const f=lastField.current;(f?.isConnected?f:document.querySelector('.add-card-modal .add-card-tail'))?.focus();};
 // Closing the panel before anything was chosen ends adding; after a choice it goes back to the form.
 const closePicker=()=>{setPicking(false);if(choice===undefined)setOpen(false);};
 const submit=async()=>{try{const value=await form.validateFields();const bank=product?product.bank:value.bank,productId=product?product.id:null;if(onAdd({...value,name:manualCardName({name:value.name,productId,bankLabel:productId?'':bankName(bank)},t),bank,productId})===false)return;form.resetFields();setError('');close();}catch(e){if(!e.errorFields)setError(t(e.message==='duplicate_card'?'这家银行的同一尾号卡片已经在钱包里。':'卡片未保存，请检查信息或浏览器存储空间。'));}};
 const viaPlaid=!!plaidGateway&&!plaid.unavailable;
 // `short`: beside a phone page heading the button is always "Add card"; the sign-in sheet it opens says the rest.
 const addLabel=short||(viaPlaid&&plaid.signedIn())?t('添加卡片'):t('登录并添加卡片');
 // #686: Overview keeps only the primary button (`primaryOnly`); typing a card in stays on the wallet page's menu.
 return <>{headless?null:viaPlaid&&primaryOnly?<Button type="primary" className="add-card-plaid-primary" loading={plaid.busy} onClick={plaid.press}>{addLabel}</Button>:viaPlaid?<Space.Compact className="add-card-plaid"><Button type="primary" loading={plaid.busy} onClick={plaid.press}>{addLabel}</Button>
  <Dropdown trigger={['click']} placement="bottomRight" menu={{items:[{key:'plaid',label:t('通过 Plaid 连接美国信用卡（自动读取余额和还款日）')},{key:'manual',label:t('手动添加（选卡种、填尾号）')},onImport&&{key:'import',label:t('导入备份')}].filter(Boolean),onClick:({key})=>key==='manual'?start():key==='import'?onImport():plaid.press()}}>
   <Button type="primary" className="add-card-more" aria-label={t('更多添加方式')} icon={<DownOutlined/>}/></Dropdown></Space.Compact>
 :<Button onClick={start}>{t('添加卡片')}</Button>}
 <ProductPickerPanel open={open&&picking} onClose={closePicker} afterClose={focusTail} products={products} title={t('添加卡片：选择卡种')} selectedId={product?.id}
  onChoose={id=>{setChoice(id);setPicking(false);}} onOther={bank=>{setChoice(OTHER_PRODUCT);setOtherBank(bank||undefined);if(bank&&form.getFieldInstance?.('bank'))form.setFieldsValue({bank});setPicking(false);}}/>
 <Modal className="add-card-modal" title={t('添加自己的卡片')} open={open&&choice!==undefined} afterOpenChange={o=>o&&focusTail()} onCancel={close} onOk={submit} okText={t('保存卡片')} cancelText={t('取消')} destroyOnHidden>
  <Alert type="info" showIcon title={t('只填写卡种和尾号，不要填写完整卡号、密码或验证码。')} style={{marginBottom:20}}/>
  <Form form={form} layout="vertical" className="add-card-form" preserve={false} onFocus={e=>{if(e.target.matches?.('input,textarea'))lastField.current=e.target;}}>
   {product?<ChosenProduct product={product} extra={<Button className="add-card-change" onClick={()=>setPicking(true)}>{t('更换')}</Button>}/>:<>
    <Flex className="add-card-unlisted" align="center" justify="space-between" gap={8} wrap style={{marginBottom:16}}><Text type="secondary">{t('不在列表里（自己填写卡名）')}</Text><Button size="small" className="add-card-change" onClick={()=>setPicking(true)}>{t('从列表选择')}</Button></Flex>
    <Form.Item name="bank" label={t('银行与地区')} initialValue={otherBank} rules={[{required:true}]}><Select className="add-card-bank" aria-label={t('银行与地区')} showSearch optionFilterProp="search" options={[...bankOrder(ADDABLE_BANKS),...MANUAL_BANK_NAMES].map(b=>({value:b,search:`${b} ${t(bankProfile(b).issuer)}`,label:<BankIdentity bank={b}/>}))}/></Form.Item>
   </>}
   {SCOPED&&chosenBank&&!connectable(chosenBank)&&<Alert className="add-card-not-read" type="warning" showIcon style={{marginBottom:16}} title={t('这个测试版只从 {0} 的官网读取余额和账单。',[liveBanks()])} description={t('这张卡可以记在钱包里，用来看福利和问用卡助手；它的余额、账单和还款日不会自动更新。')}/>}
   {chosenBank&&!(SCOPED&&!connectable(chosenBank))&&fieldReason({bank:chosenBank,region:product?.region,name:product?.name||''},'due',{products}).reason==='not_automatic'&&<Alert className="add-card-manual" type="info" showIcon style={{marginBottom:16}} title={t('这张卡不支持自动读取：余额、账单和还款日要你自己填写。')} description={t('保存后，在卡片详情里点“手动填写账单”。')}/>}
   <Form.Item name="name" label={product?t('显示名称（可不填，默认用卡种名称）'):t('卡片名称（可不填，默认用银行名称）')} rules={[{max:100}]}><Input className="add-card-name" maxLength={100} placeholder={product?productDisplayName(product.id,language)||product.name:undefined}/></Form.Item>
   <Form.Item name="tail" label={t('卡片尾号（4 或 5 位）')} rules={[{required:true,pattern:/^\d{4,5}$/,message:t('请填写 4 或 5 位数字，不要填写完整卡号。')}]}><Input className="add-card-tail" inputMode="numeric" maxLength={5} autoComplete="off"/></Form.Item>
   <Form.Item name="feeDate" label={t('年费日（持卡周年日，可不填）')} rules={[feeDateRule]} extra={t('银行页面不显示年费日。按你的账单或年费扣款记录填写；不知道可以留空，之后在卡片详情里设置。')}><FeeDateInput/></Form.Item>
  </Form>{error&&<Alert type="error" title={error}/>}</Modal></>;
}
// The banks a scoped build reads, as one phrase ("Chase、American Express 美国").
export const liveBanks=()=>CONNECTABLE_BANKS.map(bankName).join(t('、'));
// With `onConnect` the wallet can read bank pages and leads to the bank list. Without it (the web wallet, manual entry only)
// the first step is adding a card by hand through `onAdd`. Quiet UI (#740): one line and one action; the explanation sits
// behind the ⓘ, and "import a backup" stays in the add-card ⋯ menu (`onImport`) and the header or More menu.
const accountStore=()=>{try{return typeof localStorage==='undefined'?null:localStorage}catch{return null}};
const signedIn=()=>{const s=accountStore();return !!(s&&readAccount(s));};
/** #816: the whole condition for "already use Cardybara on another device? Sign in", kept apart so a test can drive it. */
export const showSignInElsewhere=({kind,gateway,account,cards})=>kind==='web'&&!!gateway&&!account&&!cards;
/**
 * #816: a returning user on a new device (an iPhone Home Screen app starts empty and signed out) signs in instead of
 * adding cards again; the existing sync then pulls the wallet. Opens the header's sign-in sheet (AccountEntry), the same
 * flow as Settings. Web build only, signed out, empty wallet, with a gateway; never in the extension or the dev server.
 */
export function SignInElsewhere({cards=0,kind=runtimeKind(),gateway=gatewayConfigured,onOpen,className=''}){
 useI18n();const [account,setAccount]=useState(signedIn);
 useEffect(()=>{const a=()=>setAccount(signedIn());window.addEventListener(ACCOUNT_CHANGE_EVENT,a);return()=>window.removeEventListener(ACCOUNT_CHANGE_EVENT,a);},[]);
 if(!showSignInElsewhere({kind,gateway,account,cards}))return null;
 const open=()=>{onOpen?.();window.dispatchEvent(new Event(OPEN_ACCOUNT_EVENT));};
 // One quiet text link, not an Ant button plus a secondary line: the empty screens allow two buttons and no paragraph (#740).
 return <div className={('sign-in-elsewhere '+className).trim()}><button type="button" className="sign-in-elsewhere-action" onClick={open}>
  <span className="sign-in-elsewhere-question">{t('已经在别的设备用 Cardybara？')}</span> <span className="sign-in-elsewhere-verb">{t('登录')}</span></button></div>;
}
/** #1292: signed in on the web build, sync on, nothing in the wallet and the last pull found no cards in the account. */
export const showEmptyAccountNote=({kind,gateway,account,syncOn,emptyAccount,cards})=>kind==='web'&&!!gateway&&!!account&&!!syncOn&&!!emptyAccount&&!cards;
/** One quiet line and an ⓘ (#682): this account holds no wallet from another device yet, and what to do on the computer. */
export function EmptyAccountNote({cards=0,kind=runtimeKind(),gateway=gatewayConfigured}){
 useI18n();
 const read=()=>{const s=accountStore();return {account:!!(s&&readAccount(s)),syncOn:!!s&&syncIsOn(s),emptyAccount:!!s&&readEmptyAccount(s)};};
 const [st,setSt]=useState(read);
 useEffect(()=>{const f=()=>setSt(read());const ev=[ACCOUNT_CHANGE_EVENT,SYNC_CHANGE_EVENT,SYNC_STATUS_EVENT];for(const e of ev)window.addEventListener(e,f);return()=>{for(const e of ev)window.removeEventListener(e,f);};},[]);
 if(!showEmptyAccountNote({kind,gateway,cards,...st}))return null;
 return <div className="empty-account-note"><span className="empty-account-line">{t('这个账号还没有来自其他设备的钱包')}<InfoTip title={t('在电脑上打开钱包，用同一个账号登录（账号面板里能看到当前是哪一个），并保持同步开启，钱包就会自动出现在这里。也可以直接在这里添加卡片。')}/></span></div>;
}
export function EmptyWalletWelcome({onConnect,onAdd,onImport,plaidGateway=null,cards=0}){
 useI18n();
 const line=(about)=><span className="empty-wallet-line">{t('欢迎，这是你的新钱包')}<InfoTip title={about}/></span>;
 if(!onConnect)return <Alert className="empty-wallet-manual" style={{marginBottom:20}} type="info" showIcon title={line(t('从卡种目录里选一张卡，再填写尾号，就能把它记进钱包。数据默认只保存在这个浏览器里，只有登录账号并开启同步时才会存一份到服务器。'))} description={onAdd&&<><AddWalletCard onAdd={onAdd} onImport={onImport} plaidGateway={plaidGateway}/><SignInElsewhere cards={cards}/><EmptyAccountNote cards={cards}/></>}/>;
 return <Alert className="empty-wallet-connect" style={{marginBottom:20}} type="info" showIcon title={line(<>{t('选择一家银行并登录，读取页面上可确认的卡片；没有识别到时，可以手动添加卡种与尾号。不需要旧备份。')}{SCOPED&&<div className="beta-scope-note">{t('这个测试版可以连接 {0}。',[liveBanks()])}</div>}</>)} description={<Button type="primary" onClick={onConnect}>{t('连接第一家银行')}</Button>}/>;
}
