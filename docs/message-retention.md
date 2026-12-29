# 消息保留期 / Message Retention

## 中文

Worker 环境变量 `MESSAGE_RETENTION_DAYS` 默认 `30` 天，请填写正整数（例如 `60`）。GitHub Actions 部署者在 **Settings -> Secrets and variables -> Actions -> Variables** 添加同名 Repository Variable，然后运行 `00 Deploy Worker`；每次部署都会读取它。它不是 Secret。

手动部署在 Wrangler 配置的 `[vars]` 中设置 `MESSAGE_RETENTION_DAYS = "60"`，再部署。Cloudflare 面板也可修改 Worker 的同名文本变量并发布，但 Actions 后续部署以 Repository Variable 为准，未配置则恢复 30 天。只在本机导出同名环境变量不会自动传入线上 Worker。

从 `2.19.1` 起，新安装和未显式配置天数的部署默认保留 30 天。已有 Repository Variable 或实际部署的 Wrangler 配置中显式填写的值（包括 `7`、`15`）继续生效；希望改为 30 天时请更新该值后部署。延长保留期不会恢复此前已删除的消息，也不需要迁移或改写消息记录。

每天约 UTC 19:00（北京时间次日 03:00）清理超过保留期的消息与关联附件，按预算分批处理，不保证一轮清完。时间按消息创建时间计算，不按最后查看时间。`0` 不是关闭开关：Worker 对无效值、非正数及小于一天的值回退 30 天；Actions 对非正整数直接报错。缩短保留期会在下一次清理删除更早消息，删除不可恢复，之后改大天数也不能找回。其他软删除数据、孤儿上传和 Telegram 通知投递记录的保留期不变。

## English

The Worker environment variable `MESSAGE_RETENTION_DAYS` defaults to `30` days; set a positive integer (for example `60`). GitHub Actions deployers add a Repository Variable of the same name under **Settings -> Secrets and variables -> Actions -> Variables**, then run `00 Deploy Worker`; every deployment reads it. It is not a Secret.

For manual deployments, set `MESSAGE_RETENTION_DAYS = "60"` under `[vars]` in the Wrangler configuration and deploy. The same text variable can also be changed in the Cloudflare dashboard and published, but later Actions deployments take the Repository Variable as authoritative and fall back to 30 days when it is not set. Exporting the variable only on your local machine does not pass it to the deployed Worker.

Since `2.19.1`, fresh installs and deployments without an explicit value keep messages for 30 days by default. Values already set explicitly in a Repository Variable or in the deployed Wrangler configuration (including `7` and `15`) keep taking effect; to change to 30 days, update the value and deploy. Extending the retention period does not restore messages already deleted, and no migration or rewriting of message records is needed.

Around UTC 19:00 daily (03:00 Beijing time the next day), messages older than the retention period and their attachments are cleaned up in budgeted batches; one pass is not guaranteed to finish. Age is measured from message creation time, not last viewed time. `0` is not an off switch: the Worker falls back to 30 days for invalid, non-positive, or sub-one-day values, and Actions fails outright on non-positive integers. Shortening the retention period deletes older messages at the next cleanup; deletion is irreversible, and increasing the value later cannot bring them back. Retention periods for other soft-deleted data, orphan uploads, and Telegram notification delivery records are unchanged.
