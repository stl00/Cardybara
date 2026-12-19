# Cardybara 朋友测试版安装指南 / Friends beta install guide

For the build described in [release-notes/beta-1.md](release-notes/beta-1.md). This beta reads **Chase** and **American Express US** only.

---

## 中文

### 1. 下载
1. 打开邀请你的人发来的 GitHub Release 链接（https://github.com/stl00/Cardybara/releases ），下载 `cardybara-<版本>.zip`。
2. 解压到一个你不会删掉的文件夹，例如“文稿/Cardybara”。以后 Chrome 每次都从这个文件夹加载扩展，**不要删除或移动它**。

### 2. 在 Chrome 里加载
1. 在 Chrome 地址栏打开 `chrome://extensions`。
2. 打开右上角的“开发者模式”。
3. 点“加载已解压的扩展程序”，选中刚才解压出来、里面有 `manifest.json` 的文件夹。
4. 列表里出现 “Cardybara · 卡疲扒拉 Beta” 就装好了。

### 3. 固定到工具栏
点 Chrome 右上角的拼图图标，找到 Cardybara，点旁边的图钉。之后点 Cardybara 图标，在弹出的小窗里点“打开钱包”。

第一次打开是一个空钱包：页面上方显示“欢迎，这是你的新钱包”，说明这个测试版可以连接 Chase 和 American Express 美国，下面有“连接第一家银行”按钮。不需要旧备份。

### 4. 用卡助手（不需要邀请码）
用卡助手装好就能用，不需要邀请码，也不用设置：左侧打开“用卡助手”就能提问，回答边生成边显示。
- 为了控制费用，每个网络每天有使用上限，用完后会提示“今天从这个网络使用托管服务的次数已到上限”，第二天恢复。同一个网络（例如家里或公司）的人共用这个上限。
- 服务只保留网络地址加盐后的哈希值，用来计算当天的用量，保留一天；不保存网络地址本身。
- 不想用 AI 的话，在“设置”的“AI 服务”里关掉“在本扩展里使用 AI”，钱包其他功能不受影响。
- 以前的测试版要求输入邀请码；更新后不再需要，旧的邀请码会自动从扩展里删除。

### 5. 连接 Chase 和 Amex US
1. 点“连接第一家银行”或左侧的“银行连接”，进入银行连接页，在 Chase 或 American Express 美国 下面点“连接银行”（钱包里已经有这家银行的卡时，按钮叫“刷新银行”）。
2. 扩展会打开银行官网。**你自己**登录、输入密码、完成手机验证——这些只交给银行。
3. 登录后页面上会出现 Cardybara 的引导条，钱包自动读取；如果没有自动开始，在引导条点“读取本页”。
4. 回到钱包查看结果。没读到的项目保持未知，不会填零。
其他银行在这个版本里不提供连接；它们的卡（包括 Bilt）可以用“添加卡片”手动记下：先从卡种列表里选（有些卡种还没有卡面，显示占位图），再填尾号，不要填完整卡号。余额不会自动更新。

### 6. 钱包会读取什么、不会读取什么
- 会读取：每张卡的余额、账单金额、最低还款、还款日；Amex Membership Rewards 和 Chase Ultimate Rewards 积分。
- 不会读取：密码、验证码、cookie、完整卡号；交易明细；联名卡的航空或酒店积分。
- 不会做：付款、转账、兑换积分、登记优惠、改银行设置。
- 年费日、隐藏卡片、积分估值由你自己在钱包里填写。

### 7. 反馈问题
1. 读取没完成或有卡片缺少字段时，“银行连接”里这家银行下面会出现“生成问题报告”按钮（点 Cardybara 图标弹出的小窗里也有）。
2. 点它，看一遍预览：报告只有页面结构和字段是否读到，金额、卡号、姓名和日期都已换成占位符。
3. 点“保存报告”，把下载的文件发给邀请你的人。报告不会自动发送。

也告诉邀请你的人：哪家银行、哪一步、看到了什么提示。**不要**发送金额、完整卡号、密码、验证码或银行页面截图。

### 8. 卸载并删除数据
1. 想保留记录的话，先在钱包“数据管理 → 导出备份”，把 JSON 文件存到安全的地方（里面有你的金额，别发给别人）。
2. 打开 `chrome://extensions`，在 Cardybara 上点“移除”。扩展保存的钱包和设置会一起删除。
3. 删除第 1 步解压的文件夹，以及你导出过的备份文件（如果不再需要）。

---

## English

### 1. Download
1. Open the GitHub Release link from the person who invited you (https://github.com/stl00/Cardybara/releases) and download `cardybara-<version>.zip`.
2. Unzip it into a folder you will keep, such as Documents/Cardybara. Chrome loads the extension from this folder every time, so **don't delete or move it**.

### 2. Load it in Chrome
1. Open `chrome://extensions` in Chrome.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the unzipped folder that contains `manifest.json`.
4. "Cardybara · 卡疲扒拉 Beta" appears in the list.

### 3. Pin it
Click the puzzle-piece icon at the top right of Chrome, find Cardybara and click the pin. Click the Cardybara icon, then **Open wallet** in the pop-up.

The first time, the wallet is empty: the top of the page says **Welcome to your new wallet**, notes that this beta can connect Chase and American Express US, and has a **Connect your first bank** button. No old backup is needed.

### 4. The assistant (no invite code needed)
The assistant works out of the box, with no invite code and nothing to set up: open **Card assistant** on the left and ask a question; the answer appears as it is written.
- To keep costs down, each network has a daily limit. When it is used up the chat says this network has reached today's limit; it resets the next day. People on the same network (a household or an office) share it.
- The service keeps only a salted hash of your network address, to count that day's use, for one day; it never stores the address itself.
- To stop using AI, turn off **Use AI in this extension** under **Settings → AI service**; the rest of the wallet works as usual.
- Earlier beta builds asked for an invite code; after updating none is needed, and an old code is removed from the extension automatically.

### 5. Connect Chase and Amex US
1. Click **Connect your first bank** or **Bank connections** on the left to open the bank connections page, then click **Connect bank** under Chase or American Express US (once the wallet holds a card of that bank, the button is called **Refresh bank**).
2. The extension opens the bank's site. **You** sign in, enter your password and confirm on your phone — these go only to the bank.
3. After sign-in, the Cardybara guide bar appears and the wallet reads automatically; if it doesn't start, click **读取本页** ("read this page") on the guide bar.
4. Go back to the wallet to see the results. Anything not read stays unknown; it is never filled with zero.
Other banks can't be connected in this version; you can still note their cards (Bilt included) with **Add card**: pick the product from the list (some show a placeholder instead of a card image), then enter the last digits, never the full card number. Their balances won't update.

### 6. What the wallet reads and doesn't
- Reads: each card's balance, statement amount, minimum payment and due date; Amex Membership Rewards and Chase Ultimate Rewards points.
- Never reads: passwords, codes, cookies, full card numbers; transactions; co-brand airline or hotel points.
- Does: read-only, except adding a card-linked offer you chose (only after your tap and a first-use consent; one offer, or all offers for one card after a confirm).
- Never does: payments, transfers, redemptions, removing an offer, bank setting changes, card or account changes, or adding offers on its own.
- You enter the annual fee date, hidden cards and point valuations yourself.

### 7. Report a problem
1. When a read doesn't finish or a card is missing a field, a **Create problem report** button appears under that bank in **Bank connections** (the pop-up from the Cardybara icon has it too).
2. Click it and read the preview: the report holds only the page structure and which fields were read; amounts, card numbers, names and dates are replaced with placeholders.
3. Click **Save report** and send the downloaded file to the person who invited you. Nothing is sent automatically.

Also tell the person who invited you which bank, which step, and what message you saw. **Never** send amounts, full card numbers, passwords, codes or screenshots of bank pages.

### 8. Uninstall and remove your data
1. To keep your records, first use **Data → Export backup** in the wallet and store the JSON file somewhere safe (it contains your amounts; don't share it).
2. Open `chrome://extensions` and click **Remove** on Cardybara. The wallet and settings stored by the extension are deleted with it.
3. Delete the folder you unzipped in step 1, and any backup files you no longer need.
