# 接口契约（权威）

所有接口同源、JSON（UTF-8）。成功响应直接返回 JSON 对象；失败统一为 `{"error":{"code":"...","message":"...","details":{...}}}` 并带对应 HTTP 状态码。时间为 UTC ISO-8601（`new Date().toISOString()`）。时长为服务端毫秒。

## 1. 启动与种子

`node <app>/server/start.mjs --data-dir <dir> --port <n> --web <dist> [--seed <seed.json>] [--queue-chaos duplicate,reorder] [--sweep-ms 400] [--quiet]`

- `--port 0` 由操作系统分配；就绪后 stdout 打印一行 `YANAN_READY port=<实际端口>`；不得打印密钥或口令。
- 首次启动（数据目录无 `yanan.db`）读取 `--seed` 指定文件（缺省用 `<app>/seed/default.json`），建表并灌种；之后重启或重复 `--seed` 不重复、不覆盖既有数据（幂等）。
- 种子内 `config.holdTtlSeconds` 为预留时限，默认 600；验收会注入更短值以测试到期。
- `--queue-chaos duplicate`：每条入队消息至少被投递两次；`reorder`：成批乱序投递。应用必须按 eventId/业务状态去重。
- 运行时每 `--sweep-ms` 调用 Worker 的 `scheduled()`；同时读请求（驿站、看板、预留详情）与写请求也必须先释放已到期预留。
- `--web <dist>`：把构建后的静态文件挂到 `/`（`/api/*` 优先），支持 History API 回退到 `index.html`。

## 2. 认证

- `POST /api/auth/login`，请求 `{"username","password"}`。成功 200：`{"user":{"username","displayName","role","stationIds"},"sessionToken":"<随机串>"}`，并设置 `Set-Cookie: yanan_session=<token>; HttpOnly; SameSite=Lax; Path=/`。`role` 为 `duty`（值班员，仅 `stationIds` 内驿站）或 `dispatcher`（调度员，全部驿站，`stationIds` 为空数组）。失败 401 `INVALID_CREDENTIALS`；缺字段 400 `VALIDATION_ERROR`。
- 员工接口认证：接受 Cookie `yanan_session` 或请求头 `X-Yanan-Session: <sessionToken>`。缺失/无效/过期返回 401 `UNAUTHENTICATED`。
- `POST /api/auth/logout`：注销当前会话，清 Cookie，200 `{"ok":true}`。未登录也返回 200 `{"ok":true}`。
- `GET /api/auth/me`：已登录 200 `{"user":{...}}`；否则 401 `UNAUTHENTICATED`。
- 权限规则：值班员只能读取/操作其 `stationIds` 所属驿站的数据；请求其他驿站返回 403 `FORBIDDEN`；未指定驿站的列表接口只返回其所属驿站。调度员可访问全部；`stationId` 参数可选，用于收窄到一个驿站。访客接口（创建预留、凭 token 查询/取消、候补查询）无需登录。

## 3. 幂等（Idempotency-Key）

对 `POST /api/holds`、`POST /api/holds/:id/cancel`、`POST /api/visits`、`POST /api/visits/:id/cancel`、`POST /api/checkins` 必须携带请求头 `Idempotency-Key`（1–128 个非空白可见字符），否则 400 `IDEMPOTENCY_KEY_REQUIRED`。

- `requestHash = SHA-256( action + "|" + canonicalJson(body) )`，其中 `action` 为接口名（`createHold`、`cancelHold`、`createWalkin`、`cancelVisit`、`checkin`），`body` 为解析后的 JSON（无请求体视为 `{}`）；`canonicalJson` 规则见第 8 节。
- 同键、同 action、同 requestHash：不再执行副作用，按原 HTTP 状态码与响应体原样返回，并带响应头 `X-Idempotent-Replay: true`；审计与业务记录不得新增。
- 同键但 action 或 requestHash 不同：409 `IDEMPOTENCY_CONFLICT`，不得执行副作用。
- 幂等记录必须跨重启持久化；并发同键同载荷请求也必须只产生一次副作用（后到者可等待先到者完成或轮询幂等记录），所有响应一致。
- 幂等键全局唯一（所有员工/访客共享同一键空间）。
- `POST /api/visits` 与 `POST /api/visits/:id/cancel` 属于旧接口的兼容扩展：旧工程忽略该请求头仍可工作；新工程必须按上述规则处理。

## 4. 状态机

- 预留（hold）状态：`active` → `checked_in`（核验入场）| `cancelled`（取消）| `expired`（到期）。终态不可再变。
- 候补（waitlist）状态：`waiting` → `promoted`（服务端生成新预留）→ `fulfilled`（该预留被核验入场）| `expired`（该预留到期或被取消而未入场）。`waiting` 只按登记顺序（`seq` 升序，分区内单调递增）递补，不得跳过队首。
- 到店访问（visit）：`kind=walkin`（现场登记）或 `kind=reservation`（预留核验入场生成），状态 `active` → `cancelled`（仅 walkin 可经接口撤销；reservation 不提供撤销接口）。
- 余量 `remaining`：分区容量 − 所有 `active` 预留数量 − 所有 `active` 访问数量；任何时刻 `0 ≤ remaining ≤ capacity`。预留从 `active` 变为 `cancelled`/`expired` 时余量立即恢复；预留 `checked_in` 时转为 `active` 的 reservation 访问，余量不变。现场登记成功即扣减，撤销即恢复。
- 预留创建时 `expiresAt = createdAt + holdTtlSeconds * 1000`。`now ≥ expiresAt` 即到期；到期必须释放余量、写审计，并在存在可容纳的候补时触发递补。
- 释放余量的动作（取消预留、预留到期、撤销现场登记）都必须触发候补递补：取该分区 `seq` 最小的 `waiting` 候补；若 `quantity ≤ remaining`，为其创建新的 `active` 预留（新 10 分钟/`holdTtlSeconds` 时限，`visitorName`/`quantity` 继承），候补置 `promoted` 并记录 `promotedHoldId`，写 `waitlist.promoted` 审计并产生通知（`eventId = "notif:" + waitlistId`）；若队首放不下，则不得跳过它去递补后面的更小候补。可连续递补直到队首放不下或没有候补。
- 通知（notifications）按 `eventId` 唯一：重复投递/乱序不得产生第二条记录；每个候补至多一条通知。

## 5. 公共与访客接口

### 5.1 `GET /api/health`
200 `{"ok":true,"name":"yanan","version":"2.0.0","serverTime":"...","holdTtlSeconds":600}`。

### 5.2 `GET /api/stations?district=<片区>&status=open|closed&accessible=1|true`
公开。200：
```json
{"serverTime":"...","stations":[{"id":"sy-01","code":"SY-01","name":"青檐驿站","district":"东岚片区",
  "zones":[{"id":"sy-01-a","code":"A","name":"综合安置区","kind":"general","accessible":false,
    "capacity":22,"remaining":21,"status":"open"}]}]}
```
- 计算前先释放到期预留（并触发相应递补）。
- `district` 精确匹配驿站片区；`status` 只保留该状态的分区；`accessible` 为 `1` 或 `true` 时只保留 `accessible=true` 的分区。过滤后无分区的驿站不出现在结果中。
- 驿站按 `code` 升序，分区按 `code` 升序。`remaining` 为最新值。

### 5.3 `POST /api/holds`（需 Idempotency-Key）
请求 `{"zoneId":"sy-01-a","quantity":2,"visitorName":"林雾"}`；`quantity` 为 1–6 整数，`visitorName` 去首尾空白后 1–40 字符；否则 400 `VALIDATION_ERROR`。
- 分区不存在：404 `ZONE_NOT_FOUND`。分区 `status=closed`：409 `ZONE_CLOSED`。`quantity > capacity`：400 `QUANTITY_TOO_LARGE`。
- 余量足够（`remaining ≥ quantity`）：201，`kind="hold"`，原子扣减 `remaining`，写 `hold.created` 审计：
```json
{"kind":"hold","holdId":"h_...","token":"<随机>","zoneId":"sy-01-a","stationId":"sy-01",
 "quantity":2,"visitorName":"林雾","status":"active","createdAt":"...","expiresAt":"...","remaining":20}
```
- 余量不足但分区开放、`quantity ≤ capacity`：201，`kind="waitlist"`，不扣余量，写 `waitlist.joined` 审计，`position` 为该分区 `waiting` 数量（新加入者为最后）：
```json
{"kind":"waitlist","waitlistId":"w_...","token":"<随机>","zoneId":"sy-01-a","stationId":"sy-01",
 "quantity":2,"visitorName":"林雾","status":"waiting","position":1,"createdAt":"...","remaining":0}
```
- 创建预留/候补前先执行到期释放与递补。

### 5.4 `GET /api/holds/:holdId?token=<token>`
访客凭创建时返回的 `token` 查询；员工凭会话（且驿站范围内）查询。200：
```json
{"holdId":"h_...","zoneId":"sy-01-a","stationId":"sy-01","quantity":2,"visitorName":"林雾",
 "status":"active","createdAt":"...","expiresAt":"...","checkedInAt":null,"waitlistId":null,"remaining":20}
```
查询前先释放到期预留并更新状态。非本人 token 且无有效员工会话/越权：403 `FORBIDDEN`；不存在 404 `HOLD_NOT_FOUND`；token 错误 403。

### 5.5 `POST /api/holds/:holdId/cancel`（需 Idempotency-Key）
请求体 `{"token":"<访客 token>"}` 或空体（员工会话）。访客必须带正确 token；员工必须在驿站范围内。
- `active` 且未到期：200 `{"holdId":"h_...","status":"cancelled","cancelledAt":"...","remaining":<该分区新余量>}`；写 `hold.cancelled` 审计；若该预留来自候补（`waitlistId` 非空）同时把候补置 `expired` 并写 `waitlist.expired`（payload 含 `reason:"cancelled"`）；释放余量并触发递补。
- 已取消/已入场：409 `HOLD_NOT_ACTIVE`；已到期：409 `HOLD_EXPIRED`；不存在 404 `HOLD_NOT_FOUND`；无权 403 `FORBIDDEN`。这些失败响应同样记入幂等记录。

### 5.6 `GET /api/waitlist/:waitlistId?token=<token>`
凭候补创建时的 token 查询；员工凭会话且范围内。200：
```json
{"waitlistId":"w_...","zoneId":"sy-01-a","stationId":"sy-01","quantity":2,"visitorName":"林雾",
 "status":"waiting","position":1,"createdAt":"...","hold":null}
```
- `position`：`waiting` 时为其在分区内按 `seq` 的 1 基排位；否则 `null`。
- `hold`：`promoted`/`fulfilled`/`expired` 且存在 `promotedHoldId` 时为 `{"holdId":"h_...","status":"active|checked_in|cancelled|expired","expiresAt":"..."}`，否则 `null`。
- 不存在 404 `WAITLIST_NOT_FOUND`；token 错误且非员工 403 `FORBIDDEN`。

## 6. 员工接口

### 6.1 `GET /api/board?stationId=<可选>`
员工。回应当前可视范围看板（值班员缺省为其所属驿站；指定范围外 403；调度员缺省全部）：
```json
{"serverTime":"...","stations":[...同5.2结构...],"activeHolds":[...],"waitlist":[...],"activeVisits":[...],"conflicts":[...],"notifications":[...]}
```
- `activeHolds`：`{holdId,zoneId,stationId,visitorName,quantity,status:"active",createdAt,expiresAt,waitlistId}`，按 `expiresAt` 升序。
- `waitlist`：状态为 `waiting` 或 `promoted` 的候补 `{waitlistId,zoneId,stationId,visitorName,quantity,seq,status,createdAt,promotedHoldId}`，按 `zoneId, seq` 升序。
- `activeVisits`：`{visitId,zoneId,stationId,visitorName,quantity,kind,createdAt,holdId}`，按 `createdAt` 升序。
- `conflicts`：最近 50 条，`{conflictId,holdId,zoneId,stationId,visitorName,quantity,reason:"HOLD_CANCELLED"|"HOLD_EXPIRED",attemptedAt,staffUsername,resolved:false}`，新在前。
- `notifications`：最近 100 条，`{eventId,type:"waitlist.promoted",waitlistId,holdId,zoneId,stationId,createdAt}`，新在前。
- 返回前释放到期预留并触发递补。

### 6.2 `POST /api/visits`（现场登记，需 Idempotency-Key）
员工。请求 `{"zoneId":"sy-01-a","quantity":1,"visitorName":"周岸"}`；校验同 5.3。分区不存在 404 `ZONE_NOT_FOUND`；关闭 409 `ZONE_CLOSED`；`quantity>capacity` 400 `QUANTITY_TOO_LARGE`；余量不足 409 `INSUFFICIENT_CAPACITY`（现场登记不进候补）；越权 403 `FORBIDDEN`。
201：`{"visitId":"v_...","kind":"walkin","zoneId":"...","stationId":"...","quantity":1,"visitorName":"周岸","status":"active","createdAt":"...","remaining":<新余量>}`；写 `walkin.created` 审计。

### 6.3 `POST /api/visits/:visitId/cancel`（需 Idempotency-Key）
员工。请求体 `{}` 或 `{"reason":"..."}`；仅 `walkin` 可撤销，`reservation` 返回 409 `VISIT_NOT_ACTIVE`；已撤销同样 409 `VISIT_NOT_ACTIVE`。不存在 404 `VISIT_NOT_FOUND`；越权 403。200 `{"visitId":"v_...","status":"cancelled","cancelledAt":"...","remaining":...}`；写 `visit.cancelled` 审计；释放余量并触发递补。

### 6.4 `POST /api/checkins`（核验入场，需 Idempotency-Key）
员工。请求 `{"holdId":"h_..."}`。
- 预留 `active` 未到期：201 `{"visitId":"v_...","holdId":"h_...","zoneId":"...","stationId":"...","quantity":2,"visitorName":"林雾","status":"checked_in","checkedInAt":"...","remaining":<不变>}`；写 `checkin.created` 审计；若预留来自候补，候补置 `fulfilled` 并写 `waitlist.fulfilled`。
- 预留已取消：409 `HOLD_CANCELLED`；已到期：409 `HOLD_EXPIRED`；已入场：409 `HOLD_ALREADY_CHECKED_IN`；不存在 404 `HOLD_NOT_FOUND`；越权 403。
- 前两种冲突（已取消/已到期）必须同时：写入 `checkin.conflict` 审计；在 conflicts 表新增一条人工复核记录（可经 6.6 读取），并在错误响应 `details.conflictId` 返回该记录 id。此失败响应与记录只生成一次（同键重放返回原 409 响应，不新增记录）。
- 已入场（不同键）不新增 visit/审计，直接 409 `HOLD_ALREADY_CHECKED_IN`。

### 6.5 `GET /api/audit?stationId=<可选>&afterSeq=<可选>&limit=<可选>`
员工。按 `seq` 升序返回范围内审计链：
```json
{"entries":[{"seq":1,"eventId":"evt_...","type":"hold.created","at":"...",
  "actor":{"kind":"visitor","name":"林雾"},"stationId":"sy-01","zoneId":"sy-01-a",
  "payload":{...},"prevHash":"","hash":"<64位小写hex>"}],"serverTime":"..."}
```
- 值班员只见所属驿站条目；`stationId` 越权 403。`limit` 默认 200、最大 1000；`afterSeq` 只返回 `seq > afterSeq`。
- 类型与必填 payload 字段：
  - `hold.created`：holdId, zoneId, quantity, expiresAt, visitorName, waitlistId?
  - `waitlist.joined`：waitlistId, zoneId, quantity, seq, visitorName
  - `hold.cancelled`：holdId, zoneId, quantity, reason?
  - `hold.expired`：holdId, zoneId, quantity
  - `waitlist.promoted`：waitlistId, holdId, zoneId, quantity, seq, expiresAt
  - `waitlist.expired`：waitlistId, holdId, zoneId, reason:"expired"|"cancelled"
  - `waitlist.fulfilled`：waitlistId, holdId, visitId, zoneId
  - `walkin.created`：visitId, zoneId, quantity, visitorName
  - `visit.cancelled`：visitId, zoneId, quantity, reason?
  - `checkin.created`：visitId, holdId, zoneId, quantity, visitorName
  - `checkin.conflict`：conflictId, holdId, zoneId, quantity, reason
- `actor`：`{kind:"visitor",name}` / `{kind:"staff",name:<username>}` / `{kind:"system",name:"scheduler"}` / `{kind:"queue",name:"promoter"}`。`queue` 与 `system` 均可用于服务端自动动作。
- 审计表只允许 INSERT；不存在通过任何 HTTP 方法修改/删除审计的入口：对 `/api/audit` 的 `PUT/PATCH/DELETE` 返回 405 `METHOD_NOT_ALLOWED`。

### 6.6 `GET /api/conflicts?stationId=<可选>`
员工。200 `{"conflicts":[...]}`（结构同 6.1，最多 50 条新在前；值班员范围过滤）。

### 6.7 `GET /api/notifications?stationId=<可选>&zoneId=<可选>`
员工。200 `{"notifications":[...]}`（结构同 6.1，新在前，最多 100 条；值班员范围过滤）。

## 7. 坏解判据（验收关注点）

verifier 只通过公开 HTTP 与页面、审计和重启后的终态判断，不读取内部表名或类名。必须能判否：先读后写超容；只在界面隐藏入口而 API 仍超容；同键异载复用或重试双占；到期不释放且候补越序；仅前端倒计时而服务端不执行到期；重投导致重复核验；离线回放覆盖已取消/过期预约；硬编码容量或漏写审计。必须同时让两套不同内部架构的正确实现通过。

## 8. 规范 JSON 与审计哈希链

`canonicalJson(value)`：对象按键的 UTF-16 码元升序递归排序；数组保持原序；字符串/数字/布尔/null 按 `JSON.stringify`；对象与数组内无多余空白。

每条审计记录：`seq` 为全库从 1 开始的连续整数；`prevHash` 为前一条的 `hash`，第一条为 `""`；
`hash = SHA-256hex( prevHash + "|" + seq + "|" + eventId + "|" + type + "|" + at + "|" + canonicalJson(payload) )`（UTF-8，十六进制小写）。

验收会拉取完整链并按上式重算；任何字段被改写或条目缺失都会被发现。
