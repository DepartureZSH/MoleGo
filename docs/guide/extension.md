# 开发第三方插件

用一个只读取站点资料的插件练习打包和安装。示例需要当前版本的源码、Node.js 和隔离测试站点。建议先验证最少权限下的行为。

## 读取插件声明

源码中的 `plugins/example/manifest.json` 声明了适用站点、内核兼容版本、依赖、权限与入口。

```json
{
  "id": "site-info",
  "version": "1.0.0",
  "kernel": 1,
  "sites": ["community", "alliance"],
  "permissions": ["profile:read"],
  "depends": [],
  "backend": "backend/main.mjs",
  "page": "frontend/index.html"
}
```

后端使用独立容器，通过 `PLUGIN_API` 和 `PLUGIN_TOKEN` 请求获准的数据，在 4080 端口提供 `/health`。页面从独立来源嵌入。不要在页面中放置服务令牌或依赖主站 Cookie。

## 在开发机生成签名包

在源码根目录执行。`/private` 代表已准备好的私人目录，请使用自己的路径。已有签名密钥时复用它，跳过生成步骤。

```sh
node packages/plugin-sdk/sign.mjs keygen /private/developer
node packages/plugin-sdk/sign.mjs pack plugins/example /private/developer.key /private/hello.mgp
```

只把 `hello.mgp` 和 `developer.pub` 交给站点管理员。签名私钥由开发者保管。管理员应通过独立渠道核对发布者公钥。

## 在站点审核并授权

在安装目录内审查包信息与权限，单站点下执行以下命令。

```sh
./molegoctl plugin install /private/hello.mgp --trust /private/developer.pub
```

第一次执行会列出权限、依赖和摘要，未授权时退出。确认插件身份、版本和权限后，替换 `REVIEWED_SHA256` 为刚核对的摘要，再提交授权。

```sh
./molegoctl plugin install /private/hello.mgp --trust /private/developer.pub --grant REVIEWED_SHA256
./molegoctl status
```

检查[能力清单](./api.md)，打开站点的 `/molego/v1/extensions/site-info/page`。验证示例可以读取站点资料，且未获授权的数据不可读。升级与回退请先在测试站演练。
