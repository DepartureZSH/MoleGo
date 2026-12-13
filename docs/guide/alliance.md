# 部署联盟与申请入盟

社区可以独立运营。需要联盟资格时，社区提交申请，联盟审核后社区再刷新凭证。若已经有联盟，直接从申请步骤开始。

## 创建联盟

按[安装说明](./install.md)准备源码、Docker 和域名。在联盟服务器的安装目录执行，示例域名均需替换。

```sh
./install alliance --domain union.example.org
./molegoctl enable admin --site union.example.org
```

如需在同一台服务器代建社区，执行下面两条命令。已有独立社区可以跳过这一步。

```sh
./molegoctl community deploy --site union.example.org --domain paper.example.org
./molegoctl enable web admin commission --site paper.example.org
```

代建会创建独立的社区实例。该命令只操作本机 Docker，社区仍需申请入盟。

## 申请、审核、刷新

两站须能通过 HTTPS 相互访问且信任对方证书。`--site` 选择本机站点，`--url` 是目标联盟的根地址。

**社区管理员**提交申请。

```sh
./molegoctl alliance apply --site paper.example.org --url https://union.example.org
```

**联盟管理员**列出申请，核对社区来源和公钥。确认后，把 `APPLICATION_ID` 换成对应编号。

```sh
./molegoctl alliance list --site union.example.org
./molegoctl alliance approve APPLICATION_ID --site union.example.org
```

**社区管理员**刷新资格并查看结果。

```sh
./molegoctl alliance refresh --site paper.example.org
./molegoctl alliance status --site paper.example.org
```

看到 `active` 表示资格有效。社区成员的发单、接单权限需要单独审核。

## 退出前先检查

先盘点正在履约的托管委托，保留其交付和结算需要的插件。退出后保留本地账号、管理权限和自管业务，停止新增联盟托管。
