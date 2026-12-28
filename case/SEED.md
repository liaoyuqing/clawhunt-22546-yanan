# 种子数据说明（合成）

`starter/app/seed/default.json` 是唯一默认种子：6 个虚构驿站、每站 3 个分区（共 18）、容量合计 240 个名额、4 个合成员工账号。所有名称、片区、账号、口令均为虚构测试数据，不对应任何真实系统或人员。

## 结构

```json
{
  "version": 1,
  "config": {"holdTtlSeconds": 600, "title": "檐安云枢"},
  "staff": [{"username": "...", "password": "<合成口令>", "displayName": "...", "role": "dispatcher|duty", "stationIds": ["sy-01"]}],
  "stations": [{"id": "sy-01", "code": "SY-01", "name": "青檐驿站", "district": "东岚片区",
    "zones": [{"id": "sy-01-a", "code": "A", "name": "综合安置区", "kind": "general",
      "accessible": false, "capacity": 22, "status": "open"}]}]
}
```

- `role=dispatcher` 的 `stationIds` 为空数组，表示全部驿站；`role=duty` 必须列出所属驿站。
- `status` 为 `open` 或 `closed`；`kind` 为 `general`/`accessible`/`family`；`accessible` 表示无障碍设施。
- 种子可替换：验收会生成随机容量、随机站数的种子文件并通过 `--seed` 注入；应用不得硬编码默认 6 站、18 区、240 名额或账号列表。
- `config.holdTtlSeconds` 决定每次预留的时限；验收会用 2–5 秒的短时限测试到期、递补与冲突。
- 首次启动后种子写入数据库；重启时忽略 `--seed` 的内容（幂等），不重复插入、不覆盖已有余量/预留/审计。

## 默认合成账号（仅本地测试）

| 账号 | 口令（合成） | 角色 | 驿站 |
| --- | --- | --- | --- |
| `dispatch-wu` | `yanan-dispatch-01` | dispatcher | 全部 |
| `duty-qing` | `yanan-duty-01` | duty | sy-01, sy-02 |
| `duty-ting` | `yanan-duty-02` | duty | sy-03, sy-04 |
| `duty-lu` | `yanan-duty-03` | duty | sy-05, sy-06 |

默认种子分区容量：sy-01 = 22/10/8（合计 40），sy-02 = 20/10/8（closed，合计 38），sy-03 = 24/10/8（合计 42），sy-04 = 18/10/8（合计 36），sy-05 = 24/10（closed）/10（合计 44），sy-06 = 22/10/8（合计 40）；总计 6 站、18 区、240 名额。B 类分区均为无障碍分区（sy-05 B 为关闭的无障碍分区）；关闭分区为 sy-02 C 与 sy-05 B。

## 运维与安全说明

- 口令在库内以加盐 scrypt 哈希保存；会话 token 随机生成并只存哈希。
- 这些账号仅为本题目本地演示用，部署到真实环境前必须替换种子与全部口令。
