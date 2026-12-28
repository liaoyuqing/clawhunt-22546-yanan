# 许可与来源目录

- `register.csv`：逐项资产登记（作者、日期、来源、许可、AI 训练/衍生/再分发）。
- `ORIGINALITY.md`：原创与合成数据声明、独立性说明、真实性边界。
- `LICENSE-CODE-MIT.txt`：代码 MIT 许可。
- `LICENSE-TASK-CC-BY-4.0.txt`：任务文本、合成数据、文案、截图与证据的 CC BY 4.0 许可。
- `THIRD-PARTY-NOTICES.md`：69 个 npm 组件及许可清单；直接依赖许可信息。
- `sbom.cdx.json`：CycloneDX 1.5 SBOM（69 个组件），由 `node scripts/gen-sbom.mjs` 生成。
- `third-party/`：从已安装 npm 包复制出的许可原文副本。

复现：`node scripts/gen-sbom.mjs`；校验：`pnpm rights:audit`。
