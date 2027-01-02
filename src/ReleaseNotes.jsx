import React from 'react';
import {Alert,Card,Space,Tag,Typography} from 'antd';
import {ACTIVE_BANKS,BUILD_SCOPE,CONNECTABLE_BANKS,SCOPED,bankOrder} from '../extension-next/providers.js';
import release from '../release.json' with {type:'json'};
import {BankIdentity,bankName} from './Identity';
import {t,useI18n} from './i18n';
import {productVersion} from './version.js';
const {Paragraph,Text}=Typography;
// "关于这个版本": what this build reads, what the user enters, what the assistant can do and where data goes.
// docs/release-notes/ holds the same notes for each release; keep the two in step.
// Two pages (#817): the extension's, which reads banks, and the web wallet's (`collects` false), which reads no bank page,
// imports only Plaid-linked US cards after sign-in, and has no bank connections page. main.jsx passes `collects`.
const List=({items})=><ul className="release-notes-list">{items.map(item=><li key={item}>{t(item)}</li>)}</ul>;
const ENTERED=['年费日（持卡周年日）：银行页面不显示，用来计算按卡年重置的福利。','隐藏的卡片：隐藏后总览、积分、福利、提醒和用卡助手都当作你没有这张卡。','积分估值：每种积分值多少钱，有默认值，可以改；用来比较用哪张卡。','手动添加的卡片：从带卡面的卡种列表里选；常见的 Chase 和 American Express 美国卡种（包括航空、酒店联名卡）都在列表里。','福利使用记录。'];
const ALSO=['总览里的“这笔消费，用哪张卡？”：选消费类别，直接给出建议用的卡和其他选择，按你的持卡规则和积分估值计算，不含限时优惠。','卡片详情和添加卡片时，从带卡面的列表里选卡种，可以搜索卡名或品牌。','Chase 和大部分 American Express 美国卡种显示发卡机构公开的卡面图片。'];
function WebReleaseNotes(){
 return <Space orientation="vertical" size={20} style={{width:'100%'}} className="release-notes" data-build-scope={BUILD_SCOPE}>
  <Alert type="info" showIcon title={t('版本 {0}',[productVersion])} description={t('这是网页版钱包的测试版，功能可能变化。遇到问题请告诉分享链接给你的人。')}/>
  <Card title={t('网页版能做什么')}>
   <List items={['手动添加卡片，填写余额、账单金额、最低还款和还款日。','登录账号后，可以通过 Plaid 只读连接美国信用卡，读取余额、账单和还款日；其他银行和地区的卡片手动填写。','还款提醒：开启后，钱包关闭时也能通过浏览器推送收到提醒；在 iPhone 或 iPad 上要先把 Cardybara 添加到主屏幕。','登录账号后，钱包在登录同一账号的设备之间同步。','网页版不读取银行网页，也不需要安装插件。']}/>
  </Card>
  <Card title={t('你自己填写什么')}>
   <List items={ENTERED}/>
  </Card>
  <Card title={t('用卡助手')}>
   <List items={['不需要邀请码，打开就能用。不想用可以在设置的“AI 服务”里关闭。','可以回答持卡、福利、积分和年费周期的问题，也可以比较一笔消费用哪张卡更好。回答边生成边显示。','不能付款、不能操作银行、不能替你登记优惠。','它看不到银行余额、账单和还款日；回答里的数字只来自钱包的福利、积分和卡片资料，查不到时会说不知道，不会猜。']}/>
  </Card>
  <Card title={t('这个版本还有什么')}>
   <List items={ALSO}/>
  </Card>
  <Card title={t('隐私')}>
   <List items={['网页版：钱包数据默认只保存在你输入它的那个浏览器里，不上传。只有你登录账号后（登录后同步默认开启，可随时关闭），才会存一份到服务器，并在登录同一账号的其他设备间合并；银行密码、Cookie、验证码和银行页面内容永远不会上传。','同步开启时，上传到服务器的是钱包数据本身：卡片和你对卡片的修改、福利和费用记录、积分估值、提醒设置、付款标记，以及从银行页面读到的金额、还款日（含银行没印年份的日期）、自动还款状态、“无需还款”提示，银行印出账单日时还有账单日，各项附读取时间和（有记录时的）读取方式；各银行最近一次读取的状态（已更新、部分更新、需要登录、需要确认或未完成）及其时间，不含错误文字；从银行页面读到的积分和奖励余额也会上传：每张卡、每个积分计划各一项，包括银行印出的计划名称、余额和单位、读取时间和读取方式；你手动输入的积分余额（卡片、积分计划、数额、输入时间）也会上传；这些数据不附带任何页面文字、页面地址或页面证据；如果你导入过备份，还有备份里的卡片快照。网页版的助手对话（最多 50 段、90 天）也会上传。关闭同步后不再上传，服务器上的副本保留，直到你删除账号。','没有开启同步时，网页版上传的只有你向用卡助手提的问题，附带的内容和上面一样（对话前文、持有的卡种、积分估值、是否填了年费日、助手请求的钱包查询结果），不含卡号、账单和从银行读到的余额；你手动输入的积分余额只在你问到积分时发送（引用它的回答会随对话前文一起发送）。登录后提问还会带上登录凭证，只用来按账号统计用量。','网页版里的卡片和金额由你手动填写；登录账号后，也可以通过 Plaid 只读连接美国信用卡，读取余额、账单和还款日。读取银行页面只能用电脑版 Chrome 插件。','用卡助手在 Cardybara 服务上运行：服务收到你的问题、这次对话的前文、持有的卡种、积分估值、每张卡是否填了年费日，以及助手请求的钱包查询结果，交给 AI 模型处理；不收到卡号、账单和从银行读到的余额；你手动输入的积分余额只在你问到积分时发送（引用它的回答会随对话前文一起发送）。服务答完不保存这些内容，只记录时间、用量和状态；登录并开启同步时，网页版的对话会随账号另存一份；为了防止滥用会统计用量：没登录时按网络地址统计，保留一天；登录后按账号统计，月底后删除。两者都只存加盐后的哈希值。','AI 识别卡种默认关闭；开启后，或你在卡片详情里点“用 AI 推测卡种”时，会把未识别卡片的银行、地区和卡名（不含尾号和金额）经 Cardybara 服务发给 AI。','浏览器可能清除没有添加到主屏幕的网站的数据，请经常在“数据管理”里导出备份。','没有广告。除插件的读取健康报告外没有使用统计：每读完一家银行发送一行不含卡号和金额的读取结果，可在设置里关闭。']}/>
  </Card>
  <Card title={t('已知限制')}>
   <List items={['Plaid 只连接美国信用卡；其他银行和地区的卡片要手动填写和更新。','没填写或没读到的金额保持未知，不按零计算。','Chase 和 American Express 美国里，少数卡种只有名称和卡面，没有福利和返现规则：American Express Green，以及 Chase Slate、Slate Edge、DoorDash、Instacart。其他银行的很多卡种暂时只有名称，没有福利规则。','部分卡种还没有卡面图片，显示占位图。']}/>
  </Card>
  <Card title={t('反馈问题')}>
   <Paragraph>{t('遇到问题时，请告诉分享链接给你的人：在哪个页面、做了哪一步、看到了什么提示。')}</Paragraph>
   <Text type="secondary">{t('不要发送金额、完整卡号、密码、验证码或银行页面截图。')}</Text>
  </Card>
 </Space>;
}
export default function ReleaseNotes({collects=true}={}){
 useI18n();
 if(!collects)return <WebReleaseNotes/>;
 const others=bankOrder(ACTIVE_BANKS).filter(b=>!CONNECTABLE_BANKS.includes(b));
 return <Space orientation="vertical" size={20} style={{width:'100%'}} className="release-notes" data-build-scope={BUILD_SCOPE}>
  <Alert type="info" showIcon title={t('版本 {0}',[productVersion])} description={release.channel==='beta'?t('这是给朋友试用的测试版，不是 Chrome 应用商店版本。功能和银行页面都可能变化，遇到问题请告诉我们。'):t('这是内部测试版，不是 Chrome 应用商店版本。')}/>
  <Card title={t('支持的银行')}>
   <Space wrap>{bankOrder(CONNECTABLE_BANKS).map(b=><Tag key={b}><BankIdentity bank={b} size={20}/></Tag>)}</Space>
   {SCOPED&&others.length>0&&<Paragraph type="secondary" style={{marginTop:12,marginBottom:0}}>{t('这个版本不提供连接：{0}。这些银行的卡片可以手动添加到钱包，但余额和账单不会自动读取。',[others.map(bankName).join(t('、'))])}</Paragraph>}
   <Paragraph type="secondary" style={{marginTop:12,marginBottom:0}}>{t('Bilt 卡只能手动添加：不连接银行，余额、账单和 Bilt Rewards 积分都不读取。')}</Paragraph>
  </Card>
  <Card title={t('从银行读取什么')}>
   <List items={['每张卡的余额、账单金额、最低还款和还款日。','American Express Membership Rewards 和 Chase Ultimate Rewards 积分；同一个积分池只显示一次。','只读取，不付款、不转账、不兑换积分、不登记优惠，也不改银行设置。','登录、密码和手机验证都在银行官网由你自己完成，钱包不读取也不保存它们。']}/>
  </Card>
  <Card title={t('你自己填写什么')}>
   <List items={['年费日（持卡周年日）：银行页面不显示，用来计算按卡年重置的福利。','隐藏的卡片：隐藏后总览、积分、福利、提醒和用卡助手都当作你没有这张卡。','积分估值：每种积分值多少钱，有默认值，可以改；用来比较用哪张卡。','手动添加的卡片：从带卡面的卡种列表里选；常见的 Chase 和 American Express 美国卡种（包括航空、酒店联名卡）都在列表里。','福利使用记录。']}/>
  </Card>
  <Card title={t('用卡助手')}>
   <List items={['不需要邀请码，装好就能用。不想用可以在设置的“AI 服务”里关闭。','可以回答持卡、福利、积分和年费周期的问题，也可以比较一笔消费用哪张卡更好。回答边生成边显示。','不能付款、不能操作银行、不能替你登记优惠。','它看不到银行余额、账单和还款日；回答里的数字只来自钱包的福利、积分和卡片资料，查不到时会说不知道，不会猜。']}/>
  </Card>
  <Card title={t('这个版本还有什么')}>
   <List items={['总览里的“这笔消费，用哪张卡？”：选消费类别，直接给出建议用的卡和其他选择，按你的持卡规则和积分估值计算，不含限时优惠。','卡片详情和添加卡片时，从带卡面的列表里选卡种，可以搜索卡名或品牌。','Chase 和大部分 American Express 美国卡种显示发卡机构公开的卡面图片。']}/>
  </Card>
  <Card title={t('隐私')}>
   <List items={['钱包数据默认只保存在这台电脑的 Chrome 里，不上传。只有你登录账号后（登录后同步默认开启，可随时关闭），才会存一份到 Cardybara 服务器；银行密码、Cookie、验证码和银行页面内容永远不会上传。','用卡助手在 Cardybara 服务上运行：服务收到你的问题、这次对话的前文、持有的卡种、积分估值、每张卡是否填了年费日，以及助手请求的钱包查询结果，交给 AI 模型处理；不收到卡号、账单和从银行读到的余额；你手动输入的积分余额只在你问到积分时发送（引用它的回答会随对话前文一起发送）。服务答完不保存这些内容，只记录时间、用量和状态；登录并开启同步时，网页版的对话会随账号另存一份；为了防止滥用会统计用量：没登录时按网络地址统计，保留一天；登录后按账号统计，月底后删除。两者都只存加盐后的哈希值。','AI 识别卡种默认关闭；开启后，或你在卡片详情里点“用 AI 推测卡种”时，会把未识别卡片的银行、地区和卡名（不含尾号和金额）经 Cardybara 服务发给 AI。','没有广告。除插件的读取健康报告外没有使用统计：每读完一家银行发送一行不含卡号和金额的读取结果，可在设置里关闭。','卸载插件会删除插件里的数据；需要保留的话，先在“数据管理”里导出备份。','网页版：钱包数据默认只保存在你输入它的那个浏览器里，不上传。只有你登录账号后（登录后同步默认开启，可随时关闭），才会存一份到服务器，并在登录同一账号的其他设备间合并；银行密码、Cookie、验证码和银行页面内容永远不会上传。','同步开启时，上传到服务器的是钱包数据本身：卡片和你对卡片的修改、福利和费用记录、积分估值、提醒设置、付款标记，以及从银行页面读到的金额、还款日（含银行没印年份的日期）、自动还款状态、“无需还款”提示，银行印出账单日时还有账单日，各项附读取时间和（有记录时的）读取方式；各银行最近一次读取的状态（已更新、部分更新、需要登录、需要确认或未完成）及其时间，不含错误文字；从银行页面读到的积分和奖励余额也会上传：每张卡、每个积分计划各一项，包括银行印出的计划名称、余额和单位、读取时间和读取方式；你手动输入的积分余额（卡片、积分计划、数额、输入时间）也会上传；这些数据不附带任何页面文字、页面地址或页面证据；如果你导入过备份，还有备份里的卡片快照。网页版的助手对话（最多 50 段、90 天）也会上传。关闭同步后不再上传，服务器上的副本保留，直到你删除账号。','没有开启同步时，网页版上传的只有你向用卡助手提的问题，附带的内容和上面一样（对话前文、持有的卡种、积分估值、是否填了年费日、助手请求的钱包查询结果），不含卡号、账单和从银行读到的余额；你手动输入的积分余额只在你问到积分时发送（引用它的回答会随对话前文一起发送）。登录后提问还会带上登录凭证，只用来按账号统计用量。','网页版里的卡片和金额由你手动填写；登录账号后，也可以通过 Plaid 只读连接美国信用卡，读取余额、账单和还款日。读取银行页面只能用电脑版 Chrome 插件。','浏览器可能清除没有添加到主屏幕的网站的数据，请经常在“数据管理”里导出备份。']}/>
  </Card>
  <Card title={t('已知限制')}>
   <List items={['联名卡的积分（例如航空或酒店计划）不读取。','银行页面没有印年份的日期，按读取当天推断最近的年份，并标明是推断的。','没读到的金额保持未知，不按零计算；银行页面改版可能让读取暂时失败。','只在你点击刷新时读取，不会在后台自动刷新；需要手机验证时要你本人在银行完成。','Chase 和 American Express 美国里，少数卡种只有名称和卡面，没有福利和返现规则：American Express Green，以及 Chase Slate、Slate Edge、DoorDash、Instacart。其他银行的很多卡种暂时只有名称，没有福利规则。','部分卡种还没有卡面图片，显示占位图。','只在 Chrome 桌面版测试过。']}/>
  </Card>
  <Card title={t('反馈问题')}>
   <Paragraph>{t('读取没完成或有卡片缺少字段时，在“银行连接”里这家银行下面点“生成问题报告”，看一遍预览，再点“保存报告”，把文件发给邀请你的人。报告里的金额、卡号、姓名和日期都已换成占位符，不会自动发送。')}</Paragraph>
   <Paragraph>{t('也请告诉邀请你的人：哪家银行、哪一步、看到了什么提示。')}</Paragraph>
   <Text type="secondary">{t('不要发送金额、完整卡号、密码、验证码或银行页面截图。')}</Text>
  </Card>
 </Space>;
}
