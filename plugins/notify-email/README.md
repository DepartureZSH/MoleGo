# MoleGo 邮件通知

社区服务器使用 SMTP 向授权用户发送本人的业务提醒。账号验证和密码找回由身份服务处理，关闭业务通知不会关闭账号恢复。

安装时通过 `--smtp` 传入站点私有的 SMTP 配置文件。配置示例使用保留域名，账号凭据请直接写入仓库外的私有文件。

```json
{
  "host": "smtp.example.org",
  "port": 465,
  "secure": true,
  "from": "notices@example.org"
}
```

需要认证时使用 `auth.user` 和 `auth.pass`。在社区站点执行 `./molegoctl enable notify-email`，核对发件地址和用户的通知偏好。多站点用 `--site` 指定目标。

[发送实现](./index.mjs) · [安装与运维](../../docs/kernel-operations.md) · [功能与插件](../../docs/guide/features.md)
