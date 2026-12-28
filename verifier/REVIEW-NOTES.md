# verifier/api-suite.mjs 独立复核说明

- 复核时间：2026-12-28（Asia/Shanghai）。
- 复核对象：`verifier/api-suite.mjs`；对照 `case/TASK.md`、`case/API.md`、`case/UI-CONTRACT.md`、`case/SEED.md` 及 `verifier/API-TESTS.md`、`verifier/README.md`、`verifier/REVIEW.md`、`verifier/harness.mjs`、`verifier/ui-suite.mjs`、`verifier/perf-suite.mjs`。
- 边界：未读取 `starter/`、`gold/`、`scripts/`、`evidence/` 或任何实现源码/日志；未执行针对具体实现的测试；未修改任何测试文件；仅对测试文件本身做了 `node --check` 语法检查。
- 快照：`verifier/api-suite.mjs` 为 2364 行、128238 字节，SHA-256 前 16 位 `C11F3B4C59422397`；`verifier/API-TESTS.md` 为 10429 字节（SHA-256 前 16 位 `51C9D4108E879E6B`）。复核期间观察到套件尾部由 2361 行补到 2364 行，且 `notifications-and-conflicts-scope` 中冲突分区已由早期中间版本的 z-04 改为 z-01；本报告只按上述当前快照判断，不把已消失的旧内容计入问题。

## 0. 黑盒性判断

- `api-suite.mjs` 仅导入 `node:crypto`、`node:assert/strict`，不读取文件、不启动进程、不访问数据库、不导入 `starter/` 或 `gold/`，全部通过 `ctx.createServer()` 返回的公开 HTTP 接口断言。
- 站点、分区、容量、TTL、账号均由测试自造 seed 注入，不依赖默认 6 站/18 区/240 名额；ID 前缀除契约明确的 `notif:<waitlistId>` 外不作假设；`server.dataDir` 仅用于契约允许的重启场景（#19），属于 harness 接口而非实现内部结构。
- 结论：**仍保持黑盒**，未发现绑定表名、类名、内部字段或实现文件的问题。少数过度约束属于断言方式问题，不是读取内部实现。

## 1. 测试总数与分组统计（从文件实际统计）

`api-suite.mjs` 中 `name:` 声明共 **61** 条，名称互不重复。按文件顺序：

| 组 | 实际条数 | 测试序号 | 说明 |
| --- | ---: | --- | --- |
| A 旧功能回归与认证 | 13 | #1–#13 | health、登录/会话、stations、walkin、权限边界、visit 撤销 |
| B 幂等 | 8 | #14–#21 | 缺键、同载/异载/跨动作、并发、重启、失败重放、visit 撤销重放 |
| C 预留、候补与看板 | 12 | #22–#33 | hold 创建/校验/取消、候补、token 查询、board/audit 范围 |
| D 并发 | 5 | #34–#38 | 100 路抢位、余 3 席、候补排序、审计计数、混合 hold/walkin |
| E 到期与递补 | 8 | #39–#46 | 到期释放、读路径释放、递补/阻塞/连续递补/再到期 |
| F 核验入场与冲突 | 8 | #47–#54 | 核验成功、重试、重复/取消/到期冲突、递补 fulfill、权限、通知/冲突范围 |
| G 队列重投乱序 | 2 | #55–#56 | duplicate+reorder 下通知/审计去重与账实一致 |
| H 审计链 | 3 | #57–#59 | hash 链、分页/405、11 类 payload |
| I 公平与随机种子 | 2 | #60–#61 | 随机 station seed、随机操作边界 |
| **合计** | **61** |  |  |

**与文档核对：**

- `verifier/API-TESTS.md` 第 3、5 节列出的 61 个测试名与套件当前 61 个 `name:` **逐一对应**（无缺失、无多余）；但第 40 行 C 组标题写“13”，其下实际 #22–#33 只有 12 条，按各节标题相加为 62。
- `verifier/README.md:7` 仍写“预留与候补 10、核验入场 7、审计链 6”，与实际 12/8/3 不符；其余组一致。正确统计应为 13/8/12/5/8/8/2/3/2。
- 个别**测试名与行为**不一致：`checkin-expired-conflict-and-retry`（#51）没有重试；`promotion-continuous-until-head-blocked`（#43）实际没有出现“队首阻塞后停止”。详见 V-04、V-07。

## 2. 逐项问题清单

共 **21** 条：P1 **7**、P2 **12**、P3 **2**；当前快照无确定性 P0 错误。

### P1（应作为修正项，影响黑盒公平性或契约覆盖）

**V-01 [P1] 撤销现场登记后立即断言余量为 0，可能误杀异步递补实现**
- 位置：`verifier/api-suite.mjs:1739-1740`（`promotion-after-walkin-cancel`）。
- 问题：`cancelVisit` 返回后立刻 `GET /api/stations` 并断言 `remaining == 0`。契约要求撤销现场登记“释放余量并触发递补”，但未要求递补必须在取消请求内同步完成；`case/TASK.md` §2 的时限是“取消或到期后 1 秒内余量与三端看板更新”。使用队列/异步 promoter 的正确实现可能短暂暴露 `remaining=1`，随后在 1 秒内递补为 0，本断言会误判。
- 依据：`case/API.md` §4、§6.3、§5.2；`case/TASK.md` §2。
- 建议：删除该即时等值断言，或改为轮询等待候补变为 `promoted` 且 `remaining==0`；即时只断言 `0 ≤ remaining ≤ capacity` 且不超容。

**V-02 [P1] 在已取消的 hold 上断言 403，403/409 优先级契约未规定**
- 位置：`verifier/api-suite.mjs:1319-1325`（`hold-cancel-errors`）。
- 问题：第 1319 行已把 h 取消；第 1323 行用错误 token 再取消、第 1325 行用跨站值班员会话取消，均要求 403。`case/API.md` §5.5 同时规定“已取消 → 409 HOLD_NOT_ACTIVE”和“无权 → 403 FORBIDDEN”，未规定两者同时成立时的优先级；先检查状态再鉴权的正确实现会返回 409。
- 依据：`case/API.md` §5.5。
- 建议：错误 token 与跨站权限用例改用另一条仍为 active 的 hold；已取消的 h 只保留相同 token/新 key 的 409 用例。若确实要锁死优先级，应先在契约中写明。

**V-03 [P1] `fair-random-ops-bounds-and-waitlist` 存在永久为真的断言，且未按余量判定 hold/waitlist**
- 位置：`verifier/api-suite.mjs:2313`、`:2337`，并见 `:2282-2296`。
- 问题：`ensure(before >= qty || true, 'walkin accepted')` 与 `ensure(waits >= 0, 'waitlist count')` 恒真，属于死断言。随机步骤中既不校验“before≥qty 时必为 hold”“before<qty 时必为 waitlist”，也不校验 hold 响应的 `remaining == before - qty`，且没有任何步骤保证真的产生过候补。因此该测试不能支撑“随机操作覆盖候补与零超容语义”的说法。
- 依据：`case/API.md` §4、§5.3；`case/TASK.md` §5.2/§5.3。
- 建议：删除 `|| true` 并补上 `remaining` 与 kind 的语义断言；增加一个“先填满分区再创建候补”的确定性阶段，保证 `waits > 0`；等待到期/递补收敛后再做最终账实核对，避免与 `before` 快照竞态。

**V-04 [P1] `checkin-expired-conflict-and-retry` 名不副实，缺少失败重放断言**
- 位置：`verifier/api-suite.mjs:1915-1938`。
- 问题：函数只发一次 `POST /api/checkins`，断言 409 HOLD_EXPIRED 与 conflict 记录后结束；没有用同一个 `Idempotency-Key` 重试，也没有断言原 409 body、`X-Idempotent-Replay: true`、conflict/审计不新增。与测试名称及 §3 的失败响应幂等要求不符。
- 依据：`case/API.md` §3、§6.4。
- 建议：补发同键重试并断言 409、重放头、body 字节一致、conflicts 仍 1 条、`checkin.conflict` 审计仍 1 条；或在名称与文档中明确不做重试。

**V-05 [P1] 缺少 `POST /api/holds/:holdId/cancel` 成功响应的同键重放测试**
- 位置：`verifier/api-suite.mjs` 全文；现有 `idem-failed-response-replay` 只重放失败取消，`idem-cancel-visit-replay` 重放的是 visit cancel。
- 问题：`case/API.md` §3 明确把 `cancelHold` 列为五个必须幂等的动作之一。如果实现只记录失败响应的幂等键，却未保存“取消成功”的幂等记录，现有套件仍可能通过；重复调用会得到 409 而不是原 200。
- 依据：`case/API.md` §3。
- 建议：新增用例（或并入现有取消测试）：创建 active hold → 取消成功 → 同键同 token 重放，断言 200、相同 body、重放头、`remaining` 不再变化、`hold.cancelled` 不再新增。

**V-06 [P1] 断言 board.waitlist 不得包含额外字段 `position`，属于契约外的过度约束**
- 位置：`verifier/api-suite.mjs:1655`（`promotion-head-blocked-not-skipped`）。
- 问题：`eq(b.waitlist.find(...).position, undefined)` 强制 board 的候补条目没有 `position` 属性。`case/API.md` §6.1 列出了 board.waitlist 应包含的字段，但未禁止实现附带额外字段；附带 `position` 的实现仍可能符合契约，却会在此失败。与此同时，§6.1 明确要求的 `promotedHoldId` 反而在套件中没有任何 board 断言。
- 依据：`case/API.md` §6.1。
- 建议：移除“不得有 position”的断言；改为断言必填字段（含 `promotedHoldId`）存在且类型正确；若保留 position，只约定“若存在则等于其 seq 排名”，不要求不存在。

**V-07 [P1] `promotion-continuous-until-head-blocked` 没有测到队首阻塞**
- 位置：`verifier/api-suite.mjs:1663-1689`。
- 问题：seed 容量为 5，候补为 W1(qty1)、W2(qty1)、W3(qty3)；释放 5 席后 W3 恰好还能放下，因此第 1681–1688 行断言三条全部 promoted、等待数为 0。该用例只验证了“连续递补”，没有验证名称所写的“连续递补后遇到放不下的队首必须停止”。`promotion-head-blocked-not-skipped` 覆盖了阻塞，但不覆盖“先连续递补、再阻塞”的组合。
- 依据：`case/API.md` §4。
- 建议：把容量改为 4（或使 W3 需要 3 席而释放后只剩 2 席），断言 W1/W2 递补后 W3 仍 waiting 且为队首；如保留当前全递补场景，另改测试名。

### P2（覆盖缺口、过约束或文档一致性）

**V-08 [P2] 交付文档与最终文件不一致**
- 位置：`verifier/README.md:7`、`verifier/API-TESTS.md:40`、`verifier/REVIEW.md:7,19,21,32-39`。
- 问题：README 分组数量错误；API-TESTS 的 C 组标题 13 与 12 行不符；REVIEW 第 7 行仍称“未据实现反向修改断言（仅修正两处测试自身错误）”、第 21 行仍称假 ctx 自检 61 项，但其第 32–39 行补充记录已承认 47 条由实现者依据契约重建、8 处错误预期被修正，且记录了若干实测通过数字。前后口径冲突；附录中的通过数字属于交付方记录，不是本复核的独立验证结果。README 第 7 行也只写“独立子代理编写”，未提重建。
- 建议：统一为实际统计与重建事实：README 改为 13/8/12/5/8/8/2/3/2，API-TESTS C 组改为 12；REVIEW 顶部两处改为“保留的 14 条来自独立子代理、重建的 47 条来自交付者并已做独立复核”，把实测结果明确标为交付方记录；不要保留与附录冲突的“未修改/自检通过”表述。API-TESTS 的 61 个名称本身已对齐，这一点无需再改。

**V-09 [P2] 多处错误码优先级/边界在契约中未定义，测试却只接受一种**
- 位置：`verifier/api-suite.mjs:1178,1185`（capacity=5，qty=7 期望 VALIDATION_ERROR）；`:1186`（缺 zoneId 期望 404 ZONE_NOT_FOUND）；`:1213-1214`（不存在 hold/waitlist 且带错误 token，期望 404）。
- 问题：qty=7 同时违反“1–6 整数”与“quantity > capacity”（容量 5），既可 400 VALIDATION_ERROR 也可 400 QUANTITY_TOO_LARGE；缺少 zoneId 是“缺必填字段”还是“分区不存在”，契约未明确；不存在的资源配错误 token 同时触及 404 与 403，优先级未明确。
- 依据：`case/API.md` §5.3、§5.4、§5.6。
- 建议：避免构造同时触发两条规则的输入（例如用容量 ≥7 的 seed 测 qty=7；用明确的 `zoneId: 'z-nope'` 测 404；权限与存在性分开造数），或在契约中补充优先级后再锁定错误码。

**V-10 [P2] board 必填字段与排序覆盖不完整**
- 位置：`verifier/api-suite.mjs:1337-1361`、`:1598-1601`、`:1704-1707`、`:1960-1963`；依据 `case/API.md` §6.1。
- 问题：board.waitlist 的 `promotedHoldId` 从未被断言；activeHolds 只检查了部分字段，`stationId`、非递补时的 `waitlistId:null` 等未系统校验；activeVisits 未校验 `stationId` 与多条 `createdAt` 升序；waitlist 也没有“多分区按 zoneId,seq”的排序断言（大多数场景只有一个分区）。
- 建议：增加一条含 2 个以上分区、2 条以上 activeVisits、至少 1 条 promoted 候补的 board 形状/排序用例，逐字段断言 §6.1 列出的键与排序规则。

**V-11 [P2] 通知/冲突的新在前排序与 100/50 上限、audit 分页边界未覆盖**
- 位置：`verifier/api-suite.mjs:2016-2029`、`:1598-1618`、`:2137-2160`；依据 `case/API.md` §6.1、§6.5、§6.6、§6.7。
- 问题：通知/冲突都只在 1 条或 2–6 条规模下断言数量，没有断言“新在前”，也没有触及“最近 100 条/最近 50 条”的上限；audit 只有 3 条数据下测 `limit=2`，未测默认 limit 200、最大 limit 1000、`afterSeq=0`、afterSeq 超过末尾等边界。
- 建议：补充多事件顺序断言与上限用例（可批量创建 hold 产生 120 条通知/冲突）；audit 至少验证默认值与 1000 上限的返回行为。

**V-12 [P2] 未覆盖“读路径到期时触发递补”，只覆盖读路径释放**
- 位置：`verifier/api-suite.mjs:1564-1579`（`expiry-released-by-read-without-sweep`）；依据 `case/API.md` §5.2、§4。
- 问题：该测试只有一个 hold、没有 waiting 候补，只验证 `GET /api/stations` 让 hold 过期并写 `hold.expired`。契约 §5.2 还要求读请求在计算前释放到期预留并触发相应递补；§4 要求到期释放后为可容纳候补生成新 hold。当前没有验证该路径。
- 建议：加入候补 W(qty≤capacity)，用 2s TTL、sweepMs=60000；到期后只调用 `GET /api/stations`，断言 W 变 promoted、新 hold 出现、`waitlist.promoted`/通知出现且各一次。

**V-13 [P2] 未验证 Idempotency-Key 的格式边界**
- 位置：`verifier/api-suite.mjs:955-977`；依据 `case/API.md` §3。
- 问题：只测“完全缺失”返回 400 IDEMPOTENCY_KEY_REQUIRED；未测空串、纯空白、长度 129、长度 128 的合法边界。契约明确“1–128 个非空白可见字符，否则 400”。
- 建议：对五个写接口补充这些 key 的边界用例，并确认失败请求无余量/审计副作用。

**V-14 [P2] 未验证请求体 canonicalJson 的键序/嵌套规范化**
- 位置：`verifier/api-suite.mjs:15-21`、`:1006-1023`；依据 `case/API.md` §3、§8。
- 问题：所有同键重放都复用同一个对象字面量，键的插入顺序不变；若实现用 `JSON.stringify(body)` 而不是 `canonicalJson(body)` 计算 requestHash，当前测试仍会通过。请求体也没有嵌套对象/数组，无法覆盖排序递归规则。
- 建议：增加“相同语义、不同键顺序”的请求（如 `{zoneId,quantity,visitorName}` 与 `{visitorName,quantity,zoneId}`）共用一个 key，断言第二次为重放；如允许扩展字段，再加嵌套对象测试。

**V-15 [P2] 重启测试未覆盖员工账号、会话与审计数据的持久化**
- 位置：`verifier/api-suite.mjs:1064-1095`；依据 `case/API.md` §1、§2、`case/SEED.md` 运维说明。
- 问题：重启后只通过公开 `stations` 与一个匿名 hold 重放验证数据保留，没有登录任何账号。若实现在重启时忽略旧 staff 而以 seedB 重建账号（但保留站点/配额），本测试不会发现；审计链跨重启是否连续、会话是否被错误重建也未检查。README/旧文档曾声称会验证旧账号登录与 seedB 账号 401，但当前代码没有。
- 建议：重启后断言旧 dispatcher 登录 200、seedB 独有账号 401；拉取审计链确认既有条目不变且后续 seq 连续；如果需要验证会话持久化，应先在契约明确会话是否跨重启保留。

**V-16 [P2] hold 校验正向边界、缺字段负例、完整 DTO 与已入场取消未覆盖**
- 位置：`verifier/api-suite.mjs:1149-1190`、`:1269-1286`、`:1313-1334`；依据 `case/API.md` §5.3、§5.4、§5.5。
- 问题：未测合法边界：qty=6、40 字符 visitorName、带首尾空白但 trim 后合法；未测 qty 缺失/null、visitorName 缺失；`GET /api/holds/:id` 未系统断言 `checkedInAt:null`、`waitlistId:null`、`createdAt`/`expiresAt` 等 active DTO 字段；未测对 `checked_in` 的 hold 取消返回 409 HOLD_NOT_ACTIVE。
- 建议：用容量 ≥6 的 seed 补齐正向边界；加入缺字段/空值负例；补完整 DTO 断言；补“核验后再取消 hold”的 409 与无副作用断言。

**V-17 [P2] 审计 payload 的跨对象一致性、actor 语义校验较弱**
- 位置：`verifier/api-suite.mjs:439-472`、`:2190-2211`、`:1542-1562`；依据 `case/API.md` §6.5、§8。
- 问题：`assertAuditPayload` 校验字段存在与类型，但不校验 `waitlist.joined/promoted` 的 `seq` 与 board seq 一致、`hold.created/promoted` 的 `expiresAt` 与 hold 对象一致、`visitorName/quantity` 与请求一致、`actor.kind/name` 是否对应动作主体。除 walkin/visit.cancelled 与过期类外，hold.created、waitlist.promoted、checkin.created、checkin.conflict 的 actor 均未做动作级断言。
- 建议：在关键流程中把审计条目与业务响应/board 对账；按事件语义断言 actor=visitor/staff/system 或 queue（自动动作允许 system/queue）。

**V-18 [P2] 用 JSON.stringify 全串比较审计旧条目，隐式绑定 JSON 字段顺序**
- 位置：`verifier/api-suite.mjs:2130`、`:2157`。
- 问题：`JSON.stringify(later.slice(0,6)) === beforePrefix` 与 `JSON.stringify(after) === JSON.stringify(all)` 要求对象键的序列化顺序稳定。契约要求的是审计条目内容不可修改/删除，不是 HTTP JSON 的字段排列顺序；同一份数据换序序列化仍符合契约。
- 建议：先 `JSON.parse` 后使用 `assert.deepEqual`（或 `canonicalJson` 比较）验证条目语义相等。

**V-19 [P2] 2 秒 TTL 场景存在时序抖动风险**
- 位置：`verifier/api-suite.mjs:1582-1618`（#41）、`:1758-1793`（#46）、`:2036-2069`（#55）。
- 问题：这些用例在 2 秒 TTL 的递补 hold 刚创建后，继续读取 board/通知/审计或 sleep 900ms。尤其 #46 在 W2 已递补后还要读取 W1、stations、通知、审计、board；机器较慢或断言增多时，W2 的 2 秒 hold 可能在读到结果前到期，导致“正确行为”反而失败。
- 建议：对需要观察活跃递补 hold 的断言改用更长 TTL；将“到期”与“观察稳定字段”拆成两个阶段；或对可能自然过期的字段做容错并改查最终收敛状态。

### P3（低风险，建议顺手修正）

**V-20 [P3] 匿名 DELETE /api/audit 的 405 期望存在鉴权优先级歧义，且未测试带查询串的 405**
- 位置：`verifier/api-suite.mjs:2152-2159`；依据 `case/API.md` §6.5。
- 问题：已登录的 PUT/PATCH/DELETE 已测 405；第 2158–2159 行又要求匿名 DELETE 也返回 405。虽然契约写“对 /api/audit 的 PUT/PATCH/DELETE 返回 405”，但先鉴权返回 401 的实现也会被此断言判否。另未覆盖 `/api/audit?stationId=...` 的 405。
- 建议：如契约不打算规定匿名优先级，可删去匿名 405 或接受 401/405；补一条带查询串的 405。

**V-21 [P3] 对 sessionToken 与 hold token 施加了契约外的最小长度 8**
- 位置：`verifier/api-suite.mjs:550`、`:1158`；依据 `case/API.md` §2、§5.3。
- 问题：契约只说返回“随机串/随机 token”，没有最小长度；`>= 8` 是额外约束（且“随机性”已由两次登录 token 不同覆盖）。
- 建议：改为非空字符串检查，或移除长度门槛。

## 3. 过度约束 / 错误预期风险汇总

| 风险项 | 位置 | 类型 | 说明 |
| --- | --- | --- | --- |
| 即时 remaining=0 | :1739-1740 | 过约束/时序 | 契约允许 1 秒内异步收敛，可能误杀异步 promoter |
| 已取消 hold 上要求 403 | :1323、:1325 | 错误优先级 | 409 与 403 同时成立，契约未规定优先级 |
| board.waitlist 禁止额外 position | :1655 | 过约束 | 契约未禁止额外字段 |
| qty=7、缺 zoneId、缺失资源+错 token 的单一错误码 | :1178、:1185、:1186、:1213-1214 | 错误预期风险 | 多条规则同时触发，契约未定优先级 |
| JSON 字段顺序必须稳定 | :2130、:2157 | 过约束 | 应以语义深等代替序列化串比较 |
| 匿名 405 | :2158-2159 | 可能性歧义 | 鉴权优先实现会返回 401 |
| token 最小长度 8 | :550、:1158 | 过约束 | 契约无最小长度 |
| 2s TTL 下读取稳定状态 | :1582-1618、:1758-1793、:2036-2069 | 稳定性风险 | 可能自然到期导致 flaky |

当前快照中**未发现“会让符合契约的实现必然失败”的确定性断言**；上述风险以“可能误杀合规实现”或“错误码优先级未定”为主，需在作为门禁前修订。

## 4. 覆盖矩阵对照 `case/API.md`

| API.md 章节 | 已覆盖（主要测试序号） | 缺口 / 弱覆盖 |
| --- | --- | --- |
| §1 启动与种子 | #1 health TTL；#6、#60 自定义 seed；#19 重启忽略新 seed；#39–#46 sweep；#55–#56 queueChaos | 默认 `--seed` 首启、已有库重复灌种、stdout 不打印密钥、staff/audit 跨重启（V-15） |
| §2 认证 | #2–#5 登录/Cookie/logout/me；#11–#13 401/403 范围；#27–#28、#32–#33、#53–#54 duty/dispatcher 范围 | Cookie 在员工业务接口上的通用认证只经 me；会话过期；duty 返回 `stationIds` 内容；duty 的 board 指定所属站收窄 |
| §3 幂等 | #14 五接口缺键；#15–#17 同载/异载/跨动作；#18 并发同键；#19 重启；#20 失败重放；#21 visit cancel 重放 | 成功 cancelHold 重放（V-05）；key 格式（V-13）；canonicalJson 键序（V-14）；404/INSUFFICIENT_CAPACITY 失败重放、跨动作 cancel |
| §4 状态机 | #26 候补；#30、#49–#51 终态/冲突；#39–#46 到期与递补；#47–#52 核验；多处 accounting | 读路径递补（V-12）；已入场取消（V-16）；连续递补后阻塞（V-07）；1 秒更新窗口（V-01） |
| §5 公共/访客 | #6–#7 stations；#22–#26 holds/候补；#27–#28 token 查询；#29–#30 取消 | hold active DTO 的空值字段/完整查询字段（V-16）；校验边界与缺字段（V-16）；错误优先级（V-09）；创建 hold 前先释放到期/递补未测 |
| §6 员工 | #8–#10 walkin；#13 visit cancel；#31–#32 board；#33 audit；#47–#54 checkin/冲突/通知；#57–#59 audit | board 必填字段与排序（V-10）；通知/冲突排序上限与 audit 分页边界（V-11）；405 查询串（V-20）；审计跨对象一致性（V-17） |
| §7 坏解判据 | 超容/幂等/到期/FIFO/审计/队列/种子均有对应用例 | 成功 cancelHold 幂等；1 秒收敛窗口；以上若干边界 |
| §8 canonicalJson 与哈希链 | #57 全链重算/追加；#34–#38 并发链；#59 11 类 payload；helper 重算 seq/prevHash | 请求体 canonicalJson 的键序/嵌套（V-14）；审计 payload 均为扁平对象，未覆盖嵌套 canonical 规则 |
| SEED | #6、#22、#60 自造/随机种子；TTL、容量、状态、站数均从注入 seed 取 | 默认种子本身不验证（有意）；随机 seed 的 kind/accessible 组合较少 |

## 5. 结论

- 统计：实际 **61** 条，分组为 **13/8/12/5/8/8/2/3/2**；全部名称唯一；`API-TESTS.md` 的 61 个名称已与代码对齐，`README.md` 与 `API-TESTS.md` 的分组数字各有一处错误。
- 黑盒性：**合格**。套件只通过 `ctx.createServer()` 的公开 HTTP 行为断言，不读数据库/表名/实现文件，不依赖默认种子；仅 `notif:<waitlistId>` 的前缀约定来自契约。
- 可作为黑盒验收？**不能直接原样作为最终门禁**；问题不在“绑实现”，而在于若干过约束/错误优先级、两处无效断言、一个名称与行为不符的测试，以及成功 `cancelHold` 重放等关键契约缺口。建议先修 P1 的 V-01～V-07（尤其 V-01、V-02、V-05），再更新 P2 文档与边界用例，之后可作为黑盒验收。
- 本报告未运行针对具体实现的测试，**不声称任何实现已通过或被判否**；最终以真实运行结果为准。

### 最关键的三条

1. **V-01**：撤销现场登记后立即要求 `remaining=0`，与“1 秒内收敛”的契约时序不一致，可能误杀异步递补的正确实现。
2. **V-05**：五个幂等写接口中，`POST /api/holds/:id/cancel` 的成功响应重放完全没有覆盖，可能放过未持久化成功幂等记录的坏解。
3. **V-03**：`fair-random-ops-bounds-and-waitlist` 的两个 `ensure` 恒真，且没有按余量判定 hold/waitlist，随机操作用例的关键断言实际上没有生效。
