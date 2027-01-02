# Cardybara 本地开发与验收

本地和 Chrome 扩展是同一个产品，使用同一份 React 界面、解析器、校验器和任务状态机。localhost 是开发运行方式，Chrome 扩展是发布容器，不分别维护两套产品。

## 日常循环

1. `npm ci`，首次运行 `npm run init:local`。初始化只创建空钱包，已有数据不覆盖；新用户不需要旧备份。
2. `npm run dev` 从源码启动 Vite 与共享模型 API。源码变化直接反映到浏览器。`npm run preview:wallet` 只预览已构建页面，不作为日常开发入口。
3. 使用脱敏银行页面样本复现字段、关联、缺失值、日期及导航问题。`npm run check:fixtures` 校验样本，`npm run debug:bank` 同时运行当前完整回归列表。只改一家银行时先跑该行的 node 测试子集，不开 Chrome、不联网：`npm run check:chase`（Chase）、`npm run check:hk`（香港银行）、`npm run check:citi`（Citi US，含所有 `tests/citi-*.test.mjs` 和 `tests/e2e-citi*.test.mjs`，漏列新文件时 `tests/check-citi-subset.test.mjs` 会失败）。提交前仍跑 `npm run check:release`。
4. 本地修复与验证后提交代码，由 PR CI 测试、构建并生成扩展候选包。日常开发不手工复制安装目录，不为每次修改要求用户重装或导出。
5. 对 CI 生成的固定包集中验收 Chrome 权限、后台生命周期、真实银行读取与写回、重启及升级保存，然后才发布。

同一空钱包模板 `public/data.example.json` 供本地初始化和发布包使用，避免默认银行列表等差异。开发 API 与构建预览共用 `scripts/dev-server.mjs` 的处理器。源码钱包的模型密钥留在服务端 `.env.local`，也可通过 `CARDYBARA_MODEL_CONFIG` 指向自己的配置文件。扩展里的模型改为用户自己在设置页粘贴的密钥，只存在扩展的 `chrome.storage.local`，直接发给服务商，不经过本机服务，也不进入安装包。

## 本地真实采集（不安装扩展）

`npm run dev` 同时以子进程启动 `scripts/dev-collector/`：在 Node 下运行未修改的 `extension-next/background.js`，由 Chrome API adapter 通过 DevTools 协议驱动一个专用 Chrome。页面显示“浏览器采集已就绪”后，用钱包的正常入口点“连接银行”或“刷新银行”。

- 专用 Chrome 在第一次刷新时才启动，用独立 profile，调试端口只绑定 127.0.0.1。档案和采集状态都在被 Git 忽略的 `.debug/dev-collector/`（可用 `CARDYBARA_COLLECTOR_HOME` 改位置）。登录、验证码和手机确认都由本人在这个窗口完成。
- 修改 `extension-next/*.js` 或 `scripts/dev-collector/*.mjs` 后 service 自动重启，Chrome 和银行登录保留，不需要动 Chrome 的扩展页面。未完成的任务按既有规则标记为 interrupted，重新点刷新即可。
- adapter 自身只能发送 `cdp.mjs` 白名单内的方法：不含 Network、Storage、Input，脚本只在隔离 world 运行。可注入的站点和可见的标签页 URL 与 manifest 的 host permissions 一致，页面端的消息通道只接受当前文档的隔离 world。
- **残余风险：** 白名单只约束 adapter。调试端口没有鉴权，专用 Chrome 开着时，本机任何进程（多用户机器上也包括其他用户的进程）都能连接它，包括读取已登录银行的 cookie。专用 Chrome 不随 `npm run dev` 退出；不用时请关闭窗口，尤其是登录过银行之后。隔离 world 也能访问 `document.cookie`，所以“不读 cookie”靠的是注入的代码本身不去读，与扩展相同。
- 银行拒绝文档请求（403/429/451）、显示常见拦截页或在正在读取的任务中离开允许的域名时，run 立即停止，后面排队的银行也不再继续并在钱包报错，不重试、不绕过。这是尽力检测：后台请求被拒或换了标题的拦截页看不到，这时结果会是读取失败。
- 关闭专用 Chrome 会停止当前 run，之后不会自动重开；下次点刷新才启动。
- `CARDYBARA_DEV_COLLECTOR=0` 关闭。这是 dev-only 代码：`vite build` 不包含，`scripts/audit-release.py --package` 检查发布包。

合成演练（目录一旦用于合成或真实模式就不能混用）：`CARDYBARA_COLLECTOR_HOME=<临时目录> CARDYBARA_SYNTHETIC_BANK=page npm run dev`。此模式把已接管标签页的 HTTPS 请求答复为 `tests/fixtures/synthetic-bank.html`，并让专用 Chrome 的所有 DNS 解析失败，因此连不到银行；`CARDYBARA_SYNTHETIC_BANK=blocked` 演练被拦截。`npm run test:collector-chrome` 用真实 headless Chrome 跑 adapter，也在 CI 中运行。以上都属于“流程回归”，不是真实终验。

## 插件现在读取（本地开发版）

`npm run build:dev-extension` 把发布版代码加上 `extension-dev/` 构建到 `~/.cardybara/dev-connector`。这个路径不随 worktree 变化，owner 只需加载一次已解压的扩展。它只用于本地，不是发布候选。开发版没有钱包页面（#1112）：弹窗里的“打开钱包”和银行页引导条的“回到钱包”都打开 `https://cardybara.dev`。没有定时刷新：只有 owner 点击才会读取。

**owner 读取走 PWA（#1165）：** 开发版的 id 由 `release.json` 的 `devConnectorKey` 固定（只是公钥，不是发布用的 key），`https://cardybara.dev` 认得它。打开“银行连接”页，点“连接银行”或“刷新所属银行”即可，范围限于 `release.json` 的 `banks`。弹窗的银行列表是另一个入口（#1597）；`banks` 以外的银行（例如 Citi US）也走 PWA，做法见下面的 Citi US 一节：本机 PWA 用 `CARDYBARA_ALL_BANKS=1` 构建，在 loopback 上打开。以前从 `~/.cardybara/dev-extension` 加载、没有固定 id 的开发版不会被改写：构建脚本不再写那个文件夹，也拒绝改写 id 不同的构建，否则旧扩展会自己重载成新 id，把扩展存储（钱包、读数、设置）留在旧 id 下。切换由 owner 手动做一次：先把只存在于旧扩展里的钱包迁到 PWA（#1118）或导出；再“加载已解压的扩展程序”选 `~/.cardybara/dev-connector`（会多出一个 Cardybara Dev，存储是空的）；确认 cardybara.dev 能找到它后，才移除旧扩展（移除会删掉它的存储）并删掉旧文件夹。

- **谁读页面：** 只有插件自己的代码。没有 Claude 工具，也没有调试端口。开发版没有 content script，worker 不接受任何网络指令。能发起读取的页面只有 `externally_connectable` 列出的 `https://cardybara.dev` 和本机 loopback 页面（`dist/web` 预览，#1114），请求按发布包同一套规则校验。
- **点银行即读（#1597）：** 弹窗是一张银行列表。owner 点一家，worker 就只读这一家：没有标签页或登录过期时，打开银行页面，由页面上的引导等 owner 自己登录，登录后自动开始读，不用再点。读取中或等待登录时，弹窗显示是哪家银行，并可停止。worker 只接受本扩展 `dev-popup.html` 发来的消息，弹窗这条路上其他页面和网络都无法触发（PWA 走上面的 bridge）；打开弹窗或重载不会开始读取。插件自己打开的银行标签页读完也不关闭、不切走。不登录、不读取代码。发布包暂时没有这张列表（#1119）。
- **用哪个标签页：** 银行已有打开的标签页就用它，没有就打开银行的普通入口，Amex US 的入口是登录页。
- **每家银行的状态：** 弹窗每行只显示上次的结果和时间。各家标签页的检查结果（`no_tab`、`signed_out`、`other_region`、`no_cards_found`、`check_failed`、`amex_turn`、`ready`、`reading`、`disconnected`）只记在本机状态里，供调试用。
- **失败时：** 登录过期记为 `login_expired`，引导留在页面上等 owner 登录，15 分钟内登录就接着读。其他失败（验证、拒绝、加载错误、没有数据等）显示为失败，不会锁住这家银行，再点一次就重试。插件从不提交凭据。如果银行也拒绝插件，就标记为不支持，不再找别的办法。
- **诊断：** 每次读取结束自动发到 `POST /api/dev/diagnostics`，存为 `.debug/plugin-diagnostics/latest.json` 和 `latest-run.json`，owner 不用导出。内容只有标签、取值形状和失败的步骤，以及各部分缺了哪些字段、为什么缺的计数，例如 `reward_not_seen`、`programme_unconfirmed` 或页面写了无需付款。这些计数不带卡号、名称或金额，每张卡只算一次。所有数字串都换成 `#`，服务器也拒收字符串里带数字的报告。本地服务没开时，报告留到下一次尝试再发（启动、打开弹窗、读取或每分钟的重载检查）。
- **更新：** 重新运行构建命令即可。插件每分钟比对 `build-stamp.json`，发现新版本就在没有读取任务时自动重载，owner 不用打开扩展页。重载不会触发读取。升级后的第一次启动会清掉旧版定时刷新留下的设置。
- **发布边界：** 这些功能都在 `extension-dev/`，发布包不打包这个目录。`audit-release.py` 发现相关文件名、标记或 manifest 项就会失败。
- **和发布包的一致性：** `npm run check:dev-parity` 逐字节比对发布包里的每个文件和开发版，只允许短名单内的差异，已包含在 `check:release` 和 CI 里。开发版读银行的代码因此和发布包完全相同，差别只有：读取、诊断和重载这几个文件，其中 `dev-structure-report.js` 只在读取不完整或失败时注入银行页，用来生成脱敏报告；manifest 多了本机报告地址和开发版自己的 `key`（`devConnectorKey`，#1165），没有 localhost content script，也不带 `dashboard.js`；弹窗换成“现在读取”；模型辅助解析改为由扩展直接调用服务商，不再经过本机服务，所以开发版和发布包一样可用，仍需在设置里添加密钥并勾选同意；localhost 依然只能接收报告，无法触发或影响读取；空钱包 `data.json` 按内容比对，因为两边的序列化工具不同。开发版读取不调用模型，这个分支在共享代码里，发布包里不会触发。

已知限制：读取时会切到银行标签页，结束后再切回；第一次读取一家还没有卡片记录的银行时，可能重新加载它的标签页。

## Citi US：本人真实读取和结构报告

这一节写给 owner 本人。#23 里剩下两步 Citi US 只能由 owner 来做：把每张 Citi 卡真实读一遍；在 Citi 页面上导出一份脱敏结构报告，把真实的无需付款或 AutoPay 写法带回来（#789）。两步都在 owner 自己的日常 Chrome 里做，页面只由插件自己的代码读取，Claude 不打开 Citi 页面。

路线（#1202）：本机 PWA（`CARDYBARA_ALL_BANKS=1` 构建，跑在 loopback）加开发版 connector。不再用弹窗的“现在读取”，也不用插件自己的钱包页（#1119 会把这两个入口去掉）。下面的 PWA 命令在本 worktree 里跑过（`build:dev-extension` 会写到 owner 的 `~/.cardybara`，由 owner 自己跑）：构建成功，预览在 `http://127.0.0.1:8776` 返回 200，构建产物含 Citi US。

**1. 构建并启动**

```sh
CARDYBARA_ALL_BANKS=1 npm run build:dev-extension   # connector，输出到 ~/.cardybara/dev-connector
CARDYBARA_ALL_BANKS=1 npm run build:web             # PWA，输出到 dist/web
npm run preview -- --mode web                       # 在 http://127.0.0.1:8776 提供 dist/web
```

- connector 按上一节加载 `~/.cardybara/dev-connector`；已经加载过的不用重新加载，插件一分钟内会自己重载。
- 预览命令要带 `--mode web`：`npm run preview` 默认看 `dist`，而 `build:web` 写的是 `dist/web`，不带的话打不开页面。端口 8776 被占用时不会换端口。
- 两个构建都要带 `CARDYBARA_ALL_BANKS=1`。PWA 不带时，“银行连接”里没有 Citi US；connector 不带时，worker 以 `bank_not_offered` 拒绝。之后如果不带这个变量重新构建，Citi US 又会消失，做完 Citi 前每次构建都带上。
- **为什么不用 `https://cardybara.dev`：** 它是发布范围的构建，`release.json` 的 `banks` 只有 `["Chase","Amex US"]`，没有 Citi US 的连接入口，connector 的发布范围也不提供。PR #799 原来写的“开发版或 beta 版”不对，以这里为准。
- **`npm run dev` 不是这条路：** 它不按 `release.json` 限定，本地钱包里也有 Citi US，但它走的是专用 Chrome 的采集（见“本地真实采集”），不经过插件，所以这一节的真实读取不用它。它和预览共用 8776 端口，不能同时开；因此这条路上 `.debug/plugin-diagnostics/latest.json` 收不到自动诊断（读取报告靠下面第 3 步在 PWA 里保存）。
- **回环页面怎么找到 connector：** 开发版的 id 固定（#1165），PWA 构建里已带上它；开发版 connector 的 bridge 只回答 `externally_connectable` 列出的页面，其中有 `http://127.0.0.1/*` 和 `http://localhost/*`。要用 `http://127.0.0.1:8776` 或 `http://localhost:8776` 打开。
- 这条路在合成页面上的回归是 `tests/connector-bridge-citi-chrome.test.mjs`（真实 Chrome，只用合成 Citi 页面，不碰真实银行）。它是 Chrome 套件，按 `tests/check-citi-subset.test.mjs` 的规定不进 `check:citi`，只在 `npm run test:web` 里跑；改了 Citi 读取或 bridge 后另外单独跑 `node scripts/run-test-files.mjs tests/connector-bridge-citi-chrome.test.mjs`。`check:citi` 含 `tests/connector-recipes.test.mjs`。真实 Citi 页面仍要 owner 来读。

**2. 读取，然后逐卡核对**

在日常 Chrome 里自己登录 Citi，停在账户总览页。同一个 Chrome 打开 `http://127.0.0.1:8776`，进入“银行连接”：第一次点 Citi US 的“连接银行”，之后点该卡的“刷新所属银行”（弹窗的“现在读取”只作为过渡保留，#1119 会去掉，不要用）。读完后，在 PWA 里逐张打开 Citi 卡，跟 Citi 页面上同一张卡对比下面这些字段：

| Citi 页面 | PWA 里看哪里 |
| --- | --- |
| Current Balance | 卡片详情“余额” |
| Available Credit | 卡片详情“可用额度” |
| Credit Limit | 卡片详情没有单独一行，计入“总额度（已确认）” |
| Last Statement Balance | 卡片详情“账单金额” |
| Minimum Payment Due | 卡片详情“最低还款” |
| Payment due on … | 卡片详情“还款日” |
| Statement closing … | 卡片详情“账单日”（#792） |

金额标签（Current Balance 等五个）和无需付款的写法是 recipe 数据（`recipes/recipes.json` 里 Citi US 的 `amounts`、`noPayment`，#1331）：真实写法和合成样本不同时，改 recipe 加 fixture，不改 reader 代码。

- 页面写了无需付款时，最低还款和还款日没有值是对的，卡片上应显示还款状态；余额和账单金额仍要读到。
- 积分（ThankYou、AAdvantage 等）不在 MVP 范围，应显示为“此版本不采集”。如果显示了数值，按不一致记录。
- **记录不一致时不写金额：** 只写第几张卡（按 PWA 里的顺序，例如“第 2 张”）、哪个字段、哪种不一致（缺失、值不同、日期不同、把可用额度当成了余额等），以及 Citi 页面上这个字段的标签原文（数字换成 `#`）。不写金额、尾号、卡名，不截图。

**3. 导出脱敏结构报告**

最好在至少一张 Citi 卡的页面上写着无需付款或 AutoPay 时读取。从卡片总览开始读就行，插件会逐张打开卡片详情页：

- **读取不完整时**（部分失败、失败，或某张卡缺账单字段）：PWA “银行连接”页的 Citi 卡片上会出现“生成问题报告”。看完整份 JSON 后自己点“保存报告”，保存下来的文件就是下面 `npm run debug:bank -- --report <文件>` 要的那份。
- **读取完整时**也会出现这个按钮：Citi US 还没在真实账户上验证，所以读完整后“生成问题报告”旁边仍会有一行提示（“这家银行还没在真实账户上验证，可以保存页面结构帮助核对”）。照常看完整份 JSON、点“保存报告”；无需付款或 AutoPay 的写法在对应 `card-N` 的页面行里，这样在平时用的 Chrome 里也能带回结构，不必走 `npm run diagnose:bank`。报告内容和脱敏方式与读取不完整时相同，不会自动发送。如果报告里还是找不到那句写法，就只用文字描述那句写法（不带金额）。
- **报告记录哪些页：** 插件内的“生成问题报告”记录读取开始时的那一页（通常是卡片总览，在 `structure.rows`），以及这次读取打开的每张卡的详情页（Citi US 的卡片 dashboard，BOA 同理，在 `structure.cards`，#890）。详情页按这次读取打开的顺序记为 `card-1`、`card-2`……，不带尾号和卡名；最多保留 6 页、每页 300 行，超出时先丢最早的，整份报告有大小上限。所以只出现在详情页的无需付款或 AutoPay 写法，应该能在对应 `card-N` 下面找到。`npm run debug:bank -- --report <文件>` 会为每个 `card-N` 各写一个失败 fixture，文件名以 `-card-N` 结尾（`report-citi-us-<时间>-card-1.json`，来自 `card-1` 页的内容，`expected` 是该卡 `cards` 里 missing 的字段，对不上时是 `balance: __fill__`）；不带 `-card-N` 的那个仍是卡片总览页的 fixture。Citi US、BOA、SC HK 的 fixture 带 `billingRules: true`（和手写样本一致，经 `issuerBilling` 读取，#1091）：`expected` 用 `due`、`statementDate`（Citi US 页面有 `Statement closing` 时）、`paymentStatus`（页面有无需付款写法时）这些键，也要把该页读到的 `balance`、`minimum` 等字段一并填上，否则回放会报多出的字段；日期写 ISO，`paymentStatus` 写页面上那句原文。Chase 和 Amex 仍用原来的 `parseAccount` 格式。每张卡的 fixture 按该卡详情页填预期值。`diagnose:bank` 那条路仍只记录专用 Chrome 当前停在的一页。如果报告里还是找不到那句写法，就用文字描述（不带金额），并说明是第几张卡。
- **字段为什么缺（#1617）：** 每张没读全的卡在 `cards[].reasons` 里给出固定代码：`page_not_opened`（本轮没读到这张卡自己的页面）、`not_on_page`（页面上没有这个字段的字样）、`label_not_recognised`（页面提到了，但没认出数值）、`no_payment_wording`（页面说无需付款，但措辞不认识），或者这张卡的读取错误代码，例如 `document_changed`。只有代码，没有页面文字。没有年份的还款日算已读到。账单为 0（或没有账单且余额为 0）、缺的字段全是 `not_on_page`、也没有大于 0 的最低还款时，这张卡算读完整，报告里这些字段的值是 `not_shown`（#1633）。
- **报告应该是什么样：** 标签、通用词和月份名原样保留，例如 `No payment is required`、`AutoPay is on`、`Statement closing Dec ##, ####`；数字一律是 `#`，卡名、人名等词表外的词是 `[word]`。和通用词同名的卡名可能留下，发出前自己再看一遍。
- 这份报告（或文字描述）就足够在后续 PR 里写一个合成 fixture，不需要真实金额。报告只在本机 `.debug/` 里，不进 Git，也不贴进 issue。

**4. 这只是确认，不是发布验收**

这一步确认读取规则在真实 Citi 页面上成立，结果在 #23 里用文字报告。它不算发布验收：要让安装包验收 Citi US，`release.json` 的 `banks` 得先加上 Citi US，这是 owner 的发布决定（见 `docs/RELEASE.md`）。在那之前，验收记录里的 Citi US 保持 `not_run`。

## 银行拒绝自动化时

如果银行拒绝专用 Chrome、拦截 Claude 的工具，或者出现验证，Claude 就停下并报告。**被拒绝的银行不能换一个浏览器由 Claude 重试**，不管 owner 是否同意，因为这可能等于绕过 bot 检测。日常 Chrome、其他 profile 或其他驱动方式都算换浏览器。

这家银行之后只走插件自身的路线：由 owner 安装，由插件自己的代码读页面。如果银行也拒绝插件，就标记为不支持，不再找别的办法。

2026-11-04 曾在 owner 的日常 Chrome 里读过 HSBC HK、Amex US 和 Amex HK 各一次，当时用的是后来撤回的授权。这些观察已经写成规则，不再重复。写进 PR 时要注明证据来自这次运行。这种比对只覆盖发现、切卡和金额规则，不证明 `capturePage`、校验器和钱包写回能走通；这些仍靠合成页面上的真实 Chrome 测试，安装版验收保持 `not_run`。

## iPhone 主屏幕设备检查

owner 在真机上做的检查清单和记录模板在 `docs/RELEASE.md` 的 "iPhone Home Screen device check"。Claude 只维护步骤，不代为标记通过。

## 账户之外的卡片

开发账户相当于训练集，读通它不说明别人的卡也能读。账单字段和发现卡片都跟页面结构走，卡名只是读到的数据，不能决定某张卡是否被读取。

- `tests/out-of-sample.test.mjs` 在新的产品名或积分计划名进入 `extension-next/` 时失败；允许的名字逐个文件列出并说明理由。`npm run test:collector-chrome` 在真实 Chrome 里用生成的页面变化卡名、数量和顺序。
- 发现卡片看账户名称行和掩码行：非卡账户和只是提到账号的文字会被跳过，并计入 `skipped`（钱包里暂未显示）。这是排除法，既可能把名单外的非卡账户当成卡，也可能漏掉名称里带这些词的真卡。没读到的卡可以手动添加。
- 遇到没见过的页面：在专用 Chrome 打开该页，运行 `npm run diagnose:bank`。报告写到被忽略的 `.debug/structure/`，只保留元素结构、词表内的通用词和数值形状，其他词一律替换。与通用词相同的名字（例如 Cash Rewards）会留下，发出前请自己再看一遍。
- 内测朋友的读取失败：发布包每次读取后把脱敏的页面结构存在本机（同一套 `extension-next/structure-report.js`，注入文件 `problem-structure.js` 由 `node scripts/build-problem-structure.mjs` 生成）。读取部分失败、失败或某张卡缺账单字段时，弹窗在这家银行旁边显示“生成问题报告”；测试者先看完整 JSON，再自己保存、自己发出，插件不发送任何东西。报告只有字段读到与否、任务状态和页面结构，数字一律换成 `#`。收到后运行 `npm run debug:bank -- --report <文件>`，它会在 `tests/fixtures/banks/` 写一个预期值为 `__fill__` 的失败 fixture（报告带卡片详情页时，另为每个 `card-N` 各写一个，见 Citi US 一节第 3 步；`--out <目录>` 可改写到别处），按页面实际应读到的值填好再修 reader。断开或清除这家银行时，存下的结构一起删掉。

证据要分开报告：合成测试只覆盖想得到的布局。真实证据目前只来自一个开发账户，要说“其他账户可用”，每家银行至少要有一位持不同卡的测试者；测试者的真实数据不进仓库。

## 三层证据

| 检查 | 输入 | 通过含义 |
| --- | --- | --- |
| 字段回放 | 已收录脱敏或合成页面样本、明确期望、正式解析函数 | 这些样本可重复解析，缺失和歧义未被猜测 |
| 流程回归 | 模拟 Chrome/银行传输，正式任务状态机与后台模块 | 登录后继续、取消、迟到结果、错误恢复和保存等模拟流程符合预期 |
| 真实终验 | 官网可见值、对应运行版本、同轮实际写回 | 指定银行和卡片的字段真实一致 |

报告在被 Git 忽略的 `.debug/`，日常回放不连接银行、不调用云模型、不修改真实钱包。格式不支持的样本必须产生失败报告，不能被跳过或计为通过。真实验收未运行时保持 `not_run`；文件更新或测试通过不能改为成功。

当前已收录样本的覆盖情况以运行报告为准；没有样本的银行不能声称已覆盖。每个字段保留自己的采集日期；未读到的字段保留原值或未知状态，不填零。还款日不得猜年份，可用额度不作余额，不把历史结单余额改名为未缴账单，不擅自合计积分池。

## MVP 范围

银行区域：Amex US、Amex UK（#1382，英镑，仅 en-GB 页面，真实页面未验证）、Amex HK、Chase、Bank of America、HSBC HK、Standard Chartered HK、Citi US。Amex Canada 已归档，代码和样本保留，默认关闭。每张卡都要读余额、账单金额、最低还款和还款日；积分只要求 Amex Membership Rewards 和 Chase Ultimate Rewards，其他积分计划的代码保留但默认不运行，显示为“此版本不采集”。

## 推送前扫描 owner 私有值（可选）

CI 只检查形状，不知道真实值。`scripts/hooks/pre-push` 在本机把这些值和即将推送的内容比对，默认不启用。owner 执行一次即可，所有 worktree 共用：

```sh
git config core.hooksPath scripts/hooks && git config cardybara.privateNeedles ~/.config/cardybara/private-needles.txt
```

值文件由 owner 自己创建，放在仓库外，每行一个值（卡尾号、姓名、邮箱等），不要提交或上传。环境变量 `CARDYBARA_PRIVATE_NEEDLES` 优先于上面的 git config；`scripts/audit-release.py` 只读环境变量，设置后也会扫描源码和 `--package` 的 ZIP。

- 范围：尚未到达这次推送目标 remote 的每个 commit（文件内容、文件名、作者和 committer 信息、提交说明，包括后来又被删掉的值）、ref 名和 annotated tag 说明，以及本机 `release/*.zip`。已推到其他 remote 不算已公开，仍会扫描。
- 短数字：少于 5 位的纯数字只在卡尾号写法里算命中（`ending NNNN`、`last4: NNNN`、`尾号NNNN`、`••••NNNN`、`xxxxNNNN`、`...NNNN`），所以年费、版本号不会误报。代价是不带这些写法的短数字不会被发现，金额这类值请写成 5 位以上的完整形式。
- 失败时只报文件名或 commit，不输出值或所在行；文件名本身含有列出的值时也不打印。启用后值文件缺失、为空或位于仓库内都会阻止推送，避免把“没扫”当成“干净”。
- 这是本机防线，不是保证：`git push --no-verify` 可以跳过，没有这个 hook 文件的旧分支也不会扫描。`core.hooksPath` 还会让 `.git/hooks` 里的其他 hook 不再生效。关闭：`git config --unset core.hooksPath`。

## 浏览器边界

普通 localhost 页面和银行网页可用于开发验证。工具禁止观察 `chrome-extension:` 页面时，不通过扩展存储、调试后门或其他界面绕过。解析与流程问题先在本地样本中解决；必要的最终安装与写回证据由用户正常操作并提供，不将逐次导出作为日常调试方式。实际银行金额、账户标识、截图和运行导出不得进入公开 Git 历史或 CI 产物。
