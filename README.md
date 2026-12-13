# MoleGo

**让社区自己运营委托与协作。** 社区可以独立运行，也可以申请加入联盟。发布人和创作者在社区里找到彼此，用同一份任务要求推进提案、修改、正式交付和验收。

Self-host a community for creative commissions. Run it independently or join an alliance while keeping local accounts, permissions and data.

[首次协作](docs/guide/first-task.md) · [安装社区](docs/guide/install.md) · [部署联盟](docs/guide/alliance.md) · [系统架构](docs/guide/structure.md) · [开发插件](docs/guide/extension.md) · [路线图](docs/guide/roadmap.md)

| 潮汐港湾 | 构成公社 | 月面电台 |
| :---: | :---: | :---: |
| ![海岸灯塔与帆船](apps/ui/tide.svg) | ![钴蓝与暖橙几何构成](apps/ui/grid.svg) | ![星空与行星轨道](apps/ui/lunar.svg) |

> [!IMPORTANT]
> **RC2 候选版**，推荐在隔离环境中试用。自管结算由双方按约定完成。模拟托管使用测试单位，不能转移真实资金。公网证书签发、备份恢复和多端连续协作仍需在目标环境验证。

## 选一个起点

### 先看界面

准备 Node.js 24 和 npm，在仓库根目录执行以下命令。

```sh
npm ci --ignore-scripts
npm run preview:themes
```

访问 [127.0.0.1:4380](http://127.0.0.1:4380/)，按页面名比较三套界面。预览使用虚构数据，包含社区首页、委托、协作空间、联盟后台和组件状态。仅监听本机的 4380 至 4383 端口，提交不会写入站点。[预览说明](docs/ui-editions.md)

### 启动一个社区

在 Linux 主机上准备 Git 和本机 Docker Engine。首次构建需要联网下载依赖和镜像。宿主机无需单独安装 Node.js。

```sh
git clone https://github.com/DepartureZSH/MoleGo.git
cd MoleGo
./install community --local
./molegoctl enable web admin commission
./molegoctl status
```

在同一台电脑访问 [社区首页](https://community.localhost:8443/molego/community)。本机试用使用自签证书。按安装输出找到首位管理员账号和初始密码文件，登录后修改密码。站点数据默认保存在 `~/.molego/sites`。

### 运营一个联盟

在另一台 Linux 主机的源码根目录运行以下命令，可在本机试用联盟后台。

```sh
./install alliance --local
./molegoctl enable admin
./molegoctl status
```

打开 [联盟后台](https://alliance.localhost:8444/molego/alliance)。跨主机入盟需使用双方可访问且证书受信的 HTTPS 地址。详见[部署、申请、审核和刷新资格](docs/guide/alliance.md)。同一主机管理多个实例时，用 `--site` 指定目标。

## 一张委托如何完成

1. **发布**。约定交付物、预算和验收标准，选择先到先得、提案竞标或赏金竞赛。
2. **对接**。获准的创作者响应委托。发布人按选定模式确认合作。
3. **协作**。双方在协作空间讨论问题并迭代工作稿。选定版本后单独提交正式交付。
4. **验收**。发布人核对成果，申请返工或确认验收，再完成结单。

[跟着纸艺展的海报委托走一遍](docs/guide/first-task.md)

## 两种内核，一套工具

| 模块 | 职责 |
| --- | --- |
| [社区内核](core/community/) | 管理本地社区与联盟关系。未入盟也能开展自管委托 |
| [联盟内核](core/alliance/) | 审核申请，签发、刷新和撤销社区资格 |
| [共享基础](core/shared/) 与 [服务](services/) | 身份、角色、存储、站点通信、审计和 API |
| [部署 CLI](cli/) | 安装实例，管理功能、备份和更新 |
| [插件](plugins/) | 前台、后台、委托、模拟支付、邮件和第三方示例 |
| [客户端](apps/) 与 [SDK](packages/) | 网页组件、业务 CLI、MCP、角色客户端、契约与插件开发工具 |

每个站点有自己的数据库和管理员。加入联盟不会自动合并账号或授予发单、接单权限。站点管理员可按需开启功能，例如单独开启 `commission` 后通过 API 使用委托。

## 开发与构建

```sh
npm ci --ignore-scripts
npm test
```

打包需要 Git、Python 3 和有提交记录的仓库。执行 `python3 scripts/operations/package-kernels.py`，从当前 `HEAD` 生成通用包、联盟包、社区包和 SHA-256 校验文件，输出到 `output/releases/`。发布包中包含源码与依赖锁文件，安装时仍需要联网。

根目录的 `molegoctl` 用于管理站点。`npm run cli -- …` 调用成员业务工具，按社区和角色单独授权。现有 `@ownwe/*` 包名和部分 `AIGO_*` 环境变量为兼容接口。工作区版本号与候选版编号分别管理。

## 文档

| 读者 | 指南 |
| --- | --- |
| 成员与创作者 | [项目介绍](docs/guide/intro.md) · [账号与权限](docs/guide/access.md) · [发布](docs/guide/publish.md) · [响应](docs/guide/respond.md) · [协作](docs/guide/workspace.md) · [结算](docs/guide/settlement.md) |
| 站点管理员 | [功能与插件](docs/guide/features.md) · [安装与运维手册](docs/kernel-operations.md) · [日常维护](docs/guide/operations.md) · [常见问题](docs/guide/faq.md) |
| 开发者 | [HTTP API](docs/guide/api.md) · [CLI 与 MCP](docs/guide/tools.md) · [插件示例](plugins/example/) · [插件 SDK](packages/plugin-sdk/) |

请勿在仓库、议题或截图中提交真实凭据、站点配置、数据库或用户数据。第三方代码保留其原有许可，例如 [Dex API 协议文件](services/identity/vendor/dex-v2.44.0/README.md)。本仓库尚未指定项目整体的开源许可证。
