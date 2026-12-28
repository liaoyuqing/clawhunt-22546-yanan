# 檐安云枢：应急驿站多端预约与离线核验（Serverless 函数 × 跨端适配题包）

原创合成的专家级全栈题目：把只面向宽屏桌面的旧应急驿站台账（单个 Worker + D1 + React 18），扩为指挥桌面、值守平板、访客手机同源三端，新增限时预留、候补递补、幂等写入、只追加审计链、PWA 离线快照与弱网重连、离线核验冲突人工复核。

> 全部品牌、驿站、分区、名额、账号、预约与审计均为虚构合成数据，不对应任何真实场所、人员或系统。详见 `licenses/ORIGINALITY.md`。

## 目录

| 路径 | 内容 |
| --- | --- |
| `case/` | 任务书 `TASK.md`、权威接口契约 `API.md`、界面契约 `UI-CONTRACT.md`、种子说明 `SEED.md`、`RUBRIC.md`（与 `verifier/rubric.json` 的 99 条是/否项一致） |
| `starter/` | 可独立安装、构建、启动的旧版工程（桌面台账 + 单 Worker + D1 语义），保留真实待修缺陷，不是答案 |
| `gold/` | 参考解覆盖层：`shared/`（HTTP、存储与运行时、三端前端/PWA）、`a/`（驿站 DO 配额账本 + D1 投影）、`b/`（D1 条件写 + 触发器 + 唯一约束 + 队列补偿）、`mutants/m1..m8`（8 类坏解） |
| `verifier/` | 黑盒验收：61 条 HTTP 功能/并发/回归测试、9 条 Playwright 三端交互/离线/可访问性测试、性能采样、99 条 rubric、复核记录 |
| `licenses/` | MIT 代码许可、CC BY 4.0 任务资产许可、逐项资产登记、第三方声明、69 组件 CycloneDX SBOM 与许可原文副本 |
| `evidence/`、`run-logs/` | 真实命令输出、测试结果、性能采样与验收截图 |
| `scripts/` | 构建、冷启一致性、判别力、权利审计、性能与打包验证脚本 |

## 环境

- Node.js ≥ 22.5（实测 v22.22.2；使用内置 `node:sqlite`，无需原生编译）。
- pnpm ≥ 9（实测 11.28.5）；`pnpm-workspace.yaml` 允许 esbuild 安装脚本。
- 浏览器：本机已安装的 Chromium 内核 Edge/Chrome（可用环境变量 `YANAN_BROWSER` 指向其可执行文件）；`playwright-core` 不下载浏览器。
- 无云账号、无外网运行依赖；依赖安装需一次访问 npm registry。

## 安装、构建、启动

```powershell
pnpm install --frozen-lockfile
pnpm setup
pnpm build:web --target starter
pnpm build:web --target gold-a
pnpm start -- --target gold-a --port 8080 --data-dir .work/data-gold-a
```

启动后进程打印 `YANAN_READY port=<端口>`；`--port 0` 由系统分配端口。`--target` 可为 `starter`、`gold-a`、`gold-b`、`equiv-1/2`、`m1..m8`（自动物化到 `.work/<target>`，前端构建到 `.work/<target>-web`）。`--seed <seed.json>` 可替换种子；`--queue-chaos duplicate,reorder` 注入重复/乱序投递；`--sweep-ms 400` 控制到期清扫周期。

默认合成账号见 `case/SEED.md`（仅本地演示；部署前必须更换）。示例：`dispatch-wu / yanan-dispatch-01`（调度员），`duty-qing / yanan-duty-01`（值班员，sy-01/02）。

## 脚本与验证

| 命令 | 作用 | 期望输出 |
| --- | --- | --- |
| `pnpm setup` | 检查 Node 版本与依赖是否就绪 | `SETUP_OK` |
| `pnpm smoke:legacy` | starter 冷启并走旧版登录、现场登记、撤销、审计链校验 | `LEGACY_SMOKE_OK` |
| `pnpm cold:up` | 两次同种子冷启摘要一致、重启持久化、异种子不覆盖、starter 冷启 | `COLDSTART_OK`（`evidence/AC2_coldstart.log`） |
| `pnpm test` | 对 gold-a 跑 61 条 API + 9 条 UI 验收 | `API_TESTS ... failed=0`、`UI_TESTS ... failed=0` |
| `pnpm verifier -- --ui --json .work/out.json` | 通用验收入口（`--ui`、`--api-only`、`--perf`、`--target`） | 退出码 0 |
| `pnpm audit:pack` | 检查四部分齐全、materialize 全部变体、rubric 数量、starter 无答案泄漏 | `FOUR_PARTS_OK`（`evidence/AC1_bundle.txt`） |
| `pnpm review:gate` | 重跑 gold-a 全套验收并核对 rubric 与复核记录 | `REVIEWED_OK`（`evidence/AC3_review.txt`、`evidence/AC3_results.json`） |
| `pnpm mutants` | 8 类坏解必须判否，2 套正确实现必须通过 | `MUTANTS_KILLED 8/8; EQUIVALENTS_PASS 2/2`（`evidence/AC4_mutants.*`） |
| `pnpm rights:audit` | 许可登记、SBOM、外部素材扫描、种子形状 | `RIGHTS_CLEAR`（`evidence/AC5_rights.txt`） |
| `pnpm perf` | 冷启首查、移动首屏、60 并发 3 分钟压测 | `PERF ok=true`（`evidence/perf.json`、`evidence/AC3_perf.log`） |

## 架构与本地运行时（如实说明）

- 应用按 Cloudflare Workers 模块格式编写（`export default { fetch, queue, scheduled }`，`a` 另导出 `StationQuota` Durable Object），`wrangler.toml` 给出真实 D1/Queues/DO/Assets 绑定；部署时需把 `REPLACE_WITH_YOUR_D1_ID` 换成自己的 D1 数据库 ID 并执行迁移。
- 本仓库的验收不依赖云账号：`server/runtime.mjs` 是本地等价运行时，用 SQLite 实现 D1 的 `prepare/bind/first/all/run/exec/batch` 语义，用按站串行队列模拟 Durable Object，用可重复/乱序投递的队列模拟至少一次投递，用周期定时器触发 `scheduled()`。它**不等同于**真实 workerd/Wrangler 或 Cloudflare 云端行为；崩溃恢复、跨 isolate 一致性与真实网络时延不在本地验收范围。
- 两套参考实现共享 HTTP、存储辅助与前端，只在配额协调层不同：`a` 由每站 Durable Object 串行决定配额并投影到 D1；`b` 由 D1 条件插入与触发器维护余量、唯一约束与 `processed_releases` 去重、队列补偿递补。
- 校验不代表真实云可用性；`verifier/REVIEW.md` 记录独立性、复核与已知边界。

## 验收证据

见 `evidence/`：`AC1_bundle.txt`、`AC2_coldstart.log`、`AC3_review.txt`、`AC3_results.json`、`AC4_mutants.txt`、`AC4_mutants.json`、`AC5_rights.txt`、`perf.json`、`AC3_perf.log`、`screenshots/*.png`。`run-logs/` 汇总安装、构建、类型检查与干净克隆复跑日志。实际数字以这些命令的最新输出为准。

## 许可

代码 MIT；任务文本、合成数据、文案、截图与证据 CC BY 4.0，均明确允许 AI 训练、评测、改写加工、衍生与再分发；第三方许可见 `licenses/`。
