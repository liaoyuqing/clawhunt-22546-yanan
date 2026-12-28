# 验收 rubric

> 本文件与 `verifier/rubric.json` 逐项一一对应，仅规定“应如何检查”，不代表任何检查已经执行、任何证据已经存在或任何测试已经通过。若与 `case/TASK.md`、`case/API.md`、`case/UI-CONTRACT.md`、`case/SEED.md` 冲突，以四份契约文件为准。

## 一、评分方法

- **逐项是/否**：本 rubric 共 99 项，全部为 boolean 题，`expected` 均为 `true`；满足记 true，不满足、无法核实或证据不足一律记 false。单项不设部分分，“部分完成”“基本可用”“功能已做但证据缺失”均按 false 处理。
- **汇总与门槛**：得分 = 通过项数 ÷ 99。`verifier/rubric.json` 的 `threshold=0.9` 仅作自动预检与回归信号；订单验收按“全部项满足”执行：任一 AC 维度的任一条为 false，该 AC 即不通过，不得以总分 ≥0.9、部分完成、删减条目或调整阈值冒充通过。
- **AC 维度**：AC1–AC5 分别对应订单五条 AC（完整性、独立启动与稳定复现、独立 verifier、判别力、来源与授权）；PROPOSAL 对应投标提案承诺与任务书目标（三轮反馈、8 类坏解、2 套正确实现、50+ 条 rubric、三端、PWA、离线、性能阈值、审计链、权限、幂等、递补去重、许可与来源）。验收报告应按维度列出 true/false 与证据路径，不能只给总分。
- **硬门槛**：AC4 要求 8 类坏解全部判否且 2 套正确实现全部通过；AC5 要求 `RIGHTS_CLEAR`。任一硬门槛未满足，整体不通过，不得用其他维度高分抵扣。
- **执行与独立性**：验收者应在干净目录复制工程后重新安装、冷启并逐项执行；verifier 只能依据 `case/` 契约与公开 HTTP/页面行为，不得导入 `gold/`、不得依赖内部表名/类名/组件名/CSS 类名，也不得把 `evidence/` 中既有结果直接当作通过依据。证据必须来自真实命令输出、接口响应、页面交互或性能采样；“文档声称”“预置截图”“脚本固定输出”不构成通过。
- **分布**：AC1 7 项、AC2 10 项、AC3 13 项、AC4 12 项、AC5 8 项、PROPOSAL 49 项，合计 99 项。

## 二、验收边界与独立性声明

- **本地仿真不等同真实云**：本地运行时以 Workers 模块格式模拟 D1、Durable Object、Queue 与 `scheduled()`；真实 Cloudflare 网络可用性、跨进程一致性、崩溃恢复不在本地验收范围，不得以本地通过声称为云端实测通过。
- **合成数据**：品牌、驿站、分区、名额、账号、口令、预约与审计均为虚构合成数据，不对应真实场所、人员或系统；随机种子会替换站数、容量与时限，默认种子仅用于本地演示，部署前必须替换全部种子与口令。不得引入真实生产数据、真实人员信息、有效凭据或平台密钥。
- **性能口径**：性能阈值只在固定 Chromium 内核与约定视口、并发条件下测量；p95 必须基于原始样本与统计脚本计算，不能用单次平均、剔除慢样本或调低阈值替代，也不代表真实云端 SLA。
- **独立性声明**：verifier 与 rubric 独立于参考解内部实现；判别力以“8 类坏解全部判否、两套正确实现全部通过”为准。验收不得因实现架构（a 或 b）不同而改变判据，也不得针对单一参考解写死断言。
- **版本与范围**：rubric 随契约版本维护；条目新增或删改须同步 `case/RUBRIC.md` 与 `verifier/rubric.json`，保持 id 连续、期望值全为 true。未覆盖或无法核实的事项不得按“默认通过”处理。

## 三、逐项 rubric

### AC1 完整性（7 项）

| ID | 验收问题（是/否） | 期望 | 检查方式 |
| --- | --- | --- | --- |
| R01 | `case/` 是否齐备 TASK.md、API.md、UI-CONTRACT.md、SEED.md、RUBRIC.md，且 TASK.md 第 5 节的 5 条 AC 与 RUBRIC 的 AC 分组及条目逐条可对应？ | 是（true） | 对照 `case/TASK.md` 第 5 节与 `case/RUBRIC.md` 的 AC 分组、`verifier/rubric.json` 的 `ac` 字段；5 个订单 AC 维度与 PROPOSAL 均应有条目，且不存在无归属条目或孤立承诺。 |
| R02 | `starter/` 是否是可独立锁文件安装、构建、启动的初始工程，保留旧台账功能与待修缺陷，且不包含参考解或答案文件？ | 是（true） | 在空目录复制 `starter/` 后执行 `pnpm install --frozen-lockfile`、`pnpm build:web --target starter`，用 `node <app>/server/start.mjs --data-dir <dir> --port 0 --web <dist>` 启动；验证登录、筛选、现场登记、撤销、审计可用，旧缺陷仍可复现，且无 gold 答案代码。 |
| R03 | `gold/` 是否含 shared/、两套正确实现（a：驿站 DO 配额账本 + D1 投影；b：D1 条件写 + 唯一约束 + 队列补偿）与 mutants/，两套实现均可独立构建并启动？ | 是（true） | 检查 `gold/shared`、`gold/a`、`gold/b`、`gold/mutants` 目录与构建脚本；分别以 `--target gold-a`、`--target gold-b` 构建并冷启动，确认两套实现可运行且互不依赖对方内部代码。 |
| R04 | `verifier/` 是否仅依赖 case/ 公开契约，提供可执行的 HTTP 旧功能/并发/回归、Playwright 交互/离线/可访问性、性能采样与 rubric 校验入口，且不导入 gold/？ | 是（true） | 检查 `verifier/` 的依赖清单、import 图与运行入口；确认没有 `gold/` 内部模块导入、没有内部表名/类名/组件名/CSS 类名依赖；在仅保留 `case/`、待测应用与 `verifier/` 的干净目录尝试运行验收入口。 |
| R05 | `licenses/` 是否登记每项自产与第三方资产的许可、来源、第三方版本与许可、SBOM、原创声明及 AI 训练/评测/改写/再分发授权？ | 是（true） | 逐项对照 `licenses/` 文件与锁文件、依赖清单、构建产物、图标/字体/文案来源；每项资产应能追溯到作者或供应方、来源、许可与使用限制，而不是笼统的“已授权”表述。 |
| R06 | `evidence/` 与 `run-logs/` 是否按任务要求保留真实命令输出、测试结果、截图与性能采样，且命令、时间、环境版本与结果可追溯（应由实跑产生，不得预填或伪造）？ | 是（true） | 检查目录结构与文件元数据，抽查日志、截图、性能原始样本能否与 `verifier/` 用例、阈值及复现命令对应；核对没有手写预置结果、复用旧截图或无法复现的数字。 |
| R07 | `pnpm audit:pack` 是否在完整仓库上输出 `FOUR_PARTS_OK`，表明任务说明、初始 workspace、参考解、verifier 四部分齐全且相互引用有效？ | 是（true） | 在仓库根执行 `pnpm audit:pack`，应输出 `FOUR_PARTS_OK`；同时核对脚本检查的路径与文件实际存在、引用无缺失，不能只靠脚本内固定字符串输出通过。 |

### AC2 独立启动与稳定复现（10 项）

| ID | 验收问题（是/否） | 期望 | 检查方式 |
| --- | --- | --- | --- |
| R08 | 在空目录复制工程后，`pnpm install --frozen-lockfile` 是否成功且不下载浏览器（仅用 playwright-core 驱动本机已安装 Chromium 内核），锁文件完整、依赖可复现？ | 是（true） | 空目录复制后执行锁文件安装；核对锁文件、`playwright-core` 配置与浏览器通道；在禁止下载浏览器的条件下也应能完成安装与构建，并记录所用内核版本。 |
| R09 | `pnpm cold:up` 是否完成安装、构建、迁移、灌种、启动的完整冷启流程，并在 stdout 打印 `YANAN_READY port=<n>`，支持 `--port 0` 由操作系统分配端口？ | 是（true） | 在空数据目录执行 `pnpm cold:up`，从日志读取 `YANAN_READY port=<n>`，按该端口请求 `/api/health` 应为 200；再以 `--port 0 --data-dir <dir> --web <dist>` 单独启动验证同行为。 |
| R10 | 两次使用同一种子的冷启是否产生一致的初始数据摘要（站/区/容量/员工/初始配置），且可重复复现？ | 是（true） | 对两次独立冷启分别汇总 `/api/stations`、`/api/health`、种子配置与初始库状态摘要并逐项比对；两次数值应一致，保留比对命令与输出。 |
| R11 | 是否支持重启与重复灌种：重启后既有预留/访问/审计/余量保留；首次启动后再次传 `--seed` 或重启不重复插入、不覆盖既有数据？ | 是（true） | 冷启后创建预留/访问并记录状态，重启并再次传 `--seed`；核对余量、记录数、审计 seq 与哈希链连续且无重复，对比重启前后的业务计数。 |
| R12 | 是否可用 `--seed` 注入随机站数、随机容量与随机分区的种子，应用不硬编码默认 6 站、18 区、240 容量、账号列表或分区容量？ | 是（true） | 用随机站数/容量/分区/账号的种子经 `--seed` 冷启，核对 `/api/stations` 的站数、分区、容量、登录账号与 `/api/health` 的 `holdTtlSeconds` 均与种子一致；再跑完整预约/候补流程确认无默认值回退，不以源码常量位置作为判据。 |
| R13 | `config.holdTtlSeconds` 是否决定预留时限：`expiresAt = createdAt + ttl * 1000`，注入 2–5 秒短时限时到期释放与递补按服务端时间发生？ | 是（true） | 用 `holdTtlSeconds` 为 2–5 秒的种子启动，创建预留后核对 `createdAt`/`expiresAt` 关系与 `/api/health` 回显；等待超过 ttl 后查询余量、预留状态、候补与审计，验证到期路径。 |
| R14 | 启动与就绪日志是否不打印口令、密钥、完整会话 token 或其他敏感信息，`YANAN_READY` 仅输出端口与必要提示？ | 是（true） | 检查 `cold:up` 与 `start.mjs` 的 stdout/stderr（含非 `--quiet` 模式）；比对日志是否出现种子口令、`sessionToken` 原值、Cookie 值或密钥字段，仅允许端口与必要进度提示。 |
| R15 | 旧功能冒烟是否通过：员工登录（Cookie 与 `X-Yanan-Session` 两种认证）、按片区与状态筛选、现场登记、撤销现场登记、读取审计、值班员仅本站/调度员全站权限？ | 是（true） | 通过公开 HTTP 调用 `/api/auth/login`、`/api/auth/me`、`/api/stations`、`/api/visits`、`/api/visits/:id/cancel`、`/api/audit`、`/api/board`；用值班员与调度员会话分别验证范围，并确认旧接口在忽略新幂等头时仍兼容工作。 |
| R16 | 默认种子是否与 SEED.md 一致：6 个虚构驿站、每站 3 区共 18 区、容量合计 240、4 个合成员工账号，且名称/片区/账号/口令均为虚构合成数据？ | 是（true） | 将随包默认种子文件与文档对照；通过 `/api/stations` 汇总站点、分区与容量，再用默认账号登录核对角色与站范围；确认不含真实机构、真实人员或生产数据。 |
| R17 | `--web <dist>` 是否把构建产物挂到 `/`（`/api/*` 优先）并支持 History API 回退到 `index.html`，直接访问或刷新 `/`、`/staff` 可返回 SPA 入口？ | 是（true） | 以构建产物启动后请求 `/`、`/staff`、前端深链与 `/api/health`；检查静态资源 Content-Type、API 路由不被静态回退吞掉、未知前端路径返回 `index.html`。 |

### AC3 独立 verifier（13 项）

| ID | 验收问题（是/否） | 期望 | 检查方式 |
| --- | --- | --- | --- |
| R18 | verifier 是否只依赖本任务书与 `case/` 权威契约实现，黑盒驱动真实启动的应用，不导入 `gold/`，也不把 `evidence/` 中的既有结果作为判定依据？ | 是（true） | 检查 verifier 的依赖、import 与运行参数（应用、dist、数据目录均外部传入，而非固定指向 `gold/`）；在只保留 `case/`、待测应用与 `verifier/` 的干净目录运行验收入口。 |
| R19 | verifier 是否不以内部表名、类名、组件名、CSS 类名或内部状态结构作为判定条件，而只通过 HTTP 响应/状态码、页面可访问名称与文本、重启后终态判断？ | 是（true） | 审视断言来源与选择器应使用公开 API 字段、错误码、可访问名称/角色/文本；检查是否存在 SQL 查表、导入内部模块、依赖类名/组件名或读取 `gold/` 内部文件的路径。 |
| R20 | 是否覆盖旧功能回归：登录/登出/me、驿站筛选（district/status/accessible）、看板、现场登记、撤销 walkin、审计读取、冲突与通知查询、权限范围？ | 是（true） | 逐条列出回归用例与对应公开接口/页面操作并运行旧接口冒烟；确认旧接口在忽略 `Idempotency-Key` 时仍可工作的兼容性也被检查。 |
| R21 | 是否覆盖权限与越权：未认证 401、无效/过期会话 401、值班员跨站 403 且缺省列表仅本站、调度员全站与 `stationId` 收窄、访客 token 错 403、不存在 404？ | 是（true） | 用值班员、调度员、无会话、错误 token 分别请求各员工/访客接口；核对状态码与错误码，并核对看板、审计、冲突、通知的过滤范围。 |
| R22 | 是否覆盖幂等契约：缺键 400 `IDEMPOTENCY_KEY_REQUIRED`、键格式校验、同键同载重放原响应与 `X-Idempotent-Replay: true`、同键异载/异动作 409 `IDEMPOTENCY_CONFLICT`、跨重启持久化、并发同键仅一次副作用？ | 是（true） | 对 `POST /api/holds`、取消、现场登记、撤销、核验五类接口逐项发缺键/同键同载/异载/异动作/并发请求；重启后再重放；核对业务记录与审计未新增。 |
| R23 | 是否覆盖 100 路并发抢位：成功预留数等于余量、其余按登记顺序进入候补、`remaining` 始终在 0..capacity、取消/到期后递补不越序不跳过队首？ | 是（true） | 用 100 个并发请求争抢最后 k 个名额（k 取 1、2、多个），比对成功 hold 数、候补 `seq` 顺序与 `position`；在取消/到期后检查队首递补与 `remaining`。 |
| R24 | 是否覆盖取消/到期/递补/核验状态机：终态不可变、到期服务端释放、`waitlist.promoted/expired/fulfilled`、取消 promoted 预留、通知去重、余量公式与已核验不重复扣减？ | 是（true） | 以短 TTL 种子配合 `--sweep-ms` 与读写请求触发到期；组合取消/到期/核验/撤销 walkin，核对状态迁移、`GET /api/holds/:id`、`/api/waitlist/:id`、`/api/board`、余量与审计类型。 |
| R25 | 是否覆盖审计链：拉取范围内完整链逐条按 `prevHash + "\|" + seq + "\|" + eventId + "\|" + type + "\|" + at + "\|" + canonicalJson(payload)` 重算 SHA-256，校验 seq 从 1 连续、首条 `prevHash` 为空、11 类事件 payload 必填字段、篡改/缺条可发现、`PUT/PATCH/DELETE /api/audit` 为 405？ | 是（true） | 按 `GET /api/audit?afterSeq=` 分页拉全链（`limit` 最大 1000）重算全部哈希与 seq；对审计端点发 PUT/PATCH/DELETE；核对校验器能识别构造的不一致样本。 |
| R26 | 是否覆盖 Queue 至少一次投递与乱序：以 `--queue-chaos duplicate,reorder` 启动，重复/乱序消息不造成重复扣减、重复核验、重复递补、重复通知或重复审计？ | 是（true） | 启动参数带 `--queue-chaos duplicate,reorder`，制造递补、取消、到期、核验等触发消息；比对业务记录、通知 `eventId`、审计条目与 `remaining`，确认无重复副作用。 |
| R27 | 是否覆盖离线与弱网：Service Worker 离线刷新 `/` 与 `/staff`、快照标注更新时间、草稿刷新恢复、断网提交进入待同步箱且不假称成功、重连后每项只产生一次结果、离线核验冲突不覆盖服务端状态？ | 是（true） | 用 Playwright 在 390×844 与 820×1180 下断网/恢复网络，检查待同步箱、重放请求的幂等键、结果文本、刷新后的草稿与缓存快照；离线点击已取消/已到期预约核验，检查“冲突/人工复核”与 `/api/conflicts` 记录。 |
| R28 | 是否覆盖三视口与可访问性：390×844、820×1180、1280×900 无横向滚动（`scrollWidth <= clientWidth`）、可交互控件高度 ≥44px、键盘 Tab 焦点可见、`role="status"`/`aria-live` 存在、状态有文字、表单可按可访问名称定位、颜色非状态唯一提示？ | 是（true） | Playwright 在三视口测量 `documentElement` 宽高、控件 bounding box、`:focus-visible` 样式、可访问树/角色名称与状态文本；检查在线/离线提示及颜色之外的文字标识。 |
| R29 | 是否覆盖性能阈值：固定 Chromium 内核下移动首屏可交互 ≤2 秒、无阻塞弹窗、冷启动首查 ≤2.5 秒、60 并发读写 3 分钟 p95 ≤300ms、5xx 为 0，并保留采样命令、原始样本与统计口径？ | 是（true） | 用 Playwright 在 390×844 记录首屏可交互与冷启动首查耗时（写明缓存/网络条件）；用 60 并发客户端连续读写 3 分钟统计 p95 与 5xx；输出原始时间戳样本与统计脚本，不以单次平均值代替。 |
| R30 | verifier 自身是否具备 ≥50 条可判定的是/否 rubric（与 `verifier/rubric.json` 及断言映射一致，期望值全为 true、id 连续），且 `pnpm review:gate` 输出 `REVIEWED_OK`？ | 是（true） | 校验 `verifier/rubric.json` 的 schema、id 连续性、期望值，并核对每条 rubric 到可执行断言/证据路径的映射；运行 `pnpm review:gate` 应输出 `REVIEWED_OK`。 |

### AC4 判别力（12 项）

| ID | 验收问题（是/否） | 期望 | 检查方式 |
| --- | --- | --- | --- |
| R31 | 8 类坏解之一“先读后写超容”（读余量后写入导致并发超容）是否被 verifier 判否并给出可归因失败？ | 是（true） | 运行 `pnpm mutants` 或单独用 verifier 针对该坏解变体，记录失败条目/断言与现象（如并发后 `remaining` 为负、hold 数超过 capacity）；需在固定并发口径下可重复判否，不依赖偶发时序。 |
| R32 | 8 类坏解之一“仅界面隐藏入口而 API 仍可超容”是否被 verifier 判否并给出可归因失败？ | 是（true） | 针对该坏解变体，绕过界面直接调用公开 API 发起超额预留，核对 verifier 在 API 层断言失败、能够指出越界结果，而非只检查按钮是否隐藏。 |
| R33 | 8 类坏解之一“同键异载复用或重试双占”是否被 verifier 判否并给出可归因失败？ | 是（true） | 针对该坏解变体发送同键异载、同键异动作与重试请求，核对 verifier 检出 409 缺失、重复扣减、重复审计或重复业务记录，并定位到对应 rubric 项。 |
| R34 | 8 类坏解之一“到期不释放余量且候补越序”是否被 verifier 判否并给出可归因失败？ | 是（true） | 以 2–5 秒短 TTL 种子驱动到期与候补场景，核对 verifier 检出未释放、未递补、跳过队首或越序递补，并记录失败断言与状态对比。 |
| R35 | 8 类坏解之一“仅前端倒计时而服务端不执行到期”是否被 verifier 判否并给出可归因失败？ | 是（true） | 等待 ttl 到期后不依赖前端展示，直接查询余量、预留状态、候补与审计，核对 verifier 检出服务端未释放/未写 `hold.expired`/未递补。 |
| R36 | 8 类坏解之一“重投导致重复核验”是否被 verifier 判否并给出可归因失败？ | 是（true） | 在 `--queue-chaos duplicate,reorder` 或重复消息/重复核验请求下，核对 verifier 检出重复 visit、重复审计、重复通知或重复扣减，并给出具体失败项。 |
| R37 | 8 类坏解之一“离线回放覆盖已取消/过期预约”是否被 verifier 判否并给出可归因失败？ | 是（true） | 针对该坏解变体，在离线队列中保留已取消/已到期预约的核验，重连后核对 verifier 检出服务端状态被覆盖、误生成入场访问或缺少冲突记录。 |
| R38 | 8 类坏解之一“硬编码容量或漏写审计”是否被 verifier 判否并给出可归因失败？ | 是（true） | 用随机容量种子与需要审计的写操作驱动该坏解变体，核对 verifier 检出容量不一致、余量错误或审计类型/条目缺失，并定位到对应条目。 |
| R39 | 两套正确实现（a、b）是否均通过 verifier 的全量 rubric 与功能/离线/性能检查（EQUIVALENTS_PASS 2/2），不因内部架构差异被误杀？ | 是（true） | 分别以 `--target gold-a`、`--target gold-b` 构建并启动，运行同一套 verifier；两套实现应全部通过，且失败定位（若有）应是环境或实现缺陷而非架构差异假设。 |
| R40 | `pnpm mutants` 是否输出 `MUTANTS_KILLED 8/8; EQUIVALENTS_PASS 2/2`，且结果来自真实运行而非固定字符串拼接？ | 是（true） | 在完整仓库运行 `pnpm mutants`，应输出 `MUTANTS_KILLED 8/8; EQUIVALENTS_PASS 2/2`；检查脚本是否真实启动各变体并调用 verifier，失败/跳过不得被吞掉或改写输出。 |
| R41 | mutants/ 的 8 类坏解是否与 API.md 第 7 节列出的 8 类一一对应，每类均可被注入/切换并真实运行，不存在合并、跳过或环境性失效？ | 是（true） | 将 `gold/mutants/` 的变体清单与 `case/API.md` 第 7 节逐类映射，核对每类都能构建、启动并进入 verifier 流程；确认 8 类互不重复、无缺类。 |
| R42 | verifier 对 8 类坏解的判否是否可归因到具体 rubric 项或业务断言，而不是仅靠超时/启动失败/环境错误；对两套正确实现的通过也不是靠放宽阈值或忽略失败？ | 是（true） | 查看 `pnpm mutants` 的运行日志：每个坏解应因业务断言失败并给出条目 id/现象；正确实现应无失败项；核对无重试掩盖、阈值放宽、白名单跳过或 `\|\| true` 式放行。 |

### AC5 来源与授权（8 项）

| ID | 验收问题（是/否） | 期望 | 检查方式 |
| --- | --- | --- | --- |
| R43 | `licenses/` 是否逐项登记全部自产/第三方资产（代码、文案、题目、种子、图标、字体、依赖）的名称、来源、作者或供应方、许可证与用途？ | 是（true） | 把登记表与仓库文件、锁文件、依赖清单做交叉核对；抽查每类资产能否定位到登记项；检查有无未登记、来源不明或只写名字不写许可的资产。 |
| R44 | 第三方依赖是否列出准确版本、许可证、许可全文或链接、SBOM（组件/版本/依赖关系），且与构建实际使用的版本一致？ | 是（true） | 对比锁文件、实际安装依赖与 SBOM；逐项核对版本与许可证文本/链接，确认 SBOM 可被解析，且不存在声称的许可与依赖实际许可不符。 |
| R45 | 是否对 AI 训练、评测、改写、再分发四类用途分别给出授权/禁止/条件声明，覆盖题目、rubric、种子、参考解与文档，不笼统写一句“已授权”？ | 是（true） | 阅读 `licenses/` 中原创与 AI 授权声明，逐类核对训练/评测/改写/再分发的授权范围、主体与条件；确认声明覆盖全部交付资产且不含受限第三方素材。 |
| R46 | 是否有原创声明，明确题目、种子、rubric、文案、代码与虚构品牌/人物为原创合成或已获授权，并说明引用或参考来源？ | 是（true） | 对照 `licenses/` 原创声明与文件来源记录；检查引用第三方代码/文档处是否标注来源与许可；确认没有未声明的大段复制或仿制。 |
| R47 | 是否未引入真实生产数据、真实人员信息、有效凭据、平台密钥或真实生产账号，种子/日志/截图也无此类泄露？ | 是（true） | 扫描仓库、种子、日志与截图的敏感模式（真实姓名/电话/邮箱、密钥前缀、Cookie、生产域名/ID）；确认默认账号仅为合成测试用途且文档注明部署前替换。 |
| R48 | 是否未引入外链字体、图片或 CDN：前端字体/图片/图标为包内自有或内联，`index.html` 与 CSS 无外部资源请求，第三方（若有）已注明许可？ | 是（true） | 检查构建后的 `index.html`、CSS 与静态资源 URL；用 Playwright 记录网络请求，除同源静态资源与 `/api/*` 外不应有第三方域名请求；图标为内联 SVG/文字。 |
| R49 | `pnpm rights:audit` 是否输出 `RIGHTS_CLEAR`，且结果由实际检查 `licenses/` 内容与资产匹配产生，而非脚本固定输出？ | 是（true） | 运行 `pnpm rights:audit` 应输出 `RIGHTS_CLEAR`；检查审计脚本读取的清单与失败路径：缺资产、缺版本、缺授权时应报不通过，并抽查登记与资产一致。 |
| R50 | 是否在 `licenses/` 或交付说明中明确本地仿真与真实云端的差异、合成数据性质，并提示不得将合成口令用于真实部署、不得把本地验收声称为云端实测？ | 是（true） | 阅读 `licenses/` 与交付说明中的范围声明；核对“合成数据、本地仿真、真实云部署前替换种子与口令”的明确提示；报告/证据中不得出现“已通过真实 Cloudflare 实测”等越界表述。 |

### PROPOSAL 投标提案承诺（49 项）

| ID | 验收问题（是/否） | 期望 | 检查方式 |
| --- | --- | --- | --- |
| R51 | 第一轮“三端适配”是否按反馈完成：在保留旧功能与旧入口的基础上，访客手机、值守平板、指挥桌面三端可用并通过回归？ | 是（true） | 对第一轮范围运行三端 Playwright 冒烟与旧功能 HTTP 回归；检查反馈记录中的问题是否逐项有修复与回归说明，不以最终版单次演示替代第一轮交付检查。 |
| R52 | 第二轮“并发与时限”是否按反馈完成：幂等、并发争抢、候补递补、到期释放、审计链与 1 秒内更新均实现并通过黑盒验证？ | 是（true） | 用 100 路并发、短 TTL、取消/到期/核验组合用例与审计链重算核验；对照第二轮反馈记录确认阻断问题已关闭。 |
| R53 | 第三轮“弱网与体验”是否按反馈完成：PWA 离线启动、快照更新时间、草稿恢复、待同步箱、重连单次重放、离线核验冲突与性能阈值均实现？ | 是（true） | 用 Playwright 断网/恢复、离线刷新、草稿恢复、冲突场景与性能采样验证；对照第三轮反馈记录确认问题关闭。 |
| R54 | 三轮反馈是否均有可追溯的“反馈→修复→回归”闭环记录（每轮问题、处置、回归结果与对应版本说明），不以一轮交付或口头说明冒充三轮？ | 是（true） | 检查轮次记录/变更说明与 verifier 证据的对应关系；每轮至少有关键问题清单、修复说明与回归结果，时间顺序与范围应符合任务书三轮定义。 |
| R55 | 三端是否共享同一套 DTO、统一错误体（`{"error":{"code","message","details"}}`）、错误码、UTC ISO-8601 时间格式与状态机，不在各端另造字段或错误语义？ | 是（true） | 对比访客端、平板、桌面与 API 调用使用的字段与错误码；用同一错误触发三端表现，检查均按统一错误体与状态机解释；核对时间由服务端毫秒配置与 UTC ISO 输出。 |
| R56 | 指挥桌面（≥1024px，验收 1280×900）是否保留旧入口、片区/开放状态筛选、现场登记、撤销与审计，且布局为“指挥台账”？ | 是（true） | 在 1280×900 打开 `/staff`，分别以调度员/值班员登录；检查 `h1` 含“指挥台账”、两个筛选下拉、现场登记表单、撤销按钮、审计区块及其 API 调用。 |
| R57 | 值守平板（768–1023px，验收 820×1180；<768px 仍可用）是否显示“值守核验”，可触控核验预约、查看待到店预约、候补队列与人工复核？ | 是（true） | 在 820×1180 打开 `/staff`；核对 `h1` 含“值守核验”、待到店预约（访客称呼/分区/人数/倒计时/“核验入场”）、候补队列（“候补中/已递补”）、冲突“人工复核”区块与 `/api/board`、`/api/checkins`、`/api/conflicts` 联动。 |
| R58 | 访客手机（360–430px，验收 390×844；宽屏亦可用）是否可匿名查看开放状态、无障碍设施与实时余量，并提交限时预留或候补？ | 是（true） | 在 390×844 打开 `/`；核对 `h1` 含“访客预约”、驿站/分区/状态文字“开放/关闭”、`余量 N/M`、“无障碍”、表单三字段与提交按钮；提交后 `kind=hold` 应显示“已确认预留”+倒计时+取消按钮，`kind=waitlist` 应显示“候补已登记”+“当前排位”。 |
| R59 | 三端在 390×844、820×1180、1280×900 是否均无横向滚动：`document.documentElement.scrollWidth <= clientWidth`，且不截断关键操作？ | 是（true） | Playwright 在三视口测量 `scrollWidth/clientWidth`（含离线状态与长文案/候补列表）；定位超宽元素并确认无横向溢出或关键操作被裁切。 |
| R60 | 所有可交互控件（输入框、下拉、按钮）高度是否 ≥44px，`:focus-visible` 是否有 ≥2px 清晰轮廓（不得 `outline:none` 且无替代）？ | 是（true） | 在三视口遍历 `input/select/button` 与自定义控件，读取 bounding box 高度；用键盘 Tab 触发 `:focus-visible` 并读取 outline/box-shadow 计算样式，确认 ≥2px 且可见。 |
| R61 | 可访问性语义是否达标：页面唯一 `<h1>`、表单控件有关联标签/可访问名称、使用真实控件或等价 ARIA、异步结果在 `role="status"` 或 `aria-live="polite"`、状态有可见文字且颜色非唯一提示、文案为简体中文且 `<html lang="zh-CN">`？ | 是（true） | 用 Playwright 可访问性快照/角色与名称查询定位“登录”“提交预留或候补”“核验入场”“取消预留”等；检查 h1 数量、label 关联、live region、状态文字（开放/关闭、无障碍、候补、冲突）与 lang 属性。 |
| R62 | 前端是否完全不使用外链字体、图片或 CDN，图标为内联 SVG/文字，构建产物可在离线条件下加载应用外壳？ | 是（true） | 检查 `index.html`、CSS、JS 中的资源 URL 与 Playwright 网络请求列表；除同源静态资源与 `/api/*` 外不应有第三方请求；断网后外壳仍由 Service Worker 缓存加载。 |
| R63 | 是否提供 Web App Manifest（名称“檐安云枢”、`display: standalone`、`start_url: /`、包内自有 SVG 图标），且生产构建注册 Service Worker 并缓存应用外壳与静态资源？ | 是（true） | 检查 manifest 链接与字段、图标文件来源；生产构建后检查 SW 注册成功、缓存列表含外壳与静态资源；离线刷新 `/` 与 `/staff` 仍可渲染。 |
| R64 | 离线刷新 `/` 与 `/staff` 时是否仍渲染页面，API 失败时回退到本地缓存快照并明确标注“离线”“缓存快照”“更新于 …”，不冒充实时数据？ | 是（true） | Playwright 断网后分别刷新两个路由；检查页面可交互、快照来自最近一次成功 `GET /api/stations` 或 `GET /api/board`，更新时间来自 `serverTime` 或本地保存时间，文案含“离线”“缓存快照”“更新于”。 |
| R65 | 草稿（访客称呼/所选分区/人数；平板搜索/登录前输入）是否在输入时保存本地、刷新后自动恢复，并在提交成功或取消后清空？ | 是（true） | 在 `/` 输入三项后刷新检查值恢复；提交成功/取消后刷新检查草稿清空；在 `/staff` 验证输入型草稿恢复；检查存储位置为本地且不存放超出本机所需的敏感数据。 |
| R66 | 断网提交是否只进入本地待同步箱并显示“待同步”“尚未提交”等文字，不假称成功；待同步项带稳定幂等键且持久化，恢复在线（`online` 事件或定时探测）后自动逐项重放，每项仅产生一次预留/候补结果？ | 是（true） | Playwright 置离线后提交；核对本地存储中的待同步项、稳定 `Idempotency-Key` 与状态文案，确认未显示“已确认预留/候补已登记”；恢复在线后拦截请求核对每项只发一个键、结果只生成一条预留或候补，同步成功后从待同步箱移除。 |
| R67 | 失败重试是否不产生重复结果：同一待同步项多次重试使用同一幂等键，成功后从待同步箱移除并展示结果，服务端重放/冲突不造成双占或假成功？ | 是（true） | 模拟重连失败/超时后重试，检查请求头键值一致；用同键重放与异载场景核对结果；成功项从待同步箱移除并显示“已确认预留”或“候补已登记”，失败项保留并给出可理解状态。 |
| R68 | “我的记录”是否按 id 与 token 保存在本设备，刷新后可查询状态并支持“取消预留”（带新幂等键），token 仅保存本机、不进入 URL 日志/埋点或第三方？ | 是（true） | Playwright 创建设备记录后刷新，确认记录仍在并可查询、取消按钮可访问名称含“取消预留”且调用取消接口；检查持久化位置与请求参数，确认 token 不外发第三方、不写入日志或分析。 |
| R69 | 平板离线核验时是否不假称成功：将 `{holdId, Idempotency-Key}` 存入待同步箱并显示“待同步”；恢复在线后重放一次；遇到 409 `HOLD_CANCELLED`/`HOLD_EXPIRED` 时显示含“冲突”“人工复核”的文字并保留在人工复核列表？ | 是（true） | 在 820×1180 下制造已取消/已到期预约，离线点击“核验入场”；核对未出现“已核验入场”、待同步项存在、无服务端成功写入；恢复在线后核对冲突文案、`/api/conflicts` 记录（含 conflictId/reason）与人工复核区块。 |
| R70 | 离线核验冲突是否不覆盖服务端已取消/已到期的预约状态、不生成入场访问或伪造成功，且重复重放不产生多条冲突/审计记录？ | 是（true） | 重连后通过 `/api/holds/:id`、`/api/visits`、`/api/board`、`/api/conflicts`、`/api/audit` 核对预约仍为 cancelled/expired、无新 reservation 访问、冲突仅一条（同键重放原 409 不再新增）；界面未把该预约标为已入场。 |
| R71 | 移动首屏可交互时间是否 ≤2 秒（固定 Chromium 内核、390×844，含冷启动条件说明），且无阻塞弹窗（alert/confirm/通知权限等）？ | 是（true） | Playwright 记录导航到可交互（如主操作可点击）的时间，重复采样并说明缓存/网络条件；监听 `dialog` 事件确认无阻塞弹窗，首屏也不应有必须关闭的遮罩或权限弹窗。 |
| R72 | 冷启动首查是否 ≤2.5 秒（固定 Chromium 内核下首次主要数据查询完成），并写明采样口径、保留原始数据？ | 是（true） | 冷启动应用与服务后，在 390×844 用 Playwright 记录首次 `GET /api/stations` 或页面首查开始到可用的耗时；写明是否含服务冷启动/首次查询定义，保留样本与统计方式。 |
| R73 | 60 并发读写持续 3 分钟时 p95 是否 ≤300ms、5xx 是否为 0，并保留原始样本与统计脚本？ | 是（true） | 用 60 并发客户端混合读写（预留/查询/看板等）持续 180 秒，记录每请求耗时与状态码；按 p95 口径统计并核对 5xx 数为 0；保留原始时序样本、并发配置与复现命令。 |
| R74 | 性能验收是否不调低阈值、不剔除慢样本/错误样本、不以单次平均值或不同内核替代 p95 与固定 Chromium 条件？ | 是（true） | 对照 `case/TASK.md` 的阈值与 verifier 配置，检查无宽松阈值、重试掩盖或样本筛选；核对浏览器内核、视口、并发数、持续时间与契约一致。 |
| R75 | 审计是否只追加：任何 HTTP 方法都不能修改或删除既有审计条目，`PUT/PATCH/DELETE /api/audit` 返回 405 `METHOD_NOT_ALLOWED`？ | 是（true） | 对 `/api/audit` 及相关审计路径发送各方法的写/删请求；核对状态码与链路内容不变、条目数不减少；通过行为与审查确认不存在 UPDATE/DELETE 审计条目的入口。 |
| R76 | 完整审计链是否可按契约重算通过：`seq` 从 1 连续、首条 `prevHash` 为空、`prevHash` 为前条 `hash`、`hash = SHA-256hex(prevHash + "\|" + seq + "\|" + eventId + "\|" + type + "\|" + at + "\|" + canonicalJson(payload))`（UTF-8、小写十六进制）？ | 是（true） | 分页拉取全链（`GET /api/audit?afterSeq=...`），按规范 JSON 规则与公式逐条重算并比对 `prevHash`/`hash`/`seq`；并发写入、重启、重复投递后再次全链重算。 |
| R77 | 11 类审计事件是否齐全且 payload 必填字段符合契约：`hold.created`、`waitlist.joined`、`hold.cancelled`、`hold.expired`、`waitlist.promoted`、`waitlist.expired`、`waitlist.fulfilled`、`walkin.created`、`visit.cancelled`、`checkin.created`、`checkin.conflict`，且 `actor` 类型/名称正确？ | 是（true） | 设计覆盖每类事件的业务场景（创建/候补/取消/到期/递补/核验/冲突/现场登记/撤销/候补完成），逐条比对审计 `type`、必填 payload 字段与 `actor.kind/name`。 |
| R78 | 审计链是否跨重启保留，且重放/失败/重复投递不新增业务记录或审计；并发下 `seq` 无缺号/重号，哈希链仍连续可验证？ | 是（true） | 重启后核对审计条目与链连续；同键重放与失败响应前后比较审计条数；并发触发多次递补/核验后拉全链核对 seq 连续唯一与哈希重算。 |
| R79 | 权限是否满足：访客创建预留、凭 token 查询/取消、候补查询无需登录；员工接口必须登录；未认证/无效/过期会话返回 401 `UNAUTHENTICATED`？ | 是（true） | 无 Cookie/无效 token 请求 `/api/holds`、`/api/waitlist/:id`、`/api/board`、`/api/audit`、`/api/visits`、`/api/checkins` 等，核对匿名可用与 401 的边界；游客 token 错时 403。 |
| R80 | 值班员是否只能读取/操作其 `stationIds` 内驿站：缺省列表只返回所属驿站、跨站访问 403 `FORBIDDEN`；调度员可访问全部且 `stationId` 可选收窄？ | 是（true） | 用值班员（跨站/本站）与调度员（全站/指定站/无 stationId）分别请求 stations/board/holds/waitlist/visits/checkins/audit/conflicts/notifications；核对结果集与 403/200。 |
| R81 | 认证细节是否满足：登录成功设置 `Set-Cookie: yanan_session=<token>; HttpOnly; SameSite=Lax; Path=/`，支持 Cookie 与 `X-Yanan-Session` 两种凭据，登录失败 401 `INVALID_CREDENTIALS`，缺字段 400，未登录登出与 `/api/auth/me` 行为符合契约？ | 是（true） | 检查登录响应头 Cookie 属性；用 Cookie-only、Header-only、无效/过期会话调用 `/api/auth/me`；登录失败/缺字段/登出与未登录登出逐项核对状态码与响应体。 |
| R82 | 五类写接口是否强制 `Idempotency-Key`（1–128 个非空白可见字符）：缺失返回 400 `IDEMPOTENCY_KEY_REQUIRED`，空串/超长/仅空白等非法值被拒？ | 是（true） | 对 `POST /api/holds`、`/api/holds/:id/cancel`、`/api/visits`、`/api/visits/:id/cancel`、`/api/checkins` 分别发缺失/合法/非法键请求，核对状态码、错误码与无副作用。 |
| R83 | 同键同 action 同 requestHash 是否返回原 HTTP 状态码与原响应体并带 `X-Idempotent-Replay: true`，不新增业务记录/审计；同键不同 action 或不同 requestHash 返回 409 `IDEMPOTENCY_CONFLICT` 且无副作用？ | 是（true） | 先执行请求得到原响应，再以同键同载重放（含失败原响应），比对状态码、响应体与响应头；改用同键异载/异动作（不同 body 字段、不同接口）核对 409 与业务记录/审计未变。 |
| R84 | 幂等记录是否跨重启持久化、并发同键同载荷只产生一次副作用且所有响应一致、幂等键在员工/访客间全局唯一，失败响应同样记录并可重放？ | 是（true） | 重启后重放旧键；并发发送同键同载（含不同身份）核对单副作用与一致响应；不同身份用同一键验证冲突；对失败请求（409/404/403）重放核对原响应且不新增记录。 |
| R85 | 余量是否始终满足 `remaining = capacity - 所有 active 预留 - 所有 active 访问` 且 `0 <= remaining <= capacity`；预留 `checked_in` 转为 active reservation 访问时余量不变，取消/到期/撤销即恢复？ | 是（true） | 在创建、候补、核验、取消、到期、撤销 walkin 各阶段通过 `/api/stations`、`/api/holds/:id`、`/api/board` 核对容量、active 预留/访问数与 `remaining`；断言无负数、无超容。 |
| R86 | 服务端是否在所有必要路径执行到期释放与递补：`scheduled()` 按 `--sweep-ms` 周期触发，读接口（stations/board/hold/waitlist）与写接口（holds/visits/checkins/cancel）先释放已到期预留，`now >= expiresAt` 即到期？ | 是（true） | 以短 TTL 种子分别用 timer（不调用接口等待 sweep）、只读接口、写接口触发到期；核对 `remaining`、状态、`hold.expired` 审计与递补是否发生，确认不依赖前端倒计时。 |
| R87 | 候补是否按分区内 `seq` 升序取队首递补：队首放不下不跳过去递补更小候补、可连续递补；promoted 新建预留继承 `visitorName`/`quantity`，时限为 `holdTtlSeconds`（默认 10 分钟），写 `waitlist.promoted` 审计并产生通知？ | 是（true） | 构造不同人数/顺序的候补队列与释放多个名额的场景，核对 promoted 的 `seq` 顺序、`holdId`、人数/称呼、`expiresAt` 与 `holdTtlSeconds`、`position`、审计与通知；队首放不下时确认后续不递补。 |
| R88 | 通知是否按 `eventId` 唯一（`eventId` 为 `notif:` 前缀加 `waitlistId`），每个候补至多一条，重复/乱序投递不产生第二条；`GET /api/board` 与 `/api/notifications` 新在前且最多 100 条？ | 是（true） | 以 `--queue-chaos duplicate,reorder` 触发递补；多次查询通知/看板并统计同一 `eventId` 出现次数，核对每个候补至多一条、排序与上限；重投后通知条数不增。 |
| R89 | Queue 至少一次投递与乱序下是否不产生重复副作用：不重复扣减、不重复核验、不重复递补、不重复通知、不重复审计，且业务终态一致？ | 是（true） | 带 `--queue-chaos duplicate,reorder` 运行并发取消/到期/核验/递补组合；比对业务记录数、`remaining`、通知、审计与状态，核对重复消息被业务状态/eventId 去重。 |
| R90 | 取消、到期、撤销现场登记是否都触发递补；取消来自候补的预留或预留到期是否将候补置 `expired` 并写 `waitlist.expired`（`reason` 为 `cancelled`/`expired`）；核验入场是否将候补置 `fulfilled` 并写 `waitlist.fulfilled`？ | 是（true） | 分别取消普通预留、取消 promoted 预留、等待过期、撤销 walkin、核验 promoted 预留；查询 `/api/waitlist/:id` 状态、`promotedHoldId`、对应审计 payload 与余量/递补结果。 |
| R91 | 取消/到期后 1 秒内余量与三端看板是否更新（`/api/stations`、`/api/board`、访客端与平板端展示），且看板返回前先释放到期预留？ | 是（true） | 取消/到期后立即并 ≤1 秒轮询 `/api/stations`、`/api/board` 与页面展示（390×844、820×1180、1280×900 相关视图）；核对 `remaining`、activeHolds、waitlist、activeVisits、notifications 与页面数值同步，不依赖手动刷新后端。 |
| R92 | 终态是否不可变：预留 `cancelled`/`expired`/`checked_in` 不再变化，已入场不同键返回 409 `HOLD_ALREADY_CHECKED_IN` 不新增 visit/审计；预约核验生成的 reservation 访问不提供撤销接口（409 `VISIT_NOT_ACTIVE`）？ | 是（true） | 对已取消/已到期/已核验预留再次执行取消/核验（不同键）；对 reservation 访问调用撤销；核对状态码、错误码、业务记录与审计未增。 |
| R93 | 参数与业务边界是否满足：`quantity` 为 1–6 整数、`visitorName` 去首尾空白后 1–40 字符否则 400 `VALIDATION_ERROR`；不存在分区 404 `ZONE_NOT_FOUND`、关闭分区 409 `ZONE_CLOSED`、`quantity > capacity` 400 `QUANTITY_TOO_LARGE`？ | 是（true） | 发边界值（0、7、小数、字符串、空/空白/41 字符称呼、不存在/关闭分区、`quantity=capacity+1`）请求创建预留与现场登记；核对状态码、错误码与无副作用。 |
| R94 | 现场登记余量不足是否返回 409 `INSUFFICIENT_CAPACITY` 且不进候补；创建预留余量不足但分区开放且 `quantity <= capacity` 是否返回 201 `kind=waitlist`、不扣余量、`position` 为该分区 waiting 数？ | 是（true） | 占满分区后分别创建预留与现场登记；核对预留返回候补与 `position/seq`、余量不变；现场登记返回 409 且无候补入队；再确认候补可被递补。 |
| R95 | 公开查询是否满足：`GET /api/stations` 先释放到期预留，`district` 精确匹配、`status` 过滤分区、`accessible=1\|true` 过滤无障碍分区，无分区驿站剔除，驿站按 `code` 升序、分区按 `code` 升序，`remaining` 为最新值？ | 是（true） | 用组合过滤参数请求 `/api/stations`，核对过滤结果、排序、空驿站剔除与 `remaining`；在短 TTL 到期后立刻请求确认先释放并递补。 |
| R96 | 100 路并发抢最后 k 个名额时是否成功预留数等于余量、其余按登记顺序进入候补，无超容/无丢单/无重复扣减，且候补 `seq` 在分区内单调递增？ | 是（true） | 对容量为 k 的分区并发发 100 个请求（k 取多种值），统计 hold 数、waitlist 数、`remaining=0`、`seq` 与按登记顺序的 `position`；重复多次验证稳定。 |
| R97 | 是否不硬编码默认容量/站数/账号/分区，所有业务逻辑随 `--seed` 与 `config.holdTtlSeconds` 动态取值（随机种子下仍可完成预约、候补、到期、递补与权限）？ | 是（true） | 用随机站数/容量/分区/员工与短 TTL 的种子执行完整流程（访客、值班员、调度员、到期、递补）；核对结果与种子一致、无默认值回退。 |
| R98 | 交付的 `case/RUBRIC.md` 与 `verifier/rubric.json` 是否 ≥55 条是/否项、`id` 连续（R01 起）、每项 `expected=true`、`ac` 属于 AC1–AC5/PROPOSAL、每题可由命令/API/UI/证据路径检查，且 MD 表格与 JSON 逐项一致？ | 是（true） | 对 `verifier/rubric.json` 做 schema、连续 id、期望值、字段校验；解析 `case/RUBRIC.md` 表格与 JSON 逐项比对；核对每项 `how` 含可复现检查方式与证据位置，无本地绝对路径、凭据、密钥或本机 URL。 |
| R99 | 投标提案承诺是否与最终交付逐条对账、无未兑现或缩水：三轮反馈、8 类坏解判否、2 套正确实现通过、50+ 条 rubric（本交付 ≥55）、三端、PWA、离线、性能阈值、审计链、权限、幂等、递补去重、许可与来源均可定位到对应产物与验收入口？ | 是（true） | 以提案原文为清单建立“承诺→交付产物/验证入口/证据”映射表；检查每项有实际文件与可执行检查，不以文档许诺或部分实现代替；缺项即判不通过。 |