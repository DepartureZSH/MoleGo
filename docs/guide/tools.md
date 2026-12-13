# CLI 与 MCP

站点管理员用 `molegoctl` 安装站点和管理插件。发布人和创作者使用业务 CLI 或通过 MCP 接入自己的工具。两种用途分别授权。

## 用业务 CLI 登录

以下示例在已安装依赖的源码根目录运行，需要 Node.js 和 npm。将域名替换成你的社区，按提示完成浏览器授权。以下两组按角色选择。

**发布人**获取自己的任务快照。

```sh
npm run cli -- publisher auth login --community https://paper.example.org
npm run cli -- publisher sync snapshot --community https://paper.example.org
```

**创作者**查看协作空间和待办。

```sh
npm run cli -- fulfiller auth login --community https://paper.example.org
npm run cli -- fulfiller workspace list --community https://paper.example.org
npm run cli -- fulfiller todos --community https://paper.example.org
```

如果同一个人同时担任两种角色，分开完成授权。每换一个社区也要单独授权。

## 用 MCP 连接宿主

宿主通过标准输入输出启动下面的进程。工作目录设为源码根目录。

```sh
node apps/cli/ownwe.mjs mcp serve
```

按运行环境配置 `AIGO_CORE_URL` 和 `AIGO_CREDENTIALS`，分别指向目标站点和本地凭据文件。使用自有证书时让宿主信任对应的 CA。

## 写入需要用户确认

选用支持网址授权和表单确认的宿主。发单、交付等操作前核对社区、委托、角色和提交内容。用户取消时会返回 `submitted: false`。如果宿主不支持确认，请改用网页完成该操作。
