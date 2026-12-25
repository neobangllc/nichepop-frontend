# 前端调用的后端接口（MVP 主流程）

写给后端。这份清单从前端代码里整理出来（`lib/api/*.ts`），列的是新结构下前端**真实在调用**的接口：地址、入参、前端读取的返回字段。后端按这份来对。

- 所有地址前面都有 `/api/v1`。返回照常包在 `{ code, msg, data }` 里，下面写的都是 `data` 的内容。
- 字段名用后端的 snake_case（四类报告的正文除外，它沿用现有的 camelCase 结构）。
- 状态一列：**已有** = 后端 main 上有；**PR** = 在未合并的后端 PR 里；**新增** = 后端还没有，需要做；**要改** = 后端有，但和前端的要求不一样。
- 前端的示例数据和这份清单是同一套结构，示例模式（`NEXT_PUBLIC_DEMO_MODE=true`）下能看到每个字段在页面上的样子。
- **登录过期**：带账号 token 的请求收到 401（HTTP 状态或信封里的 `code`），前端就当凭证过期：清掉登录状态、页面切成未登录，并弹一次「登录已过期，请重新登录」。所以后端对过期、被撤销、无效的 token 都要回 401，别的情况不要用 401。`POST /auth/logout` 的 401 不弹（是用户自己退出）。登录返回的 `expires_at` 到了，前端也按过期处理。前端目前不调 `POST /auth/refresh`。

## 已经定下来的规则

1. **报告只有两类：产品（`product`）和赛道（`market`）。** 报告是调研类的东西：把一个产品或一个赛道讲清楚。后端判断一句话该建议哪类报告时，只应判出这两类；关键词、想法不再建议。以前生成的关键词、想法报告仍要能按 id 打开。
2. **报告是一次性的。** 没有设置，不定时，不推送。
3. **监控是所有定时的东西。** 没有产品 / 赛道 / 关键词之分。
4. **监控的产出不进报告列表。** 每次运行的结果只属于那个监控，在监控自己的历史里看。`GET /reports` 只返回问 AI 里生成的报告。
5. **监控盯的东西叫"对象"（`targets`），必填，至少一个。** 可以是产品、竞品、人、话题，不限于"品牌和竞品"。由 AI 从用户那句话里分析出来，用户可以改。
6. **推送只针对监控。** 渠道在账号下设置一次（邮件、飞书），每个监控各自选用哪些。飞书用用户自建应用。

---

## 1. 问 AI

### 未登录问 AI（Orca 任务 24；2026-12-15 改版，任务 #44）

未登录的人在 `/ask` 用的是和登录后**完全一样**的普通问 AI：同样的模型、提示词、数据工具、调用上限和超时，页面同样显示排队、查询步骤、来源，同样出报告 / 监控建议卡片。只有「生成报告」「创建监控」要登录。区别只有：一个浏览器免费 1 次（2026-12-23 起，任务 #104，原来每张凭证 3 次；完成一轮回答算 1 次，只改卡片的一轮也算；中途断了不算），不扣点，没有「我的账户」类数据。我们自己设的回答长度上限已去掉。

| 方法 | 地址 | 认证及数据 |
|---|---|---|
| POST | `/agent/guest/session` | 无账号认证，入参 `{}`。返回 `{ guest_token, conversation_id, remaining, expires_at }`。 |
| POST | `/agent/guest/messages` | `Authorization: Bearer <guest_token>`，入参 `{ content, request_id, locale?, history }`。问题最多 4000 个字符（按字符数算；前端超过时输入框下面提示、不发送）。 |
| POST | `/agent/platform/guest-import` | 账号 Bearer token，入参 `{ guest_token, history }`。成功返回 `{ conversation_id }`。 |

**history**
- 按完成顺序排的已完成轮次，每轮 `{ request_id, content, answer, receipt, payload?, card_edits? }`。没有回执的（未写完的、还在等的）不传。
- `payload`：`message.completed` 带来的 JSON 字符串（`steps`、`sources`、`notices` 和卡片，格式同登录后存下的消息），浏览器原样存、原样回传，回执把它一起签进去。没有 `payload` 的旧轮次照常可用。
- `card_edits`（可选，两个接口都带，不在回执签名里）：用户未登录时在这一轮的卡片上改过的内容（任务 #52 起每次改动都记，不再只在点「生成报告」「建监控」「更多设置」时记；和登录后卡片改动保存下来一致）：
  `[{ "type":"report_offer", "index":0, "message_id":"…", "subject":"改后的主题" }, { "type":"monitor_offer", "index":0, "message_id":"…", "monitor":{ 与 POST /reports/monitors 请求体相同，不含 offer_message_id } }]`
  后端优先按 `message_id` 找卡，没有再按 `index`（同一轮同类卡片的到达顺序，从 0 起）。不合规的忽略、用原卡片，不能让整次提问或导入失败。报告卡只能改主题。

**SSE（`/agent/guest/messages`）**
- 和登录后同名、同字段的事件：`run.queued`、`run.started`、`tool.started`、`tool.completed`、`run.notice`、`source.added`、`message.delta`、`report.offer`、`monitor.offer`（含用一句话改监控草稿卡片，规则第 13 条）。前端用登录后问 AI 的同一套折叠（`applyRunEvent`）和组件显示，不显示点数。
- `message.completed` 带 `{ conversation_id, message_id, request_id, user_content, content, receipt, remaining, payload }`，正文以它为准；卡片在它之后，然后 `run.completed`。前端收到 `run.completed`（或流结束）才算这一轮完。
- `run.failed {code, message}`：已发出过正文后中途断（模型流断、超时、response.incomplete、response.failed）用 `GUEST_ANSWER_INCOMPLETE`；没发出过正文用 `GUEST_ANSWER_FAILED`。两种都不扣次数，都可用原 `request_id` 或新的再问。
- 心跳注释间隔不超过 20 秒，排队时也发。前端不设固定总时长：60 秒内一个字节（含心跳）都没收到才算断线。

**断线、刷新**
- 请求断开后后端把这一轮跑完，结果保留 30 分钟，供同一个 `request_id` 取回。前端断线后用原 `request_id`、问题、语言和 history 自动重取（退避 1、2、4 秒，之后每 8 秒，最长 15 分钟；一直连不上时问题仍算「还在等」，刷新或点重试会再取，不标「回答未写完」）；刷新后发现还有没等到的问题，也自动重取。重取得到 409 `GUEST_BUSY` 表示还在生成：每 3 秒再取，最多 15 分钟，页面一直显示正在生成。重取不受 IP 限流、不多占全站每天的次数。
- 真正失败才结束：已显示过正文的，保留已写的内容，在原位置标「回答未写完」和「重试」（不进 history、不导入，刷新后还在，重试成功后原位置换成完整回答；用户直接问下一句也可以）；一个字都没写出来的，问题退回输入框并提示。
- 其他错误：同 ID 改问题 409 `GUEST_REQUEST_CONFLICT`；原回答无法回放 409 `GUEST_REPLAY_UNAVAILABLE`（带 `data.remaining`）；回执不对 422 `GUEST_HISTORY_INVALID`；401 `GUEST_INVALID` 凭证过期（已收到的回答保留，输入框上方写已过期并给登录入口）；429 `GUEST_EXHAUSTED`；429 `GUEST_RATE_LIMITED`（`data.retry_after_seconds`）；429 `GUEST_DAILY_LIMIT`（全站当天的免费名额用完，`data.retry_after_seconds` 到下一个 UTC 零点，另有 `Retry-After` 头；`POST /agent/guest/session` 和 `/agent/guest/messages` 都可能回，任务 #46）：问题留在输入框，下面写「今天的免费名额用完了，登录后可以继续问 AI。」/ "Today's free questions are used up. Sign in to keep using Ask AI." 加登录入口，不写几小时后重试（`GUEST_RATE_LIMITED` 只表示 IP 限流）；游客问账户问题时后端可能直接回一句固定的话（不调模型、不算次数），前端照普通回答显示，剩余次数以后端的 `remaining` 为准；503 `GUEST_UNAVAILABLE`（给登录入口）。HTTP 错误码在 `data.error` 或 `msg`。

**页面**
- 打开问 AI 页面时（只在 /ask），浏览器还没有可用的游客凭证、也还没用过免费的 1 次就先领一个（就是第一问本来要领的那个），查清之前不显示次数；返回 503 `GUEST_UNAVAILABLE` 时输入框上方直接写「免费提问暂时不可用，登录后可以继续问 AI。」加登录入口，不显示次数（联调第 4 条）。已有凭证的浏览器不再领。
- 「这个浏览器已经免费问过」标记（任务 #104）：localStorage 键 `nichepop.guest-used.v1`，和对话那份 `nichepop.guest-chat.v1` 分开存。有一次回答算了次数（`remaining` 比上次少，或变成 0）、或收到 `GUEST_EXHAUSTED` / `GUEST_REPLAY_UNAVAILABLE` 时写入；回答未写完（`GUEST_ANSWER_INCOMPLETE` / `GUEST_ANSWER_FAILED`）不写。登录、退出、换账号、导入账号后清掉对话、游客凭证过期都不删它，多个标签页共用。有标记又没有带回答的游客对话时（问过后登录导入再退出、凭证过期没问过等）：不再领凭证，输入框上方直接写已用完加登录入口，提问不发请求、弹登录框（「1 次免费提问已用完。注册或登录后可以继续问 AI，输入框里的问题还在。」，不提存对话），问题留在输入框。游客对话还在时照常显示这段对话，次数一律显示已用完（包括改版前问过、刚补写标记的对话，后端也按用完算）。清浏览器数据、无痕窗口、换浏览器会再有 1 次，不管。改版前问过的浏览器没有标记：打开问 AI 或登录导入时，本地对话里有回答且 `remaining` 是 0 或 2（旧的 3 次里用过）就补写标记；`remaining` 是 1 或 3 的不补（这表示只有不算次数的账户问题回答，旧凭证用过 2 次的这种会漏掉）。
- 次数写在输入框上方：「免费提问还剩 N 次」（没问过时 1，后端给的数大于 1 也按 1 显示），每答完一次按 `remaining` 更新；用完写「1 次免费提问已用完，登录后可继续。」/ "You’ve used your free question. Sign in to continue." 加登录入口。错误提示写在输入框下面，不盖掉次数。
- 用完后再提问不发请求，弹登录框，问题留在输入框；邮箱验证码登录留在页面，Google 登录回来后问题还在（存在本标签页的 sessionStorage），都不自动发送。
- 未登录只有一个对话：发出第一句后左侧列表（含手机抽屉）出现它，标题是第一句问题，点它回到 `/ask`，不能改名删除。已有这个对话时，「新对话」弹登录框；还没有时照常打开空白页。首页等带 `?q=` 进来的问题接在这个对话后面问。
- 卡片可以看、可以改；改动随时记进本地这一轮的 `card_edits`（切走再回来、刷新都是改后的样子，任务 #52）；点「生成报告」「建监控」「更多设置」弹登录框，不创建任何东西、不跳页。

**登录后导入**
- 邮件验证码 `POST /auth/verify-code` 与 OAuth 回跳 `POST /auth/exchange-token` 在有游客凭证时仍带 `Idempotency-Key: <guest_token>`（注册时的绑定仍有效）。
- 本浏览器里登录任何账号（新注册或已有）后自动导入。还没被认领的会话由第一次导入的账号认领；同账号重试返回同一 `conversation_id`。成功后刷新对话列表、清掉本地那份；用户还停在这段对话上时，打开后端的这个对话（重新从后端读，卡片用后端的消息 id 去生成报告或建监控），卡片上记下的内容在，用户再点一次才执行。
- 登录时还有一句在等回答（刷新或关页再开后马上登录）：先用游客凭证和原 `request_id` 把这一轮取回来（`GUEST_BUSY` 每 3 秒再取），拿到回执后一起导入；导入本身收到 409 `GUEST_BUSY` 也每 3 秒再试，最多 15 分钟。期间页面写「正在把这段对话存进你的账号…」，不显示失败，问题不退回输入框（2026-12-15 联调第 1 条）。
- 失败（网络、5xx）保留本地，页面上方可重试。下面几种不再试、不弹错，控制台留一条原因（不含正文和凭证）：
  - 401 `GUEST_INVALID`：游客凭证无效，**不是账号登录过期，前端不登出**；这份对话标为过期，不再导入。
  - 403 `GUEST_SIGNUP_REQUIRED`（注册时已绑定给别的账号）、422 `GUEST_HISTORY_INVALID` / `GUEST_EMPTY`：这个账号不再试，本地那份保留但不显示在这个账号的列表里。
  - 409 `GUEST_ALREADY_IMPORTED`（已被别的账号认领）：清掉本地那份。
- 不带 guest 错误码的 401 仍按账号登录过期处理。

### 已登录问 AI

对话和回答的接口后端都已有。要新做的是问 AI 建议监控：后端判断后发 `monitor.offer` 事件、保存 `monitor_offer` 消息（见下面"报告和监控都由 AI 判断"，后端 #46）。

| 方法 | 地址 | 用途 | 状态 |
|---|---|---|---|
| POST | `/agent/platform/conversations` | 新建对话 | 已有 |
| GET | `/agent/platform/conversations?limit=100` | 账号的对话列表，进工作台时读一次（不含报告页新建报告用的隐藏对话，见 2 节 `POST /reports`） | 已有 |
| GET | `/agent/platform/conversations/:id/messages` | 打开一个对话时读它的消息；报告消息带读取时的报告状态 `report`，报告建议卡带 `report_id`（见下面"报告骨架"） | 已有，**要加字段**（2026-12-09 骨架） |
| PATCH | `/agent/platform/conversations/:id` | 改名，入参 `{ title }` | 已有 |
| DELETE | `/agent/platform/conversations/:id` | 删除（生成中、排队中的也能删）；**不再动对话里的报告**，生成中的照常写完（见下面"删除生成中的对话"） | 已有，**行为要改**（2026-12-09 骨架，推翻 #221） |
| POST | `/agent/platform/conversations/:id/messages` | 发问，SSE 跟进度，入参 `{ content, request_id, mode, locale }`（`mode` 见下面"报告 / 监控模式"）；报告模式开始生成时流里有 `report.started`、`run.completed` 带 `mode_done` | 已有，**行为要改**（2026-12-12 模式第二版） |
| POST | `/agent/platform/conversations/:id/reports` | 确认生成报告，入参 `{ kind, subject, request_id, offer_message_id?, locale }`（`kind`、`subject` 是卡片上用户可能改过的值）；SSE 第一个事件 `run.created` 带 `report_id` | 已有，**要加字段**（2026-12-09 骨架；`offer_message_id` 2026-12-11） |
| POST | `/agent/platform/runs/:id/cancel` | 停止回答（报告用 `POST /reports/:id/stop`） | 已有 |
| POST | `/agent/platform/runs/:id/retry` | 失败或已停止的回答原地「再试一次」，入参 `{ request_id, locale? }`，SSE 同 `POST …/messages`（见 1 节「任务 #52 第二批：再试一次」） | **新增**（任务 #52） |
| GET | `/agent/platform/pricing` | 各类报告的预计点数 | 已有 |

**前端怎么读历史消息**（`lib/data/chat.ts` 的 `messagesFromServer`）。按 `sequence` 排序后：

| 消息的 `type` | 前端读的 `payload` | 显示成 |
|---|---|---|
| `text`，`role: user` | `requested_by`（2026-12-10 飞书重整，见下面"来自飞书"）；**消息顶层** `mode`（2026-12-11，前端也认 `payload.mode`） | 用户的提问；来自飞书群时上方显示「飞书 · 名字」；`mode` 是 `report` / `monitor` 时气泡里带小标签「报告」/「监控」 |
| `text`，其他 role | `status`、`error`、`credits_charged`、`credits_refunded`、`sources`、`steps`、`notices`（见下面"历史里的回答"，后端 #169）；`quick_replies`（2026-12-11，前端也认消息顶层） | AI 的回答（`content`），连同查询步骤、来源、扣点和结束状态；`quick_replies` 显示成回答下面可点的选项 |
| `report_offer` | `kind`、`subject`、`estimate_credits`、`kinds`；**只放在消息顶层** `report_id`（字符串，没生成过或报告已删时是空字符串 `""`） | 建议生成报告的卡片（排在它跟着的回答后面）。`report_id`：从这张卡片生成的、现在还在的报告 id；没生成过或已删除都是 `""`（任务 #52）。有值 = 按钮收起；空 = 按钮可点。`payload.subject` 是保存后的草稿（用户在卡片上改过就是改后的，见 1 节「任务 #52」） |
| `monitor_offer` | `mode_done`（2026-12-14，网页监控模式出的卡片带 `true`，见"报告 / 监控模式"第 11 条）；`subject`、`prompt`、`schedule`、`hour`、`minute`、`weekdays`、`every`（见下面"报告和监控都由 AI 判断"）；`targets`、`keywords`、`platforms`、`channels`（2026-12-11，见"报告 / 监控模式"）；`schedule_asked`、`suggested_question`（任务 #46、#52）；**只放在消息顶层** `monitor`（从这张卡片建的、现在还在的监控；没建过或已删除都是 `null`，任务 #52） | 建议设成监控的卡片（排在它跟着的回答后面；网页上每张各自独立、只在卡片上手动改，见"报告 / 监控模式"第 11 条）；`payload` 是保存后的草稿（见 1 节「任务 #52」）；缺 `subject` 或 `prompt` 时不显示 |
| `report_request` | — | 不显示 |
| `report` | `report_id`、`kind`、`subject`；**只放在消息顶层** `report`（读取时的报告状态，见下面"报告骨架"；不放进 `payload`） | 报告卡片：按 `report` 显示状态和按钮；状态和正文再用 `GET /reports/:report_id` 读 |
| `report_followup` | `follow_ups`（没有时按换行拆 `content`） | 追问建议 |

**报告 / 监控模式**（第二版，owner 2026-12-12 确认，任务 #23；替换 2026-12-11 的「三个模式、回答后附卡片」）。像「生成图片」：点了「报告」或「监控」，用户只管描述。报告：看得出要分析谁就直接生成，看不出 AI 只追问一句，开始生成就退出报告模式。监控：出一张填好默认值的卡片，卡片一出来就退出监控模式；用户在卡片上确认或改，点了才建。

**按钮名称（owner 2026-12-15）**：输入框下面两个按钮的文字改成「生成报告」「创建监控」（英文 "Create report" / "Create monitor"）。本节和下文说的「报告」按钮、「监控」按钮就是这两个；用户消息气泡上的小标签仍是「报告」「监控」，侧栏和页面名称、监控卡片上的「建监控」按钮都不变。

规则（以这 8 条为准；第 6 条按 2026-12-14 的第 11 条改过，见下）：

1. 输入框下只有「报告」「监控」两个按钮，没有「问 AI」按钮：点一下进入、再点一下退出；两个都不选就是普通问 AI（和以前一样）。提示字跟着变。
2. 硬模式：选了模式就不回答问题，每句话都当成描述。
3. 报告不让用户选产品还是赛道，对用户只有「报告」。
4. 报告模式：看得出要分析谁就发送后直接开始生成，不出确认卡片、不倒计时。看不出时 AI 只问一句「分析谁」并附一两个例子（如「想看哪个产品，或者哪一类产品？比如 notion.com 或 AI 笔记工具。」），只问缺的这一样；用户答了就直接生成，不再确认第二次；这一问不扣点。
5. 报告一开始生成，「报告」按钮自动熄灭、回到问 AI；还在同一个对话里，下一句是普通追问（5 点）。想再出一份再点一次「报告」。AI 追问的那一轮还没开始生成，按钮保持亮着。
6. 监控模式：发送描述后出一张填好默认值的卡片（盯什么、关键词、在哪看由 AI 按描述填；多久一次默认每天 9:00；推送到默认已连上的渠道），卡片上可改，点「建监控」才建，「更多设置」进现有表单。**卡片一出来「监控」按钮就熄灭、回到问 AI**（第 11 条）。监控没说盯什么时只问一句「想盯什么」（问法同第 4 条），这一轮按钮保持亮着。
7. 飞书群：`@机器人 /report 描述` 直接生成（规则同第 4 条）；`@机器人 /monitor 描述` 回一张确认卡片（后端做，前端不涉及）。
8. 扣点：报告写完 20 点；建监控不扣、每次运行 5 点；追问、出卡片都不扣。这两个模式下不再有 5 点的回答。

**第 11 条（owner 2026-12-14 定，替换第 6 条和第 10 条里「网页上卡片没点时按钮保持亮着、接着说的话用来改卡片」的部分）：网页上，监控卡片一出来，监控模式就结束。**

- 卡片出来的那一轮，`run.completed` 带 `mode_done: true`（和报告开始生成时一样），「监控」按钮熄灭，回到问 AI。只有还在追问「想盯什么」、卡片还没出来的那一轮，按钮保持亮着。
- 卡片一直有效：不管之后切去哪、聊了什么、刷新没刷新，没建的卡片上「建监控」「更多设置」一直在，各项一直能手动改；点了「建监控」变成「已建」。对话里每张没建的卡片（包括旧的、不是最新的）都这样，各自独立。建好的卡片标「已建」；没建的不加标签（2026-12-15 owner 去掉了「草稿」）。
- 网页上不再有「用一句话改卡片」：卡片出来后用户说的话，不选模式就是普通问 AI（5 点）；再点「监控」说话就是一件新的事，出一张新卡片（只用这句话；没说清盯什么才参考上文、只取最近聊的一个对象；不读、不改、不混入之前没建的卡片）。之前没建的卡片原样留着，都能建。
- 飞书群完全不变：`/monitor` 出卡片后，在同一串里回一句话改卡片照旧保留（飞书卡片上没法直接改）。「用一句话改卡片」只由飞书那一串里的回复触发。
- 原则：能用手点的地方用手点，点不了的地方才用说的。

**第 13 条（owner 2026-12-14 定，改回第 11 条里「网页上不再用一句话改卡片」的一部分）：网页问 AI 里可以用一句话改最新的那张监控草稿卡片。** 监控模式仍是卡片一出来就结束（第 11 条不变）；回到问 AI 之后，AI 多一个「改草稿卡片」的能力：

- 只改这个对话里**最新的那张未建的监控卡片**，改哪张由后端程序定；没有草稿卡片时没有这个能力。~~已建的监控不改，AI 明说「已建的监控请到[监控页](/monitors)修改。」并给链接。~~（任务 #54 起已建的监控在对话里直接改，见下面「任务 #54」；暂停、恢复、立即运行、删除仍只回监控页链接。）对话里的 Markdown 认站内链接（2026-12-14 联调后）：只认以单个 `/` 开头的路径，用站内跳转（同一标签页、不整页刷新）；`//` 开头、带反斜杠、`javascript:` 等一律不当链接，只显示文字；外部 http(s) 链接照旧新标签页打开。
- 回应由后端程序按改动前后的差异写（「已把卡片改成每周一 09:00。」，多项列出；和现在一样时「卡片已经是每周一 09:00，没有变化。」），和飞书同一套拼法。只改了草稿的这一轮 0 点；同一句里还问了别的，照常回答扣 5 点。
- 卡片原地更新（同一条消息）。前端只把这次改动的几项换成新值，用户在卡片上手动改过、还没建的其他项保留；改动的几项短暂高亮（约 2 秒）。刷新后以后端存的草稿为准。
- **接口（2026-12-14 后端已按此实现）**：这一轮在流里发 `monitor.offer`，`message_id` 是那张草稿卡片的消息 id，带卡片改后的全部字段，另带 `changed: string[]`（改了的卡片字段名：`targets`、`keywords`、`platforms`、`channels`、`schedule`、`hour`、`minute`、`weekdays`、`every`、`subject`、`prompt`；时间相关的几个前端合成「多久一次」一项；和现在一样时为 `[]`；有改动但名字前端都不认识时，整张卡片换成新值）。前端收到：对话里有这张卡片、还没建、事件带 `changed` 数组时，原地换成新值（只换 `changed` 的那几项），并把这一轮的回答记成「改卡片」；同一个改动重放不重复应用。不带 `changed` 的同一张卡片（比如出卡片那一轮的事件重放）仍然不动。回应照常是 `message.completed` 的文字（后端程序写，如「已把卡片改成每周一 09:00。」「卡片已经是每周一 09:00，没有变化。」「卡片没有变化。推送渠道没有改：飞书还没连上。」；既改卡片又问了别的，**12-17 起（D7）程序那句在前**（没有变化、没改成的原因、要用户选哪一个也都在前），空一行再是模型的回答，流式和刷新后顺序一致，照常扣点；前端按后端给的文字原样显示）。这一轮的 `run.completed` 带 `card_edit_message_id`（被改卡片的消息 id），存下的这条助手消息 `payload.card_edit_message_id` 也有一份；前端据此认出这一轮（实时和刷新后都一样），`credits_charged` 为 0 时回答下面写「没有扣点」（"No points used"），扣了点照常写「本次用了 N 点」。
- **后端定下的细节（2026-12-14）**：`changed` 的值只用卡片 `payload` 的字段名：`subject`、`targets`、`keywords`、`platforms`、`channels`、`schedule`、`prompt`（`hour`/`minute`/`weekdays`/`every` 都算 `schedule`；改了盯什么时 `subject`、`prompt` 也在里面）。没改动任何一项时照样发一次，`changed: []`。说的是已建的监控、或对话里没有草稿时不发 `monitor.offer`，只回一句固定的话加监控页链接。存下的 `monitor_offer` 消息同步更新（`content` 和 `payload`），`payload.mode_done` 保留。
- 飞书不变。

**下一批（任务 #46，2026-12-15，叠在未登录改版上）：联网搜索全开 + 监控小改 + 比较直接生成 + 弹窗一个框**（约定见协调者的 batch46-contract）。前端要的接口：

- **A. 网页搜索那一步**：问 AI（含未登录）、报告、监控运行、读监控描述都开模型自带的网页搜索。前端不加新事件：网页搜索照常是一个步骤，`tool.started` / `tool.completed` 的 `tool` 为 `web_search`（显示名「网页搜索」/ "Web search"），`detail` 是搜的词（纯文字，或 `{"query": "…"}`，前端取 `query`）。**搜的词在 `tool.completed` 的 `detail` 里**（`tool.started` 时还不知道搜什么，`detail` 为空），前端以 completed 的为准，进行中只显示「网页搜索」；和其他步骤同一样式、同一个计数（「网页搜索 · nichepop 官网 · 第 1 次」）。**可选** `urls: string[]`：这次搜索找到的页面（`tool.completed` 的 `data` 里，和存下的回答 `payload.steps[].urls`），前端在这一步下面列出这些页面（站点加路径，可点，只认 `http(s)://`，去重，最多 8 个）；拿不到就不给，步骤照常显示。**被挡住的搜索**（联调后，后端定的）：这次运行的搜索次数到上限，或服务商没有搜索 / 出错时，那一步的 `tool.completed` 带 `error: "limit" | "unavailable"`（`detail` 仍是搜的词，没有 `urls`）；存下的 `payload.steps[]` 里这一步 `status: "error"`，另带 `refused: "limit" | "unavailable"`。前端不打勾，右边写「已到上限，没有搜」/「搜索暂不可用」（英文 "limit reached, not searched" / "search unavailable"）；存下的只有 `status: "error"`、没有 `refused` 时写「没有搜」。**同一页面只出现一次**：`urls` 按去掉 `#锚点` 后的网址去重；回答的来源（12-17 起，#64）再把 http/https、`www.`、主机大小写、末尾的 `/`、`utm_*` 等跟踪参数不同的看成同一页（留第一个），同站不同页面仍都列。回答引用的网页照旧走 `source.added` / `payload.sources`（回答下面「来源」）。报告的「数据来源」里 `web_search` 也已有显示名。
- **B. 监控卡片和新建监控页的「盯什么」**：`targets[].domain` 有值时，标签写成「名字 · 网址」（`Copilot · github.com`）；网址已经包含名字时只写网址（`nichepop.app`、`vercel.com`，任务 #52，见下面）；没有网址只写名字。没有单独的网址栏。改法：删掉标签重新输入，输入网址（`nichepop.app`、`https://www.nichepop.app/x` 都行）得到「nichepop · nichepop.app」，输入名字就只有名字。前端把 `domain` 整理成主机名（去掉协议、`www.` 和路径），不像网址的丢掉。建监控时 `targets` 照旧带 `{ name, domain? }`。
- **B. 频率被换**：做不到的频率由后端程序换成最接近的支持频率，卡片数据另带 **`schedule_asked: string`**（用户原话要的频率，如「每 5 小时」「每天早晚各一次」，按用户的话写，最长 60 字；没换时不给）。`schedule`、`hour`、`minute`、`weekdays`、`every` 是换后的值。网页卡片上前端写一句「不支持每 5 小时，已改为每 6 小时。」（任务 #52 起写在卡片标题下面的浅色提示框里，不再是「多久一次」下面的灰色小字；飞书卡片上这句由后端写）（英文 "Every 5 hours isn't supported; changed to every 6 hours."），后半句按卡片现在的频率拼；用户在卡片上手动改了频率后这句话不再显示。`monitor.offer` 事件和存下的 `monitor_offer` 消息 `payload` 都带。**字段名是前端先定的**，后端如果要换名字，前端只改 `lib/data/ask-intents.ts` 的 `SCHEDULE_ASKED` 一处。
- **C. 比较直接生成**：「Figma 和 Sketch 选哪个」不再先确认，直接 202 / `report.started`；报告和卡片的标题就是后端给的 `subject`（前端原样显示），请写用户说的产品名「Figma 和 Sketch」（英文 "Figma and Sketch"），报告正文的 `query` 同样写它（报告页正文标题用它）。前端不用改。
- **D. 报告页弹窗只有一个框**：见 2 节 `POST /reports` 的 409 `ASK_SITE`。

**任务 #52（owner 2026-12-16，前后端一起改）**

- **「盯什么」标签不重复**（前端，固定规则）：网址已经包含名字时只显示网址。比较时忽略大小写、空格和标点；名字等于网址、或等于网址第一段（去掉 `www.`）都算包含：`nichepop` / `nichepop.app` / `NichePop` + `nichepop.app` → 「nichepop.app」，`Vercel` + `vercel.com` → 「vercel.com」。对不上时两段都留：`Copilot` + `github.com` → 「Copilot · github.com」。没有网址只显示名字。只是显示：存的 `name`、`domain` 不变。卡片、新建/编辑监控页、监控详情同一规则（`lib/data/monitor-targets.ts` 的 `targetParts`）。
- **频率被换的说明写在一眼能看到的地方**（前端）：新建监控页第 2 步，接在顶部 AI 分析框（✦ 和 `summary`）里 `summary` 后面；问 AI 卡片写在标题下面的浅色提示框里。用户手动改了频率后不再显示。
- ~~**建议标题 `suggested_question`**~~（任务 #52 加，**任务 #54 去掉**）：前端不再读、不再用；建监控时 `question` 一律是用户原话。名字下面那一行改显示 `settings.description`（见下面「任务 #54」）。
- **卡片上的改动保存下来**：`PATCH /agent/platform/conversations/:conversationID/messages/:messageID`，只有对话主人能改。
  - 报告卡片（`report_offer`）请求体 `{ "subject": "新的名字" }`，按生成报告的规则校验。
  - 监控卡片（`monitor_offer`）请求体 `{ "monitor": <和 POST /reports/monitors 一样的 body，不含 offer_message_id> }`，按建监控的规则校验。后端把它写回卡片 `payload` 的原格式：`subject`、`prompt` 不变；`targets`、`keywords`（空就存 `[]`）、`platforms`、`channels`、`schedule`、`hour`、`minute`（hourly 不写）、`weekdays`、`every` 换成改后的；频率和原来不一样时去掉 `schedule_asked`、`suggested_question`，一样就保留（问 AI 里一句话改卡片频率时同样）。`name`、`question`、`timezone`、`locale` 不进 `payload`。
  - 成功 200：`{ "message": <这条消息，和 GET …/messages 的 items 一项同样结构，payload 已是改后的> }`。错误：404（不是这个人的对话 / 消息不存在 / 不是这两种卡片）；400 `INVALID_CARD`（校验不过）；409 `CARD_USED`（已建了监控且还在 / 已生成了报告且还在）。
  - 前端：卡片上每次手动改完，停 0.7 秒再存（连续改动合并成一次）；切到别的对话、离开页面时把还没存的立刻发出；点「建监控」前先存完，点「生成报告」前先发出。卡片本身不合规时（没有盯什么、没选平台、每周没选日子、比套餐允许的更频繁）先不存。保存失败时卡片上写「卡片上的改动没保存上，刷新后会变回原来的样子。」和「重新保存」。改动先显示在页面上（切走再回来立刻是改后的），读对话时以后端 `payload` 为准。
  - 未登录：前端每次改动写进本地这一轮的 `card_edits`，重新显示时按它覆盖卡片；导入时后端照旧校验并应用。后端不加接口。
  - 推送渠道全部取消时存 `channels: []`，读回来照原样显示（不推送）。新出卡片时后端读不到已连渠道就给 `["email"]`，所以 `[]` 只表示用户选了不推送（联调后定）。
- **建出来的监控 / 报告被删后，卡片回到没建 / 没生成的样子**：删监控时后端解除卡片和监控的关联，读对话时指向已不存在监控的旧关联也当作没建，`monitor` 是 `null`。删报告（生成中、已停止、已完成都一样）后 `report_offer` 的 `report_id` 是 `""`；对话里那条 `type=report` 的消息仍在，`report: null`，前端不显示它（任务 #54 起：不是从 `report_offer` 生成的，在原位置显示「生成报告」卡片，见下面「任务 #54」）。卡片显示保存的草稿，可改、可再点「建监控」/「生成报告」（带同一个 `offer_message_id`，后端关联到新的；再生成照常扣点）。不再显示「这个监控已删除。」「这份报告已删除。」。

**任务 #54（owner 2026-12-16）：问 AI 里直接改已建的监控；删后卡片回到新建**（替换第 13 条里「已建的监控请到监控页修改」）

- **已建卡片读监控**：`monitor_offer` 消息顶层 `monitor` 是完整的监控对象（和 `GET /reports/monitors/:id` 同结构，含 `settings`、`status`、`paused_reason`、`actions`、`updated_at`、`settings_version`）；没建或已删是 `null`。卡片显示名称、「已建」、状态，以及盯什么（同 `targetParts` 规则）、关键词、关注（`settings.description`，空就不显示这一行）、在哪看、多久一次、推送到，都是监控现在的设置，和「去监控页」。不读卡片自己存的草稿。页面打开期间监控列表是刚读的时，按 `settings_version`（再按 `updated_at`）取较新的一份，状态取列表的；列表里没有就当已删，卡片回到草稿，草稿从监控删前的设置开始。旧的简短快照（`{ id, name, schedule, status }`）前端仍认，只显示频率和状态。
- **一句话改已建监控**：这一轮流里发 **`monitor.updated`**，data `{ monitor: <完整监控对象>, changed: string[], message_id?: <这个对话里指向它的最近那张 monitor_offer 卡片 id> }`。`changed` 取值 `targets`、`keywords`、`platforms`、`channels`、`schedule`（含 `hour`/`minute`/`weekdays`/`every`/`timezone`）、`name`、`description`；没变化为 `[]`；名字前端都不认识时全部亮。前端：有对应卡片（`message_id`，没给就找最近一张建成这个监控的卡片）就原地换成新的监控，改过的项亮约 2 秒；没有就在这一轮回答下面出一张已建卡片（同一个监控只在最近改它的那一轮下面出一张）。**后端 #279 起**，改的监控在这个对话里没有卡片时（按名字改、同名点选后改），后端在回答下面存一张真正的 `monitor_offer` 卡片并和监控关联：流里顺序是 `message.completed` → `monitor.offer`（新的 `message_id`，带卡片字段，另带 **`monitor`**：完整监控对象）→ `monitor.updated`（`message_id` 就是这张新卡片）→ `run.completed`。前端收到带已建 `monitor` 的 `monitor.offer` 时，在回答下面插一张已建卡片，接着的 `monitor.updated` 让改过的项亮起；刷新后它是排在回答后面的普通 `monitor_offer` 消息，位置不变；监控删除后它的 `monitor` 为 `null`、`payload` 是删前设置，卡片回到可以再建的新建草稿。回答 `payload.monitor_edit.card_message_id` 有值时，前端只认那张卡片，不再按回答自己画；没有它的旧回答照旧在回答下面画。同一事件重放只算一次。`run.completed` 带 `monitor_edit_id`（监控 id）；没收到 `monitor.updated` 时前端也重读监控列表。存下的回答 `payload.monitor_edit = { monitor_id, changed, card_message_id? }`，读对话时这条回答顶层带 `monitor`（完整对象，删了 `null`，`null` 时回答下面不出卡片）。只改监控的一轮 0 点，回答下面写「没有扣点」。回应文字由后端程序写，前端原样显示。改监控页上打开着的这个监控、监控列表在收到后重读。
- **多个同名**：普通回答带 `quick_replies`（文字由后端保证唯一，如「Notion · 每天 09:00」「Notion · 每周一 09:00 · notion.so」），前端用现有的选项按钮显示，点了按问 AI 原样发回。前端不加新控件。
- **「生成报告」模式的报告删后**：`type=report` 消息仍在，`payload` 保留 `kind`、`subject`、`report_id`（已删的 id），顶层 `report: null`。这份报告不是从对话里的 `report_offer` 生成的（看 `report_request.payload.offer_message_id`）时，前端在这条消息的位置画一张「生成报告」卡片，主题不变、可改（改了用 `PATCH …/messages/:id { subject }` 存到这条消息上）。点「生成报告」带 `offer_message_id = 这条 report 消息 id`，后端把这条消息原地改指新报告（`payload.report_id` 换成新的，顶层 `report` 是新报告），不新建卡片消息，所以对话里只有一张。从 `report_offer` 生成的报告删后照旧回到那张 `report_offer` 卡片。
- **监控描述**：名字下面那一行（监控页列表、监控详情、运行页）显示 **`settings.description`**（不带频率；后端从 `question` 算，旧监控读时现算，算不通给 `""`，前端就不显示这一行）。前端 `POST` / `PUT` 都不带 `description`；`PUT` 时 `question` 变了后端按新的重算。
- **监控页保存不覆盖别处的改动**：监控对象带 **`settings_version`**（整数，只在设置改了时 +1；运行、调度、暂停、恢复不变）。编辑页等读到最新的监控才打开表单，保存时 `PUT /reports/monitors/:id` 带 **`base_settings_version`**（打开时的值）。不一致后端回 **409 `MONITOR_CHANGED`**，`data` 里带 `monitor`（最新完整对象；没带前端自己 `GET` 一次）。前端不保存，表单换成最新内容，在表单上方醒目地写「这个监控刚在别处改过，已显示最新内容，请再改一次。」（英文 "This monitor was just changed elsewhere. Showing the latest; please make your change again."）。

**第 15 条（owner 2026-12-15 定，改第 12 条的 c；任务 #34）**：只说产品名、没给网址时，AI 一定去搜网站；**搜到就直接生成**，不再问「是要分析 X（x.com）吗？」，报告上显示搜到的网址（用户看到不对会自己纠正）。仍要先确认的：搜索没有明确结果、只是模型自己给出的网站（如「是要分析 Statusly（statusly.io）吗？」）；几个产品没有主次、只能归成品类；对象从上文来；同一对象已有报告。有主要对象的比较（如「Linear，对比 Jira」）搜到网站也直接生成，报告照样写对比。网页报告模式、报告页弹窗、飞书一致。前端不用改：直接生成时，报告模式照常收到 `report.started`，弹窗直接收到 202。

**第 14 条（owner 2026-12-15 定，改第 12 条的 d 和比较两处；任务 #34）**：
- AI 不认识、又找不到网站的产品：不再猜品类，问一句「没找到 nichepop 的网站，发一下网址，或者说一句它是做什么的。」（0 点）。回网址就直接生成；回「它是做什么的」先确认一句「按『…』这一类来写，可以吗？」再生成；仍看不出就回到「分析谁」，不反复问。
- 比较：有主要对象的按那个产品写，没有主次的按品类写；确认句都写出和谁比。
- **网页报告模式**：这一问是一条普通助手消息（`payload.clarify` 为 `mode:report-site`），`mode_done: false`，不加新控件，用户直接在输入框回答。「报告」按钮保持亮着，刷新后也亮着（这条回答没有 `mode_done`，前端原有的判断就这样认，不读 `clarify`）。
- **报告页「新建报告」弹窗**：见 2 节 `POST /reports` 的 409 `ASK_SITE` 和 `compare_with`。

**第 12 条（owner 2026-12-14 定，替换「只给产品名时网站是猜的、产品还是赛道由 AI 选，暂时不管」，细化第 9 条）：报告里，用户原话里有的直接用；AI 推断出来的，先确认一句再生成。** 要不要确认由固定规则决定（后端判定），不看 AI 有没有把握：

- 直接生成：a. 这句话里写了网址或域名（notion.com）；b. 写了一类产品，且品类名能在原话里找到（整理空格、大小写、去掉「这类 / 这种 / 软件怎么样」等虚词后），如「AI 笔记工具」「AI 番茄钟这类软件怎么样」。
- 先确认一句（0 点，「报告」按钮保持亮着）：c. 只写了产品名，网站是模型自己给的、没有搜索佐证 →「是要分析 Statusly（statusly.io）吗？」（2026-12-15 第 15 条起，搜到网站的直接生成，不再确认）；d. 找不到网站，AI 按名字猜了品类 →「没找到 nichepop 的网站，按『利基市场调研工具』这一类来写，可以吗？」；e. 品类名是 AI 归纳的、不在原话里 →「按『团队笔记工具』这一类来写，可以吗？」；f. 对象是从对话上文取的（第 9 条）→「是要生成 X 的报告吗？」。
- 确认句固定带两个选项「是，生成」「换一个」（英文 "Yes, write it" / "Something else"，和后端一致）。点「是，生成」→ 按确认句里的对象开始生成，不再读一遍、不再确认第二次；点「换一个」→ 问「分析谁」；不点、直接又说一句 → 当成新的描述，从头按本条判断。看不出对象 → 问「分析谁」（第 4 条，不变）。
- 三个入口同一套规则：网页报告模式、报告页「新建报告」弹窗（下面 2 节 `POST /reports`）、飞书 `/report`（后端做）。不受影响：问 AI 模式下 AI 建议的报告卡片、飞书「要生成报告吗」卡片、重新生成、监控。
- 确认句里对象的写法让用户看得懂：产品带网站，品类用品类名；不出现「产品报告 / 赛道报告」。
- **网页报告模式怎么接**（后端定的，没有新字段）：确认句就是第 9 条那条助手文字消息：`message.completed` 带 `quick_replies: ["是，生成", "换一个"]`（存下的在 `payload.quick_replies`，`payload` 里另有后端自己用的 `clarify: "mode:report-confirm"`、`confirm_kind`、`confirm_subject`，前端不读），`run.completed` 的 `mode_done: false`、`credits_charged: 0`。前端显示成回答下面的两个小按钮（只在最新一轮下面），点了等于在报告模式下发送这段文字，后端据此开始生成（照常 `report.started` + `mode_done: true`，按钮熄灭）或问「分析谁」。刷新后选项还在，按钮还亮着（那条回答没有 `mode_done`）。选项的文字按 `locale` 写，前端原样发回，后端按上一轮的确认认它。

用户看得到的地方不再出现「产品报告 / 赛道报告」字样和类型选择：对话里的报告卡片（含问 AI 模式下 AI 自己建议的那张，它保留「点了才生成」，卡片上只能改对象，`kind` 用建议卡自己的）、报告页「新建报告」弹窗（一个输入框，见 2 节 `POST /reports`）、报告列表的标签和类型筛选、报告页和报告正文开头的类型名（都写「报告」）。旧的关键词、想法报告照旧显示自己的类型名；旧报告照常打开。

接口（前后端一致）：

- **发问带模式**：`POST …/conversations/:id/messages` 入参 `mode`：`"report" | "monitor"`，普通问 AI 发 `"ask"`（不传也按 `ask`）。存在用户那条消息上，读对话时用户 `text` 消息**顶层**带 `mode`（前端也认 `payload.mode`；不认识的值按 `ask`）。气泡里带小标签「报告」/「监控」（问 AI 不带）。
- **报告模式一轮的结果只有两种，都由后端判定、0 点**：
  - **开始生成**：后端在这一轮的流里依次发
    1. `report.started`：`{ message_id, report_id, run_id, kind, subject }`。`message_id` 是存下的 `report` 消息的 id（刷新后读到的是同一条），`run_id` 是报告自己的运行（前端像打开对话时读到生成中的报告卡片一样，从头读它的事件），`kind` 只给内部用、不显示。前端收到后立刻在这一轮下面插入报告卡片（同一个 `message_id` 或同一个 `report_id` 已在对话里时不再插，比如同主题正在生成而指向已有那份）。之后照报告骨架走（9 条）。
    2. `run.completed`：`data` 带 `message_id`（报告卡片那条）、`report_id`、`mode_done: true`、`credits_charged: 0`。前端据此熄灭「报告」按钮（用户在这期间已经换到「监控」的不动）。
    - 这一轮没有 `message.completed`、不存文字消息（同下面"只有卡片、没有文字的一轮"）。
    - **兜底**：收到 `mode_done: true` 却没收到 `report.started` 时，前端重新读一次这个对话，报告卡片照样出现。所以后端最少只要存好 `report` 消息并给 `mode_done`，`report.started` 让卡片不用等重新读取。
  - **追问**：一条助手文字消息（照常发 `message.completed`），`run.completed` 的 `mode_done: false`，按钮保持亮着。
  - **同对话同主题的报告正在生成**：发一句文字（`message.completed`），`run.completed` 带 `mode_done: true` 和已有那份的 `report_id`，不发 `report.started`。按钮熄灭；那份报告的卡片已在对话里，前端不重读对话。**存下的这条助手文字消息在 `payload` 里带 `mode_done: true` 和 `report_id`**（2026-12-12 少见情况联调 B-4，前端也认消息顶层 `mode_done`），刷新后前端据此让按钮保持熄灭；追问轮、点数不够轮不带或为 `false`。
  - **点数不够**：一条文字（`message.completed`）+ `run.completed`（`mode_done: false`），两者都带 `refused: { code: "INSUFFICIENT_CREDITS", need, balance }`。前端显示文字，下面给「获取更多点数」按钮，按钮保持亮着。发问时就被拒（402）的照旧。
- **监控模式**（2026-12-14 第 11 条）：每一轮监控模式的话要么出一张**新的** `monitor.offer` / `monitor_offer` 卡片（字段见下面"监控卡片预填"和"`monitor.offer` 事件"），要么只追问一句「想盯什么」。
  - **出卡片**：发 `monitor.offer`（带新的 `message_id`），不发 `message.completed`；`run.completed` 带 `message_id`（卡片那条）、`credits_charged: 0`、`mode_done: true`。**存下的这条 `monitor_offer` 消息 `payload` 里带 `mode_done: true`**（和报告模式那条文字消息的 `payload.mode_done` 一样；前端也认消息顶层 `mode_done`），刷新后前端只按它判断按钮熄灭。前端在这一轮下面插卡片，熄灭「监控」按钮（用户在这期间已经换到「报告」的不动）。收到 `mode_done: true` 却没收到 `monitor.offer` 时，前端重新读一次这个对话（同报告的兜底）。
  - **追问**：一条助手文字消息（`message.completed`），`run.completed` 的 `mode_done: false`，按钮保持亮着。
  - **飞书 `/monitor` 那一串建的卡片**：`payload` 不带 `mode_done`，照旧可以在飞书里回一句话原地改。后端 #255 起群里的对话不在网页上（旧的群对话由迁移标上，同样看不到），网页打不开这一串；原来「从网页打开这一串接着说、在网页上点这张卡片建监控」的处理前端留着不删，但用不到了。
  - **监控模式的话不改已有卡片**：每句监控模式的话出新卡片；不带 `changed` 的同一张卡片（比如事件重放）前端不动、也不再插一张。问 AI 里一句话改最新草稿卡片见第 13 条（带 `changed`）。重新读对话时卡片按后端存的值重来。
- **「建监控」**：沿用 `POST /reports/monitors`，带 `offer_message_id`（见下面），请求体用卡片上当前显示的值（用户手动改过的就是改过的）。后端不看对话状态，同一张卡片重复点返回同一个监控。成功后卡片变「已建」，不需要后端字段；按钮在卡片出来时已经熄灭，建监控不再改按钮。对话里任何一张没建的卡片都能建，每张带自己的 `offer_message_id`。
- **打开已有对话时按钮的状态**（刷新后不变）：看最后一条用户消息的 `mode`：`report` 且它后面有报告卡片，或它后面的助手文字消息带 `mode_done: true` → 已结束，问 AI；`monitor` 且它后面有监控卡片（建没建都算；新卡片的 `payload` 带 `mode_done: true`，第 11 条之前存下的老卡片没有这个字段，也算——2026-12-14 联调后定，飞书建的对话不会在网页出现，不考虑），或它后面的助手文字消息带 `mode_done: true` → 问 AI；`monitor` 且它后面什么都没有、它前面已经有监控卡片（#254 之前「监控模式里一句话原地改上面那张卡片」的旧对话，那一轮不存任何消息）→ 也算结束，问 AI；其余按那条消息的 `mode`（AI 还在追问时、回答还在生成时保持亮着）。新对话是问 AI。从首页等处带问题打开（`/ask?q=`）按问 AI 发。用户在对话内容加载完之前点过按钮的，加载完成后不覆盖他的选择。
- **新对话发出第一句时**：拿到对话 id 后、发出这句话之前，前端就把地址改成 `/ask?c=<id>`（直接改浏览器地址，不等页面跳转完成），所以发送后马上刷新也停在这个对话里（少见情况联调 B-1）。**2026-12-14 联调后**：地址用不带状态的 `history.replaceState` 改，页面马上跟着换到这个对话，不再另外调 `router.replace`（它要等服务器，慢的时候几秒才到，期间页面停在空白新对话，还可能在用户点了「新对话」之后才到、把页面拉回旧对话）。已经在问 AI 里时，点「新对话」或左侧的某个对话也是这样马上换，之后发的话进屏幕上的那个对话；去新对话时模式回到问 AI。
- **追问选项** `quick_replies: string[]`（2026-12-11 起，可选）：实时在 `message.completed` 的 `data` 里；存下的回答在 `payload.quick_replies`。前端显示成回答下面的小按钮，点了等于在那句提问的模式下发送这段文字；只在最新一轮的回答下面显示。第二版的追问不要求给选项。
- **程序写在最前面的问句** `lead_text: string`（复测后第二批约定第 1 条，2026-12-18，可选）：一句话里既改监控又提问、或要用户在同名监控里点一个时，程序写在回答最前面的那段（`content` 开头的原样前缀，不含后面的空行）；后面还有模型回答时才给，只改监控不提问、或程序写了整段回答时不给。存下的回答在 `payload.lead_text`（前端也认消息顶层）；实时时 `message.completed` 的 `data` 里带同名字段。流式时程序那段的 `message.delta` 带 `program: true`（点选同名监控后补发的那段也带），前端流式中把带标记的文字放在最前（即使它晚于模型的文字到达）；完成后只以 `lead_text` 为准（没给就没有）。前端：有 `lead_text` 且有 `quick_replies` 时，先显示 `lead_text`，紧接着是选项按钮，再显示其余回答；没有 `lead_text`（或 `content` 不是以它开头）时按钮照旧在最下面。流式中：见下一条（复测后第三批起选项随问句一起到）；完成后和刷新后一样。只改监控不提问、没有选项时显示不变。
- **同名监控的选项随问句一起到**（复测后第三批约定第 2 条，2026-12-18，可选）：程序写出「要改哪一个」问句的那条 `message.delta`（带 `program: true`）上同时带 `quick_replies: string[]`（按钮文字）和 `monitor_choices: [{label, monitor_id?, message_id?}]`（结构同完成后存下的 `payload.monitor_choices`）；只在要用户选同名监控时出现，其余 delta 不带。前端收到就把按钮画在这段问句下面（读 `quick_replies`，没有时用 `monitor_choices` 的 `label`），回答其余部分接着往下写；回答写完前按钮显示但点不了（和输入框一样，等这一轮写完或停止），写完即可点，点了把文字作为下一条消息发出。`message.completed`（`quick_replies`、`lead_text`）和刷新后的 `payload` 不变；**完成后以 `message.completed` 为准**替换流式时的按钮，同一组不会画两遍，完成时没带就不显示；一轮没有 `message.completed` 就结束时，流式时的按钮和文字一起丢掉。**停止或失败**（后端 #288）：问句之后被停止或失败的回答，存下的 `payload` 里照样带 `quick_replies`、`monitor_choices`（另有 `monitor_choice_sentence`，后端点选时用，前端不读；流式 program delta 也带它）；前端在已停止 / 失败的回答下照样显示这组按钮并且可点（点了照常把文字作为下一条消息发出）。流式时收到 `run.canceled` / `run.failed`，已画的按钮和问句保留；刷新后以存下的消息为准，存下的有选项就画。
- **只有卡片、没有文字的一轮**（后端 #232）：不发 `message.completed`，也不存文字消息；`run.completed` 的 `message_id` 是卡片消息的 id，`credits_charged` 为 0。这一轮模型可能先流出一些 `message.delta`，后端不保存：**前端以 `message.completed` 为准**，一轮以 `run.completed` 结束却没收到过 `message.completed` 时，丢掉已经流出的文字，刷新前后一致。所有有文字的回答都必须发 `message.completed`。
- **问 AI 里 AI 自己建议的报告卡片**（`report.offer` / `report_offer`）：保留「点了才生成」。点「生成报告」照旧调 `POST …/conversations/:id/reports`，`kind` 是建议卡自己的（不显示、不能改），`subject` 是卡片上（可能改过的）值，另带可选 `offer_message_id`；后端优先按它关联建议卡。校验和错误码沿用：402 `INSUFFICIENT_CREDITS`、400（对象不能用）、409 `REPORT_SUBJECT_GENERATING`。点了之后报告卡片出现在建议卡原来的位置（建议卡收起），刷新后也一样：前端读 `report_request` 消息 `payload` 里的 `offer_message_id` 和 `report_id`，把那张报告卡片（连同它的追问建议）放到那张建议卡后面。
- **监控卡片预填**：`monitor.offer` 事件和 `monitor_offer` 消息的数据在原有 `subject`、`prompt`、`schedule`、`hour`、`minute`、`weekdays`、`every` 之外有：
  - `targets`: `[{ "name": "AI 笔记工具" }, { "name": "Notion AI", "domain": "notion.so" }]`，至少一个，最多 6 个（同 3.2）；
  - `keywords`: `string[]`，可以为空；
  - `platforms`: 3.3 的取值，句子里没说时给默认的；
  - `channels`: `["feishu", "email"]` 的子集，**只给已连上的渠道**。
  - `schedule_asked`（可选，任务 #46 B）：用户要的频率做不到、换成了最接近的支持频率时，用户原话的频率，见 1 节「下一批（任务 #46）」。
  - ~~`suggested_question`~~：任务 #54 起不再给，前端不读。
  `targets[].domain` 在卡片和新建监控页的「盯什么」标签里写成「名字 · 网址」，网址已包含名字时只写网址（任务 #46 B、#52）。
  四个字段**总是有**（后端 #232），可能是空数组。`targets` 为空时前端按 `[{ name: subject }]`；`platforms` 为空时按 `x、reddit、linkedin`；`channels` 照原样显示，空数组就是不推送（任务 #52 联调后：后端读不到已连渠道时给 `["email"]`）；完全没有这个字段（旧数据）时前端列出已连上的渠道（连接状态读到后去掉连不上的）。范围外的值前端丢掉。用户没说时间时 `schedule`、`hour`、`minute` 不给，前端按每天 9:00 预填。
- **「建监控」不新增地址**：直接用现有 `POST /reports/monitors`，请求体和表单新建时一样（`name` 是卡片的 `subject`，`question` 是 `prompt`，时区是浏览器的），带 `offer_message_id`。后端把卡片和监控关联，读对话时卡片的 `monitor` 快照照旧（见下面"卡片记住建出来的监控"）。错误沿用新建监控的：403 `MONITOR_LIMIT`（卡片上提示并给「升级套餐」）/ `TOO_FREQUENT`、402 `INSUFFICIENT_CREDITS`。没连上的推送渠道不能选。
- **「更多设置」**：进 `/monitors/new`，URL 带上卡片上的全部值（`lib/data/ask-intents.ts` 的约定），表单直接打开在确认那一步。

前端怎么显示：

- 输入框下面「生成报告」「创建监控」两个按钮（2026-12-15 前叫「报告」「监控」；亮着是浅色底加主色字），提示字："问点什么，如 Notion 的主要竞品有哪些？" / "描述想看什么，如 notion.com 的竞品和增长机会，或 AI 笔记工具这个方向" / "描述想盯什么，如 每天看 Reddit 上关于 AI 笔记工具的讨论"。输入框下面一行小字：问 AI 写普通回答的点数；报告模式写"报告写完扣 20 点 · 开始生成后回到问 AI"；监控模式写"建监控不扣点 · 每次运行 5 点 · 出卡片后回到问 AI"（2026-12-14 起，和报告的写法一致）。
- 报告卡片标题"报告 · 对象"（不再写产品报告 / 赛道报告），状态和按钮照报告骨架。
- 监控卡片待确认：标题"新建监控"（不加「草稿」标签，2026-12-15）；盯什么、关键词、在哪看、多久一次、推送到，按钮「建监控」「更多设置」，旁边"每次运行 5 点"。建好后卡片显示名称和标签「已建」、频率、正常/已暂停、去监控页。

**群里的对话不在网页上**（后端 #255，2026-12-14）：飞书群里的对话只在飞书里。对话列表和搜索不返回群里的对话，用群对话的 id 访问对话接口一律 404。群里生成的报告和建的监控照常在报告页、监控页。问 AI 页和连接与推送页的飞书提示照这个写。下面对话上的 `requested_by` 因此用不到了，前端读法留着不删。

**来自飞书**（2026-12-10 飞书重整，规则 4）：群里所有人都能问，扣 owner 的点数，网页上显示是谁问的。字段 `requested_by = { "channel": "feishu", "name": "张三" }`；网页上发起的没有这个字段或为 `null`；`name` 可能为空，空时只显示「飞书」。出现在：

- 对话列表（`GET /agent/platform/conversations` 的每一项）和 `GET /agent/platform/conversations/:id` 的 `conversation`：这串里第一个提问的人。前端在左侧"最近"的对话名后面显示「飞书 · 名字」。（#255 后列表里不再有群对话，这一条用不到。）
- 消息：用户提问（`type: text`、`role: user`）和 `report_request` 的 `payload.requested_by`。前端在提问气泡上方显示（`report_request` 不显示，见上表）。
- 报告：`GET /reports` 的每一行、`GET /reports/:id`。报告页的行上多一个「飞书 · 名字」标签，详情页标题上方的"类型 · 时间"后面跟「· 飞书 · 名字」。
- 前端读法集中在 `lib/requested-by.ts`：`channel` 不是非空字符串、或是 `web` 时当作网页发起。

**界面语言**（后端 #168）：发问和确认生成报告时，请求体带 `locale`（`zh` 或 `en`，当前界面语言）。报告的语言先看提问那句话，判断不出来才看它。Reports 页直接生成报告的 `POST /reports` 前端目前没有调用（报告都从问 AI 里生成），以后接上时同样带 `locale`。

**历史里的回答**（后端 #169，PR #175）：回答消息的 `payload` 存着这一轮的摘要，刷新页面或重新打开对话后，回答和刚问完时显示得一样。

```json
{ "status": "completed", "credits_charged": 1, "credits_refunded": 0,
  "sources": ["https://news.ycombinator.com/item?id=50361293"],
  "steps": [ { "id": "item_2", "tool": "nichepop.hn_search", "detail": "Raycast", "status": "done", "credits": 0 } ],
  "notices": [] }
```

- `status`：`completed`（完成）、`canceled`（用户停止）、`failed`（失败）。**没有 `status` 的是旧消息**，按以前的样子只显示文字。
- `error`：只在停止和失败时有，`{ code, message }`。前端按 `code` 显示原因（`TIMEOUT`、`PROVIDER_ERROR`、`MODEL_UNAVAILABLE`、`INTERRUPTED` 等，和实时的一样；`TIMEOUT` 而 `message` 是排队超时那句的，按排队超时显示，见下面"同时生成和排队"）；停止的一律显示"已停止生成"。没有 `code` 时，失败按 `PROVIDER_ERROR`、停止按 `CANCELLED` 显示。
- 停止和失败的回答，`content` 是停下前写出的半截，也可能是空的：前端照样显示这一轮（步骤、半截文字），下面跟"已停止"或失败原因、退回的点数和"重试"，不当成完整回答，也不因为文字是空的就藏掉。
- `steps[].urls`（可选，任务 #46 A）：网页搜索找到的页面，和实时 `tool.completed` 的 `urls` 一样，显示在这一步下面。
- `steps[].status`：`done`、`error`、`stopped`；缺了的按这一轮怎么结束补（完成 → 完成，停止 → 已停止，失败 → 失败）。`detail` 前端再缩短显示。
- `credits_charged`：完成的回答下面显示"本次用了 N 点"。`credits_refunded`：停止、失败时显示"已退回 N 点"。
- `notices`：和 `run.notice` 一样显示提示。
- 完成、没有文字也没有步骤的回答（用户明确要报告或定时，只出卡片）照旧不显示。
- `run.canceled`、`run.failed` 事件现在带 `message_id`（存下来的那条回答）。前端暂时不用它：同一轮在页面上已经有自己的那条回答。

**同时生成和排队**（后端 #156，PR #197）：

- **每个对话同时只有一个回答在生成；报告不占这个名额**（报告骨架第二步，见下）。一个对话在生成时，可以去别的对话提问、生成报告，互不影响；侧栏里正在生成的对话各自有转圈标记，只在排队的显示沙漏（只认得这次访问里打开或发起过的对话，对话列表接口不带进行中的状态）。
- **409 `BUSY` 只在同一个对话还有回答在排队或生成时返回**（例如两个标签页开着同一个对话；对话里只有报告在生成时不返回），带 `conversation_id`（就是这个对话）和 `run_id`。前端在回答的位置写"这个对话还有回答在生成，等它结束或停止它，再发送"，给"停止正在生成的回答"和"再试一次"；这条消息没保存、没扣点。同一页里这个对话有回答在生成时输入框本来就不能用（报告生成时可以用），碰不到。
- **全站同时运行有上限（默认 8 个，每账号 4 个），超出的排队。** 发问照常 202，`run.status` 是 `queued`。SSE 在 `run.created` 之后、`run.started` 之前发 `run.queued`：`{ "run_id": "…", "position": 3 }`，等满 2 秒才发，之后每前进一位再发（前 10 名内）。前端在回答（或报告卡片）的位置显示"排队中，前面大约还有 N 个"（N = position − 1；position 是 1 时写"排队中，排在最前面"），下面一行"同时生成的回答和报告到了上限，有空位后会自动开始；你自己还有回答或报告在生成时，会在它们之后开始。排队不扣点，可以随时停止"；位置是约数，文案不承诺精确，也不承诺时间。**排队有两种原因**：全站满了，或者这个账号自己已经有 4 个在跑（这时 `position` 可能一直是 1，后面别的账号先开始）。后端不告诉前端是哪一种，所以文案对两种都成立；以后要分开说，需要后端在 `run.queued` 和 `queue_position` 旁边加原因。收到 `run.started` 后换成正常的生成过程。
- **刷新页面后**：`GET …/conversations/:id` 的 `active_run` 排队时 `status: "queued"`，带 `queue_position`。前端立刻按它显示排队中，再从头重读事件跟上。刚建的任务是 `queued` 但还没有 `queue_position`（没等满 2 秒），按"正在准备"显示。
- **排队中停止**：照常 `POST …/runs/:id/cancel`，什么都没扣，显示"已停止生成。没有扣点。"
- **排队超时**（默认 10 分钟，回答）：`run.failed`、`code: "TIMEOUT"`，而且这一轮**没有收到过 `run.started`**（也没有步骤、文字、扣点）。前端把它当成另一种情况（页面内部的 `QUEUE_TIMEOUT`），写"同时生成的任务太多，排了很久还没轮到，这次没有开始。可以稍后再试。没有扣点。"，给"再试一次"；不显示"用时太长"，不显示错误码。历史里的回答没有 `run.started` 可看，前端按 `payload.error.message` 是后端排队超时那句（`too many replies and reports are being written…`）来认；后端改这句话时请告诉前端。
- **402 `INSUFFICIENT_CREDITS` 的 `balance`** 现在是扣掉这个账号其他进行中任务预留之后**可用**的点数。侧栏和输入框下面的余额来自 `GET /usage`，是整个余额，两边会对不上（例如侧栏"剩余 2 点"、402 的 `balance` 是 0）。所以前端拿两者的差说明：差大于 0 时写"点数不够：这次最多需要 5 点。你的余额里有 2 点留给了正在生成或排队的任务，现在可用 0 点。"；没差时只写"你现在可用 N 点"。排队中的任务轮到它时点数已被别处用掉，后端以 `run.failed`、`code: "INSUFFICIENT_CREDITS"` 结束（不带 `need`、`balance`），前端写"轮到它的时候点数已经不够了（被其他任务用掉了），这次没有开始，没有扣点"。报告不读运行事件：报告的 `failure_code` 直接是 `QUEUE_TIMEOUT` 或 `INSUFFICIENT_CREDITS`（见 2 节）。

**删除生成中的对话**（后端 #156、#190；报告部分按 owner 2026-12-09 的报告骨架）：`DELETE …/conversations/:id` 在这个对话有回答正在生成或排队时也成功，后端先停止该对话里正在生成/排队中的回答再删除对话，不再返回 409 `BUSY`。

**报告骨架**（owner 2026-12-09，第一步；推翻 #221 / 前端 #86 的"没做完的报告跟对话一起停、一起删"）：

- **报告从点「生成」起一直存在，直到用户删掉它。** 每次生成是它下面的一次"运行"。状态只在报告上，以后端为准：报告页的行、对话里的卡片、飞书群、别的标签页、刷新后，看到的都是同一个状态。
- **对话里的报告卡片只是个窗口**：只记它指向哪份报告（`report_id`），显示报告当前的状态和按钮，自己不存状态。
- **删对话不影响里面的报告**：生成中的照常写完、照常扣点，留在报告页，可以在报告页停止。
- 前端不自己判断状态和能点什么，按钮一律按后端给的 `actions`（见 2 节 `GET /reports`）。

状态和操作（`actions` 按这张表算；"问 AI"按 owner 后来改的规则）：

| 状态 | 停止 | 重新生成 | 删除 | 问 AI | 删所在对话 |
|---|---|---|---|---|---|
| 排队中（`generating` + `queue_position`） | → 已停止，不扣点 | 不给 | 删，不扣点 | 有可见对话时给 | 报告不受影响 |
| 生成中（`generating`） | → 已停止，不扣点 | 不给 | 先停再删，不扣点 | 有可见对话时给 | 报告照常写完、扣点 |
| 完成（`ready`） | 不给 | 不给 | 删 | 给 | 不受影响 |
| 已停止（`canceled`） | 不给 | 原地重跑，ID、网址不变 | 删 | 有可见对话时给 | 不受影响 |
| 失败（`failed`） | 不给 | 同已停止 | 删 | 有可见对话时给 | 不受影响 |

对话里的卡片按钮和报告页一致：排队中/生成中 → 停止；已停止/失败 → 重新生成；完成 → 报告内容和「查看报告」（打开 `/reports/:id`）；报告已删 → 不显示这张报告卡片，建议卡回到没生成的样子（任务 #52）。

**会话消息里的报告卡片**（`GET …/conversations/:id/messages`）：

- 报告一发起就有一条 `type: "report"` 的消息指向它的 `report_id`，排队中、生成中、失败、停止都在；用户那句 `report_request` 也保留。刷新后卡片和那句话都还在。重新生成不新增第二条 `report` 消息，也不新增 `report_request`。
- **只在** `…/messages` 每条 `report` 消息的**顶层** `report` 字段带读取时现查的快照（不放进 `payload`，其他接口也不带）：`{ id, kind, subject, status, queue_position?, actions, failure_code?, headline? }`；报告已删时 `report: null`。报告状态不存进消息里。
- 前端：先按 `report` 显示；随后按 `report_id` 读一次 `GET /reports/:id`（拿正文，也拿最新状态；`ready` 却没带正文算读取失败，照常重试后显示"没能读取"和「重新读取」，不会一直转圈），生成中时每 5 秒再读，窗口回到前台也再读。这份读取和报告详情页用同一份缓存，所以同一个标签页里在报告页停止、重新生成、删除，卡片马上跟着变，反过来也一样。
- 生成中的卡片：正开着的对话会从头读这次运行的事件，显示查询步骤；运行结束后再读一次报告，以报告的状态为准（事件只显示进度，不决定状态）。运行 id 用 `GET /reports/:id` 的 `run_id`（重新生成后是新的）。
- 完成的卡片读正文失败（不是 404）：显示"没能读取这份报告，报告本身没有受影响"和「重新读取」，**只重读，不重新生成**（以前这里显示失败和「再试一次」，点了会重新生成、再扣 20 点）。读到 404：当作已删，不显示这张卡片（任务 #52）。
- `GET …/conversations/:id` 的 `active_run` **只表示回答**（第二步）；对话里只有报告在生成时它是 `null`。对话里进行中的报告，前端从 messages 里 `report` 消息的快照（`status: generating`）和 `GET /reports/:id` 得知。旧后端仍可能把报告运行放进 `active_run`：带 `report_id` 时，消息里已经有指向它的卡片就不再加一张。

**报告建议卡**（`report_offer` 消息）：`report_id` **只放消息顶层**（不放进 `payload`），读取时现查：从这张卡生成过、那份报告还在 → 它的 id，按钮收起；没生成过或那份报告已删 → 空字符串 `""`，按钮可点。前端只看它，不再自己扫后面的消息找同主题的报告。这次访问里点了「生成」：按钮立刻收起；被拒（点数不够、`BUSY`，报告没建出来）时按钮回来，卡片在原位说明原因，「再试一次」在同一张卡片上重来。只有后端明确拒绝（回了错误码，如点数不够、`BUSY`，且还没建出运行）才算被拒；已经收到 `run.created` 的，报告就算建了；连接断了、网络错误、读不懂的失败时，报告可能已经建了，卡片写"连接断了，这份报告可能已经开始生成"，只给「重新读取对话」（按建议卡的 `report_id` 看它到底建没建），建议卡的按钮也先不回来，前端不会自己再发一次、多扣一次点。

**在对话里发起报告**（`POST …/conversations/:id/reports`，SSE）：第一个事件 `run.created` 的 `data` 带 `report_id`（之后任何事件带 `report_id`，前端也接上）。卡片拿到它之前不显示「停止」。

**第二步：报告生成时对话可以继续聊**（owner 的第 9 条；第一步时锁着，现在放开）。后端的定法（2026-12-09 协调者确认，没有新增字段）：

1. `active_run` 只表示回答；只有报告在生成时是 `null`。进行中的报告看 messages 里 `type: "report"` 消息的 `report` 快照，或轮询 `GET /reports/:id`。
2. 事件流按运行分开：`GET /api/v1/agent/platform/runs/:runID/events`，**每个运行的事件序号各自从 1 开始**（`?after=` 只对这个运行有效）。`POST …/messages`、`POST …/reports` 带 `Accept: text/event-stream` 时返回的也只是自己那个运行的流。
3. 发消息只在同一对话有**回答**在排队或生成时回 409 `BUSY`（`data.run_id` 是那条回答）；发起报告、重跑报告不再回 409 `BUSY`。
4. 同一对话里同类型、同主题的报告正在排队或生成时再发起：返回正在生成的那一份（202，同一个 `report_id`、运行、请求消息，不是 409），不新建、不扣点。不同主题可以同时生成。这时同一对话里另一份同类型、同主题的失败或已停止的报告，`actions` 里不给 `retry`（「重新生成」不显示），那份结束后恢复；只有两边几乎同时点时，重跑才会收到 409 `REPORT_SUBJECT_GENERATING`（见 2 节 `POST /reports/:id/retry`），被重跑的报告保持原状。
5. 两个停止：`POST …/runs/:runID/cancel` 停传入的那个运行（输入框旁的停止传回答的运行 id）；`POST /reports/:id/stop` 只停报告。
6. 飞书里回复报告卡片接着问时，报告还在生成也照常回答。

前端：

- 报告在后台跑，不占对话「同时只能有一个回答」的名额。报告排队中或生成中时，输入框、发送、追问建议都可用；只有**回答**在排队或生成时才锁（输入框下面写"回答还在生成，完成或停止后可以继续提问"），对应后端两条回答之间的 409 `BUSY`。
- 两个停止各管各的：输入框旁的停止只停正在写的回答（`POST …/runs/:id/cancel`）；卡片上的停止只停报告（`POST /reports/:id/stop`）。
- 回答和报告各自显示进度：每次运行一条自己的事件流——发问是 `POST …/conversations/:id/messages` 的 SSE，发起报告是 `POST …/conversations/:id/reports` 的 SSE，刷新或回到对话后按运行 id 读 `GET …/runs/:id/events`（回答的运行 id 来自 `active_run`，报告的来自 `GET /reports/:id` 的 `run_id`）。几条流同时开着、按运行 id 分开，互不串；报告写完卡片自己更新，不打断正在写的回答。
- 连接数：每个运行一条流，一个运行在一个标签页里只开一条（同主题交回时多余卡片的流马上关掉）。标签页切到后台 15 秒后关掉它所有的流（运行照常），切回来按各自最后收到的事件接着读；在后台打开的标签页（比如新标签页后台打开对话链接）一条流也不开，切到前台才接上；后台时卡片和列表的轮询也暂停。所以接口走 HTTP/1.1（浏览器对同一域名最多 6 条连接，比如本机联调）时，后台标签页不占连接；只有两个窗口同时开在前台、各自跟着 3 个以上的运行时才可能排队。线上走 HTTP/2 不受这个限制。
- 同一个对话里，一份报告还在生成时可以对另一个主题发起报告；同一主题已经发起过的，建议卡按后端的 `report_id` 收起，不会重复发起。另一张同主题的建议卡（`report_id` 为空）点了「生成」时，后端交回正在生成的那一份（上面第 4 条）：流的 `run.created` 带的 `report_id` 已经有卡片了，新卡片就不加，建议卡记上这个 `report_id` 收起按钮。
- 旧后端发消息时如果因为报告在生成回 `BUSY`、`run_id` 是报告的运行：回答位置不给「停止正在写的回答」（那会停掉报告），报告只能从卡片上停。
- 发起报告、重新生成（卡片和报告页）都不因为对话里有回答或别的报告在生成而被禁用；后端也不再为此回 409 `BUSY`。万一旧后端回了，报告页照常显示通用的 BUSY 说明和「在问 AI 里打开」。
- 每个账号同时最多 4 个（回答加报告）、全站 8 个的排队规则不变；点数规则不变（开始前检查，回答写完扣 5 点、报告写完扣 20 点），发起前的点数检查把对话里同时在跑的回答和报告都算进去（后端）。
- 「重新读取对话」（发起报告时连接断了的卡片）只在回答生成时、或另一份报告刚点了生成还没收到回应时等待（读了会把它截断）；只有报告在生成时照常读，报告卡片按后端给的消息重新接上。

- 侧栏删除沿用原来的确认框；有回答正在生成/排队时照旧说明会停止回答。**对话里有排队中/生成中的报告时**再加一句"里面的报告会继续生成，完成后扣 20 点，可以在报告页停止"（英文 "Its report keeps being generated and is charged 20 points once it is done. You can stop it on the Reports page."；点数取 `GET /agent/platform/pricing` 的 `report_analysis`，读不到时写"完成后照常扣点"）。怎么知道有没有：卡片的报告（读到的或会话消息里带的）是 `generating`，或这次访问读过的报告列表里这个对话有 `generating` 的行；没有时重读一次报告列表第一页（`GET /reports?limit=30`）为准，读完之前「删除」按钮转圈。
- 删除成功后：关闭这个对话的 SSE 跟踪流（运行本身照常）；**报告列表一行都不动**，照常轮询；侧栏标记随对话一起消失；余额再读一次（停掉的回答可能预留了点数）。
- **旧后端**仍返回 409 `BUSY`（或不带 code 的 409）：确认框里写"这个对话还在生成，没有删除。先打开它停止生成，再删除"；没等后端的对话放回列表。

**点数不够时第一句话被拒**（后端 #169）：`POST …/messages` 返回 402 `INSUFFICIENT_CREDITS` 且数据里有 `conversation_deleted: true` 时，后端已经删掉了这个空对话。**12-17 起（#64）**前端新对话的第一句先等 `POST …/messages` 打开（被拒在任何事件之前就返回），打开成功才把对话显示出来、写进地址栏和侧栏；被拒时不新建对话、地址不变，问题留在输入框，输入框下面显示点数不够的提示和"获取点数"。其他打开失败（断网等）照旧显示在回答的位置并可重试。没有这个标记（旧后端，或对话里已有消息）时照旧：对话留着，提示显示在回答的位置。旧的月额度模式（429 `QUOTA_EXCEEDED`）后端也会删空对话但不带标记，前端不知道，这个对话会留在侧栏、点开显示"找不到"（只影响旧模式）。

**先回答，再建议**（后端 #46，前端 #43）：任何一句话都先回答；问的是产品或赛道时，同一次运行里按 `message.completed` → `report.offer` → `run.completed` 的顺序发，前端保留回答，把卡片插在回答下面（同一个主题只插一张，事件重放不会重复），回答照常显示扣的点数。用户明确要报告时只发 `report.offer`、没有回答文字，前端不显示那条空回答、只显示卡片，不扣点。卡片的按钮按后端给的 `report_id` 收起（见上面"报告建议卡"）。

**要改：只建议两类报告。** `report.offer` 事件和 `report_offer` 消息的 `kind` 只应是 `product` 或 `market`。现在后端还会判出 `keyword`、`idea`，前端收到时一律按 `market` 显示。

**报告和监控都由 AI 判断**（后端 #46，前端 #45，owner 2026-12-03 确认）。用户每发一句话，结果是下面五种之一：

| 用户的话 | 结果 |
|---|---|
| 普通问题、追问、闲聊 | 只回答 |
| 想了解一个产品或赛道（"Raycast 这个产品怎么样"） | 先回答，回答下面建议**报告** |
| 在问最近的动态、会持续变化的事（"最近有人在讨论 Raycast 吗"） | 先回答，回答下面建议**监控** |
| 明确要报告（"给我出一份 Raycast 的报告"） | 直接出报告卡片，不回答，不扣点 |
| 明确要定时（"每天早上 9 点提醒我 Raycast 的新讨论"） | 直接出监控卡片，不回答，不扣点 |

区分标准：想把一件事一次弄清楚是报告；想知道一件事接下来的变化是监控。

- 判断只在后端做。两种"明确要"的情况由后端一条保守的规则先接住（立刻出卡片、不调模型、不扣点）；规则没接住的全部交给 AI 在回答的同一次运行里判断，所以规则宁可漏、不可错。
- 一次回答最多一张卡片，报告和监控不同时出。
- 同一个对话里同一个主题，每种卡片只建议一次。
- 前端不再自己识别定时需求：用户的话一律发给后端，网页和飞书群走同一套判断。

**`monitor.offer` 事件和 `monitor_offer` 消息**：位置和 `report.offer` / `report_offer` 完全一样。先回答时顺序是 `message.completed` → `monitor.offer` → `run.completed`；明确要定时时只发 `monitor.offer`，没有回答文字。`monitor_offer` 消息排在它跟着的回答后面，刷新页面后还在。两者的数据相同：

```json
{
  "subject": "Raycast",
  "prompt": "Raycast 有什么新讨论",
  "schedule": "daily",
  "hour": 9,
  "minute": 0,
  "weekdays": [1],
  "every": 6
}
```

- `subject`：盯的对象，用来做"同一主题只建议一次"和卡片标题。必填。
- `prompt`：一句话说明要盯什么，会原样带到新建监控页（那一页再调 `POST /reports/monitors/plan`）。必填。
- `schedule`：`hourly`、`daily`、`weekly` 之一；用户没说时间时可以不给，前端按每天 09:00 预填。
- `hour`（0–23）、`minute`（0–59）：按用户所在时区说的时间，不换算。**监控支持到分钟（2026-12-10 规则 3）**：卡片、新建监控页和保存结果都保留分钟（"下午 3 点半"就是 15:30）；`weekdays`：只在 weekly 时给，0 是周日；`every`：只在 hourly 时给，**只能是 1、2、3、4、6、8、12**（监控支持的间隔）。后端生成卡片时只给这些；前端收到别的值直接丢掉（卡片写"每隔几小时（下一步选）"），不再悄悄改成相近的值。
- `message_id`（**只在 `monitor.offer` 事件里，2026-12-10 新增**）：这张卡片保存成的 `monitor_offer` 消息的 id，和 `report.offer` 的 `message_id` 一样。前端从卡片去建监控时用它当 `offer_message_id`。事件没带时卡片照常能去建监控，只是这次建的不和卡片关联（刷新后卡片仍显示"去设监控"）。

前端怎么显示（`lib/data/chat.ts`、`components/chat/monitor-offer-card.tsx`）：卡片插在回答下面（同一个主题只插一张，事件重放不会重复）；只有卡片没有回答时，不显示那条空回答；收到的卡片数据不合格（缺 `subject` 或 `prompt`）又没有回答文字时，卡片和空回答都不显示。卡片待确认时各项可改，点「建监控」直接用卡片上的值建（`POST /reports/monitors`，带 `offer_message_id`），点「更多设置」跳到 `/monitors/new` 并预填（`lib/data/ask-intents.ts` 的 URL 约定，带 `offer=<消息 id>`），见上面"报告 / 监控模式"。建监控不扣点。超出上面范围的字段（比如 `hour: 24`、非 weekly 时的 `weekdays`、`every: 5`）前端丢掉、按默认值预填；weekly 没给 `weekdays` 时按周一预填，hourly 没给 `every` 时卡片写"每隔几小时（下一步选）"、由新建监控页用它自己的默认值。

**卡片记住建出来的监控（2026-12-10 规则 1，新增）**：监控是独立的，卡片只是入口。前端不再按主题和时间猜（去掉了 `monitorFor`），只看后端：

- 从卡片去建监控时，`POST /reports/monitors` 的请求体带 `offer_message_id`（这张卡片的 `monitor_offer` 消息 id）。后端把卡片和监控关联起来。
- `GET …/conversations/:id/messages` 里 `type=monitor_offer` 的消息顶层给 `monitor`：
  - 没建过，或建过但已删（任务 #52）：`null`（或不给）；
  - 建过：`{ "id": "rcfg_…", "name": "Raycast", "schedule": { "frequency": "daily", "hour": 9, "minute": 30, "weekdays": [1], "every_hours": 6 }, "status": "active", "paused_reason": "user" }`（`schedule` 的字段和监控 `settings` 里的同名；`paused_reason` 只在 `status: "paused"` 时给）；
  - （任务 #52 前，建过但已删时给 `{ "id": "rcfg_…", "deleted": true }`；前端仍认，按没建过显示。）
- 卡片按它显示：建过的显示名称、频率、状态（正常 / 已暂停及原因）和「去监控页」；已删的（任务 #52）和没建过一样：显示保存的草稿，可改、可再点「建监控」，再建时带同一个 `offer_message_id`，**后端把卡片改关联到新监控**。
- 页面打开期间：监控列表是刚从后端读到的（不是浏览器缓存）时，前端用列表里的这个监控（名称、频率、状态）代替快照；列表里没有它就当作已删，卡片回到没建的样子。本次在卡片建完监控后，前端用 `POST` 返回的监控直接更新这张卡片，不等重新读对话。删对话不影响监控。

飞书群里收到 `monitor.offer` 时，回一段文字说明可以去网页设成监控（带上新建监控页的链接），不要静默丢掉（后端做）。

---

## 2. 报告

| 方法 | 地址 | 用途 | 状态 |
|---|---|---|---|
| GET | `/reports?limit=30&before=<created_at>` | 报告列表，新的在前 | 已有 |
| GET | `/reports/:id` | 报告详情 | 已有 |
| POST | `/reports` | 报告页「新建报告」（前端 #55） | 已有 |
| DELETE | `/reports/:id` | 删除一份报告（列表的单个删除、批量删除逐个调用） | 已有 |
| POST | `/reports/:id/conversation` | 报告页「问 AI」：拿到可以追问这份报告的对话 | **新增**（2026-12-09） |
| POST | `/reports/:id/retry` | 失败或已停止的报告原地「重新生成」，报告 ID 不变 | 已有，**要改**：已停止的也能重跑（2026-12-09 骨架） |
| POST | `/reports/:id/stop` | 停止排队中、生成中的报告（报告页的行、详情页，对话里的卡片） | **新增**（2026-12-09 骨架） |
| GET | `/agent/platform/runs/:run_id/events` | 对话里跟一份生成中报告的查询步骤（只显示进度；失败原因不再从这里读） | 已有 |
| POST / DELETE | `/agent/platform/reports/:id/share` | 分享、取消分享 | 已有 |
| GET | `/shared-reports/:share_id` | 分享页 `/r/:share_id`：未登录也能读，裁剪过的报告 | 已有 |
| GET | `/agent/platform/shared-reports/:share_id/full` | 分享页：已登录（任何账号）读全文 | **新增**（owner 12-25） |

### `GET /reports`

```json
{ "reports": [
  { "id": "rpt_…", "kind": "product", "status": "ready", "subject": "pagepulse.dev",
    "headline": "流量稳定增长，但被 Pingward 在定价词上压着。", "language": "zh",
    "conversation_id": "conv_…", "run_id": "run_…", "created_at": "2026-12-01T09:00:00Z",
    "actions": ["delete", "ask_ai"] }
] }
```

- `kind`：`product` 或 `market`（旧报告可能是 `keyword`、`idea`）。
- `status`：`generating`、`ready`、`failed`、`canceled`（2026-12-09 骨架起，**停止的也列**，显示"已停止"，说明"已停止生成，没有扣点。可以重新生成或删除。"）。排队中的报告（后端 #156）仍是 `generating`，另外带 `queue_position`（1 表示下一个开始，约数）：前端把"生成中"换成"排队中"，说明写"排队中，前面大约还有 N 个……排队不扣点"。列表里有 `generating` 的行时，前端每 10 秒悄悄重新读一次（读失败不换成错误页，下次再读），某一行做好或失败后重读余额（`GET /usage`）。
- `actions`（2026-12-09 骨架，**新增**）：字符串数组，取值 `stop`、`retry`、`delete`、`ask_ai`，后端按上面 1 节的状态表算。**前端只按它显示按钮**（行菜单、详情页、对话卡片），不认识的值忽略；没有这个字段时一个按钮都不显示（旧数据也由后端现算，不靠前端猜）。批量删除只能选带 `delete` 的行。
- `failure_code`（`failed` 时，**新增**）：`TIMEOUT`、`QUEUE_TIMEOUT`、`INTERRUPTED`、`PROVIDER_ERROR`、`REPORT_INVALID`、`MODEL_UNAVAILABLE`、`INSUFFICIENT_CREDITS`（排队轮到它时可用点数已被别处用掉，没有开始、不扣点）。前端按它显示原因，后面都跟"没有扣点"；没有、或不认识的码（包括不再出现的 `INSUFFICIENT_CREDITS_AT_DELIVERY`）显示"这份报告没有生成成功，没有扣点"。前端不再读运行事件猜原因，也不再按报错文字认排队超时。
- 监控的产出（`kind: "daily"`）后端已经不列了；前端仍会过滤掉 `kind: "daily"` 的行，兼容旧后端。
- 筛选和搜索目前是前端在已加载的行里做的。报告多了以后需要 `kind` 和 `q` 参数，不急。

### `GET /reports/:id`

一份四类报告：

```json
{ "id": "rpt_…", "kind": "product", "status": "ready", "subject": "pagepulse.dev",
  "conversation_id": "conv_…", "run_id": "run_…", "created_at": "…",
  "report": { /* 报告正文，和 GET /agent/platform/reports/:id 的 report 相同 */ } }
```

- `status` 是 `generating` 时没有 `report`，前端每 10 秒悄悄重新读一次。带 `queue_position` 时显示"排队中"（同上）。
- `actions`、`failure_code` 和列表一样。`failed` 按 `failure_code` 显示原因（排队超时写"当时同时生成的任务太多，排了很久还没轮到，没有开始生成。可以稍后重新生成"）；`canceled` 显示"已停止"。
- 详情页按钮按 `actions`：`stop` → 「停止」，`retry` → 「重新生成」（失败、已停止时），`ask_ai` → 「问 AI」，`delete` → 删除。
- 对话里的报告卡片也读这个地址（正文、最新状态），不再读 `GET /agent/platform/reports/:id`。
- 这个地址也要能读监控某次运行的六节结果（见 3.4），飞书卡片上的"看全文"链接指向的是它。
- `requested_by`（列表和详情都有，2026-12-10）：群里要的报告带 `{ channel: "feishu", name }`，见 1 节"来自飞书"。
- 群里发过的报告卡片链接是分享链接（`/r/<share_id>`，后端发卡片时自动开分享），所以这些报告在报告页会显示已分享；网页上取消分享后群里的链接打不开。前端不用另做。

### 分享页 `/r/:share_id`（owner 12-25：登录后显示全文）

- `GET /shared-reports/:share_id`（公开，不要登录，不变）：返回 `SharedReportView` `{ kind, subject, language, report, hidden, created_at }`，`report` 是后端裁剪过的（`reports.Crop`），`hidden` 是各列表被裁掉的条数。页面服务端渲染用它，爬虫和未登录访客看到的就是这一份，下面接「注册后可见」提示和「免费开始」引导。
- `GET /agent/platform/shared-reports/:share_id/full`（**新增**，要登录，挂在 RequireUser 的平台路由组，按用户限频）：结构和公开接口一样，但 `report` 是完整内容（不裁剪），`hidden` 是空对象 `{}`。任何登录账号都能读，不要求是报告的主人。
  - token 格式不对、不存在、已取消分享：**404**（和公开接口一致）。未登录或凭证失效：**401**。
- 前端（`components/share/shared-report-content.tsx`）：浏览器里有登录凭证才调新接口（没有凭证不发请求）；拿到就换成全文，去掉「注册后可见」提示和「免费开始」引导。401、404、网络错误、5xx 都照旧显示裁剪版。
- 防闪：`<head>` 里的内联脚本（`lib/share-gate.ts`）在页面画出来之前同步读 localStorage 的登录凭证，有凭证就先显示「正在读取完整报告…」。页面脚本跑起来后接管：拿到全文、请求失败或等满 10 秒才显示内容（慢网也不会先闪裁剪版）；脚本自己的 2 秒兜底只在页面脚本没跑起来时生效。没有凭证（未登录访客、爬虫）完全不受影响。
- 页面顶部原来那行「分享的报告 · 由 NichePop 的 AI 分析师生成」去掉了（登录与否都没有）。

### `POST /reports`（报告页「新建报告」，前端 #55）

报告页有两个入口：知道要什么就在报告页直接新建，不确定就先去问 AI。两边生成的报告进同一个列表。

请求（2026-12-12 起，报告 / 监控模式第二版；`earlier`、`asked` 2026-12-15 任务 #46 起前端不再发）：

```json
{ "description": "看看 raycast.com 的竞品和增长机会", "request_id": "<uuid>", "locale": "zh" }
```

- `description`：弹窗里唯一的输入框「描述想看什么」，用户原样写的话（前端去掉首尾空白，最长 2000 字，和后端 `maxReportDescription` 一致、按字符数算；2026-12-15 前是 200 字，而且粘贴超过 250 字会被悄悄截掉）。**不再带 `kind`**：后端自己判断要分析谁、用哪种写法（说的是一个具体产品且能确定网站 → 产品报告写法；一类产品、几个产品对比、或确定不了网站 → 赛道报告写法），并把原始描述存在报告记录上。后端仍兼容带 `kind` + `subject` 的旧请求。
- 看不出要分析谁：400，`data` 带 `{ "code": "SUBJECT_UNCLEAR", "message": "看不出要分析谁。写清楚产品名、网址或一类产品，比如 notion.com 或 AI 笔记工具。" }`（`message` 按请求的 `locale` 写，给用户看）。前端把 `message` 原样显示在输入框下面；没有 `message` 时用自己的这句话。
  - **名字和网站对不上时给候选（owner 2026-12-24）**：用户写的是缩写（ins）、错字（notoin）、极短名（ig）时，后端不直接生成，同一个 400 `SUBJECT_UNCLEAR` 的 `data` 多带 `candidates`（2–3 个，每项 `{ "name": "Instagram", "domain": "instagram.com" }`），`message` 是问用户选哪个的那句话。前端在输入框下面显示 `message`，下面一排小按钮「Instagram · instagram.com」（`name` 为空或和 `domain` 一样时只写 `domain`；没有 `domain` 的项丢掉）。点一个：输入框换成它的 `domain`，`message` 和候选收起，**不自动提交**，用户再点「生成报告」照常只带 `description` 发。用户改输入框时候选也收起。没有 `candidates`（或为空）时和原来一样只显示 `message`。只有报告页弹窗这样做；网页报告模式（`quick_replies`）、飞书不受影响。
- **要先确认对象（2026-12-14 第 12 条，后端定的接口；2026-12-15 第 15 条起，只写产品名而搜到网站的不再走这一步，直接 202）**：409，不生成、不扣点，`data` 为
  `{ "code": "CONFIRM_SUBJECT", "message": "是要分析 Statusly（statusly.io）吗？", "kind": "product", "subject": "statusly.io", "description": "看看 Statusly", "options": ["是，生成", "换一个"], "ask_who": "想看哪个产品，或者哪一类产品？比如 notion.com 或 AI 笔记工具。" }`
  （`message`、`options`、`ask_who` 按 `locale` 写；第 9 条那种从上文取对象的确认以前回 400 `SUBJECT_UNCLEAR`，现在也是这个 409）。要不要确认完全由后端判断，前端不判断。弹窗里在输入框下面显示 `message` 和两个按钮（文字用 `options`，没有时用自己的「是，生成」「换一个」），原来的「生成报告」按钮先收起：
  - 「是，生成」：把 `kind`、`subject`、`description` 原样再发一次 `POST /reports`（`{ description, kind, subject, request_id, locale }`，用同一个 `request_id`），后端直接按它们生成，不再读描述、不再确认，返回 202。这次没成功（402、503、超时）时，「再试一次」仍带上这组 `kind`、`subject`。
  - 「换一个」：收起确认，输入框下面显示 `ask_who`（没有时用自己的问法），光标回到输入框（文字保留并选中）；用户改好后照旧只带 `description` 发。
  - 用户改了描述：确认收起，按新描述从头判断。没有 token。
  - 补发（离开页面前没收到回答的请求）收到 `CONFIRM_SUBJECT`：当作被拒，横幅写"要分析谁需要先确认，请重新新建"，没有扣点。
- **确认句带比较对象（2026-12-15 第 14 条）**：409 `CONFIRM_SUBJECT` 的 `data` 多 `compare_with: string[]`（没有时为 `[]`），确认句后端已写好、前端原样显示。点「是，生成」时把 `compare_with` 和 `kind`、`subject`、`description` 一起原样回传（`compare_with` 为空时不带）。
- **没找到网站时（2026-12-15 第 14 条；2026-12-15 任务 #46 D 改成一个框）**：409，不生成、不扣点，`data` 为 `{ "code": "ASK_SITE", "message": "没找到 nichepop 的网站，发一下网址，或者说一句它是做什么的。", "product": "nichepop", "description": "<用户原话>" }`。弹窗：
  - 不另开输入框（去掉了「你写的 / 改描述 / 你的回答」）：描述框下面用红字写一句，和 400 `SUBJECT_UNCLEAR`「看不出分析谁」同一个样子，光标回到描述框。**这句话由前端写**（协调者 2026-12-15 定），用 `product`：「没找到 vexorlumi 的网站。在描述里补上网址，或者写一句它是做什么的。」/ "Couldn't find vexorlumi's website. Add its address to the description, or say what it does."；`product` 为空时「没找到它的网站。…」/ "Its website couldn't be found. …"。后端的 `message` 不改（问 AI 的「生成报告」模式和飞书仍用「发一下网址」的问法），弹窗不显示它。
  - 用户直接改描述（改了红字就收起），再点「生成报告」：`POST /reports { description: <改后的整段描述>, request_id: <新的>, locale }`，**不带 `earlier`、`asked`**。后端把整段重新读一遍：写了网址直接生成；写了「它是做什么的」（如「分析 vexorlumi，一个 AI 记账工具」）也直接生成，不再问网址。后端保留对带 `earlier`、`asked` 旧请求的兼容（以前版本存下、补发的请求还会带）。
  - 取消：红字停在那里时点取消，不发请求、不生成、不扣点。连点两次或连按回车只发一次（请求在路上时不再发）。
  - 补发收到 `ASK_SITE` 当作被拒，横幅写"没找到它的网站，请重新新建，在描述里写上网址"。
- 报告对象里仍可带内部的 `kind`（旧报告和版式要用），前端不再把它显示成类型名。
- 不带 `conversation_id`：后端新建一个以主题命名的对话来写（运行、事件、报告都挂在它上面），**这个对话是隐藏的**（owner 2026-12-09）：问 AI 左侧的对话列表（和对话搜索）不返回它，用户在这份报告上点「问 AI」时才出现（见下面 `POST /reports/:id/conversation`）。（失败报告的「重新生成」不再走这个接口，见下面 `POST /reports/:id/retry`。）从问 AI 对话里生成的报告不变，仍在原对话里、照常可见。
- 前端先检查不为空、不超长，其余由后端判断。超过 2000 字时，粘贴的内容不截掉，输入框下面马上写「描述太长：最多 2000 字，现在 N 字，请缩短后再生成。」，「生成报告」按钮不可点。问 AI 输入框同一做法：超过 20000 字（游客 4000 字）时写「问题太长：最多 … 字，现在 … 字，请缩短后再发送。」，不发送。注意后端问 AI 的这两个上限按字节算（`len(content)`），中文超过约 6666 字（游客约 1333 字）后端仍会拒，需要后端改成按字符算。
- `request_id`：每次打开弹窗、每个描述一个。同一个 id 再发，后端返回同一份报告，不重复生成、不重复扣点。出错后在弹窗里点「再试一次」用的是同一个 id。
- **取消就中断（2026-12-15 联调后）**：请求在路上时（后端在读描述、搜网站，可能要 5–20 秒，按钮上转圈），点「取消」、按 Esc、点遮罩、点关闭、离开页面，前端都中断这个请求（`AbortController`）；后端在连接断开后不再开始，不生成、不扣点。描述、问网址的回答、「是，生成」三种请求都一样。刚好在已经返回 202 的那一刻取消的，报告已经开始，照常出现在列表里（取消后前端马上并在 2 秒后各读一次列表）。**请求不再存进 localStorage 等下次补发**（离开页面就是取消）；以前版本存下的记录，下次打开报告页仍补发一次，补发途中离开页面同样中断，记录随之删掉。
- 补发（只剩以前版本存下的记录）的结果：202 → 报告出现在列表里，不提示；被拒（402 点数不够、409 BUSY、400 对象不合法、429、503）→ 横幅说明没有生成和原因，并写"没有扣点"；30 秒没回应、5xx 或断网 → 横幅只说"还没确认，请稍后看列表，出现了就不用再建"（**不说没扣点**，因为可能已经开始），同时立刻并每 10 秒重读列表；列表里出现发出之后创建的报告（行里带 `description` 时还要和这次的描述一样；行里没有就只看创建时间），或者补发晚到返回 202，横幅自动收起。
- 等待回答最多 30 秒，超时按出错处理（可以再试一次，同一个 `request_id`，不会重复生成）；超时后请求并没有中断，之后回答到了列表照样刷新出来。
- `locale`：当前界面语言。

返回 202（照常包在 `{code: 200, data}` 里），`data` 和 `GET /reports/:id` 一样，`status: "generating"`。前端随后重读列表，新报告以"生成中"出现在最上面。**报告页新建的报告不在问 AI 的对话列表里，点「问 AI」后才出现**，所以这里不重读对话列表（补发也一样）。

错误：

| 状态 | `data.code` | 前端显示 |
|---|---|---|
| 400 | `SUBJECT_UNCLEAR`（带 `message`，可带 `candidates`；旧后端可能不带 code） | 输入框下面显示 `message`；没有时写"看不出要分析谁。写清楚产品名、网址或一类产品，比如 notion.com 或 AI 笔记工具。"带 `candidates` 时下面一排可点的候选网站，点了把 `domain` 填进输入框，见上 |
| 409 | `ASK_SITE`（带 `message`、`product`、`description`，2026-12-15 第 14 条） | 输入框下面红字写前端自己的一句（带 `product`），用户改描述再发整段（任务 #46 D），见上 |
| 409 | `CONFIRM_SUBJECT`（带 `message`、`kind`、`subject`、`description`、`compare_with`、`options`、`ask_who`，2026-12-14 第 12 条、12-15 第 14 条） | 输入框下面显示 `message`（没有时写"是要分析这个吗？"）和「是，生成」「换一个」，见上 |
| 503 | `MODEL_UNAVAILABLE`（读描述的模型暂时失败） | "出错了，请稍后再试"（可再试一次，同一个 `request_id`） |
| 402 | `INSUFFICIENT_CREDITS`（带 `need`、`balance`） | 点数不够（`balance` 是扣掉进行中任务预留后的可用点数，后端 #156），按钮换成"获取更多点数" |
| 409 | `BUSY`（带 `conversation_id`、`run_id`） | 只有旧后端会回：报告骨架第二步起发起报告不再因为对话忙被拒。前端照常显示通用说明和"在问 AI 里打开" |
| 429 | `QUOTA_EXCEEDED` | 本月额度用完 |

价格：`GET /agent/platform/pricing` 的 `report_analysis`（没有时用 `estimates` 里各类上限的最大值，类型由后端定），目前 20 点，失败不扣点。余额来自 `GET /usage`，余额小于价格时不发请求，按钮直接是"获取更多点数"（和问 AI 里的报告卡片一致）。

### `POST /reports/:id/conversation`（报告页「问 AI」，2026-12-09 新增）

报告列表每一行的菜单和报告详情页都有一个「问 AI」（英文 "Ask AI"）。**是否显示只看 `actions` 里有没有 `ask_ai`**（2026-12-09 骨架起；后端规则：报告有用户看得见的对话时任何状态都给，没有时只有 `ready` 给）。点击时前端调这个接口，再跳到 `/ask?c=<conversation_id>`。

请求：没有请求体。返回（照常包在 `{code: 200, data}` 里）：

```json
{ "conversation_id": "conv_…" }
```

后端行为：

- 报告关联的对话还在、是正常可见的 → 直接返回它。
- 报告关联的对话是**隐藏的**（报告页新建的报告，用户还没点过「问 AI」）→ 把它改成正常可见并返回它的 id（对话里已经有这份报告的卡片和内容，用户直接追问）。
- 对话已删（或报告本来就没有对话）且报告是 `ready` → 新建一个以报告主题命名的对话，对话里放一条这份报告的消息（`type: "report"`，`payload` 带 `report_id`、`kind`、`subject`，和问 AI 里生成的报告消息一样，前端照常显示报告卡片），AI 在这个对话里读得到这份报告的内容，用户进去直接追问；并把报告关联到新对话，之后再调返回同一个。并发重复点击只建一个。
- 新建对话本身**不扣点**；之后用户追问照常每次 5 点。
- 只有报告的主人能调；别人的、不存在的报告 404（照常的 JSON 信封，最好带 `data.code: "NOT_FOUND"`）。
- 报告失败了且对话已不在 → 409，`data.code` 是 `REPORT_NOT_READY`。
- 报告还在生成但对话已删 → 409，`data.code` 是 `REPORT_GENERATING`。
- 报告列表和详情里的 `conversation_id` 可能指向隐藏对话，所以**从报告去问 AI 一律先调这个接口**（它会把隐藏对话改成可见），不直接拿 `conversation_id` 跳（只有旧后端没有这个接口时才退回直接跳）。第二步起新建报告、重跑不再回 409 `BUSY`；旧后端仍回时：重跑的提示里「在问 AI 里打开」也走这个接口（不拿 `BUSY` 里或列表里的 `conversation_id` 直接跳）；新建报告的 `BUSY` 没有报告 id，不显示这个按钮。

前端：

- 调用期间按钮转圈、不能再点，一次只发一个请求。
- 拿到 `conversation_id` 后**每次都先重读问 AI 左侧的对话列表再跳转**（刚改成可见或刚新建的对话这时才在列表里；最多等 3 秒，读不完也照样跳转，列表随后自己更新）。返回的对话和报告原来的 `conversation_id` 不同时（新建的），报告列表和这份报告的详情也重读一次（`conversation_id` 已经换了）。
- 409 `REPORT_GENERATING`：不跳转，提示"报告还在生成，完成后再问 AI。"（英文 "This report is still being generated. Ask AI about it once it is done."），并重读这份报告（页面上的 `actions` 旧了）。
- 409 `REPORT_NOT_READY`：不跳转，提示"这份报告没有生成成功，可以重新生成。"（英文 "This report did not come out, so there is nothing to ask about. You can generate it again."）；失败报告本来就有「重新生成」。
- 后端写的 404（有 JSON 信封）：报告已经不在了（例如在别的标签页删掉了），提示"找不到这份报告。"，不跳转。
- **旧后端没有这个接口**（路由自己的 404，没有 JSON 信封）：退回以前的做法，报告有 `conversation_id` 就直接跳过去；没有就提示"没能打开这份报告的问 AI，请再试一次"。其他错误同样提示这句，不跳转。
- 请求途中别的标签页换了账号登录：不跳转。

### `POST /reports/:id/retry`（失败或已停止的报告原地重新生成）

「重新生成」（列表行菜单、详情页、对话里的报告卡片三处，都只在 `actions` 有 `retry` 时出现）是**原地重跑：报告 ID、网址、所在对话都不变**。PR #85/#86 里给旧后端准备的"新建一份、再删旧的"退路已经去掉，演示模式也改成原地重跑。

请求：`{ "request_id": "<uuid>" }`（防重复；同一次点击重试用同一个，后端回了明确拒绝（4xx）后下次换新的；超时、网络错误、5xx 这类没得到明确回答的保留，直到报告换了新运行）。返回 202（照常包在 `{code: 200, data}` 里），`data` 和 `GET /reports/:id` 一样，`id` 不变，`status: "generating"`（排队时带 `queue_position`），`run_id` 是新运行的，`actions` 是新的。

后端行为：

- 只对本人的、`failed` 或 `canceled`（2026-12-09 骨架起）的报告有效。已在重跑中再点 → 202 返回当前这份（不另起一次）；已写完 → 409 `REPORT_NOT_FAILED`。用原报告的 kind、subject、language，在原报告的对话里新起一次运行；原对话已删就新建一个隐藏对话并把报告关联过去。
- 列表和详情只认最新这次运行：同一个报告 ID 在列表里只有一行。**重跑后 `created_at` 不变**（原地重跑，报告的时间不是运行的时间），所以这一行留在原位，不会排到最上面。前端点击后就在原位置变成生成中；第一页的行随第一页轮询更新，「加载更多」翻出来的后面几页里生成中的行（重跑的，或加载时就在生成的）按 id 每 10 秒读 `GET /reports/:id` 在原位更新（和列表轮询同一个间隔），读到 404 就从列表里去掉；所有生成中的行都结束后两种轮询都停。
- 扣点规则不变：送达才扣点，再次失败或停止不扣。并发连点只起一次。
- 对话里那张报告卡片跟着同一个报告 ID 变回生成中，不多出第二张卡片。

错误：

| 状态 | `data.code` | 前端 |
|---|---|---|
| 402 | `INSUFFICIENT_CREDITS`（带 `need`、`balance`） | 和新建报告一样提示，给"获取更多点数"；报告保持原状 |
| 409 | `REPORT_NOT_FAILED` | 报告已经不是失败或已停止的（例如在别的标签页重跑了）：不提示，重读这份报告和列表 |
| 409 | `REPORT_SUBJECT_GENERATING`（带 `report_id`：正在生成的那份） | 第二步新增：同一对话里另一份同类型、同主题的报告正在排队或生成，被重跑的这份保持原状。平时这时后端在 `actions` 里就不给 `retry`（那份结束后恢复），所以只有两边几乎同时点（按钮还没随新读取收起）才会收到这个 409。卡片和报告页（行和详情）都提示"这个主题的报告正在生成，等它完成后再重新生成。"（英文 "A report on this subject is being generated. Generate this one again once it is done."），报告状态不变，下次点击换新的 `request_id` |
| 409 | `BUSY` | 只有旧后端会回（第二步起重跑不因原对话有回答在生成被拒）：显示只提回答的说明和「在问 AI 里打开」（走 `POST /reports/:id/conversation`） |
| 404 | 任何 404 | 报告已不在：从列表和对话卡片里去掉（对话里不显示这张卡片，建议卡回到没生成的样子，任务 #52），提示"找不到这份报告" |

前端：点击后这一行、详情页、对话卡片**原地变成生成中并开始轮询**（不跳页）；这份报告在浏览器里存的旧详情删掉。

### `POST /reports/:id/stop`（停止报告，2026-12-09 骨架新增）

排队中、生成中的报告，报告页的行菜单、详情页和对话里的报告卡片都有「停止」（只在 `actions` 有 `stop` 时出现），停的是同一份报告。

请求：没有请求体。

- 排队中或生成中 → 200，`data` 是停止后的报告（和 `GET /reports/:id` 一样，`status: "canceled"`，`actions` 一般是 `["retry", "delete"]`）。不扣点。重复调用幂等，照样 200 返回已停止的报告。
- 其他状态（已完成、失败）→ 409，`data.code` 是 `REPORT_NOT_RUNNING`。
- 不是本人的或不存在 → 404。

前端：

- 200：这一行、详情页、同一标签页里指向它的对话卡片立刻变成"已停止"（按返回的报告），再重读列表；余额再读一次（它预留的点数放出来了）。
- 409 `REPORT_NOT_RUNNING`：不提示，重读这份报告和列表（它刚好写完、失败了，或在别处停了）。
- 404：报告已不在，从列表和卡片里去掉。
- 其他错误：提示"没能停止，请再试一次。"。
- 对话里正跟着这次运行的事件流会收到 `run.canceled`，卡片随后再读一次报告，以报告的状态为准。

### `DELETE /reports/:id`

- 返回 `{"status": "deleted"}`。删除后分享链接失效，已扣的点不退。
- **生成中、排队中的也能删**（后端 #156、#190）：后端先停止生成再删除，这份不扣点。前端列表里可以选、可以删；单个删除的确认框写"这份报告还在生成，删除会停止生成，不扣点"，批量里有生成中的时多一句"其中 N 份还在生成，删除会停止生成，这几份不扣点"；详情页的删除确认写"还在生成，确定删除？删除会停止生成，不扣点"。普通报告的确认不变。
- 删除后列表不再为它轮询，也不会被晚到的列表读回来；问 AI 里指向它的报告卡片不再显示（任务 #52，不写「这份报告已删除」），从它生成的报告建议卡回到没生成的样子、可改、可再生成。之后打开的对话里，消息带 `report: null` 或读报告读到 404 的卡片也一样（其他读不出的显示"没能读取"和「重新读取」）。
- **旧后端**生成中仍返回 409 `REPORT_GENERATING`（也认 `BUSY` 和不带 code 的 409）：前端说明"还在生成，没有删除。先停止生成，再删除"（批量时列出是哪几份），不显示原始报错。
- 404（已经删掉了）前端当作删除成功。
- 报告的对话还是隐藏的（报告页新建、用户从没点过「问 AI」）时，后端删除报告时一并删掉这个对话，不留孤儿数据；前端不用做什么（它本来就不在对话列表里）。生成中、排队中、对话隐藏的报告，报告页的停止、删除照常可用。
- 批量删除：后端只有单个删除，前端逐个调用，结束后说明删掉了几份、哪些没删掉；没删掉的保持选中，可以再试。

### 报告正文里前端希望有、现在没有的

这两条不挡流程，有数据前端才显示：

- **赛道报告加 `complaints`**（用户在吐槽什么）：`[{ "text": "…", "source": "Reddit、X", "count": "23 条帖子" }]`。想法报告并进赛道后，这一节没有地方放了。
- **产品报告的 `mentions[]` 加 `url`**（原帖链接）。现在只有原文和作者。

报告里值是 `"未知"` / `"unknown"` / 空 / `null` 的字段，前端不显示，在末尾统一列一句"这次没查到"。后端照现在这样返回即可。

**竞品、主要玩家的走势 `trend`（后端 #189、PR #208）**：
- 取值 `up` / `down` / `flat` / `unknown`，按网站每月的自然搜索流量判定（规则见后端 docs/site-trends.md）。没有按月数据时后端写 `unknown`，不再填 `flat`。
- 前端：`up`、`down`、`flat` 在流量前显示箭头（悬停和读屏有"流量上升 / 下降 / 持平"）；`unknown` 不显示箭头，在这一行显示灰色小字"走势未知"（英文 "Trend unknown"），不当成持平。
- 空字符串、`null`、没有这个字段、以后新增的不认识的值，前端都按 `unknown` 显示，不报错（`lib/data/competitor-trend.ts`）。产品报告的竞品、赛道报告的主要玩家、点子报告的同类产品、对话里的报告卡片、分享页都走同一个组件。
- 前端这个改动要先于后端 PR #208 上线。

**赛道报告的趋势线（后端 #189、PR #200 已合并）**：
- `trend` 是近 30 天、每天一个点，最旧的在前。某天 Google 趋势没有返回数据时是 `null`。最新一天如果数据还没满，后端不放进去。
- 前端在 `null` 处把线断开，不连成直线，也不当成 0 画。只剩一天的段画成一个点。断开时图下写一句"断开的地方是那天没有取到数据"。
- 全是 `null`，或者有数的天少于 3 天时，不画线，改写一句说明（"这 30 天的搜索趋势都没有取到数据" / "30 天里只取到 N 天的数据……"）。
- `trend` 是空数组或者没有这个字段时，和以前一样，列进末尾的"这次没查到"。
- `trendKeyword`（可选，字符串）：趋势线用的是哪个搜索词。有这个字段时，图的标题写成"赛道搜索量，近 30 天（按「ai notetaker」的 Google 趋势）"，英文是 "Category searches, last 30 days (Google Trends for "ai notetaker")"。旧报告没有这个字段，标题保持原样。

---

## 3. 监控

**2026-12-10 起按 owner 确认的 12 条规则（下面"规则 N"）**：状态只存一处、以后端为准；能做什么由后端给 `actions`，前端只按它显示按钮；每次到点发生的事（跑了、失败、停了、跳过）用户都看得到。前端读字段和错误码只在 `lib/api/report-monitors.ts`（`readMonitor`、`readRun`），改名只改那里。

| 方法 | 地址 | 用途 | 状态 |
|---|---|---|---|
| POST | `/reports/monitors/plan` | 把一句话分析成要盯的内容 | 已有 |
| GET | `/reports/monitors` | 列表和套餐限制 | 已有，**要改**（3.2） |
| POST | `/reports/monitors` | 新建；从问 AI 卡片来的带 `offer_message_id` | 已有，**要改**（3.2、1 节） |
| GET | `/reports/monitors/:id` | 单个 | 已有，**要改**（3.2） |
| PUT | `/reports/monitors/:id` | 修改（保存后清掉 `notices`） | 已有，**要改** |
| POST | `/reports/monitors/:id/pause`、`…/resume` | 暂停、恢复；返回监控 | 已有，**要改**（resume 照常查个数和频率） |
| DELETE | `/reports/monitors/:id` | 删除，连同历史运行一起删（规则 4） | 已有，**要改** |
| POST | `/reports/monitors/:id/run` | 立即运行一次 | 已有，**要改**（3.5） |
| POST | `/reports/monitors/:id/runs/:runId/stop` | 停止排队中、生成中的运行 | **新增**（3.5） |
| POST | `/reports/monitors/:id/runs/:runId/retry` | 失败、已停止的运行原地重跑 | **新增**（3.5） |
| GET | `/reports?monitor_id=:id&limit=20&before=…` | 这个监控的运行历史 | 已有，**要改**（3.4） |
| GET | `/reports/:runId` | 某次运行：状态、推送结果、六节结果 | 已有，**要改**（3.4） |
| PATCH | `/reports/:runId/items/:itemId` | 把一条帖子标成已处理 / 忽略，入参 `{ state }` | 已有 |

### 3.1 `POST /reports/monitors/plan`（新增）

新建监控的第一步：用户写一句话，AI 分析出要盯什么，前端把结果填进表单让用户确认或修改。

入参：

```json
{ "question": "每天看看海外有谁在讨论 PagePulse，有没有人在找这类工具的替代品，顺便看看 Pingward", "locale": "zh" }
```

返回：

```json
{ "targets": [ { "name": "PagePulse", "domain": "pagepulse.dev" }, { "name": "Pingward" } ],
  "keywords": ["找替代品"],
  "platforms": ["x", "reddit", "linkedin"],
  "summary": "我理解你想盯 PagePulse、Pingward，特别留意：找替代品。我会在 X、Reddit、LinkedIn 上找。" }
```

- `targets`：至少一个。句子里没有点名任何产品时，对象就是那个话题本身，例如 `[{ "name": "AI agent 可观测性" }]`。`domain` 能确定时才给。
- `keywords`：用户特别想知道的事，可以为空。
- `platforms`：句子里点了平台就用点的，没点就给默认的。取值见 3.3。
- `summary`：AI 用一句话复述它的理解，按 `locale` 的语言写，显示在表单上方。
- 这个接口失败时，前端提示"AI 暂时没能读懂"，用户可以手填，流程不断。
- **任务 #46 起**（后端 #272，和问 AI 读监控描述同一套：搜官网、竞品追问、频率换算；这一步会慢几秒，等待提示不变），返回另有可选字段，没有时前端行为不变：
  - `schedule`、`hour`、`minute`、`weekdays`、`every`、`schedule_asked`：句子里说了频率才给，取值和监控卡片一样（1 节「监控卡片预填」）。前端预填「接收时间」；有 `schedule_asked` 时在第 2 步顶部 AI 分析框里 `summary` 后面接一句「不支持每 5 小时，已改为每 6 小时。」（任务 #52，不再写在「接收时间」下面），用户自己改了频率后不再显示。
  - ~~`suggested_question`~~：任务 #54 起不再给，前端不读。
  - `question`：只说了「竞品」「我的产品」或看不出盯什么时给（这时 `targets` 是空数组，`summary` 为空，仍是 200）。前端把它用红字写在描述框下面（和报告弹窗的提示同样子），不填表单、不进下一步；用户改了描述再点「分析」。
  - `targets[].domain` 前端整理成主机名，标签写成「名字 · 网址」。

### 3.2 监控的结构

```json
{ "id": "rcfg_…", "name": "PagePulse",
  "settings": {
    "name": "",
    "question": "每天看看海外有谁在讨论 PagePulse，有没有人在找这类监控工具，竞品有什么新动作",
    "targets": [ { "name": "PagePulse", "domain": "pagepulse.dev" }, { "name": "Pingward", "domain": "pingward.com" } ],
    "keywords": ["找替代品", "求推荐"],
    "platforms": ["x", "reddit", "linkedin"],
    "locale": "zh",
    "frequency": "daily", "hour": 9, "minute": 30, "weekdays": [1], "every_hours": 6,
    "timezone": "Asia/Shanghai",
    "channels": ["email", "feishu"] },
  "status": "active",
  "actions": ["run_now", "pause", "edit", "delete"],
  "credit_skip": { "count": 3, "since": "2026-12-08T01:30:00Z" },
  "channel_issues": [ { "channel": "feishu", "code": "NOT_CONNECTED" } ],
  "notices": [ { "code": "SCHEDULE_SLOWED", "from": { "frequency": "hourly", "every_hours": 1 }, "at": "2026-12-09T00:00:00Z" } ],
  "next_run_at": "2026-12-11T01:30:00Z", "last_run_at": "2026-12-10T01:30:00Z",
  "last_run": { …3.4 的一条运行，最近一次跑完的（ready 或 failed）… },
  "created_at": "…", "updated_at": "…" }
```

`GET /reports/monitors` 返回 `{ "monitors": [ …上面的结构 ], "limits": { … } }`。

- **`status`**（规则 2）：只有 `active`（正常）和 `paused`（已暂停）。标签只写"正常"或"已暂停"，不写原因；`over_plan` 的原因在监控详情里用一句话说明（2026-12-10 owner 定）。**`paused_reason`**（`paused` 时给）：`user`（用户自己停的）或 `over_plan`（超出套餐）。`paused` 时 **`next_run_at` 为 `null`**，前端不显示"下次运行"。旧字段 `paused`、`settings.paused` 前端只在没有 `status` 时兜底读；旧的 `paused_reason: "customer"` 按 `user` 显示，其他旧值（比如 `credits`）只显示"已暂停"。
- **`actions`**（规则 2）：取值 `run_now`、`pause`、`resume`、`edit`、`delete`。**前端只按它显示按钮**（立即运行、暂停、恢复、修改、删除），不认识的值忽略；**没有这个字段时一个按钮都不显示**（旧数据由后端现算）。`over_plan` 暂停的监控给 `resume`，恢复时后端照常检查个数和频率（403 `MONITOR_LIMIT` / `TOO_FREQUENT`，前端提示并给升级）。
- **`schedule`**（后端 2026-12-10 定）：监控对象另给一个 `{ frequency, hour?, minute, weekdays?, every_hours?, timezone }`，和问 AI 卡片 `monitor` 快照里的 `schedule` 同一结构。前端以 `settings` 为准，`settings` 缺的字段（比如老数据没有 `minute`）从它补。
- **`settings.minute`**（规则 3）：0–59。`daily`、`weekly` 在 `hour:minute` 运行；`hourly` 从零点起每 `every_hours` 小时（1、2、3、4、6、8、12），前端存 `minute: 0`。**`timezone`** 是 IANA 时区，新建时前端填浏览器时区，用户可以改。监控页和监控详情写频率时，`timezone` 和浏览器时区不同就在后面写出 IANA 名（「每周二 08:30（America/New_York）」），相同不写；每隔几小时的不写。原因：飞书群里建的监控用账号时区（后端 #255），可能和当前浏览器不同。「下次运行」仍按浏览器时区显示。
- **`credit_skip`**（规则 8）：到点点数不够被跳过时给 `{ count, since }`：最近连续跳过的次数和第一次的时间；够了跑成功一次后为 `null`。前端在监控上写"点数不够，最近 N 次没有运行，点数够了会自动接着跑"，给「获取点数」链接。**不改监控状态，不暂停。**
- **`channel_issues`**（规则 10、12）：选了但发不出去的渠道，`{ channel, code }`。`code`：`NOT_CONNECTED`（飞书未连接）、`UNSUBSCRIBED`（邮件未订阅）、`NO_ADDRESS`（账号没有邮箱地址）；不认识的 code 写"现在发不出去"。前端不再单独写一行提示，渠道标签直接写"飞书 · 未连接""邮件 · 未订阅""邮件 · 没有邮箱"，悬停显示一句说明；监控详情里这个标签链到连接与推送页（`/channels?tab=feishu` / `?tab=email`）。
- **`notices`**（规则 5，前端定的字段）：后端自己改了监控、需要告诉用户的事。目前只有 `{ code: "SCHEDULE_SLOWED", from, at }`：套餐到期或降级后，频率超过新套餐的被自动放慢到允许的最快频率；`from` 是放慢前的时间设置（字段同 `schedule`，含 `timezone`；前端只用来写频率），前端写"套餐变了，已自动放慢到套餐允许的最快频率：每 6 小时（原来是每小时）"。用户下次保存（`PUT`）这个监控后清掉。超出个数的暂停不进 `notices`，只靠 `status` + `paused_reason: "over_plan"`。
- **`settings.channels`**：只发选了的，都选都发，没选的不发；飞书没连上、邮件退订、发送失败都**不改发**另一个渠道（规则 10）。老配置没有 `channels` 时按 `["email"]`（只发邮件）读和发；`[]` 是只在网页看。
- `limits`：`{ plan, monitors, used, min_interval_hours, run_credits, balance }`。**`used` 只算 `active` 的监控**（用户暂停的、超出套餐暂停的都不占名额，规则 5）。`monitors` 为 `-1` 表示不限。
- `targets` 后端已支持；保存时前端仍同时带 `brand`（第一个对象）和 `competitors`（其余），读取时没有 `targets` 才用它们拼。`last_report` 前端也认。
- 被拒绝时的错误码：403 `MONITOR_LIMIT`、403 `TOO_FREQUENT`、402 `INSUFFICIENT_CREDITS`。

### 3.3 字段取值

- `frequency`：`daily`（每天 `hour:minute`）、`weekly`（`weekdays` 里的每一天的 `hour:minute`，0 是周日）、`hourly`（每 `every_hours` 小时，只能是 1、2、3、4、6、8、12）。前端不用 `custom`。
- `channels`：`email`、`feishu`，可以都选，也可以是 `[]`（只在网页看）。
- `platforms`：`x`、`reddit`、`linkedin`、`hn`、`bluesky`、`producthunt`。
- `locale`：结果用什么语言写，`zh` 或 `en`。

### 3.4 运行（历史列表的每一项，和 `GET /reports/:runId`）

`GET /reports?monitor_id=:id` 返回这个监控的运行，新的在前。**每到一次运行时间都有一条**（规则 6），手动运行也有：

```json
{ "reports": [
  { "id": "rpt_…", "monitor_id": "rcfg_…", "kind": "scheduled", "status": "ready", "created_at": "…",
    "counts": { "leads": 2, "sentiment": 0, "competitors": 1, "launches": 0, "trends": 0, "actions": 1 },
    "highlights": ["回复找 Pingward 替代品的帖子"],
    "actions": [],
    "deliveries": [ { "channel": "feishu", "status": "sent" }, { "channel": "email", "status": "not_sent", "reason": "UNSUBSCRIBED" } ] },
  { "id": "rpt_…", "monitor_id": "rcfg_…", "kind": "scheduled", "status": "skipped", "skip_reason": "NO_CREDITS",
    "skipped_count": 3, "skipped_from": "…", "skipped_to": "…", "created_at": "…", "actions": [], "deliveries": [] },
  { "id": "rpt_…", "monitor_id": "rcfg_…", "kind": "manual", "status": "queued", "queue_position": 2, "created_at": "…", "actions": ["stop"], "deliveries": [] }
] }
```

- **`status`**（存在运行自己的记录上，不再从任务队列推）：`queued`（排队中，带 `queue_position`，1 表示下一个开始）、`generating`（运行中）、`ready`、`failed`、`canceled`（已停止）、`skipped`（到点没有运行）。旧的 `no_credits`、`over_limit` 前端按 `skipped`（`NO_CREDITS`、`OVER_PLAN`）显示。
- **`failure_code`**（`failed` 时）：`TIMEOUT`（超过约 10 分钟）、`QUEUE_TIMEOUT`、`INTERRUPTED`（服务重启后恢复成失败）、`PROVIDER_ERROR`、`MODEL_UNAVAILABLE`、`INSUFFICIENT_CREDITS`（轮到它时点数不够）。前端按它写原因，后面跟"没有扣点"；没有或不认识的码写"这次运行没有完成，没有扣点"。
- **`skip_reason`**（`skipped` 时）：`NO_CREDITS`（点数不够）、`PREVIOUS_RUNNING`（上一次还没跑完）、`OVER_PLAN`（超出套餐）。**连续跳过合成一条**时带 `skipped_count`、`skipped_from`、`skipped_to`，前端写"跳过 · 连续 N 次"和时间段。
- **`actions`**（规则 7）：`stop`（`queued`、`generating`）、`retry`（`failed`、`canceled`）。前端只按它显示「停止」「重新运行」，没有就不显示。
- **`deliveries`**（规则 11）：每个选了的渠道一项 `{ channel, status, reason? }`，**只在 `ready` 的运行上有值，其他状态是 `[]`**。`status`：`sent`（已推送）、`failed`（推送失败，`reason: SEND_FAILED`）、`not_sent`（没推送）、`pending`（还在推送队列里）。`not_sent` 的 `reason`：`NO_NEWS`（没有新内容）、`NOT_CONNECTED`、`UNSUBSCRIBED`、`NO_ADDRESS`（账号没邮箱）、`DEMO`（示例数据）、`PUSH_OFF`（推送功能关着）。前端的标签只写状态（"飞书 · 已推送 / 未推送 / 推送失败 / 推送中"），原因放在鼠标悬停和运行详情页里；不认识的原因和 `NOT_SENT` 写"没有推送"；全部是 `not_sent(NO_NEWS)` 时只写"没有新内容，没有推送"。有 `pending` 的运行前端每 10 秒接着读，直到推送有结果。**暂停中的监控点立即运行，结果也推送。**
- **`kind`**：`scheduled`（到点）或 `manual`（立即运行），不再是 `daily`；前端在手动的旁边写"手动运行"。**监控运行一定有 `monitor_id`**，前端按它认这是不是这个监控的运行（没有 `monitor_id` 的行只当旧的 `kind: "daily"` 运行认，其他的过滤掉）。
- `highlights`：这次运行最重要的发现，一行一条，前端取前 3 条。
- `last_run` 是**最近一次跑完的运行**（`ready` 或 `failed`），跑的过程中它还是上一次的。
- 没有新内容的 `ready` 运行（`counts` 全 0）前端显示"没有新情况"，连续几条合成一行；因为没有新内容而没推送时只写"没有新内容，未推送"（几条时"3 次没有新内容，未推送"），不再两句都写（2026-12-15）。`PREVIOUS_RUNNING` 跳过的一行只写"上一次还没查完，这次没查"，不再加「跳过」标签。运行详情里做好的（`ready`）不再显示「完成」标签，失败、已停止、排队、生成中照旧显示。
- `GET /reports/:runId` 对监控运行返回上面同样的字段，`ready` 时另带六节结果（`content`、`counts`，后端现有的定时报告结构）。监控已删时返回 404，前端显示"找不到这次运行"；之前推送里的链接打开也是这样（规则 4）。

### 3.5 运行、停止、重跑

**`POST /reports/monitors/:id/run`**（立即运行）：

| 状态码 | 意思 |
|---|---|
| 202 | 开始了一次新运行，返回这次运行（`queued`，带 `queue_position`）。**开始前查点数，跑完才扣 5 点**（规则 8），停止、失败、跳过都不扣 |
| 200 | 这个监控已经有一次在排队或在跑，返回的就是那一次 |
| 402 `INSUFFICIENT_CREDITS` | 点数不够，什么都没开始。`data` 带 `need` 和 `balance`，前端写"点数不够：运行一次要 5 点，现在剩 3 点。跑完才扣点。"（没带时写"剩余点数不够运行一次"）。重跑的 402 同样 |
| 403 `MONITOR_LIMIT` | 没有套餐（也不在试用） |
| 404 | 不是这个用户的监控 |

**`POST /reports/monitors/:id/runs/:runId/stop`**：`queued`、`generating` → 200 返回这次运行（`canceled`，不扣点），重复调用照样 200；其他状态 409 `RUN_NOT_RUNNING`。

**`POST /reports/monitors/:id/runs/:runId/retry`**：`failed`、`canceled` → 202 返回这次运行（同一个 id，`queued` 或 `generating`）；其他状态 409 `RUN_NOT_RETRYABLE`；点数不够 402 `INSUFFICIENT_CREDITS`。

前端这样做：

1. 点「立即运行」「停止」「重新运行」后，先按接口返回的这一条显示（放在历史最上面或替换原来那条），然后重新读一次历史和监控，读到后以读到的为准。409 时提示"这次运行的状态刚刚变了"并重新读。「立即运行」「重新运行」后约 2 秒先读一次这条运行（一般这时已经开始），之后照旧每 10 秒（任务 #52）。
2. 历史里有 `queued` 或 `generating` 的运行时，每 10 秒读一次 `GET /reports/:runId`；从排队变成运行、或排队位置变了，就重新读历史，让那一行跟着变；变成结束的状态后重新读历史、监控和余额（`GET /usage`，跑完才扣点）。离开页面就停；浏览器标签页在后台时跳过这一次。读取失败时页面保持原样，下一个 10 秒再读；连续 5 次失败提示"暂时读不到最新进度，还在继续尝试"并给「立即重试」。
3. 运行中时「立即运行」按钮不能点，显示"正在运行…"。
4. 打开一次还在跑的运行（`/monitors/:id/runs/:runId`），显示排队位置或"运行中，一般几分钟内出结果"，每 10 秒读一次，做好后直接显示结果；页面上同样有「停止」「重新运行」和推送结果。
5. **排队怎么显示**（任务 #52）：`queued` 且 `queue_position` 为空或 1（前面没有别的任务，0–2 秒内就开始）直接显示「运行中」；`queue_position` 大于 1 才显示「排队中：前面大约还有 N 个」（N = `queue_position` − 1）。历史行、运行详情一样。能不能停止仍只看 `actions`。
6. **历史里的「查看详情」**（任务 #52）：只有运行成功、有新发现的那条（`ready` 且 `counts` 不全为 0）有「查看详情」；没有新情况、已停止、失败、跳过、排队和运行中的那一行都不显示。每行的「停止」「重新运行」和失败原因照旧，顶部统计不变。

示例模式（不连后端）里，「立即运行」先排队 4 秒、再运行到 15 秒后变成做好的结果；示例监控覆盖了各种状态（点数不够跳过 3 次、飞书未连接、邮件未订阅、超出套餐暂停、频率被放慢、超时失败、已停止、上一次没跑完跳过、推送失败）。

### 3.6 推送和运行的规则（后端行为，前端按这些写文案）

- 只发用户选的渠道，都选都发；没连上、退订、发送失败都不改发（规则 10）。没有新内容不推，`deliveries` 标 `not_sent(NO_NEWS)`。
- 到点点数不够：不暂停，记一条 `skipped(NO_CREDITS)`（连续的合成一条）；第一次跳过时按这个监控选的渠道推一次提醒；够了下一次照常跑（规则 8）。
- 上一次没跑完时到点：记一条 `skipped(PREVIOUS_RUNNING)`。单次运行最长约 10 分钟，超时算失败不扣点；崩溃、重启后卡住的运行尽快恢复成 `failed(INTERRUPTED)`（规则 7）。
- 监控运行和问 AI、报告共用同一套排队：全站同时 10 个、每个账号 4 个（规则 9），排队中给 `queue_position`。
- 套餐到期或降级：按创建时间保留最早的 N 个正常监控，超出的改成 `paused(over_plan)`；频率超过套餐的自动放慢并给 `notices`（规则 5）。
- 删除监控连同历史运行、运行结果、未发出的推送一起删；正在跑的先停、不扣点（规则 4）。前端的删除确认写"删除"名称"？历史记录也会一起删掉。正在进行的运行会停下，不扣点。"

---

## 4. 连接与推送

| 方法 | 地址 | 用途 | 状态 |
|---|---|---|---|
| GET | `/feishu/setup` | 引导页内容：权限批量导入 JSON（`scopes_import`）、权限表、事件、回调 | 新增（后端 #193，PR #199） |
| GET | `/feishu/binding` | 飞书连接状态，**多了 `status` 和 `health`**（见下面"连接状态"）；任务 #62 起还带 `events`、`stage`、`steps`、`remaining`（按上一次检查算，不问飞书，见下面"四屏引导"） | 已有，**加字段**（2026-12-10 飞书重整；任务 #62，后端 PR #278） |
| PUT | `/feishu/binding` | 保存应用，入参 `{ app_id, app_secret }`；返回 `{ binding, chats, checks, ready, stage, steps, remaining }`（后三个任务 #62 新加）。已选群后重新填同一个 App ID 的 Secret（密钥失效时），群不变 | 返回改了（#193） |
| POST | `/feishu/binding/check` | 重新检查（不用 Secret），返回同上；**选好群以后也能用**（会多查机器人是否还在群里、群是否还在），`binding` 里带最新 `status` / `health`；Secret 解不开时 400 `SECRET_UNREADABLE`。**每分钟限 5 次**：任务 #62 起页面只在用户点「做完了，检查」「刷新」「重新检查」时调，打开页面不再自动调（旧后端的绑定里没有 `stage` 时才自动调一次） | 新增（#193），**选群后也可用**（2026-12-10） |
| GET | `/feishu/chats` | 机器人所在的群：「换一个群」时用；任务 #62 起，打开页面时绑定已经是 `stage: choose_chat`（还没在本页检查过）也用它列群 | 已有 |
| PUT | `/feishu/binding/chat` | 选群，入参 `{ chat_id }`；选完后端立即检查，返回最新 `binding`。**owner 12-17 起选好群且没有问题就是已连接**：`status: ok`、`stage: connected`、`remaining: 0`，`events.status` 是 `waiting`（还没收到这个群的 @）或 `ok`；不再返回 `awaiting_message`（旧值前端按已连接处理） | 已有 |
| POST | `/feishu/binding/test` | 发一张测试卡片 | 已有 |
| DELETE | `/feishu/binding` | 断开 | 已有 |

前端读的字段：`bound`、`app_id`、`state`（`pending` / `active`）、`chat_id`、`chat_name`、`status`、`health`；`connected`、`connection_error` 后端保留，前端只放进「复制诊断信息」，不再用来判断状态。按后端 `docs/feishu.md` 写，接口调用和字段名都集中在 `lib/api/channels.ts`，字段改名只改那里。

**连接状态（2026-12-10 飞书重整，规则 1、2）**：状态只在后端存一份，不再是每台服务器内存里的 `connected`。

```json
{ "bound": true, "app_id": "cli_…", "state": "active", "chat_id": "oc_…", "chat_name": "增长群",
  "status": "problem",
  "health": { "status": "problem", "reason": "missing_scopes", "missing_scopes": ["im:chat:readonly"],
              "detail": "feishu_code=99991672", "checked_at": "2026-12-10T08:00:00Z" } }
```

- `status`：`unbound` 未连接 / `choose_chat` 待选群 / `ok` 正常（**已选群就是 `ok`**，有没有收到群里的 @ 看 `events`）/ `awaiting_message`（任务 #62 的旧值，后端不再返回；前端碰到按已连接显示） / `problem` 有问题 / `unknown` 还没检查出结果（前端按正常显示）。还没选群时 `status` 可能是 `problem`（例如没发布），前端这时不显示「有问题」，按「接入未完成」显示。没绑定时 `{ bound: false, status: "unbound", health: { status: "unbound" } }`。没有 `status` 的旧后端按 `bound` + `state` 显示。
- `health.reason`（`problem` 时）：`bad_credentials`（密钥失效或应用停用）、`secret_unreadable`（要重新填 Secret）、`app_disabled`、`not_published`、`pending_approval`、`no_bot`（没开机器人能力）、`missing_scopes`（列在 `missing_scopes`）、`connection_failed`（长连接连不上）、`bot_not_in_chat`（机器人被移出绑定的群）、`chat_dissolved`（群已解散）。事件、回调配没配好查不到，不会出现在这里。不认识的 reason 显示通用说明。
- `health.detail` 是飞书的错误码等，**只放进「复制诊断信息」**，页面上不显示。
- 后端每 10 分钟自动检查，推送或回复被飞书拒绝时立即检查；页面上随时可以点「重新检查」（`POST /feishu/binding/check`）。
- 前端（`lib/feishu-checks.ts` 的 `feishuStatus`、`describeHealth`）：标签和标签页圆点显示 未连接 / 接入未完成 · 还差 N 步 / 已连接 / 有问题；已选群时显示一个状态框：正常（带上次检查时间）或「飞书没连上」+ 原因 + 去哪一步修（「看「某一步」」展开步骤并跳过去，能在飞书后台修的给链接）+「重新检查」+「复制诊断信息」。`bad_credentials`、`secret_unreadable` 时状态框里直接出现 Secret 表单（App ID 已填好），保存后群不变。
- 监控：已选群且 `status: problem` 时，选了飞书的监控上渠道标签显示「飞书 · 未连接」（和 `channel_issues` 的 `NOT_CONNECTED` 同一个标签，不另加一行提示；鼠标悬停说明"最近一次检查发现有问题"，监控详情页上点标签去 `/channels?tab=feishu`）；监控自己的 `channel_issues` 已经有飞书时以它为准。

**四屏引导（任务 #62，2026-12-16，后端 PR #278，后端说明在后端 `docs/feishu.md`「接入引导」）**：一次只显示当前一屏。

| 屏 | 什么时候 | 显示 |
|---|---|---|
| 1 准备应用 | 没绑定，或 `stage: prepare`（凭证不能用了） | 建应用 + 机器人、导入权限（权限表默认收起）、填 App ID / Secret；按钮上方「保存后还要回飞书做 3 件事」，按钮「保存，继续」（保存中「正在核对…」）。填错只在表单下一句红字 |
| 2 还差 N 步 | `stage: steps` | 只列 ① 配事件和回调 ② 创建版本并发布 ③ 把机器人拉进群；系统查到了才打勾；有问题只在那一步下一句红字；8 行检查收在「检查详情」里（含「复制诊断信息」）；按钮「做完了，检查」 |
| 3 选一个群 | `stage: choose_chat` | 列群 + 刷新（刷新 = 重新检查） |
| 4 已连接 | 已选群（`state: active`；`stage: connected`，旧后端的 `awaiting_message` 也算）。**owner 12-17 起不再有单独的「等 @」屏** | 群、应用、连接状态 + 重新检查、换群 / 断开；紧接着一行「群里提问」（见下）；连接正常时才有测试卡片，「现在试试」在收到 @ 之后才显示（之前那行已经让用户去 @）；`status: problem` 时都不显示；「再看一遍步骤」展开第 1、2 屏的内容，三步按实际状态打勾（正常时都打勾） |

- `stage`：`prepare` / `steps` / `choose_chat` / `connected`（`awaiting_message` 是旧值，按 `connected`）。
- **「群里提问」那一行**（feishu-batch62 约定第 4 节，前端 `askState`）：已选群时看 `events.status`：`waiting`（或旧后端 `status: awaiting_message` 且没有 `events`）写「群里提问：待确认：去群里发一句 `@NichePop 你好`」，后面固定带「发了没回复？检查事件和回调」+「打开飞书开放平台」链接；**复测后第二批约定第 5 条（12-18）起不按时间变成报错**：后端 `events` 不再返回 `no_message`（只有 `ok` / `waiting`），旧后端的 `no_message` 前端按 `waiting` 显示，`steps` 里 events 的 `no_message` 按 `todo` 显示；`ok` 或没有 `events` 时不显示这一行。这行不改变状态，标签仍是「已连接」；只在连接与推送页显示，监控页不提示。等 @ 期间每 5 秒拉一次 `GET /feishu/binding`（页面在前台时），收到 @ 后这行消失。等 @ 期间出了真问题（`status: problem`）标签显示「有问题」，状态框照常写原因。
- `steps`：固定 events → publish → group，每项 `{ id, status: done | todo | problem, reason?, missing_scopes? }`。前端只给 `problem` 写红字；`todo` 只有 `publish:pending_approval`（在等管理员审核）写一句灰字，其他 `todo` 不写字。红字的 reason：`events` 的 `connection_failed`（`no_message` 12-18 起不再是问题，按 `todo`）（NichePop 还没连上应用：这时才写「先发布一次、再配事件、再发布一次」）；`publish` 的 `app_disabled`、`no_bot`、`missing_scopes`（带去「权限管理」的链接）；`group` 的 `missing_scopes`、`bot_not_in_chat`、`chat_dissolved`。不认识的 reason 写通用一句。
- `remaining`：`steps` 里不是 `done` 的个数。标签「接入未完成 · 还差 N 步」：第 2 屏用 `remaining`；第 3 屏（选群）写 **还差 1 步**（owner 12-17 起选好群就是已连接，@ 不再算一步）。
- **屏按 `stage`，标签按 `status`**（联调后，2026-12-17）。还没选群时 `stage: prepare`（Secret 被重置）回第 1 屏，表单下写和填错时同样的那句红字。**已选群时不回第 1 屏**：在「有问题」卡片里就地重填 Secret，群不用重选；旧后端已选群时给的 `prepare` 也按这样处理。
- 事件只认「收到这个群的 @」，不再用「发布通过」推断。旧绑定（升级前已选好群）后端算已收到 @，仍是已连接。
- 旧后端（没有 `stage`/`steps`）：前端按 `checks` 推出同样的三步（`stepsFromChecks`），事件这一步永远不会因为发布通过而打勾。
- 步骤编号：第 1 屏 1–3，第 2 屏 ①–③；检查文字里不再写「第 N 步」，「看某一步」按步骤名跳。

**接入引导（2026-12-10 飞书重整，任务 #62 前的七步版，已被上面四屏替代）**：

- 顺序改成只发布一次版本：1 创建应用、加机器人 → 2 在这里填 App ID / Secret（NichePop 马上连上长连接）→ 3 导入权限 → 4 事件和回调（长连接在线才能保存）→ 5 创建版本并发布（只这一次）→ 6 拉机器人进群 → 7 重新检查、选群。以前要先发布一次让权限生效、配完事件再发布一次。
- 保存 App ID 后，步骤里给直达飞书后台的链接：权限管理 `https://open.feishu.cn/app/<app_id>/auth`、凭证与基础信息 `https://open.feishu.cn/app/<app_id>/baseinfo`。事件与回调、版本管理与发布的网址格式没能确认，只链到 `https://open.feishu.cn/app`，步骤里写清在哪点。
- 截图占位全部去掉。
- `/feishu/setup` 的权限清单多一项可选权限 `im:message.p2p_msg:readonly`（私聊机器人时回"请在绑定的群里 @我 使用"），前端照后端给的显示，用途文案已加。

**接入检查（#193）**：保存和重新检查都返回 `checks`（每项 `{id, status, reason?, missing_scopes?, feishu_code?}`，顺序 credentials → bot → scopes → published → connection → events → callbacks → chats）和 `ready`。

- 保存成功后直接用返回里的 `binding` 和 `chats`，不再调 `GET /feishu/chats`。`ready: true` 时马上显示「已连接」并列出 `chats` 让用户选群。
- 每项的文字由前端按 `id` + `status` + `reason` 定（`lib/feishu-checks.ts`，文字在 `lib/i18n/channels.ts` 的 `feishu.check.words`）；不认识的 reason 或 status 按 status 显示通用文字，不报错。`manual`（事件、回调）显示「请自己确认」，不算通过。
- 「无法自动检查」的项一律显示成「请自己确认」，不算通过：`manual`（事件、回调），以及 `unknown / cannot_check`（后端 #199 复查后：飞书看不出是否已发布时的 `published`，和这时说「没有机器人」的 `bot`）。（任务 #62 起这 8 行只在「检查详情」里。）
- `bot` 是 `unknown` 时，`chats` 那一项按「等前面的步骤」显示（`skipped / needs_bot`），不再单独提示（`presentChecks`）。
- `scopes` 也可能是 `unknown`（`feishu_error` / `unavailable`）；重新检查时 `credentials` 是 `unknown`（超时、限流），`connection` 照常检查。
- 飞书的原文和错误码不显示在页面上（后端 #190）：`binding.connection_error`、`feishu_code` 只放进检查下面的「复制诊断信息」（点了才复制，页面上不展示）；每种情况用自己的中英文说明和要做的事。
- 页面打开时，已保存但还没选群的应用会自动重新检查一次（任务 #62 起：只在绑定里没有 `stage` 的旧后端上这样做）。
- 凭证不对：400 `BAD_CREDENTIALS`，`data.checks` 里只有 credentials 一项，前端显示在表单下面，不保存。

错误码 `BAD_CREDENTIALS`、`APP_TAKEN`、`CHAT_NOT_FOUND`、`NOT_BOUND`、`INVALID`、`SECRET_UNREADABLE`、`FEISHU_ERROR`（502，带 `feishu_code`，可能带 `reason`：`not_published` / `app_disabled` / `not_enabled` / `missing`，前端按 reason 说是哪步没做；11207、99991662 现在算 `not_published`，文字里含「或被停用」）、`FEISHU_UNAVAILABLE`（502，连不上飞书）前端各有提示。网关超时（504）显示「飞书太久没有回应」。

示例模式（`NEXT_PUBLIC_DEMO_MODE=true`）下由 App ID 决定飞书怎么回答，见 `lib/data/feishu-setup.ts`：含 `unpub` 没发布、`unsure` 看不出是否发布、`scope` 缺权限、`nochat` 没进群、`timeout` 连不上飞书、`many` 在 40 个群里；不以 `cli_` 开头或 Secret 少于 8 位算凭证错。「重新检查」会往下走一步。

**邮件（2026-12-10 规则 12；12-17 E9 和飞书对齐）**：监控邮件发到登录邮箱。连接与推送页的「邮件」能看到订阅状态并订阅 / 退订（`/channels?tab=email` 直接打开这一栏，监控上的"邮件 · 未订阅"链到这里）：

| 方法 | 地址 | 用途 | 状态 |
|---|---|---|---|
| GET | `/push/settings` | 前端只读 `email` 和 `subscribed.daily_report`（监控邮件的类别，后端 `CategoryDailyReport`）。`false` = 未订阅；没有这个键按已订阅。**12-17 起新建 / 编辑监控、问 AI 卡片也读它**（同一个缓存，`useEmailSubscription`，切回窗口自动重读；订阅或退订后各处马上变） | 已有，**要改**：`subscribed` 里要带上 `daily_report` |
| PUT | `/push/settings` | 重新订阅：入参 `{ "subscribed": { "daily_report": true } }`；退订（任务 #55 第 11 条，邮件页「退订」按钮，先确认「退订后所有监控都不再发邮件给你，登录验证码不受影响。」）：`{ "subscribed": { "daily_report": false } }`。返回同 GET。后端按类别逐个改（现有行为），不影响其他类别；`daily_report` 要在后端的 `Categories` 里，否则会回 400 `unknown category` | 已有 |

- 退订后后端在选了邮件的监控上给 `channel_issues: [{ channel: "email", code: "UNSUBSCRIBED" }]`，重新订阅后去掉。
- **显示（E9，调查报告 task54-email-channel 5.3）**：状态叫「已订阅 / 未订阅」（Subscribed / Not subscribed），按钮「退订 / 订阅」；后端码 `UNSUBSCRIBED` 不变。未订阅时：新建监控、编辑监控（没勾的）、问 AI 草稿卡片里邮件置灰、不默认勾，下面写「邮件未订阅，暂时不能选。先去 连接与推送 订阅监控邮件。」（卡片上「邮件未订阅 · 去订阅」）；编辑时已勾的保留，写「邮件未订阅：结果不会发到邮箱，也不会改发飞书。先去 连接与推送 订阅。」。问 AI 已建卡片的渠道名后带状态（「邮件 · 未订阅」「飞书 · 未连接」）。监控列表 / 详情标签「邮件 · 未订阅」；选中的渠道都不可用时详情页加一句「现在没有可用的推送渠道，结果只在网页上看。」。推送结果悬停「邮件未订阅，未推送」。接口不拒绝未订阅时选邮件（和飞书一致）。
- 邮件底部「通知设置」链接改到前端的连接与推送页 `${WebURL}/channels?tab=email`（现在指向不存在的 `/settings`，后端改）。
- 断开飞书的确认文案（2026-12-10 飞书重整规则 13）："断开飞书？正在生成的报告照常生成、结果在网页上；之后飞书不再推送。"换群时也说明"正在生成的报告照常生成、结果在网页上；之后的推送和回答都到新群"。不再提邮件（没发出的推送本来就不改发邮件）。

---

## 5. 套餐、价格和结账（前端 #25）

### 5.0 订阅状态（任务 #94；2026-12-25 owner 确认重做，所有页面只读它）

owner 定：状态只存一处、以后端为准，前端各页面只照着后端给的状态显示，不再自己拼。`GET /usage` 和 `GET /account/membership` 都带同一个 `subscription` 对象（后端 `internal/plans.Subscription`，前端类型 `lib/billing-state.ts` 的 `AccountSubscription`）。12-25 起把三件事分开：**阶段**（`state`）、**续费开关**（`cancel_at`）、**待付款**（`pending_payment`），按钮由后端按这三件事叠加算好放在 `actions`。项目没上线，直接改，不做兼容。

```
subscription: {
  state: "free" | "trialing" | "active" | "past_due" | "ended",
  plan: "starter" | "pro" | "premium" | "lifetime" | null,   // 订阅的套餐（past_due 时仍是订阅的套餐）
  entitled_plan: "free" | "starter" | ...,        // 现在实际享有的（管理员开通、终身版也在这里），最终以它为准
  interval: "monthly" | "yearly" | null,
  trial_end: ISO | null,
  period_end: ISO | null,          // 本期结束
  cancel_at: ISO | null,           // 只在 trialing / active 时可能非空：已取消，到这个时间结束、不再扣款；null = 自动续费。其他 state 一律 null
  overdue_since: ISO | null,       // past_due 开始时间
  auto_cancel_at: ISO | null,      // past_due 时 Stripe 最后一次重试的大致时间（拿不到为 null）
  has_subscribed: bool,            // 订阅过（结账不再给试用）
  first_payment_failed: bool,      // past_due 是试用到期后的第一笔（文案不写「续费」）
  pending_payment: null | { reason: "end_trial" | "change_plan", expires_at: ISO | null, amount, currency },
                                   // 只会出现在 trialing / active 上；expires_at = min(Stripe pending_update.expires_at（约 23 小时）, trial_end（试用中时）)
  pay_url: string | null,          // past_due 时是未付账单的 Stripe 支付页，有 pending_payment 时是待付账单的支付页，其他为 null
  actions: ["start_paid_now","change_plan","cancel","resume","manage_payment_method","update_payment_and_pay","cancel_now","complete_payment","subscribe"] 中的若干个
}
```

- **`state` 的 5 个值**：`free` 从没订阅过；`trialing` 试用中；`active` 生效中；`past_due` 逾期；`ended` 订阅过、已结束。原来的 `trial_canceled`、`active_canceled` 去掉，「已取消」改看 `cancel_at`。刚结账、周期还没落库的不会判成 `ended`。
  - 终身版：`state: "active"`、`plan: "lifetime"`、`cancel_at: null`、`actions: []`。
  - 管理员给的套餐：`state` 照订阅本身算（`free` / `ended` 等），享有什么看 `entitled_plan`。
- **`actions` 叠加规则**（后端 `actionsOf` 算，前端只照着显示）：
  1. 终身版 → `[]`。
  2. 阶段给基本按钮：`trialing` → `start_paid_now`、`change_plan`、`manage_payment_method`；`active` → `change_plan`、`manage_payment_method`；`past_due` → `update_payment_and_pay`、`cancel_now`；`free`、`ended` → `subscribe`（`ended` 重新订阅不再给试用）。
  3. 续费（只 `trialing` / `active`）：`cancel_at` 为 null → 加 `cancel`；非空 → 加 `resume`，并去掉 `change_plan`。
  4. 待付款（`pending_payment` 非空）：加 `complete_payment`；去掉 `start_paid_now`、`change_plan`、`resume`；保留 `cancel`、`manage_payment_method`。有待付款时点「取消订阅」，后端先作废那张账单、确认没被付清再到期取消；刚好被付清或订阅已变时返回 409 `subscription_change_pending`（go-modules#80），前端提示「付款状态刚刚变了 · 已刷新订阅，请核对后再试。」（英文 "The payment status just changed · We’ve refreshed your subscription. Check it, then try again."）并重读订阅、用量和账单。
- **页面按钮只看 `actions`**（`lib/billing-state.ts` 的 `subscriptionActions` / `canSubscription`，账单页的按钮列表 `lib/billing-presentation.ts` 的 `billingButtons`）。前端不再按 `state` 或 `pending_payment` 自己过滤。
- **套餐名读 `entitled_plan`**：账户页、订阅与账单页「当前套餐」、左下角、`usePlan()`。past_due、ended 时一般是「免费版」。
- **`GET /stripe/subscription` 只取 `subscription` 里没有的明细**：银行卡（尾号、有效期）、已预约的下期变更 `scheduled_change`、「更改套餐」弹窗里的费用预览与提交前复核；「付这笔账单 / 完成付款」的链接先用 `subscription.pay_url`，为空时退回 `pending_payment.invoice_url`、`open_invoice.hosted_invoice_url`（只放行 `https://invoice.stripe.com`）。任何「状态、套餐、能点什么」都不从它推。
- 没给 `subscription` 的旧后端按没有订阅处理（前后端一起上线）。

**页面文案**：主标签只写阶段（`lib/billing-presentation.ts` 的 `subscriptionStatusText`）：免费版不加标签（旁边套餐名已是「免费版」）、「试用中」、「生效中」、「逾期」、「已结束」（英文 Trial / Active / Past due / Ended）。标签下一行（`lib/billing-state.ts` 的 `subscriptionLine`）：

| state | cancel_at | 订阅与账单页 / 账户页那一行 | 账单页按钮（按 `actions`） |
|---|---|---|---|
| free | — | 无（管理员给的套餐写「有效期至 X」） | 「升级套餐」 |
| trialing | null | 「按月 · 试用到 X，届时开始扣款」 | 「立即开始付费」「更改套餐」「取消订阅」；「付款方式」卡片 |
| trialing | 非空 | 「已取消，试用到 X 结束，不会扣款」（X = `cancel_at`） | 「立即开始付费」「恢复订阅」；「付款方式」卡片 |
| active | null | 「按月 · 下次续费 X」 | 「更改套餐」「取消订阅」；「付款方式」卡片 |
| active | 非空 | 「按月 · 已取消，X 结束，不再扣款」（X = `cancel_at`） | 「恢复续费」；「付款方式」卡片 |
| active（终身） | null | 无，写「终身权益」 | 无 |
| past_due | — | 红字「付清前按免费版使用，付清后恢复 Starter」；顶部红框（标题「上次扣款没有成功」，`first_payment_failed` 时「第一笔扣款没有成功」；`auto_cancel_at` 有值时加「一直不付的话，订阅约在 X 自动结束」；两步说明） | 「更新付款方式并付款」（及「付这笔账单 ↗」）、「结束订阅」（确认：订阅马上结束，没付的账单作废） |
| ended | — | 无；管理员给了套餐（`entitled_plan` 不是 free）时不显示「已结束」标签，写「有效期至 X」，和 free 时一样 | 「重新订阅」。**不展示、不引导付旧账单**（owner 12-08：付款记录不显示「有账单还没付」和去付款的链接） |

- **+ 待付款**（`pending_payment` 非空，只在 trialing / active）：原阶段、标签、那一行照常，顶部黄框「这次付款没完成」：
  - 试用中（`reason: "end_trial"`）：「试用到 X 结束时会用当前的卡自动扣款；想现在开始，换卡后再点「完成付款」。」（X = `trial_end`）；已取消的试用写「试用到 X 结束，不会扣款；想现在开始，换卡后再点「完成付款」。」
  - 换套餐（`reason: "change_plan"`）：「套餐变更的付款还没完成，变更还没生效，当前套餐不变。」
  - `expires_at` 有值时加「X 前可以完成」。按钮「完成付款」（有付款链接时直接打开 Stripe 账单页）「更新付款方式」；`actions` 有 `cancel` 时主卡片仍有「取消订阅」，确认框多一句「这笔没完成的付款会作废。」
- **左下角**：past_due 写「付款未成功 · 去处理」、有待付款写「付款未完成 · 去处理」，都到 `/billing`；其他按套餐名 +「升级」。
- **定价弹窗 / 价格页**：free「开启 N 天免费试用」；ended（或 `has_subscribed`）按钮「重新订阅」、说明「这次没有免费试用」；trialing / active 本档「当前套餐」，其他档「更改为此套餐」；已取消（`actions` 没有 `change_plan`、有 `resume`）其他档「在订阅与账单里管理」；有待付款时其他档「先完成付款」；past_due 没有一档标「当前套餐」，都「先完成付款」。

- **拦截**：监控个数已满的弹窗和面板在 past_due 时说明「Starter 的付款没有成功，现在按免费版使用……付清后恢复 Starter，因此暂停的监控也会自动恢复」，按钮「去付款」→ `/billing`（不是「升级套餐」）。点数不够处的「立即开始付费获取满额点数」只在 `actions` 有 `start_paid_now` 时出现；其余「获取点数 / 升级」打开定价弹窗，弹窗按上表显示。用量页 past_due 或有待付款时顶部提示、标题旁按钮都是「去付款」。
- **写接口**：`POST /stripe/subscription/cancel` 由后端按状态决定：past_due 时立即取消并作废未付账单（返回框架格式 `status: "canceled"`、`cancel_type: "immediately"`），其他状态到期取消（`status: "cancelling"`、`cancel_type: "end_of_period"`）；返回里不带 `subscription`，前端取消后重读 `/account/membership` 和 `/usage` 拿新状态。past_due 时提示「订阅已结束，以后不再扣款」。「立即开始付费」「换套餐」扣款失败时接口返回成功但带 `pending_payment`，订阅不变成 past_due。「立即开始付费」确认弹窗写明「扣款失败不影响试用」。

定价页（`/pricing`、`/zh/pricing`）和工作台里的套餐弹窗用同一套卡片（`components/pricing-cards.tsx`）。套餐名、价格、点数、监控个数、最快频率、试用天数都读后端，前端不写死任何数值；以后改价格只改后端（`internal/plans`）和 Stripe 的价格。

| 方法 | 地址 | 用途 | 状态 |
|---|---|---|---|
| GET | `/plans` | 在卖的套餐、每样东西扣多少点、试用天数。不用登录 | 已有 |
| GET | `/capabilities` | `billing.offers.subscriptions`：哪些套餐、按月按年现在能买 | 已有（模板） |
| GET | `/usage`、`/account/membership` | `subscription`（5.0）：决定按钮是订阅、更改、当前还是先付款 | 后端 #94 |
| GET | `/stripe/subscription` | 只取已预约的下期变更 `scheduled_change`、「更改套餐」弹窗的复核 | 已有（模板） |
| POST | `/stripe/checkout/session` | 创建付款，跳 Stripe | 已有（模板） |
| POST | `/stripe/subscription/end-trial/preview` | 试用期内预览「立即结束试用、马上付费」的应付金额（整数分）与下次续费日 | 已有（go-modules #67 / PR #69） |
| POST | `/stripe/subscription/end-trial` | 试用期内立即结束试用并扣款，返回 `active` / `requires_action` / `payment_failed` | 已有（go-modules #67 / PR #69） |
| GET | `/usage` | 当前套餐 `plan`（`free` / `starter` / `growth` / `team`）、`subscription`（5.0）、这一期的起止、`check_every`、点数 | 已有（这一期和新字段 #210；`subscription` #94，替代 `trialing`） |

**`GET /plans` 前端读的字段**（`lib/plans.ts`）：

- `plans[]`，便宜的在前，每个读：
  - `plan`：显示名，首字母大写显示（`starter` → Starter）；
  - `billing_plan`：**结账和改套餐时发给后端的就是它**（Starter `starter`、Growth `pro`、Team `premium`），前端不自己拼；
  - `monthly_usd`：按月价格；`yearly_usd`：按年付时折合每月的价格（卡片上按年显示的每年总价 = 它 × 12）。**两个价格各自判断**：缺失或不大于 0 的，这一档就不按这种方式卖，卡片上显示“—”和“暂不提供按年/按月付费”，按钮不能点，不会显示 $0；两个都没有的整档不显示；
  - `monthly_credits`、`monitors`、`monitor_every_seconds`（换成"每天 / 每 6 小时 / 每小时"）。
- `costs`：`report`、`monitor_run`、`ask`，用来写"一份报告多少点"和每张卡片上的"每月大约能做"。
- `trial_days`：按钮"免费试用 N 天"，说明写"首次订阅可免费试用 N 天"；是 0 时按钮写"订阅"，不提试用。
- `trial_credits`（后端 #201 / #210，2026-12-14 口径为 0）：试用期不额外赠送试用点数，档位的 `monthly_credits` 在第一笔扣款成功后才发。定价页和套餐弹窗的试用说明、对比表的试用行及常见问题统一写明「试用含全部功能，点数使用注册赠送的 100 点」（不再宣传试用期额外送点数，也不会因 `trial_credits: 0` 出现「含 0 点」）。
- 卡片上的"每月 N 点"保留（年付也是每月发一次）。说明写"套餐点数每次扣款后发放，到下次扣款日到期（按年付每月发一次）；升级时按本期剩余时间补发差额"（后端 #210）。
- 按年"省 N%"按两种价格都有的套餐 `yearly_usd / monthly_usd` 算，取最小的那个。
- **能不能买**再看 M1 阶段开放状态（`lib/plans.ts` 的 `isComingSoonPlan`）：M1 阶段仅开放 Starter 订阅购买，Growth（`pro`）和 Team（`premium`）在定价页、套餐弹窗与账单页均展示为「即将开放 / Coming soon」并禁用购买入口，不会跳转 Checkout。开放档位再看 `GET /capabilities` 的 `billing.offers.subscriptions`：某档的某种计费方式不在里面（或 `billing.enabled` 为 false），按钮不能点，写"暂时不能购买"。读不到 `/capabilities` 时不拦，点击时结账流程会再查一次。
- **试用**：后端对订阅过的用户不再给试用（go-modules `HasUsedTrial`）。前端看 `subscription.has_subscribed`（#94）：true 时按钮写"订阅"、说明写"你之前订阅过，这次订阅没有免费试用"；否则写"首次订阅可免费试用"。
- 缺 `billing_plan` 或价格的套餐不显示；一个都没有、或接口读不到时，页面显示"暂时读不到套餐和价格"和重试按钮，**不显示任何价格**。
- 示例模式（`NEXT_PUBLIC_DEMO_MODE=true`）不请求接口，用 `lib/data/plans.ts` 里的 `DEMO_PLANS`（和 2026-12-05 的真实返回一致，有测试对照）。

**已有订阅的用户**（`subscription.state` 是 trialing / active，不论 `cancel_at`）：卡片按钮和点击后的实际流程一致（`lib/plans.ts` 的 `planAction`，规则同 `lib/pricing-checkout.ts`，都读 `subscription`）：当前档写"当前套餐"且不能点，其他档写"更改为此套餐"，同档换计费方式写"改为按年/按月付费"，点了打开更改套餐弹窗（预览里有应付金额和生效时间），不新建付款，也不提试用。已经安排了更改（比如到期降到 Starter）时，那个目标档写"已安排更改到此套餐"，点开看生效时间；当前档写"保留当前套餐"。已取消续费时其他档写"在订阅与账单里管理"（先恢复）。有待付款时其他档都写"先完成付款"；付款逾期（past_due）时**所有档**都写"先完成付款"、没有"当前套餐"（见 5.0），点开引导去订阅与账单付款。终身版用户的说明和按钮都是"在订阅与账单里管理"。

**结账**：入参 `{ product_type: "subscription", plan: <billing_plan>, interval: "monthly" | "yearly", success_url, cancel_url, metadata? }`。付完回 `/billing?checkout=success`，取消回定价页（带 `checkout=cancelled`）。没登录先弹登录，登录后接着买。

**试用期内立即结束试用、马上付费**（`neobangllc/go-modules#67` / PR #69，`lib/api.ts` 的 `previewEndTrial` / `endTrialNow`，`lib/end-trial.ts`，`components/account/end-trial-dialog.tsx`）：

- **展示条件**：已登录且 `subscription.actions` 含 `start_paid_now`（试用中，含已取消的试用；有待付款时后端不给；#94、12-25）。所有页面同一个判断（`lib/end-trial.ts` 的 `canEndTrialNow`、`useEndTrialAvailability`）。
- **扣款失败不影响试用**（#94）：确认弹窗写明；失败时接口带 `pending_payment`，仍是试用，订阅与账单页显示「这次付款没完成」提示条，可换卡重试。
- **扣款成功后等点数到账**（#94 联调 D）：点数在 Stripe `invoice.paid` 回调后才发（几秒）。成功后按 `CHECKOUT_REFRESH_DELAYS_MS`（0、1、2、4、8 秒）再读 `GET /usage`，余额或 `granted_this_period` 变大就停，然后刷新页面上的点数和订阅（`lib/end-trial.ts` 的 `waitForPlanPoints`）。
- **两个入口**：
  1. 订阅与账单页（`/billing`）：当前试用中订阅卡片展示主按钮「立即开始付费 / Start paid plan now」，点击打开确认弹窗。
  2. 点数不足与试用提示处：用量页（`/usage`）试用横幅，以及问 AI（输入框 402、运行失败、模式提示、报告/监控建议卡）、报告（新建弹窗、重试失败横幅）与监控（新建/编辑表单、立即运行、重试、因点数跳过运行提示）的 `INSUFFICIENT_CREDITS` 提示，在试用态下优先展示「立即开始付费获取满额点数 / Start paid plan now for full credits」并直接打开确认弹窗，而非只引导去重新买套餐。
- **确认弹窗流程**：
  1. 打开即发 `POST /stripe/subscription/end-trial/preview`（空对象 `{}`），校验 `amount_due`（最小货币单位整数分）与 `currency`，格式化展示「本次将立即扣款（如 `$49.00`）」「下次续费日期（优先 `next_billing_at`，回退 `period_end`）」「扣款成功后将立即发放当月套餐点数」。
  2. 点击确认发 `POST /stripe/subscription/end-trial`（带防重复提交 loading 态，提交中不可关闭弹窗）：
     - `status === "active"`：弹出成功提示，刷新 `GET /usage`（侧栏点数与试用态即时更新）、清理账户资源缓存并回调页面刷新订阅/点数/账单记录，关闭弹窗；
     - `status === "requires_action"` 或 `"payment_failed"`：在弹窗内展示需验证（3DS）或扣款失败说明，并提供新标签页打开 `hosted_invoice_url`（仅放行 `https://invoice.stripe.com`）的「去完成付款 / Complete payment」按钮，后台同步刷新状态；
     - `400 subscription_not_trialing` / `409 subscription_change_pending`（预览或确认阶段）：展示中英文友好提示并自动刷新最新状态。

**`GET /usage` 什么时候重新取**（12-17 C7）：全站共用一份（`hooks/use-account.tsx`）。除了登录后，还在这些时候重新取：在工作台里切回这个标签页（不论离开多久，联调问题 5；用量页的点数记录仍是离开 60 秒以上才重读）、进入用量页、打开账户菜单；建、删、暂停、恢复、编辑监控，立即运行、停止（`useMonitorCacheActions` 里统一取）；运行跑完（监控详情和运行页）；报告生成完或停止；问 AI 每次回答结束。先显示旧数、取到后换新数。左下角点数卡片的「明细」进 `/credits`（E4），账户菜单「用量」仍进 `/usage`。

**`GET /usage` 前端读的字段**（`lib/account.ts`，后端 #205、#210）：

- `subscription`（#94，见 5.0）：试用中 = `state` 是 `trialing`（不论 `cancel_at`；旧字段 `trialing` 前端不再读）。试用期不额外发试用点数，`credits.monthly` 是付款后才发的数：用量页写"试用中：试用含全部功能，点数使用注册赠送的 100 点，第一笔扣款成功后发 M 点"，侧栏点数条下写"试用含全部功能，使用注册赠送的 100 点 · 付款后发 M 点"，进度条按试用期池子（`max(balance + used, granted_this_period)`）画，不按 `monthly`；订阅与账单页的状态写"试用中"、日期写"试用结束"。
- `period_start` / `period_end`：**这一期**（订阅的计费周期；年付是其中这一个月；试用是试用期；没有套餐时是本自然月）。套餐点数在 `period_end` 到期。用量页"本周期已用点数"下写这一期的起止，"剩余点数"下写"每个付费周期发 M 点 · 本周期的 {period_end} 到期"；没有套餐（`monthly` 为 0 且不在试用）时标题写"本月已用点数"。
- `credits.balance`、`credits.monthly`（这一档整期给多少）；`credits.used_this_period`（这一期已用），没有时退回旧名 `used_this_month`（同一个数）；`credits.granted_this_period` 只在试用中拿来当试用点数条的上限，**不拿它画套餐的进度条**（升级补差、晚付、重订时会比 `monthly` 大）。
- `monitors.used` / `monitors.limit`（任务 #55 第 3 条，后端改）：和监控页 `GET /reports/monitors` 的 `limits.used` / `limits.monitors` 同一个来源：`used` = 没暂停的监控个数，`limit` = 套餐上限，没套餐 = `host.reports.free_monitors`（默认 1）；没有上限时 `-1`。用量页标题写「监控」，数写「已用 1 / 1 个监控」，和监控页同一句（`reportMonitors.usage`）。
- `x_posts`：后端保留，**前端不显示**（任务 #55 第 9 条，定套餐时再说）。
- 未登录打开用量页：不显示「套餐」和「升级」，提示「登录后查看点数和监控用量。」
- 用量页和订阅与账单页按同一套判断（`lib/account.ts` 的 `planPointsStatus`）写点数的那句话。它要读：`/usage`（含 `subscription`）；`GET /stripe/subscription` 只看有没有已预约的下期变更；最近 100 条 `GET /credits/transactions`（接口不能按来源筛，一页最多 100 条）。
  - **没有订阅**：`subscription.state` 不是 active（试用和逾期另算）；`entitled_plan` 是 `lifetime` 时按终身版。
  - **试用点数和套餐点数分开算**：`granted_this_period` 把还没过期的试用点数和套餐点数加在一起，分不出这一期的套餐点数发了没有，所以从点数明细里分别加：还没过期的 `plan_credits` / `manual_plan_credits` / `monthly_credits` 发放算套餐点数，`trial_credits` 算试用点数。这 100 条可能没覆盖到最近 62 天（套餐点数最长约一个月有效，试用点数到试用结束那个月的月底）时，算「不确定」，不下结论。
  - 分这几种情况：
    - 试用中：「试用中：试用含全部功能，点数使用注册赠送的 100 点，第一笔扣款成功后发 M 点」。已取消（`cancel_at` 非空）的试用写「不会扣款，试用结束后也不会发套餐点数」。
    - 扣款没成功（`subscription.state` 是 `past_due`；这时 `/usage` 说是 `free`）：用量页顶上提示「订阅的扣款没成功……请到订阅与账单付款」，按钮「去付款」到 `/billing`，标题旁的「升级」也换成「去付款」。订阅与账单页写「付款完成后发这一期的套餐点数」。
    - 有套餐、但现在没有有效的套餐点数（试用结束后第一笔还在扣，约 1 小时；或者续费还没扣）：「这一期的扣款还没完成，扣款成功后发 M 点」。读不到明细时，只有 `granted_this_period` 为 0 才这么说，而且不写数字。
    - 没有订阅的套餐（管理员手动开通、合作方）：「套餐由我们开通，不扣款：每月发 M 点 · 当前这批 {period_end} 到期」。按后端 `docs/plans.md`：从第一次发放起一个月一期，发「这一档的点数 − 还有效的套餐点数」。订阅与账单页同样意思，写得长一些。
    - 终身版（`subscription.entitled_plan` 是 `lifetime`；用户自己一次性付过钱，不说「由我们开通」）：「终身版：每月发 M 点 · 当前这批 {period_end} 到期」，发放规则同上。
    - 有订阅、这一期的套餐点数已经发了：
      - 月付：「本周期的套餐点数 {period_end} 到期；下次扣款成功后发 M 点」。
      - 已安排下期变更：「下次扣款成功后按变更后的套餐发点数」，不写数字。
      - 年付：「每月的订阅日发 M 点，当前这批 {period_end} 到期」；已取消续费的年付，只在最后一个月改写成「之后不再发新的点数」。
      - 月付已取消续费：「之后不再发新的点数」。
    - 没有套餐（`monthly` 为 0），余额大于 0，还有没过期的套餐或试用发放（年付付了钱、订阅被取消，后端仍按月发；或者试用中取消、试用点数还没过期）：「现在没有生效的套餐，没用完的套餐点数仍可使用 · 最近一批 {next_expiry_at} 到期」。**不写点数**：明细和 `granted_this_period` 都是发放总数，没有扣掉用掉的；余额又含注册和邀请送的点数，哪个数都可能说错。明细读全了、只有试用发放时写「试用点数」；没读全或读失败（用 `granted_this_period` 判断有没有）时写「套餐或试用点数」。余额为 0 时按没有点数处理，写下面那句。不再写「现在没有套餐点数」。
    - 什么都没有：「现在没有套餐点数，注册和邀请送的点数用完为止」。
  - 订阅、明细还在读的时候不写这句话。订阅读失败时：订阅与账单页不写；用量页对有套餐的人写通用的「套餐每期发 M 点 · 本期的点数 {period_end} 到期」。
- 更改套餐的弹窗里：
  - 按比例立即生效（`immediate_prorated`）、要付钱的升级：「按本期剩余时间补发两档点数的差额（按实际扣款折算）」；
  - 开新周期的（`immediate_reset_cycle`）：「付款成功后发新套餐的点数，扣掉原套餐本期没用完的部分」；
  - 下期生效的：「变更后的第一次扣款起发新套餐的点数」。

**点数明细里的问 AI 和报告**（任务 #55 第 6 条，`lib/account.ts` 的 `agentCharge`）：`source` 是 `agent_run`（以前的 `agent_reply` 也算），按 `source_id` 的后缀认：`…:reply` → 来源写「问 AI」，没有说明；`…:analysis` → 「报告 · 主题」；`…:tool:…`（查资料的扣点）按 `reason` 开头认是问 AI 还是报告。主题从 `reason` 取：后端以后写「报告 · canva.com」「Report · canva.com」「关键词报告 · …」，旧记录是「报告：canva.com · analysis」「Report: canva.com · analysis」，去掉前缀和末尾的 ` · analysis` / ` · answer` / 查资料的名字。问 AI 新记录的 `reason` 是「问 AI」/「Ask AI」，旧的「AI 回答 · answer」「AI reply · answer」也显示「问 AI」。退回（`kind: refund`，`source_id` 末尾多 `:refund`）的来源写「点数退回」，说明写退的是什么（「问 AI」或「报告 · 主题」）。英文界面同理（Ask AI / Report · subject / Points returned），不出现 answer、analysis 这些代码。原来退回下面的「退回 #编号」不再显示。

**点数明细**（`GET /credits/transactions`，`lib/account.ts` 的 `creditSource`、`creditNote`）：来源 `plan_credits`、`manual_plan_credits` 显示"套餐点数"，`trial_credits` 显示"试用点数"，以前的 `monthly_credits` 仍显示"每月套餐点数"。套餐点数的说明只显示它覆盖的日期（"12月8日–1月8日"），账单只付了一部分（`reason` 里有 `paid X of Y`）时加"按实付比例"；不显示后端的英文 `reason`、档位、金额，也从不显示 `source_id`（里面是账单编号）。到期时间读每一行的 `expires_at`（现在是下次扣款日，不是月底）。

**免费版**：`/plans` 里没有免费档，定价页按创始人 11-28 的决定不放免费档（没有价格为 0 的卡片，也没有"免费开始"）。没付费的用户 `GET /usage` 的 `plan` 是 `free`，工作台里显示"免费版"。

**套餐名**：`/usage`、`/reports/monitors` 的 `plan` 是 `free` / `starter` / `growth` / `team`；订阅和会员接口（`/stripe/*`、`/account/membership`）里是模板的 `starter` / `pro` / `premium` / `lifetime`。前端统一显示成免费版 / Starter / Growth / Team（`pro` 显示 Growth，`premium` 显示 Team，`lifetime` 显示终身版）。

**付款方式和换卡**（订阅与账单页，`lib/billing-portal.ts`、`components/account/payment-portal.tsx`；前端 #25 的遗留，后端 #142）：

| 方法 | 地址 | 用途 | 状态 |
|---|---|---|---|
| POST | `/stripe/portal/session` | 入参 `{ return_url }`（固定 `${NEXT_PUBLIC_APP_URL}/billing?portal=return`，后端只校验域名，带参数没问题），返回 `{ url }`，跳 Stripe 客户门户：换卡、改账单信息、看和下载发票 | 已有（模板） |
| GET | `/stripe/subscription` | 只读明细：`payment_method`（`Brand` / `Last4` / `ExpMonth` / `ExpYear`）、`pending_payment.invoice_url`、`scheduled_change`；状态一律读 `subscription`（5.0） | 已有（模板） |

- **谁能看到「付款方式」卡片**（#94）：`subscription.actions` 含 `manage_payment_method` 或 `update_payment_and_pay` 时显示；账单功能没开时不显示。
- 卡片上写「Visa 尾号 4242　有效期至 04/28」，卡已过期时后面加红色「已过期」；没有卡的信息时写「银行卡和账单信息由付款服务商 Stripe 保管」。
- **付款逾期**（`subscription.state` 是 `past_due`，按钮和文案见 5.0）：页面顶部红色提示「上次扣款没有成功」（首次失败「第一笔扣款没有成功」），说明「{套餐} 的续费没能从你的卡里扣款。付清前账号按免费版使用，付清后马上恢复 {套餐}」，下面列两步：① 先更新付款方式（在门户左侧「钱包」里加卡并设为默认）；② 再在同一个页面付清没付的那一期（「概览」→「未结账单」→「立即支付」，在打开的账单页上完成支付），并写明只换卡不会自动付清。主按钮「更新付款方式并付款」打开门户。「当前套餐」写免费版（`entitled_plan`），旁边红色标签「付款未成功」，下面一行红字「付清前按免费版使用，付清后恢复 {套餐}」。
  - **为什么要写两步**（2026-12-08 连真实 Stripe 测试门户实测）：在门户里只换卡，Stripe 不会马上重扣那张没付的账单，账单仍是 `open`、订阅仍是 `past_due`，要等 Stripe 几天后的自动重试；点「立即支付」付掉后才变回 `active`、发点数。付款逾期时后端也不返回账单的付款链接（`pending_payment` 只在升级还没付时有，go-modules#46），所以没有「付这笔账单」直达按钮，只能在门户里付。
  - **从门户回来后仍然逾期**（回跳地址带 `?portal=return`，或用浏览器的返回键回来；后者靠打开门户前在 `sessionStorage` 记一笔）：标题改成「还差一步：付清没付的那一期」，说明「卡已更新的话，还需要付清没付的那一期：再进入 Stripe 页面，在「概览」的「未结账单」里点「立即支付」。刚付完的话，状态可能要过一两分钟才更新」，主按钮「去付清这一期」，旁边「刷新状态」重新读订阅。
  - 英文版门户的按钮名没有实测过，英文文案写「the Pay button next to the unpaid invoice」，不写死按钮全名。
- **有待付款**（`subscription.pending_payment` 不为空，比如「立即开始付费」或升级要补的钱没扣成功）：顶部用中性底色提示「这次付款没完成」，文案和按钮见 5.0。
- `pending_payment.invoice_url` 是 `https://invoice.stripe.com/…` 时（实际只在有待付款时才有）旁边再加「付这笔账单 ↗」（新标签页打开 Stripe 的账单页直接付）；付款逾期和有待付款时不显示「更改套餐」（`actions` 里没有）。
- **打不开门户**：不显示后端原话。登录失效 → 「登录已失效」+ 登录按钮；400 `billing: no billing customer` → 「这个账号还没有绑过卡或付过款」，不给重试；请求没有任何回应（断网，或者后端停了，前端分不出来）和其他情况 → 「出错了，请稍后再试。」+ 重试，不说成用户的网络问题（任务 #55 第 15 条：系统错误统一这一句，登录、账户、账单、邀请这些页面不再有「复制诊断信息」；飞书检查里的「复制诊断信息」是排查飞书设置用的，保留）。
- **付款记录里未付的账单**：`GET /stripe/invoices` 的 `AmountUSD` 现在是**已付金额**（go-modules `amount_paid`，neobangllc/go-modules#46 还没修），未付的账单会是 0。所以只有 `paid` / `no_payment_required` 显示金额；`void` / `canceled` / `draft` 等不会再收钱或还没开出的显示「—」；其他状态（`open`、`uncollectible` 等）金额栏写「未付」，表格上方提示「有账单还没付。未付账单的金额请看发票（下载），或在 Stripe 页面查看」，能打开门户时带「管理付款方式」链接。go-modules#46 修好、返回应付金额以后，可以改回显示金额。

**邀请好友**（任务 #55 第 5、7 条，`lib/account.ts` 的 `getReferrals`、`app/(workspace)/referrals/page.tsx`）：

| 方法 | 地址 | 用途 | 状态 |
|---|---|---|---|
| GET | `/referrals?page=&limit=` | 邀请记录和合计，一次读完。最新在前，`limit` 默认 20、最多 200 | 后端任务 #55 新增 |
| GET | `/referral/code` | 邀请链接 | 已有（模板） |

- 返回 `{ items, total, page, limit, stats }`。`items[]`：`id`、`invitee_email`（后端已打码，如 `te***@example.com`；账户删了是 `""`，前端显示「-」）、`status`（`pending` / `activated` / `expired`）、`created_at`、`activated_at`、`expires_at`（拿付费奖励的截止时间，`null` 显示「-」）、`reward_credits`（= `signup_credits` + `paid_credits`，邀请人实际拿到的）。不再给用户 ID。
- `stats`：`total_referred`（已注册）、`activated`（已付费）、`pending`、`total_reward_credits`（邀请人收到的全部邀请奖励，**含注册奖励**）。页面「奖励点数」读它。
- 模板的 `/referral/list`、`/referral/stats` 页面不再读（`stats.TotalRewardCredits` 只算付费奖励，所以以前一直是 0）。
- 手机宽度下每条邀请是一张卡片（第 17 条）。
- **邀请链接带邀请人的语言**（第 12 条）：中文界面复制的链接加 `lang=zh`（`lib/referral-rewards.ts` 的 `inviteLinkIn`），邀请页按它显示，右上角能切换语言。从邀请页注册成功（`user.is_new`；Google 登录会回到邀请页，`/invite` 已加进 `lib/oauth-flow.ts` 的回跳白名单）直接进问 AI，提示「注册成功，你和好友各得 200 点」（200 是后端 `host_hooks.go` 的数）；「你已经登录了。邀请只对新注册的账户有效。」只给本来就登录着、或用老账号登录的人。

---

## 6. 新结构下前端不再调用的接口

这些接口对应的页面和代码已经从前端删掉，后端可以不再为网页维护：

| 接口 | 原来的用途 |
|---|---|
| `GET/POST /monitors`、`GET/PATCH/DELETE /monitors/:id`、`…/feed`、`…/pause`、`…/resume`、X 帖子估算 | 旧的线索监控（2026-12-10 起后端也停掉它的定时调度和推送，开关默认关，代码和表暂时不删） |
| `GET/PUT /reports/config` | 报告设置（报告现在没有设置） |
| `GET /reports/today` | 今日报告 |
| `POST /reports/config/suggestions`、`GET …/:id` | 填域名生成报告配置（由 3.1 的一句话分析取代） |
| `GET /agent/platform/reports/:id` | 对话里读报告正文（2026-12-09 骨架起改读 `GET /reports/:id`，状态和正文一起拿） |

仓库里还留着、但只被**已隐藏的趋势页**使用的接口（`/niches`、`/niche-trends/month`、`/niche-tracks`、`/watchlist`、`/digest-subscriptions`、`/digest-reports`）：不属于 MVP 主流程，趋势功能已经去掉，这些页面没有入口。

除第 5 节的套餐和结账外，账户、订阅、点数、付费相关的接口不在这份清单里，由负责账户基建的同学维护。

**任务 #52 第二批：问 AI 的「再试一次」原地重试（2026-12-16，前后端一起上）**

点「再试一次」不再把原话当成新的一句重发：不新增用户那句话，原来那条失败提示原地变成生成中，再变成结果（或再次失败）；连续点多次也只有一段；刷新后也一样。普通问 AI、「生成报告」「创建监控」模式、断网、回答失败、已停止都这样，重试沿用那句话原来的模式。未登录（`/agent/guest/messages` 的 retry）本来就是原地重试，不变。前端按这句话走到了哪一步来定（`lib/data/reply-retry.ts`）：

1. **后端没回应（还没拿到 `run.created`：断网、超时、5xx）**：用**同一个 `request_id`** 再调 `POST …/conversations/:id/messages`（内容、`mode` 不变）。其实已送达时后端按 `request_id` 返回已存的那句和它的运行、从头回放事件（不新开、不重复扣点，已有结果直接显示）。收到 4xx 明确拒绝后下次换新的 `request_id`（没存，不会多一句）。
2. **运行有了但事件流断了**：按运行 id 从头读 `GET …/runs/:id/events`，不重跑。
3. **运行已失败或已停止**：`POST /agent/platform/runs/:runID/retry`。
   - 入参 `{ request_id, locale? }`。带 `Accept: text/event-stream` 时返回新运行的事件流（和 `POST …/messages` 一样，第一条 `run.created` 带新 `run_id`）；不带时 202 `{ message, run }`。
   - 只对回答类运行（普通问 AI、报告模式、监控模式的那一轮）且状态是 `failed` / `canceled` 的生效。已经生成出报告的用报告自己的重新生成，不走这里。
   - 用原来那句用户消息（`input_message_id`、`mode` 不变），不新增用户消息。原来那条失败 / 已停止的 AI 消息（包括停止时留下的半截内容）被新回答替换：`GET …/messages` 里这句问题下面只有一条回答，位置不变。上下文只用这句问题之前的内容。
   - 防重复：同一个 `request_id` 再调返回同一次新运行并回放，不新开、不重复扣点。两个标签页用不同 `request_id` 同时点，只开一次，另一个得 409 `RUN_NOT_RETRYABLE`。前端：没收到明确回应（断网、超时、5xx）保留同一个 `request_id`，直到拿到新运行的 `run.created`；收到 4xx 后下次换新的。
   - 扣点和普通回答一样，交付才扣；原来那次已扣过的不能再多扣。
   - 错误：404 运行不存在或不是这个人的；409 `RUN_NOT_RETRYABLE`（还在排队 / 生成，或已完成，或不是这句问题最新的一次运行；`data.run_id` 给这句问题当前的运行，前端直接跟读它）；409 `BUSY`（同 `POST …/messages`）；402 `INSUFFICIENT_CREDITS`（带 `need`、`balance`，不删对话）；429 照旧。
   - 重跑后 `GET …/conversations/:id` 的 `active_run` 是新运行。刷新、换设备看到的一样。

---

## 7. 需要后端做的事，按对主流程的影响排

| 顺序 | 事项 | 不做的后果 |
|---|---|---|
| 0 | 复测后第三批（2026-12-18）：程序问同名监控那条 `message.delta` 带 `quick_replies` 和 `monitor_choices` | 没有时选项按钮仍要等回答写完才出现（显示不出错） |
| 0 | 复测后第二批（2026-12-18）：回答 `payload.lead_text` / `message.completed.lead_text`（程序写在最前的问句，流式 delta 带 `program: true`）；飞书 `events` 不再返回 `no_message` | 没有 `lead_text` 时同名监控的选项按钮仍在回答最下面；旧 `no_message` 前端已按待确认显示，不影响 |
| 0 | 任务 #54（1 节「任务 #54」，2026-12-16）：`monitor_offer.monitor` 给完整监控；`monitor.updated` 事件、`run.completed.monitor_edit_id`、回答 `payload.monitor_edit` 和顶层 `monitor`；同名时 `quick_replies`；删后的 `report` 消息保留 `report_id`、用它的 id 重新生成时原地改指；`settings.description`；`settings_version` + `base_settings_version` + 409 `MONITOR_CHANGED` | 问 AI 里改不了已建的监控、已建卡片只有频率；「生成报告」模式的报告删后对话里什么都没有；监控名字下面写着旧频率；监控页保存会覆盖对话里刚改的 |
| 0 | 任务 #52 第二批（1 节「任务 #52 第二批：再试一次」，2026-12-16）：`POST /agent/platform/runs/:runID/retry` 原地重跑失败 / 已停止的回答 | 前端按新接口调；后端没有时，已存到后端、运行失败或已停止的那句点「再试一次」会报错（前后端要一起合并） |
| 0 | 任务 #52（1 节「任务 #52」，2026-12-16）：`suggested_question`；卡片草稿 `PATCH …/messages/:messageID`；删监控 / 删报告后卡片的关联解除（`monitor: null`、`report_id: ""`） | 监控标题和实际频率对不上；卡片上的改动切对话、刷新后丢掉；删了监控 / 报告后卡片不能再用 |
| 0 | 下一批（1 节「下一批（任务 #46）」，2026-12-15）：网页搜索作为步骤 `web_search`（`detail` 是搜的词，可选 `urls`）；监控卡片 `targets[].domain` 填搜到的网址、频率被换时带 `schedule_asked`；比较直接生成、`subject` 写用户说的产品名；`POST /reports` 收到 `ASK_SITE` 后改过的整段描述重新读（不再需要 `earlier`、`asked`，旧请求仍兼容） | 卡片上只有名字没有网址；频率被换了用户不知道；弹窗里补了网址或「它是做什么的」再发仍被问网址 |
| 0 | 问 AI 里一句话改最新草稿卡片（1 节第 13 条，2026-12-14）：只改最新未建卡片；回应由程序按差异写；只改卡片的一轮 0 点；流里用同一个 `message_id` 再发 `monitor.offer` 并带 `changed` | 网页上说「改成每周一」只得到一段普通回答，卡片不变 |
| 0 | 没找到网站先问、确认句写出和谁比（1 节第 14 条、2 节 `POST /reports`，2026-12-15，任务 #34）：报告模式回一条普通助手消息（`clarify: mode:report-site`、`mode_done: false`）；`POST /reports` 回 409 `ASK_SITE`，收 `earlier`、`asked`；`CONFIRM_SUBJECT` 带 `compare_with`，再收到时原样接受 | 不认识的产品按猜的品类直接生成；弹窗里收到 `ASK_SITE` 只能显示通用错误 |
| 0 | 报告先确认推断出来的对象（1 节第 12 条、2 节 `POST /reports`，2026-12-14）：报告模式的确认句带 `quick_replies`「是，生成」「换一个」、`mode_done: false`，收到选项文字后按确认的对象生成；`POST /reports` 需要确认时回 409 `CONFIRM_SUBJECT` 带 `message`、`kind`、`subject`、`description`、`options`、`ask_who`，再收到带 `kind`、`subject` 的请求时直接生成 | 只给产品名时直接按猜的网站生成，用户来不及纠正；弹窗里没有确认这一步 |
| 0 | 监控卡片一出来就结束监控模式（1 节"报告 / 监控模式"第 11 条，2026-12-14）：出卡片那一轮 `run.completed` 带 `mode_done: true`，存下的 `monitor_offer` 消息 `payload.mode_done: true`；网页上的话不再原地改已有卡片，每句监控模式的话出新卡片（或只追问「想盯什么」，`mode_done: false`）；飞书那一串里回复改卡片照旧 | 卡片出来后「监控」按钮仍亮着，刷新后也亮着，用户接着说的话又出一张新卡片；后端若仍用旧卡片的 `message_id` 改卡片，网页上看不到变化 |
| 0 | 报告 / 监控模式第二版（1 节"报告 / 监控模式"，2026-12-12）：硬模式不回答问题；报告模式直接开始生成（`report.started` + `run.completed` 的 `mode_done: true`）或只追问一句「分析谁」，都 0 点；监控模式出卡片，未建时下一句用同一个 `message_id` 原地更新卡片；`POST /reports` 收 `description`（不要 `kind`），看不出对象回 400 带 `data.message` | 报告模式还是出待确认的卡片、按钮不会自己熄灭（前端兜底：收到 `mode_done` 会重读对话）；监控模式每句堆一张新卡片；报告页新建报告被 400 拒 |
| 0 | 监控与推送按 12 条规则重整（3 节、1 节卡片、4 节邮件，2026-12-10）：监控 `status`/`actions`/`credit_skip`/`channel_issues`/`notices`/`minute`、运行的状态与 `deliveries`、停止和重跑接口、卡片关联 `offer_message_id` 与消息上的 `monitor`、`monitor.offer` 带 `message_id`、`/push/settings` 带 `daily_report` | 前端只按 `actions` 显示按钮：后端不给时监控和运行上没有按钮；运行状态、跳过和推送结果都看不到；卡片一直显示"去设监控" |
| 0 | 报告骨架第一步（1 节"报告骨架"、2 节 `actions`/`failure_code`/`POST /reports/:id/stop`/已停止可重跑，删对话不动报告）：和前端同时上线 | 前端按 `actions` 显示按钮，后端不给时报告页和卡片上没有按钮；卡片拿不到 `report` 快照时先显示"正在读取报告"和「查看报告」（不锁输入框），读到 `GET /reports/:id` 后按它显示；读不到时显示"没能读取"和"重新读取" |
| 0 | 报告骨架第二步（1 节"第二步"的 6 条，协调者已确认）：发问的 409 `BUSY` 只看回答；发起报告、重跑不再回 `BUSY`；同主题再发起交回正在生成的那份；`active_run` 只表示回答；事件流按运行分开、序号各自从 1 开始 | 前端已放开：报告生成时可以提问，后端还按第一步锁着会回 409 `BUSY`，用户在回答位置看到"这个对话还有回答在生成"，与事实不符 |
| 1 | 合并 #154、#153、#155 | 报告列表和监控在真实环境下都没有接口 |
| 2 | 监控支持 `targets`（3.2） | 盯一个话题时只能把话题当品牌名存 |
| 3 | 一句话分析接口（3.1） | 新建监控时用户要手填所有内容 |
| 4 | `GET /reports` 不返回监控的产出，支持 `monitor_id`（2、3.4） | 监控历史由前端自己筛，运行多了会漏 |
| 5 | 立即运行（3.5） | 建完监控只能等到点才知道有没有用 |
| 6 | 问 AI 建议监控：发 `monitor.offer`、保存 `monitor_offer`，明确要定时由规则直接出卡片（1，后端 #46） | 问 AI 里不再出监控卡片，"每天提醒我…"只当普通问题回答并扣 5 点 |
| 7 | 只建议产品和赛道两类报告（1） | 前端一律当赛道报告显示，后端白判 |
| 8 | 没有新内容时不推送（3.6） | 用户会收到空的推送 |
| 9 | `highlights`、`last_run`（3.2、3.4） | 历史里只有条数，没有要点 |
| 10 | 删除报告、赛道报告的 `complaints`、提及的 `url`（2） | 对应的按钮报错或对应的内容不显示 |
