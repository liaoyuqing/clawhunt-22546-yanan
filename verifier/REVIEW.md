# verifier 设计复核记录

记录时间：2026-12-28（Asia/Shanghai）。复核对象：`api-suite.mjs`（61 条）、`ui-suite.mjs`（9 条）、`perf-suite.mjs`、`harness.mjs`、`rubric.json`（99 条），以及独立复核子代理的 `REVIEW-NOTES.md`。

## 来源与独立性（如实说明）

- `api-suite.mjs` 最初由独立子代理 `verifier-api` 仅据 `case/`（TASK/API/UI-CONTRACT/SEED）写成 61 条，未读 starter/gold/scripts（原交付约 3800 行）。
- **集成事故**：该文件在集成期被一次整文件替换误截断为 992 行，`rubric.json` 同因截断于 R99；原子代理不可寻址、会话存储无可恢复原文。交付者依据完整的 `case/RUBRIC.md` 修复了 `rubric.json`（99 项，与 Markdown 逐项一致）；`api-suite.mjs` 保留原文件前 977 行（前 14 个完整测试与全部 helper），其余 47 条由交付者依据 `case/API.md` 契约重建，`API-TESTS.md` 按实际测试名重写。
- **独立复核**：新开独立子代理 `verifier-review`，只读 `case/` 与 `verifier/`（未读 starter/gold/scripts/evidence，未运行实现测试），对最终 61 条套件（2364 行快照）做黑盒性、过度约束、错误预期与覆盖缺口复核，产出 `REVIEW-NOTES.md`：实际 61 条、分组 13/8/12/5/8/8/2/3/2、共 21 个问题（P1 7、P2 12、P3 2），结论“仍保持黑盒，不建议原样作为门禁，须先修 P1”。
- **复核后修正**（交付者按 `REVIEW-NOTES.md`）：
  - P1 全部修正：V-01 撤销现场登记后改为轮询递补再断言余量（不再即时要求 remaining=0）；V-02 权限/错误 token 用例改用另一条 active 预留，避免 409/403 优先级假设；V-03 随机操作测试删除两处恒真断言，按 `before` 判定 hold/waitlist 并精确校验扣减，新增确定性“填满分区+候补”阶段；V-04 到期冲突补同键重放断言（409/原体/重放头/不新增 conflict 与审计）；V-05 新增 `cancelHold` 成功响应同键重放（200/原体/重放头/不重复恢复与审计）；V-06 删除“board 候补不得含 position”的过度约束，改断言 `promotedHoldId` 必填；V-07 连续递补测试改为容量 4、候补 1+1+3，断言先递补两人后队首阻塞。
  - P2 已处理：V-08 统一本文档/README/API-TESTS 的分组与来源口径；V-09 去掉同时触发多条规则的输入（qty=7、缺 zoneId、缺失资源带 token）；V-10 部分（board.activeHolds 增加 stationId/visitorName/时间字段断言与 promotedHoldId；跨多分区的完整排序矩阵未做）；V-12 读路径到期增加候补递补断言（sweepMs=60000，仅 GET stations 触发释放与递补）；V-13 Idempotency-Key 格式边界（空/空白/129 → 400，128 → 201）；V-14 同键但请求体键序重排仍重放（canonicalJson）；V-15 重启后旧 dispatcher 可登录、新种子账号 401、审计链保留；V-16 hold 正向边界（qty=6、40 字称呼 trim）、缺人数/称呼/null 负例、active hold DTO 空值字段、已入场取消 409；V-18 审计不可变改为 deepEqual 语义比较；V-20 匿名 DELETE 接受 401/405 并补带查询串 405；V-21 去掉 token 最小长度 8。
  - P2/P3 未做或保留：V-11 通知/冲突 100/50 上限与完整新在前排序边界未系统覆盖；V-17 审计 payload 跨对象对账与全部 actor 语义核对只做了部分；V-19 2 秒 TTL 用例的时序抖动风险仍在（为覆盖到期/递补而保留短 TTL）；V-20 已部分处理。
- `rubric` 由独立子代理 `rubric-writer` 仅据 `case/` 编写 99 条是/否项；交付者只依据 `case/RUBRIC.md` 修复 JSON 截断并校验逐项一致。
- UI/性能套件与 harness 由交付实现者依据同一契约编写并做第二遍走查；此前修正 `getByLabel(驿站分区, {exact:true})` 与键盘焦点从 h1 点击后 Tab。
- 无外部人类工程师参与，不宣称第三方认证。

## 最终实测（交付环境真实命令输出，非本复核子代理的独立验证）

- gold-a / gold-b：`API_TESTS total=61 passed=61 failed=0`（复核修正后复跑）；gold-a：`UI_TESTS total=9 passed=9 failed=0`。
- `pnpm review:gate` → `REVIEWED_OK`；`pnpm mutants` → `MUTANTS_KILLED 8/8; EQUIVALENTS_PASS 2/2`；`pnpm cold:up` → `COLDSTART_OK`（摘要 `1e252cd8896d`）；`pnpm rights:audit` → `RIGHTS_CLEAR`；`pnpm audit:pack` → `FOUR_PARTS_OK`。
- 性能（`pnpm perf`，180 秒压测）数字以 `evidence/perf.json` 与 `evidence/AC3_perf.log` 为准；本地运行时已加 WAL `synchronous=NORMAL` 并避免读路径无谓调用 DO。
- API 套件只通过 `ctx.createServer()` 的公开 HTTP 行为断言，不读数据库/表名/实现文件，不依赖默认种子；`notif:<waitlistId>` 前缀来自契约。

## 已知局限

- 无独立人类工程师签核；两个独立子代理均为同一模型驱动的独立上下文。
- 47 条重建测试由实现者编写（虽经独立子代理复核），独立性弱于原始 61 条全部独立编写。
- UI/性能测试依赖本机 Edge 与机器性能，数字随机器与共享负载变化；性能阈值仅对本次实测环境有证据意义。
- 本地运行时只模拟 Workers 绑定语义，不覆盖真实云端/真实 workerd；审计链在本地单写者下验证。
- 残余测试缺口见上文 V-11/V-17/V-19。

标记：`REVIEWED_BY_SECOND_PASS`。最终数字以 `evidence/` 最新真实输出为准。
