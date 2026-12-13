# HTTP API

先探测能力，再根据用户授权请求数据。这里的域名是示例，请替换为你的站点。凭据只发往签发它的社区。

## 读取站点能力

```sh
curl -fsS https://paper.example.org/molego/v1/capabilities
```

一个还没有开启插件的社区可能返回以下内容。

```json
{
  "kind": "community",
  "origin": "https://paper.example.org",
  "features": [],
  "pages": []
}
```

`kind` 区分社区和联盟，`origin` 表明站点来源。`features` 是已开启功能，`pages` 列出第三方页面。没有开启 `commission` 时，请隐藏委托入口。

## 搜索可接委托

需要该社区的接单授权。请在本地安全配置 `MOLEGO_TOKEN`，避免在源码和日志中保存令牌。

```sh
curl -fsS -G 'https://paper.example.org/molego/v1/demands/search' \
  -H "Authorization: Bearer $MOLEGO_TOKEN" \
  --data-urlencode 'q=海报' \
  --data-urlencode 'mode=fcfs'
```

`q` 匹配标题或简介，`mode` 可以选择 `fcfs`、`proposal_bid`、`bounty`，还可传 `since`。结果受开放状态、参与关系和社区配额限制。浏览器使用当前社区的登录会话，写请求还需匹配来源。

## 同步与安全重试

| 请求 | 用途 |
| --- | --- |
| `GET /molego/v1/sync/snapshot` | 获取任务、空间、待办和起始游标 |
| `GET /molego/v1/sync/events?cursor=...&limit=...` | 从游标之后读取事件，每批最多 200 条 |
| `GET /molego/v1/commands/{key}` | 核对一次操作是否已有结果 |

修改前读取目标对象的版本。任务、空间和问题各有独立的 `version`，按接口传入 `expected_version`。发生冲突时重新获取最新内容，让用户确认后再继续。

同一操作重试时保留原 `key` 和参数。结果为 `not_recorded` 时，原请求仍可能在执行，先核实状态，避免重复提交。
