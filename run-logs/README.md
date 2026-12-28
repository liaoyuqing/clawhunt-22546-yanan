# 运行日志索引

本目录保存评审复现用的真实命令输出（UTF-8）。测试与证据的权威副本位于 `evidence/`。

| 日志 | 对应命令 | 说明 |
| --- | --- | --- |
| `install.txt` | `pnpm install --frozen-lockfile` | 干净克隆安装退出码与摘要 |
| `build.txt` | `pnpm build:web --target starter/gold-a/gold-b` | Vite 构建输出 |
| `typecheck.txt` | `tsc --noEmit`（starter 与 gold） | 类型检查退出码 |
| `test.txt` | `pnpm test` | API 61 + UI 9 真实验收 |
| `cold.txt` | `pnpm cold:up` | 冷启摘要一致性与重启 |
| `mutants.txt` | `pnpm mutants` | 8 坏解 + 2 正确实现 |
| `rights.txt` | `pnpm rights:audit` | 许可与 SBOM |
| `perf.txt` | `pnpm perf` | 性能实测 |
| `clean-clone.txt` | 干净克隆复跑 | 安装/构建/类型检查/验收/冷启/冒烟/权利审计/打包 |

日志中的哈希、比例与数字均为命令现算；任何未运行的命令不写入日志。交付正文的 `draft` 只读自检原文保存在交付工作目录的 `solution-draft.json`（不在本仓库内）；本仓库的 `test.txt` 为干净克隆 `pnpm test` 的完整输出。
