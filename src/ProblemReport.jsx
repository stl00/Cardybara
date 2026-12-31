import React,{useState} from 'react';
import {Button,Modal,Typography} from 'antd';
import {t,useI18n} from './i18n';
import {bankName} from './Identity';
import {bankItems,collectReport,reportFileName} from '../extension-next/problem-report.js';
import {reportOffer,unverifiedHint} from './problemReportOffer.js';
import {askReport} from './problemReportRequest.js';
import {saveFile} from './saveFile.js';
import {useBackLayer} from './backLayer.js';
// After a read that ended partial, failed or with a card missing a field, the wallet offers the same sanitized
// report as the extension popup (#196). The tester reads all of it, then saves the file. Nothing is sent: the report
// reaches this page only because the person pressed the button, and leaves it only as the file they save.
// A finished read of a bank not yet verified on a real account offers it too (#1307), with a short hint.
// Without an answer from the reader, the report holds the run and field states only (collectReport outside the extension).
export default function ProblemReport({bank,job,state,send}){
 useI18n();const [text,setText]=useState(null),[asking,setAsking]=useState(false);
 useBackLayer(text!=null,()=>setText(null));
 const offer=reportOffer(bank,job,state?.records?.[bank],undefined,bankItems(state,bank));
 if(!offer)return null;
 const save=()=>saveFile(reportFileName(bank),new Blob([text+'\n'],{type:'application/json'}));
 const hasPage=text!=null&&JSON.parse(text).structure!=null;
 return <><Button className="problem-report-button" loading={asking} onClick={async()=>{if(asking)return;setAsking(true);try{setText(JSON.stringify((send&&await askReport(send,bank))||await collectReport({...job,bank},state),null,2));}finally{setAsking(false);}}}>{t('生成问题报告')}</Button>
 {unverifiedHint(bank,job)&&<Typography.Text type="secondary" className="problem-report-hint">{t('这家银行还没在真实账户上验证，可以保存页面结构帮助核对。')}</Typography.Text>}
 <Modal open={text!=null} width={720} title={t('问题报告预览 · {0}',[bankName(bank)])} onCancel={()=>setText(null)} okText={t('保存报告')} cancelText={t('取消')} onOk={save}>
  <Typography.Paragraph type="secondary">{t('报告只有页面结构和字段是否读到；金额、卡号、姓名、日期都已换成占位符。请先看一遍，确认后自己保存，再发给开发者。不会自动发送。')}</Typography.Paragraph>
  {!hasPage&&<Typography.Paragraph type="secondary">{t('这次没有记录到页面结构，报告只含任务状态。')}</Typography.Paragraph>}
  <pre className="problem-report-json" style={{maxHeight:'50vh',overflow:'auto',fontSize:12,whiteSpace:'pre-wrap',wordBreak:'break-all'}}>{text}</pre>
 </Modal></>;
}
