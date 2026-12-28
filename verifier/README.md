# 独立验收套件（verifier）

只依据 `case/` 契约与公开 HTTP/页面行为判分，不读取内部数据表、不导入 `starter/` 或 `gold/` 的实现代码。

## 组成

- `api-suite.mjs`：61 条黑盒 HTTP 测试（旧功能回归与认证 13、幂等 8、预留/候补/看板 12、并发 5、到期与递补 8、核验入场与冲突 8、队列重投乱序 2、审计链 3、公平/种子 2）。**来源如实说明**：原始 61 条由仅阅读 `case/` 的独立子代理编写；集成期文件被误截断，交付者保留前 14 个完整测试与全部 helper、依据 `case/API.md` 重建其余 47 条，再由独立子代理 `verifier-review` 只读复核最终文件（`REVIEW-NOTES.md`、`REVIEW.md`）。
- `ui-suite.mjs`：9 条 Playwright 测试（390×844 访客端、820×1180 值守平板、1280×900 指挥桌面）：可访问性/无横溢/44px 触控/焦点可见/标签与状态区、草稿恢复、候补排位、PWA 离线刷新与缓存快照、离线提交待同步与重连单次生效、平板离线核验冲突与人工复核、桌面筛选/现场登记/撤销/审计。
- `perf-suite.mjs`：冷启首查、移动首屏可交互（3 次取中位数）、60 并发读写压测（默认 180 秒，p95/5xx/账实一致）。
- `harness.mjs` / `run.mjs`：启动目标工程（每次独立临时数据目录与随机端口）、注入种子、队列混沌与清扫周期；输出 JSON 报告与退出码。
- `rubric.json` / `../case/RUBRIC.md`：99 条是/否验收项（由独立子代理仅据 `case/` 编写）。
- `API-TESTS.md`：61 条 API 测试的契约映射与特别假设。

## 运行

```powershell
pnpm verifier -- --target gold-a --ui --json .work/out.json
node verifier/run.mjs --target gold-b --api-only --json .work/b.json
pnpm perf -- --seconds 180
```

浏览器：默认寻找本机 Edge/Chrome；可用 `YANAN_BROWSER` 指定 Chromium 内核可执行文件。`ctx.createServer` 使用 `case/API.md` 的启动契约，端口由系统分配，日志不打印任何密钥。

## 隔离与公平

- 每个测试默认新建独立临时 `dataDir` 与种子（自造账号、随机站点/容量/时限）；不依赖默认 6 站/18 区/240 名额。
- 不假设实现类名、表名、ID 前缀（契约明确的 `notif:<waitlistId>` 除外）或错误文案，只校验状态码、`error.code` 与契约字段。
- 同一套断言对两套内部架构不同的正确实现（`gold-a`、`gold-b`）全部通过；8 类坏解按各自缺陷被判否。

## 已知边界

- 本地运行时不是真实 Cloudflare 云端；验收覆盖契约行为与本地故障注入，不覆盖云端网络、真实 workerd 版本差异或跨 isolate 竞争。
- 浏览器为本机已安装的 Chromium 内核（Edge），版本随机器；并非下载固定版本 Chromium。
- 独立性：API 套件最初由独立子代理仅据契约编写，但 47 条因截断由交付者重建并由独立子代理复核最终文件；UI/性能套件由交付实现者编写并经复核走查（见 `REVIEW.md`、`REVIEW-NOTES.md`），不是外部人类工程师认证。
