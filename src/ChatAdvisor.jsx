import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import React,{useEffect,useMemo,useRef,useState} from 'react';
import {Alert,Button,Drawer,Grid,Tooltip,Typography,App} from 'antd';
import Bubble from '@ant-design/x/es/bubble';
import Sender from '@ant-design/x/es/sender';
import Welcome from '@ant-design/x/es/welcome';
import Prompts from '@ant-design/x/es/prompts';
import {ArrowUpOutlined,ArrowDownOutlined,FormOutlined,CopyOutlined,CheckOutlined,InfoCircleOutlined,PlusOutlined,ShoppingOutlined,ClockCircleOutlined,SwapOutlined,CarOutlined,CoffeeOutlined,CrownOutlined,GlobalOutlined,GiftOutlined,AudioOutlined,AudioFilled,LoadingOutlined,HistoryOutlined,MenuOutlined} from '@ant-design/icons';
import {useDictation} from './useDictation.js';
import {useI18n,t} from './i18n';
import {runAgentTurn} from './agentSession';
import {loadPointValues} from './PointValueSettings.jsx';
import {requestAdvisor} from './advisorTransport';
import {isModelReady,hostedReady,setModelEnabled} from '../extension-next/model-client.js';
import platform from './platform';
import {turnJudge} from './judgeClient.js';
import {runCloudTurn} from './cloudChat.js';
import {chatStore,quietly,newConversationId} from './chatStore.js';
import {readResume,writeResume,clearResume,withinWindow} from './chatResume.js';
import {useBackLayer,confirmWithBack} from './backLayer.js';
import {usePhone} from './usePhone.js';
import {promptSuggestions} from './promptSuggestions.js';
import ChatHistory from './ChatHistory.jsx';
import {chatSync,clearChats,useChatSync} from './useChatSync.js';
import {ACCOUNT_CHANGE_EVENT} from './accountClient.js';
import {ACCOUNT_SESSION_KEY,hashAccount,sessionEmail} from './walletSync.js';
import SignOff from './SignOff.jsx';
import {CardMentions,MentionSpan} from './CardMention.jsx';
import {cardMentionIndex,rehypeCardMentions} from './cardMentions.js';
import {resultOf,addResult,resultsFor,early,nextStep,stepResult,NO_STEPS} from './chatResults.js';
import {namedForTools} from './walletSummary.js';
import ChoiceCard,{choiceText} from './ChoiceCard.jsx';
import CreditResult,{creditText} from './CreditResult.jsx';
import ChatSteps from './ChatSteps.jsx';
import {nextQuestions} from './nextQuestions.js';
const {Text}=Typography;
// The conversation on screen. It is also written to this device's chat store after each completed turn (#1224), so a reload or a new session restores it.
let session={history:[],turns:[]};
// Whether this page load has already decided which chat opens (#1582), and the question whose send has not completed.
let decided=false,unsent='';
// Whether the wide-screen history panel is open, for as long as the page is.
let panelOpen=true;
const PROMPT_ICONS={credit:<ClockCircleOutlined/>,buy:<ShoppingOutlined/>,transfer:<SwapOutlined/>,lounge:<CoffeeOutlined/>,rental:<CarOutlined/>,hotel:<CrownOutlined/>,fee:<GlobalOutlined/>,perks:<GiftOutlined/>,add:<PlusOutlined/>};
const resetSession=()=>{session={history:[],turns:[]};unsent=''};
const remember=(failed='')=>{unsent=failed;writeResume({id:session.id||null,failed})};
// The open chat is not carried over to another account that signs in on this device (#1227): `session.owner` says whose it is,
// as chatStore.js knows accounts. One made signed out belongs to the account that signs in next.
let seen={email:'',hash:null};
const signedInAs=()=>typeof localStorage==='undefined'?'':sessionEmail(localStorage)||'';
const settled=()=>{const now=signedInAs();return !now||!session.turns.length||now===seen.email&&session.owner===seen.hash;};
/** True when the open chat was somebody else's and is closed now. */
const closeForOther=async()=>{
 const email=signedInAs();if(!email)return false;
 const hash=await hashAccount(email);if(signedInAs()!==email)return closeForOther();
 seen={email,hash};const other=!!session.owner&&session.owner!==hash;
 if(other)resetSession();session.owner=hash;return other;
};
const sessionOf=r=>({id:r.id,owner:r.owner,createdAt:r.createdAt,held:r.held,memory:r.memory,history:r.history,turns:r.turns});
const lastExchange=messages=>messages.slice(messages.findLastIndex(m=>m.role==='user'));
const strings={
 'zh-CN':{title:'问问卡疲扒拉',sub:'聊聊这笔消费，或一起看看你的卡能做什么。',new:'新对话',input:'问问卡疲扒拉…',send:'发送',stop:'停止',intro:'你好，今天想怎么用你的卡？',notice:'由 DeepSeek 提供支持。对话及必要的卡名、公开权益、手动福利状态和手动输入的积分余额会发送给模型；不发送卡号或银行余额。对话保存在本机（最多 50 段、90 天）；登录账号并开启同步时，另存一份到服务器，在你的设备间同步。可随时在历史里删除。',connecting:'正在连接…',thinking:'正在整理回答…',choose_card:'正在比较你的卡…',find_benefits:'正在查找相关福利…',get_card_rules:'正在核对年费与转点规则…',query_credits:'正在核对 Credit…',list_cards:'正在查看持有卡片…',plan_flight:'正在规划机票…',plan_stay:'正在规划住宿…',plan_trip:'正在规划整趟行程的积分…',bilt_housing_points:'正在计算房租积分…',closed_cards:'正在查看已销的卡…',find_protections:'正在查看旅行与购物保障…',convert_points:'正在核算转点…',points_accounts:'正在查看积分余额…',error:'这次没有完成，AI 服务可能暂时不可用。可以重试；你的钱包没有被修改。',retry:'重试',cancelled:'已停止，可以重新发送。',tools:'已查阅钱包资料',limit:'这段对话较长，请开启新对话继续。',disclaimer:'请核对商户分类、登记条件和官方条款；积分估值因人而异。'},
 'zh-TW':{title:'問問卡疲扒拉',sub:'聊聊這筆消費，或一起看看你的卡能做什麼。',new:'新對話',input:'問問卡疲扒拉…',send:'傳送',stop:'停止',intro:'你好，今天想怎麼用你的卡？',notice:'由 DeepSeek 提供支援。對話及必要的卡名、公開權益、手動福利狀態和手動輸入的積分餘額會傳送給模型；不傳送卡號或銀行餘額。對話儲存在本機（最多 50 段、90 天）；登入帳號並開啟同步時，另存一份到伺服器，在你的裝置間同步。可隨時在歷史裡刪除。',connecting:'正在連接…',thinking:'正在整理回答…',choose_card:'正在比較你的卡…',find_benefits:'正在尋找相關福利…',get_card_rules:'正在核對年費與轉點規則…',query_credits:'正在核對 Credit…',list_cards:'正在查看持有卡片…',plan_flight:'正在規劃機票…',plan_stay:'正在規劃住宿…',plan_trip:'正在規劃整趟行程的積分…',bilt_housing_points:'正在計算房租積分…',closed_cards:'正在查看已銷的卡…',find_protections:'正在查看旅行與購物保障…',convert_points:'正在核算轉點…',points_accounts:'正在查看積分餘額…',error:'這次未能完成，AI 服務可能暫時無法使用。可以重試；錢包沒有被修改。',retry:'重試',cancelled:'已停止，可以重新傳送。',tools:'已查閱錢包資料',limit:'這段對話較長，請開啟新對話繼續。',disclaimer:'請核對商戶分類、登記條件和官方條款；積分估值因人而異。'},
 'en-US':{title:'Ask Cardybara',sub:'Talk through a purchase, or explore what your cards can do.',new:'New chat',input:'Ask Cardybara…',send:'Send',stop:'Stop',intro:'Hi! How can your cards help today?',notice:'Powered by DeepSeek. Chat and necessary card names, public benefits, manual benefit marks and point balances you entered are sent to the model; card numbers and bank balances are excluded. Chat is saved on this device (up to 50 conversations, 90 days); signed in with sync on, a copy is also kept on the server and syncs across your devices. Delete it any time from History.',connecting:'Connecting…',thinking:'Preparing your answer…',choose_card:'Comparing your cards…',find_benefits:'Looking up benefits…',get_card_rules:'Checking fees and transfer rules…',query_credits:'Checking your credits…',list_cards:'Checking held cards…',plan_flight:'Planning the flight…',plan_stay:'Planning the stay…',plan_trip:'Planning the trip\'s points…',bilt_housing_points:'Working out your housing points…',closed_cards:'Looking at your closed cards…',find_protections:'Checking trip and purchase cover…',convert_points:'Working out transfers…',points_accounts:'Checking points balances…',error:'This turn could not finish. The AI service may be unavailable. Retry when ready; your wallet has not been changed.',retry:'Retry',cancelled:'Stopped. You can send again.',tools:'Wallet information consulted',limit:'This conversation is long. Start a new chat to continue.',disclaimer:'Check merchant category, enrollment requirements and official terms. Point values vary.'}
};
// Raw HTML and remote images are disabled; assistant text is never executed.
// The extension and the plain web wallet use the hosted assistant (no invite code, #389); only the dev server has its own parser service.
const hostedChannel=()=>platform.kind!=='dev';
const USER_BUBBLE={content:{padding:'12px 18px',background:'var(--cb-fill-bubble)',borderRadius:22,maxWidth:'100%'},body:{maxWidth:'85%',width:'auto'}},ANSWER_BUBBLE={content:{padding:0,background:'transparent'},body:{maxWidth:'100%',width:'100%'}};
const MARKDOWN={img:()=>null,span:MentionSpan,a:({href,children})=>href?<a href={href} target="_blank" rel="noopener noreferrer">{children}</a>:<span>{children}</span>};
// `index` finds the user's own cards in an answer (#1638); it is absent for the user's own words. `growing`: still streaming.
function ChatText({text,index,growing}){return <div className="chat-markdown"><Markdown remarkPlugins={[remarkGfm]} rehypePlugins={index?[[rehypeCardMentions,{index,growing}]]:[]} skipHtml urlTransform={url=>url.startsWith('https://')?url:''} components={MARKDOWN}>{text}</Markdown></div>;}
export default function ChatAdvisor({cards,events,day,balances,onOpenCard}){
 const {language}=useI18n(),s=strings[language]||strings['zh-CN'],{message,modal}=App.useApp(),phone=usePhone(),wide=!!Grid.useBreakpoint().xl;
 const ui=language==='en-US'?{copy:'Copy answer',copied:'Copied',copyFailed:'Copy unavailable',down:'Jump to latest',details:'Privacy and model',placeholder:'Message Cardybara',check:'Cardybara can make mistakes. Check important details.'}:language==='zh-TW'?{copy:'複製回答',copied:'已複製',copyFailed:'暫時無法複製',down:'回到最新訊息',details:'模型與隱私',placeholder:'傳訊息給卡疲扒拉',check:'卡疲扒拉也可能出錯，重要資訊請核實。'}:{copy:'复制回答',copied:'已复制',copyFailed:'暂时无法复制',down:'回到最新消息',details:'模型与隐私',placeholder:'发消息给卡疲扒拉',check:'卡疲扒拉也可能出错，重要信息请核实。'};
 const [aiReady,setAiReady]=useState(null),[hosted,setHosted]=useState(false),[draft,setDraft]=useState('');
 // The assistant runs on the Cardybara gateway, with no invite code (stl00/Cardybara#210); only the dev server runs it here (#1130 retired the own key).
 const [probed,setProbed]=useState(0);
 // The web wallet turns the assistant on where it is asked about (#680); if that fails, Settings explains why.
 const turnOn=async()=>{try{await setModelEnabled(true);setAiReady(null);setProbed(n=>n+1)}catch{location.hash='settings'}};
 useEffect(()=>{let alive=true;const probe=async()=>{try{let ready;if(hostedChannel()){ready=await isModelReady();const cloud=ready&&await hostedReady();if(alive)setHosted(!!cloud);
 // Turning the assistant off deletes the chat history on this device (#1224).
 if(!ready&&hostedChannel()){await quietly(clearChats);clearResume();resetSession();if(alive){setTurns([]);setHist([])}}}else{const r=await fetch('/api/parser/status',{signal:AbortSignal.timeout(2500)});ready=r.ok&&(await r.json()).configured===true;}if(alive)setAiReady(!!ready);}catch{if(alive)setAiReady(false)}};void probe();return()=>{alive=false}},[probed]);
 const [turns,setTurns]=useState(()=>settled()?session.turns:[]),[question,setQuestion]=useState(''),[busy,setBusy]=useState(false),[steps,setSteps]=useState(NO_STEPS),[results,setResults]=useState([]),[partial,setPartial]=useState(null),[error,setError]=useState(''),[failed,setFailed]=useState('');const controller=useRef(null),closed=useRef(null),starting=useRef(false),bottom=useRef(null),mounted=useRef(true),thread=useRef(null),follow=useRef(true),sender=useRef(null);const [away,setAway]=useState(false),[copied,setCopied]=useState(-1),[histOpen,setHistOpen]=useState(false),[hist,setHist]=useState([]),[panel,setPanel]=useState(panelOpen),touched=useRef(false);
 const panelShown=wide&&panel&&hist.length>0,showPanel=on=>{panelOpen=on;setPanel(on)};
 useBackLayer(histOpen&&!panelShown,()=>setHistOpen(false));
 // The panel takes over from an open drawer when the window grows, so the drawer must not come back later by itself.
 useEffect(()=>{if(panelShown)setHistOpen(false)},[panelShown]);
 const focusAfterClose=useRef(false);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;controller.current?.abort()}},[]);
 // Coming back within 30 minutes shows what was on screen (an empty new chat, or a question that failed, included); later, or after a reload past that, it is a new chat and older ones stay in History (#1582).
 useEffect(()=>{void(async()=>{
  if(!settled()){await closeForOther();if(mounted.current&&!touched.current)setTurns(session.turns)}
  const r=readResume(),keep=decided;decided=true;
  const unsentBack=q=>{if(q){unsent=q;setQuestion(q);setFailed(q);setError(s.error)}};
  if(!withinWindow(r)){clearResume();if(session.turns.length||unsent){resetSession();setTurns([])}return}
  if(keep){unsentBack(unsent);return}
  if(!r.id){unsentBack(r.failed);return}
  const c=await quietly(()=>chatStore().load(r.id));
  if(!c||!mounted.current||touched.current)return;
  show(c);unsentBack(r.failed);
 })()},[]);
 const loadHistory=()=>quietly(()=>chatStore().list(),[]).then(r=>{if(mounted.current)setHist(r)});
 useEffect(()=>{void loadHistory()},[]);
 // Another device's turns were merged in, or its deletions (#1227): the list follows, and the open chat unless a question is running.
 const asking=useRef(false);asking.current=busy;
 const syncStatus=useChatSync(aiReady===true,async({changed=[],removed=[],moved={}})=>{
  void loadHistory();
  // Deleted elsewhere, with an answer here it never saw: that part goes on as a chat of its own.
  const rest=session.id&&moved[session.id];
  if(rest){if(asking.current)session={...sessionOf(rest),detached:true};else show(rest);return;}
  // Deleted elsewhere while a question is running: its answer starts a chat of its own.
  if(asking.current){if(session.id&&removed.includes(session.id))session={history:[],turns:[],owner:session.owner,detached:true};return;}
  if(session.id&&removed.includes(session.id)){resetSession();resetView();return;}
  if(session.id?!changed.includes(session.id):touched.current||!changed.length)return;
  const open=session.id,r=await quietly(()=>open?chatStore().load(open):chatStore().latest());
  if(r&&mounted.current&&!asking.current&&session.id===open)show(r);
 });
 useEffect(()=>{
  const changed=e=>{if(e.type==='storage'&&e.key!==null&&e.key!==ACCOUNT_SESSION_KEY)return;void closeForOther().then(other=>{if(other&&mounted.current){closed.current=controller.current;controller.current?.abort();resetView()}void loadHistory()})};
  window.addEventListener(ACCOUNT_CHANGE_EVENT,changed);window.addEventListener('storage',changed);
  return()=>{window.removeEventListener(ACCOUNT_CHANGE_EVENT,changed);window.removeEventListener('storage',changed)};
 },[]);
 const show=r=>{session=sessionOf(r);setTurns(session.turns)};
 const showHistory=()=>{if(wide&&hist.length)showPanel(true);else setHistOpen(true);void loadHistory()};
 // Not focused on a phone: iOS gives a field focused by code no keyboard, and the tab bar hides while the composer has focus.
 const newChat=()=>{touched.current=true;resetSession();remember();resetView();if(histOpen){focusAfterClose.current=!phone;setHistOpen(false)}else if(!phone)sender.current?.focus()};
 const resetView=()=>{voice.cancel();setTurns([]);setPartial(null);setError('');setQuestion('');setFailed('');setDraft('');follow.current=true;setAway(false)};
 const openChat=async id=>{if(busy)return;const r=await quietly(()=>chatStore().load(id));if(!r||!mounted.current)return;touched.current=true;show(r);remember();setPartial(null);setError('');setFailed('');setHistOpen(false)};
 const removeChat=async id=>{if(busy&&id===session.id)return;await quietly(()=>(chatSync()||chatStore()).remove(id));if(id===session.id){touched.current=true;resetSession();remember();resetView()}setHist(h=>h.filter(x=>x.id!==id))};
 const removeAll=async()=>{if(busy)return;await quietly(()=>chatSync()?chatSync().remove():chatStore().clear());clearResume();touched.current=true;resetSession();resetView();setHist([])};
 const askRemove=(title,content,run)=>confirmWithBack(modal,{title,content,centered:true,okText:t('删除'),cancelText:t('取消'),okButtonProps:{danger:true,className:'chat-delete-ok'},onOk:run});
 const toLatest=()=>{follow.current=true;setAway(false);thread.current?.scrollTo({top:thread.current.scrollHeight,behavior:'smooth'})};
 useEffect(()=>{if(follow.current)thread.current?.scrollTo({top:thread.current.scrollHeight,behavior:'smooth'})},[turns,busy,steps,results,partial,draft]);
 const copy=async(text,index)=>{try{await navigator.clipboard.writeText(text);setCopied(index);setTimeout(()=>{if(mounted.current)setCopied(-1)},1800)}catch{message.warning(ui.copyFailed)}};
 const voice=useDictation({language,value:question,setValue:setQuestion,focus:()=>sender.current?.focus({cursor:'end'})});
 const voiceLabel=voice.state==='recording'?t('停止录音'):voice.state==='downloading'?t('正在下载语音模型，点击取消'):t('语音输入');
 const mic=voice.supported&&<Tooltip title={voiceLabel}><Button className="chat-mic" shape="circle" type={voice.state==='recording'?'primary':'text'} danger={voice.state==='recording'} aria-label={voiceLabel} aria-pressed={voice.state==='recording'} icon={voice.state==='recording'?<AudioFilled/>:voice.state==='downloading'?<LoadingOutlined/>:<AudioOutlined/>} disabled={busy||aiReady!==true} onClick={voice.toggle}/></Tooltip>;
 const ask=async(value=question)=>{
  if(busy||!value.trim()||aiReady!==true)return;
  if(starting.current)return;starting.current=true;try{await closeForOther()}finally{starting.current=false}
  if(!mounted.current)return;
  voice.cancel();
  const q=value.trim();touched.current=true;follow.current=true;setAway(false);setBusy(true);setQuestion('');setError('');setFailed('');setDraft('');setSteps(NO_STEPS);setResults([]);setPartial(null);remember(q);const ctl=controller.current=new AbortController();
  setTurns([...session.turns,{role:'user',content:q}]);
  // Earlier answers may name a card the user has hidden or unhidden since (#198): the model then starts from this question.
  const held=cards.map(c=>c.id).sort().join('|'),fresh=session.held!==undefined&&session.held!==held;
  const turn={history:fresh?[]:session.history,memory:fresh?{}:session.memory||{},question:q,context:{cards,events,day,language,balances,pointValues:loadPointValues(),...(location.protocol==='chrome-extension:'?{judge:turnJudge(q)}:{})},signal:controller.current.signal,onProgress:p=>{if(mounted.current)setSteps(now=>nextStep(now,p))}};
  // What the wallet tools worked out on this device in this turn; kept when the text fails (#1644).
  let found=[];const onResult=(name,raw)=>{const result=resultOf(name,raw);if(!result||!mounted.current)return;found=addResult(found,result);setResults(early(found));setSteps(now=>stepResult(now,result))};
  // The hosted agent streams its draft; a new model call (after a tool, or a checked rewrite) starts it again, and only the final checked answer is kept.
  const cloud=hostedChannel()&&await hostedReady();
  try{const result=cloud?await runCloudTurn({...turn,onResult,onDelta:text=>{if(mounted.current)setDraft(d=>text===null?'':(d+text).slice(0,20000))}}):await runAgentTurn({...turn,request:async(payload,signal)=>{const bounded=AbortSignal.any([signal,AbortSignal.timeout(50000)]);return requestAdvisor('',payload,bounded);}});
   if(!mounted.current||closed.current===ctl)return;const beside=resultsFor(found,result.answer,cards,mentionIndex);const own=session.detached;session={held,memory:result.memory,history:result.messages,turns:[...session.turns,{role:'user',content:q},{role:'assistant',content:result.answer,tools:result.tools,...(beside.length?{results:beside}:{})}],id:session.id||newConversationId(),createdAt:session.createdAt||Date.now(),owner:session.owner,...(own?{memory:{},history:[...session.history,...lastExchange(result.messages)]}:{})};setTurns(session.turns);
   // Saved once, after the turn completed (never per streamed delta); no extra model call, and the model still gets only `history` and the state.
   const saved=session;await quietly(async()=>{try{await chatStore().save(saved)}catch(e){
    // Another account's chat after all: the new turn is kept as a chat of its own, never dropped.
    if(e.message!=='other_account')throw e;
    session={held,memory:{},history:lastExchange(saved.history),turns:saved.turns.slice(-2),id:newConversationId(),createdAt:Date.now(),owner:saved.owner};if(mounted.current)setTurns(session.turns);await chatStore().save(session);
   }});void chatSync()?.sync();remember();await loadHistory();
  }catch(e){if(mounted.current&&closed.current!==ctl){setTurns(session.turns);setError(e.name==='AbortError'?s.cancelled:e.message==='model_auth_failed'?t('AI 服务拒绝了请求，请在设置里检查 AI 服务。'):e.message==='hosted_over_cap'?t('已达到托管服务的用量上限，请稍后再试。'):e.message==='hosted_client_cap'?t('今天从这个网络使用托管服务的次数已到上限，请明天再试。'):e.message==='assistant_failed'?t('这次没有答完，是助手出了错。可以重试；你的钱包没有被修改。'):e.message==='tool_limit'?s.limit:e.message==='model_rate_limited'?t('AI 服务暂时繁忙，请稍后再问。'):e.message==='model_not_ready'?t('聊天助手已在设置里关闭，钱包其他功能不受影响。'):e.message==='answer_not_grounded'?(language==='en-US'?'I could not verify this answer against wallet data. Try a more specific question.':language==='zh-TW'?'這次回答未通過資料核對，請換個更具體的問法。':'这次回答未通过资料核对，请换个更具体的问法。'):s.error);setFailed(q);if(early(found).length)setPartial({question:q,results:early(found)});else setQuestion(q)}}finally{if(mounted.current){setBusy(false);setResults([]);setDraft('')}}
 };
 const mentions=useMemo(()=>({cards,onOpen:onOpenCard}),[cards,onOpenCard]),mentionIndex=useMemo(()=>cardMentionIndex(cards),[cards]);
 const named=useMemo(()=>namedForTools(cards),[cards]),openNamed=card=>onOpenCard(cards.find(c=>c.id===card.id)||card);
 const drawn=list=>list?.map((r,i)=>r.type==='credits'?<CreditResult key={i} result={r} cards={cards} onDetail={onOpenCard}/>:<ChoiceCard key={i} result={r} cards={named} titled={early(list).length>1||!!(r.purchase.portal||r.purchase.channel||r.purchase.country)} onDetail={openNamed} onSettings={()=>{location.hash='settings'}}/>);
 const copyText=m=>[m.content,...(m.results||[]).map(r=>r.type==='credits'?creditText(r):choiceText(r,named))].join('\n\n');
 const retry=failed&&<Button size="small" disabled={busy} onClick={()=>ask(failed)}>{s.retry}</Button>;
 const latest=turns.at(-1),next=useMemo(()=>busy||partial||error?[]:nextQuestions(latest?.results,{cards,events,day,language,asked:turns.filter(m=>m.role==='user').map(m=>m.content)}),[busy,partial,error,turns,latest,cards,events,day,language]);
 const empty=!turns.length&&!busy&&!partial;
 const suggested=useMemo(()=>empty?promptSuggestions({cards,events,day,language}):[],[empty,cards,events,day,language]);
 const prompts=!!suggested.length&&<div className="chat-try">{suggested[0].kind!=='add'&&<Text type="secondary" className="chat-try-title">{t('你可以试试')}</Text>}<Prompts className="chat-prompts" vertical role="group" aria-label={t('示例问题')} items={suggested.map(p=>({key:p.kind,label:p.text,icon:PROMPT_ICONS[p.kind],disabled:p.kind!=='add'&&aiReady!==true}))} onItemClick={({data})=>{if(data.key==='add')location.hash='wallet';else ask(data.label)}}/></div>;
 const history=<ChatHistory items={hist} activeId={session.id} busy={busy} onNew={newChat} onPick={openChat} onClose={()=>panelShown?showPanel(false):setHistOpen(false)}
  onRemove={h=>askRemove(t('删除这段对话？'),syncStatus.on?<>{h.title}<br/>{t('会从你所有登录的设备上删除，无法恢复。')}</>:h.title,()=>removeChat(h.id))} onRemoveAll={()=>askRemove(t('删除全部历史对话？'),syncStatus.on?t('会从你所有登录的设备上删除，无法恢复。'):t('只删除这台设备上保存的对话，无法恢复。'),removeAll)} full={syncStatus.error==='chat_full'}/>;
 return <section className={'wallet-chat chat-x'+(empty?' is-empty':'')}>
 {panelShown&&<aside className="chat-panel">{history}</aside>}
 <div className="chat-main">
 <header className="chat-header">{!panelShown&&<Tooltip title={phone?null:t('历史对话')}><Button type="text" className="chat-history-open" icon={phone?<MenuOutlined/>:<HistoryOutlined/>} aria-label={t('历史对话')} onClick={showHistory}/></Tooltip>}<div className="chat-heading">{phone&&<img src="/cardybara.svg" width="28" height="28" alt=""/>}<Text strong>{phone?t('卡疲扒拉'):s.title}</Text><Tooltip title={<><div>{hosted?t('由 Cardybara 服务回答：服务收到你的问题、持有的卡种和助手请求的钱包查询结果，交给 AI 模型处理；不收到卡号、账单和从银行读到的余额；你手动输入的积分余额只在你问到积分时发送（引用它的回答会随对话前文一起发送）。钱包默认只保存在本机，只有登录账号并开启同步时才会另存一份到服务器。对话保存在本机（最多 50 段、90 天）；登录账号并开启同步时，另存一份到服务器，在你的设备间同步。可随时在历史里删除。'):s.notice}</div><div>{t('语音输入（可选）：浏览器能在本机识别时在本机识别；否则先让你同意一次性提示，之后由浏览器把音频发给它自己的语音服务（例如 Chrome 用 Google、Safari 用 Apple），按该厂商条款处理。卡疲扒拉不录音，也不接收或保存音频。识别出的文字只进输入框，按发送后才发给助手。可在设置里撤回同意。')}</div></>} styles={{root:{maxWidth:'min(460px,calc(100vw - 16px))'}}}><Button type="text" size="small" className="chat-model" aria-label={ui.details}>DeepSeek <InfoCircleOutlined/></Button></Tooltip></div>{!empty&&!panelShown&&<Tooltip title={phone?null:s.new}><Button type="text" className="chat-new" icon={<FormOutlined/>} aria-label={s.new} disabled={busy} onClick={newChat}/></Tooltip>}</header>
 <div className="chat-body">{aiReady===false&&<Alert style={{margin:16}} type="info" showIcon title={t('聊天助手已在设置里关闭，钱包其他功能不受影响。')} action={platform.kind==='web'?<Button type="primary" className="chat-turn-on" onClick={turnOn}>{t('开启')}</Button>:<Button onClick={()=>location.hash='settings'}>{t('打开设置')}</Button>}/>}
 <div className="chat-thread" ref={thread} onScroll={()=>{const el=thread.current;const far=el.scrollHeight-el.scrollTop-el.clientHeight>100;follow.current=!far;setAway(far)}}>
 <CardMentions.Provider value={mentions}><div className="chat-flow" aria-live="polite">
 {empty&&<div className="chat-welcome"><Welcome variant="borderless" icon={<img src="/brand/zen.svg" alt="Cardybara" width="64" height="64"/>} title={s.intro}/></div>}
 {turns.map((m,i)=><Bubble key={i} className={'chat-bubble '+(m.role==='user'?'chat-bubble-user':'chat-bubble-assistant')} placement={m.role==='user'?'end':'start'} variant={m.role==='user'?'filled':'borderless'} shape="round" content={m.content} contentRender={text=><>{drawn(m.results)}<ChatText text={text} index={m.role==='assistant'?mentionIndex:null}/></>} styles={m.role==='user'?USER_BUBBLE:ANSWER_BUBBLE} footer={m.role==='assistant'?<div className="chat-message-actions"><Tooltip title={copied===i?ui.copied:ui.copy}><Button type="text" size="small" aria-label={copied===i?ui.copied:ui.copy} icon={copied===i?<CheckOutlined/>:<CopyOutlined/>} onClick={()=>copy(copyText(m),i)}/></Tooltip>{!!m.tools?.length&&!m.results&&<Tooltip title={[...new Set(m.tools)].map(n=>s[n]).join(' · ')}><span className="chat-tool-note"><CheckOutlined/> {s.tools}</span></Tooltip>}</div>:null}/>)}
 {!!next.length&&<Prompts className="chat-prompts chat-next" vertical role="group" aria-label={t('接着问')} items={next.map(q=>({key:q.key,label:q.text,disabled:aiReady!==true}))} onItemClick={({data})=>ask(data.label)}/>}
 {partial&&<><Bubble className="chat-bubble chat-bubble-user" placement="end" variant="filled" shape="round" content={partial.question} contentRender={text=><ChatText text={text}/>} styles={USER_BUBBLE}/><div className="chat-partial">{drawn(partial.results)}<Alert type="warning" showIcon title={error===s.error?t('说明没有写完。上面的比较是在本机算的，仍可参考。'):error} description={error===s.error?null:t('上面的比较是在本机算的，仍可参考。')} action={retry}/></div></>}
 {busy&&!!results.length&&<div className="chat-partial">{drawn(results)}</div>}
 {busy&&draft&&<Bubble className="chat-bubble chat-bubble-assistant chat-draft" variant="borderless" content={draft} contentRender={text=><ChatText text={text} index={mentionIndex} growing/>} styles={ANSWER_BUBBLE}/>}
 {busy&&<Bubble className="chat-bubble chat-bubble-assistant" variant="borderless" content="" loading loadingRender={()=><div className="chat-progress"><img src="/brand/zen.svg" alt="" width="24" height="24"/><ChatSteps steps={steps} label={now=>s[now.name]||s[now.phase]||s.thinking}/></div>} styles={{content:{padding:0,background:'transparent'}}}/>}
 <div ref={bottom}/>
 </div></CardMentions.Provider><SignOff scroller={thread}/></div>
 <div className="chat-composer-area">{away&&<Tooltip title={ui.down}><Button className="chat-jump" shape="circle" aria-label={ui.down} icon={<ArrowDownOutlined/>} onClick={toLatest}/></Tooltip>}
 <div className="chat-compose">
 {phone&&prompts}
 {error&&!partial&&<Alert type="warning" showIcon title={error} action={retry} style={{marginBottom:12}}/>}
 <Sender disabled={aiReady!==true} ref={sender} value={question} placeholder={ui.placeholder} loading={busy} onChange={value=>{voice.typed();setQuestion(value.slice(0,4000))}} onSubmit={value=>ask(value)} onCancel={()=>controller.current?.abort()} submitType="enter" autoSize={{minRows:1,maxRows:7}} suffix={(_, {components:{SendButton,LoadingButton}})=><div className="chat-sender-actions">{mic}{busy?<LoadingButton className="chat-stop" aria-label={s.stop} title={s.stop} type="primary" shape="circle" icon={<span className="chat-stop-mark"/>}/>:<SendButton aria-label={s.send} title={s.send} shape="circle" icon={<ArrowUpOutlined/>} disabled={aiReady!==true||!question.trim()}/>}</div>}/>
 {empty?!phone&&prompts:<div className="chat-under-composer"><Text type="secondary">{ui.check}</Text></div>}
 </div></div>
 </div>
 </div>
 <Drawer destroyOnHidden rootClassName="chat-history" open={histOpen&&!panelShown} onClose={()=>setHistOpen(false)} focusable={{focusTriggerAfterClose:false}} afterOpenChange={open=>{if(open)return;if(focusAfterClose.current)sender.current?.focus();else document.querySelector('.chat-history-open')?.focus();focusAfterClose.current=false}} placement="left" size="calc(min(84vw, 320px) + env(safe-area-inset-left))" closable={false} title={null} aria-label={t('历史对话')}>{history}</Drawer>
 </section>;
}
