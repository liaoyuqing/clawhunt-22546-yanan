# 旧版檐安台账（starter）

这是要改造的既有工程，不是答案：React 18 + TypeScript + Vite 5 的桌面台账，加一个 HTTP Worker（本地运行由 `app/server/runtime.mjs` 以 SQLite 模拟 D1）。

## 运行

在仓库根执行：

```powershell
pnpm install --frozen-lockfile
pnpm build:web --target starter
pnpm start -- --target starter --port 8080 --data-dir .work/data-starter
```

登录页与台账页在 `/`（旧版无路由，`/staff` 回退到同一应用）。默认合成账号见 `case/SEED.md`。

## 现有能力（回归基线）

- `POST /api/auth/login`、`POST /api/auth/logout`、`GET /api/auth/me`；Cookie `yanan_session` 或 `X-Yanan-Session`。
- `GET /api/stations?district=&status=&accessible=`。
- `POST /api/visits`（现场登记）、`POST /api/visits/:id/cancel`（撤销）、`GET /api/audit`；审计链与 `case/API.md` 一致。
- 值班员仅可操作所属驿站，调度员可操作全部。

## 已知待修缺陷（按任务书要求保留，可稳定复现）

1. 现场登记先读余量、等待 8ms 再写 `remaining - quantity`，并发下超容；空分区 8 个名额、20 路并发可全部成功并得到负余量。
2. 不接受 `Idempotency-Key`，客户端重试会重复扣减。
3. 桌面布局固定 1100px、表格最小宽度 760px，窄屏横向溢出。
4. 关键按钮高度 26px、字号 12px，触控困难。
5. 开放/关闭只用红绿圆点区分，无文字，读屏与色觉障碍用户不可用；`:focus` 无可见轮廓。
6. 没有预留/候补/到期/递补、没有 Durable Object 与 Queue、没有三端适配、没有 PWA/离线/冲突复核。

这些缺陷是题目输入，不是本仓库的验收目标。`gold/` 给出参考解，`verifier/` 给出正例与反例判据。

## 目录

- `app/server/`：`db.mjs`、`worker.mjs`、`runtime.mjs`、`start.mjs`。
- `app/web/`：旧版前端源码与 Vite 配置。
- `app/seed/default.json`：6 驿站 / 18 分区 / 240 名额 / 4 合成账号。
- `app/wrangler.toml`：旧版部署绑定（D1 + 静态资源）。
