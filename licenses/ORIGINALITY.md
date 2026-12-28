# 原创性与授权声明 / Originality and Rights Declaration

1. **全部题目资产为本单原创或合成。** 品牌“檐安云枢”、6 个虚构驿站（青檐/松槛/石阶/灯桥/苔巷/竹影）、3 个虚构片区、18 个分区、240 个名额、4 个合成员工账号、预约/候补/审计数据、任务书、接口与界面契约、旧版 starter 缺陷工程、gold 两套正确实现、8 类坏解、独立 verifier、rubric、测试日志与截图，均由本交付在 2026-12-28 编写或由运行脚本真实生成。
2. **不含真实生产数据、真实人员信息、有效凭据或第三方无权内容。** 所有姓名、口令、站点、片区、事件、日志均为虚构；默认口令仅用于本地演示并在 `case/SEED.md` 中明示，部署前必须替换。仓库内不含任何平台密钥、账号令牌或云端连接串。
3. **第三方只使用公开 npm 组件**（React、Vite、TypeScript、playwright-core 及构建期传递依赖），其版本、许可与许可原文副本见 `THIRD-PARTY-NOTICES.md`、`third-party/` 与 `sbom.cdx.json`。页面与 PWA 不加载外链字体、图片、CDN 或跟踪脚本；图标为自绘 SVG。
4. **授权范围。** 自创代码以 MIT 许可发布（`LICENSE-CODE-MIT.txt`）；任务文本、合成数据、品牌文案、截图与证据以 CC BY 4.0 许可发布（`LICENSE-TASK-CC-BY-4.0.txt`）。上述许可明确允许为 AI 模型训练、评测、基准测试、改写加工、衍生作品与再分发而复制、改编与使用，只需署名。
5. **独立性说明。** HTTP 黑盒验收套件 `verifier/api-suite.mjs` 由一名只阅读 `case/` 契约、未阅读 starter/gold 实现的独立子代理编写；UI/性能套件与 harness 由交付实现者依据同一契约编写并经过一次独立复核走查。本题目不是由独立外部人类工程师签核的第三方认证；`verifier/REVIEW.md` 如实记录设计、复核与边界。
6. **真实性边界。** 本地运行时是对 Workers 绑定语义（D1/SQLite、串行 Durable Object、至少一次投递的 Queue、scheduled）的可复现仿真，不等同于在 Cloudflare 真实云上运行；浏览器验收使用本机已安装的 Chromium 内核 Edge，而非下载的固定 Chromium。性能数字来自本机实测，不构成对任意环境的 SLA。
