# 参考解（gold）

`gold/` 是覆盖层而不是完整复制：`scripts/lib.mjs` 的 `materialize(variant, force)` 把 `starter/app` 复制到 `.work/<variant>`，再依次覆盖 `gold/shared/overlay/app`、`gold/<a|b>/overlay/app`，写入 `server/VARIANT`；变体 `m1..m8` 再应用 `gold/mutants/mN/meta.json` 中的定向编辑（每个 find 必须恰好匹配一次，否则物化失败）。

## 两套正确实现

| 变体 | 说明 |
| --- | --- |
| `gold-a` / `equiv-1` | 每站一个 Durable Object `StationQuota` 串行决定配额（`balances` 与 `releases` 持久在 DO storage），同步写 D1 投影与审计；释放余量时入队 `slot.released`，队列消费者调 DO 按 `releaseId` 去重并 FIFO 递补；通知经 `notify` 消息按 eventId 写入唯一通知表。 |
| `gold-b` / `equiv-2` | 无 DO。D1 条件插入/条件更新 + 触发器维护 `zones.remaining`，`idempotency` 与 `processed_releases`/`notifications` 唯一约束去重，队列补偿递补；无事务交互，全部写操作串行在本地 D1 锁内以复现单库语义。 |

两套实现共享：`app/server/db.mjs`（模式、审计、幂等辅助、种子）、`http.mjs`（全部路由与权限）、`runtime.mjs`/`start.mjs`（本地运行时）、`app/web/`（三端前端与 PWA）。

## 前端

- `/`：访客手机优先（360–430 亦可宽屏）；开放状态、无障碍、实时余量、表单草稿、离线快照（`localStorage` + Service Worker 外壳缓存）、待同步箱（稳定幂等键）、重连重放、候补排位、留存倒计时与取消。
- `/staff`：≥1024px 指挥台账（筛选、现场登记/撤销、审计）；<1024px 值守核验（触控 44px 按钮、查找草稿、离线快照、待同步项、冲突提示与人工复核、候补队列）。
- PWA：`manifest.webmanifest`、自绘 `icon.svg`、`sw.js` 预缓存构建资产并在离线时回退应用外壳；API 失败时显示“离线 · 显示缓存快照 · 更新于 …”。

## 运行与验证

```powershell
pnpm build:web --target gold-a
pnpm start -- --target gold-a --port 8080 --data-dir .work/data-gold-a
pnpm test
pnpm cold:up
pnpm mutants
```

`app/wrangler.toml` 含真实部署绑定（D1、Queue、DO、Assets）；`wrangler deploy` 前需替换 `REPLACE_WITH_YOUR_D1_ID` 并创建队列 `yanan-events`。本地验收使用 `runtime.mjs` 等价运行时，详见根 README 的边界说明。

## 8 类坏解（`mutants/m1..m8`）

`m1` 先读后写超占；`m2` 只藏入口而 API 仍超占；`m3` 同键异载复用；`m4` 到期不释放且候补越序；`m5` 仅前端倒计时；`m6` 重投致重复核验；`m7` 离线回放覆盖已取消/过期；`m8` 硬编码容量并漏写审计。缺陷与定向编辑见各 `meta.json`；`pnpm mutants` 验证全部被判否。

## 已知设计取舍

- 本地运行时以单进程 SQLite 锁实现 D1 单库串行语义；真实 D1 没有交互式事务，变体 `b` 依靠单语句条件写与触发器而非长事务，变体 `a` 依靠 DO 串行。
- `a` 的 `releases` 去重集合只保留最近 2000 个 `releaseId` 以限制 DO 状态体积；重复投递发生在瞬时窗口内。
- 审计序号与哈希链在本地单写者下严格串行；真实云端跨 DO 并发写审计需要额外协调（不在本地验收范围）。
- 不提供真实短信/消息发送、原生端或线上运维。
