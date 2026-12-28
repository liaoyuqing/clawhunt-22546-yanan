# API 黑盒验收测试映射（实际交付版）

- 文件：`verifier/api-suite.mjs`；导出 `runApiSuite(ctx)`；**61** 个测试，全部只使用 Node 22 内置模块（`node:crypto`、`node:assert/strict`）。
- 每个测试使用独立临时数据目录与端口（除显式 `dataDir` 重启测试），不读取内部数据库/表名、不导入实现代码；只校验契约字段、状态码与 `error.code`。
- 来源如实说明：本套件最初由独立子代理 `verifier-api` 仅据 `case/` 写成 61 条；集成期间文件被意外截断，交付者保留了前 14 个完整测试与全部 helper，依据 `case/API.md` 重建其余 47 个（第 15–61 项），再由独立子代理 `verifier-review` 对最终文件做只读复核（见 `REVIEW-NOTES.md`）。

## 分组与测试列表

### A. 旧功能回归与认证（13）

| # | 测试名 | 入口 | 覆盖要点 |
| --- | --- | --- | --- |
| 1 | `health-contract` | GET /api/health | ok/name/version/serverTime，TTL 取自注入种子 |
| 2 | `auth-login-success-cookie` | POST /api/auth/login | 用户字段、sessionToken、Set-Cookie HttpOnly/SameSite=Lax/Path=/、Cookie 查询 me |
| 3 | `auth-login-failure-validation` | POST /api/auth/login | 错误口令 401 INVALID_CREDENTIALS、缺字段 400 |
| 4 | `auth-me-logout-session` | me/logout | Header 会话、登出失效、匿名登出 200 |
| 5 | `auth-cookie-logout-clears` | Cookie 登录/登出 | Cookie-only 会话与清除 Cookie |
| 6 | `stations-shape-and-order` | GET /api/stations | 站点/分区形状、按 code 升序、remaining=capacity、过滤字段 |
| 7 | `stations-filter-district-status-accessible` | GET /api/stations | district/status/accessible 组合过滤与空站剔除 |
| 8 | `walkin-create-deducts-audit` | POST /api/visits | 现场登记扣余量、201 字段、walkin.created 审计与链 |
| 9 | `walkin-cancel-restores-audit` | POST /api/visits/:id/cancel | 撤销恢复余量、visit.cancelled 审计、重复撤销 409 |
| 10 | `walkin-validation-errors` | POST /api/visits | 人数/称呼校验、关闭分区 409、超容量 400 |
| 11 | `auth-unauth-protected-401` | 受保护接口 | 未登录/无效会话 401、匿名可用接口边界 |
| 12 | `scope-duty-cross-station-403` | 多站种子 | 值班员跨站 403、调度员全站、缺省范围 |
| 13 | `visit-cancel-errors` | 撤销/核验访问 | 重复撤销、缺失、预约访问不可撤销 |

### B. 幂等（8）

| # | 测试名 | 入口 | 覆盖要点 |
| --- | --- | --- | --- |
| 14 | `idem-missing-key-required` | 五写接口 | 缺 Idempotency-Key → 400 且无副作用 |
| 15 | `idem-hold-replay-same-payload` | POST /api/holds | 同键同载 201 原体+重放头，三次重放不重复扣减/审计 |
| 16 | `idem-conflict-different-body` | POST /api/holds | 同键异载 409 IDEMPOTENCY_CONFLICT、无副作用、原载仍可重放 |
| 17 | `idem-conflict-cross-action` | hold→checkin/visit | 同键跨动作 409、无副作用 |
| 18 | `idem-concurrent-same-key` | 8 路并发同键 | 全部 201、1 次原执行+7 次重放、仅 1 次扣减与审计 |
| 19 | `idem-persist-across-restart` | 重启+异种子 | 幂等记录、余量、数据跨重启保留；异种子不覆盖 |
| 20 | `idem-failed-response-replay` | 失败响应重放 | 409 原响应与重放头、不新增审计 |
| 21 | `idem-cancel-visit-replay` | 现场登记/撤销重放 | 同键重放只扣减/恢复一次 |

### C. 预留、候补与看板（12）

| # | 测试名 | 入口 | 覆盖要点 |
| --- | --- | --- | --- |
| 22 | `hold-create-basic-shape` | POST /api/holds | 201 kind=hold、expiresAt−createdAt=TTL、remaining、查询 token |
| 23 | `hold-validation-errors` | POST /api/holds | 人数 0/7/小数/字符串、称呼空/空白/41 字 → 400；缺 zoneId 404 |
| 24 | `hold-closed-zone-and-quantity-too-large` | POST /api/holds | 关闭分区 409 ZONE_CLOSED、超过容量 400 QUANTITY_TOO_LARGE |
| 25 | `hold-zone-not-found` | 404 系列 | 预留/现场/预留查询/候补查询不存在 → 对应 404 |
| 26 | `hold-waitlist-join-position-seq` | 满额候补 | kind=waitlist、position 递增、seq 严格递增、不扣余量、审计 |
| 27 | `waitlist-query-token-scope` | 候补查询 | 错误/缺 token 403、调度/本站值班 200、跨站值班 403 |
| 28 | `hold-query-token-scope` | 预留查询 | token 校验、值班员范围、调度员可查 |
| 29 | `hold-cancel-releases-restores` | 取消预留 | 200、remaining 恢复、hold.cancelled 审计与链 |
| 30 | `hold-cancel-errors` | 取消错误 | 重复取消 409、缺失 404、错误 token/跨站 403、过期 409 HOLD_EXPIRED |
| 31 | `board-shapes-and-ordering` | GET /api/board | 数组字段、activeHolds 按 expiresAt 升序、activeVisits、账实一致 |
| 32 | `board-scope-duty-and-dispatcher` | GET /api/board | 值班员只见所属站、越权 403、调度员全站/收窄、未登录 401 |
| 33 | `audit-scope-duty-and-dispatcher` | GET /api/audit | 值班员范围、调度员全量/过滤、未登录 401、子链可重算 |

### D. 并发（5）

| # | 测试名 | 入口 | 覆盖要点 |
| --- | --- | --- | --- |
| 34 | `concurrent-100-holds-exact-capacity` | 100 路并发抢 12 席 | 恰好 12 hold+88 waitlist、remaining=0、position/seq、审计恰好 100 |
| 35 | `concurrent-last-three-exact` | 20 路抢最后 3 席 | 恰好 3 hold+17 waitlist、无超容 |
| 36 | `concurrent-waitlist-order-and-positions` | 40 路并发 | 1 hold+39 waitlist、position=按 seq 排名、审计逐条 |
| 37 | `concurrent-audit-counts-exact` | 40 路并发 | 8 hold+32 waitlist、审计 40 条无缺无重、链完整 |
| 38 | `concurrent-mixed-holds-and-walkins` | 30 预留+20 现场并发 | 总占用=容量 6、无超容、等候/拒绝契约、账实一致 |

### E. 到期与递补（8）

| # | 测试名 | 入口 | 覆盖要点 |
| --- | --- | --- | --- |
| 39 | `expiry-auto-release-status-audit` | 2s TTL | 到期状态 expired、余量恢复、hold.expired 审计、链完整 |
| 40 | `expiry-released-by-read-without-sweep` | sweep 60s 禁用 | 到期后仅读接口触发释放、hold.expired 审计 |
| 41 | `promotion-on-expiry-shape-notification` | 到期递补 | 新 hold 继承、新 TTL、通知 notif:<waitlistId> 恰一条、审计 |
| 42 | `promotion-head-blocked-not-skipped` | 队首放不下 | 不得跳过后方小候补、释放足够后队首递补、通知 1 条 |
| 43 | `promotion-continuous-until-head-blocked` | 连续递补 | 释放 5 席后 1+1+3 三名候补全部递补、余量 0、通知 3 |
| 44 | `promotion-after-cancel-promoted-hold` | 取消递补 hold | 候补 expired(cancelled)、下一位递补、通知各一条 |
| 45 | `promotion-after-walkin-cancel` | 撤销现场登记 | 触发候补递补、审计与通知 |
| 46 | `expiry-promoted-hold-expires-promotes-next` | 递补 hold 再到期 | 候补 expired(expired)、下一位递补、通知各一条 |

### F. 核验入场与冲突（8）

| # | 测试名 | 入口 | 覆盖要点 |
| --- | --- | --- | --- |
| 47 | `checkin-active-hold-creates-visit` | POST /api/checkins | 201、余量不变、checked_in、reservation visit、审计 |
| 48 | `checkin-idem-retry-same-key` | 核验重试 | 同键重放原体+重放头、单一 visit/审计 |
| 49 | `checkin-already-checked-in-conflict` | 重复核验 | 不同键 409 HOLD_ALREADY_CHECKED_IN、无新 visit/审计/冲突 |
| 50 | `checkin-cancelled-conflict-and-retry` | 取消后再核验 | 409 HOLD_CANCELLED+details.conflictId、conflicts/审计一致、同键重放不新增 |
| 51 | `checkin-expired-conflict-and-retry` | 到期后再核验 | 409 HOLD_EXPIRED+conflictId、conflicts/审计一致 |
| 52 | `checkin-promoted-hold-fulfills-waitlist` | 递补 hold 核验 | 201、waitlist=fulfilled、waitlist.fulfilled 审计、通知仍 1 条 |
| 53 | `checkin-scope-duty-cross-station` | 多站权限 | 跨站核验/现场 403、本站 201、调度员全站、状态不被改写 |
| 54 | `notifications-and-conflicts-scope` | 通知/冲突范围 | 值班员按站过滤、越权 403、调度员全量、zoneId 过滤 |

### G. 队列重投乱序（2）

| # | 测试名 | 入口 | 覆盖要点 |
| --- | --- | --- | --- |
| 55 | `chaos-duplicate-reorder-promotion-notifications-once` | duplicate,reorder | 候补各通知一条、无重复递补、审计 10 条无缺无重、账实一致 |
| 56 | `chaos-accounting-matches-board-and-stations` | duplicate,reorder 连续流程 | 6 候补各递补一次、无重复通知、审计 36 条无缺无重、余量回收 |

### H. 审计链（3）

| # | 测试名 | 入口 | 覆盖要点 |
| --- | --- | --- | --- |
| 57 | `audit-hash-chain-recompute` | 审计链 | 6 条事件链可重算、追加后旧条目逐字节不变 |
| 58 | `audit-pagination-and-method-not-allowed` | 审计分页/方法 | afterSeq/limit、PUT/PATCH/DELETE 405、审计不变 |
| 59 | `audit-payload-fields-all-events` | 11 类事件 | 逐类必填 payload、链完整、恰好 11 类 |

### I. 公平/随机种子（2）

| # | 测试名 | 入口 | 覆盖要点 |
| --- | --- | --- | --- |
| 60 | `fair-seed-random-stations-honored` | 随机种子 | 站数/容量/名称/状态/TTL 完全来自种子、非默认 6/18/240 |
| 61 | `fair-random-ops-bounds-and-waitlist` | 随机操作 32 步 | 每步 0≤remaining≤capacity、现场不足 409、最终账实一致、审计链完整 |

## 特别假设与边界

- 测试账号由种子注入：`verify-dispatch / Verify-dispatch-pass-22546`、`verify-duty-one / Verify-duty-one-pass-22546`、`verify-duty-two / Verify-duty-two-pass-22546`；不依赖默认种子账号、6 站/18 区/240 名额。
- 时间相关断言使用轮询（60–120ms 间隔、5–15s 上界）与服务器返回的 `expiresAt`，避免固定短 sleep 抖动；TTL 取 2–3 秒测试到期。
- 不假设错误文案、内部表名、类名、ID 前缀（契约规定的 `notif:<waitlistId>` 除外）；`seq` 只断言整数、唯一、严格递增与位置排名。
- 队列重投乱序通过 `ctx.createServer({ queueChaos: 'duplicate,reorder' })` 注入；`sweepMs: 60000` 用于验证读接口自身释放到期预留。
- 重启测试依赖 `server.dataDir` 暴露与 `ctx.createServer({ seed, dataDir })` 同目录重启约定；其余 60 个测试不依赖。
- 套件不验证 UI/PWA/性能（由 `ui-suite.mjs`、`perf-suite.mjs` 负责），也不访问真实云端。
