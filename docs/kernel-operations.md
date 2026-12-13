# MoleGo RC2 安装与运维

## 在 Linux 上安装

准备一台能运行 Docker 的 Linux 服务器和一个指向它的域名。确认公网可以访问这台服务器的 TCP 80 和 443 端口。首次安装需要联网下载镜像和依赖。请只使用可信的安装包。

从 GitHub 克隆源码并进入项目目录。若已自行构建安装包，也可以解压通用包后进入 MoleGo 目录。用真实域名替换示例，选择下面一种安装方式。

```sh
git clone https://github.com/DepartureZSH/MoleGo.git
cd MoleGo
```

**独立社区**

```sh
./install community --domain paper.example.org
```

**联盟**

```sh
./install alliance --domain union.example.org
```

一个安装命令会准备运行环境、HTTPS、站点密钥、首位管理员和独立数据库。宿主机无需安装 Node.js、npm、OpenSSL、setfacl 或 Compose。安装和运维命令会临时启动有本机 Docker 管理权限的工具容器，命令结束后自动移除。运行中的站点和插件不挂载 Docker 套接字。

安装结果会显示站点地址、管理员邮箱和初始密码文件位置。默认邮箱为 admin@站点域名，也可在初装时加 --operator 指定。初始密码仅保存在私有文件中。启用管理界面后登录并修改密码，再移除该文件。

## 开启需要的功能

默认只启动内核。社区开启前台、后台和委托用第一行，联盟只开启管理后台用第二行。站点已存在时重复安装复用原身份、配置和数据。

```sh
./molegoctl enable web admin commission
./molegoctl enable admin
./molegoctl status
```

如果手上还没有域名，在服务器本机运行以下命令。仅监听回环地址，浏览器会提示本地证书不受信。请避免把本地证书用于公网。

```sh
./install community --local
./molegoctl enable web admin commission
```

本机社区默认地址为 https://community.localhost:8443，联盟用 ./install alliance --local，默认地址为 https://alliance.localhost:8444。远程电脑里的 localhost 指向那台电脑本身。

## 一台服务器上部署多个站点

在已安装联盟的服务器上再部署社区。多站点用 --site 指定要操作的站点。

```sh
./molegoctl community deploy --site union.example.org --domain paper.example.org
./molegoctl enable web admin commission --site paper.example.org
./molegoctl alliance apply --url https://union.example.org --site paper.example.org
```

同一安装用户的数据目录共享一个 HTTPS 网关，按域名转发。[Caddy 自动 HTTPS](https://caddyserver.com/docs/automatic-https) 负责公网证书的申请和续期。首次签发需要等待，若验证失败，请检查域名的 A 和 AAAA 记录、防火墙与端口占用后重试。网关配置保存在数据目录的 .gateway 子目录，证书存在独立 Docker 卷，备份整台服务器时需要一并保存网关卷。

## 已有证书或旧站点

- 使用自己的证书时加 --cert /绝对路径/fullchain.pem --key /绝对路径/privkey.pem。需要时加 --ca 指定自有 CA。默认只绑定 127.0.0.1，额外传 --public 才对外开放。此模式下由运维者负责证书续期。
- 内网域名使用已有证书，或仅在本机采用 --local。共机同域名不同端口可以用 --bridge 指定测试互联网络，--site 格式为域名-端口。
- 默认数据目录是 ~/.molego/sites，安装包可以换目录。沿用同一 Linux 用户。曾自定义 MOLEGO_HOME 的站点继续指定原目录。若原安装目录内已有 .molego/sites，脚本优先复用，换目录前先指定其绝对路径。安装命令不会升级已部署业务镜像。
- 迁移账号用忘记密码重新激活。--smtp 指向私有 SMTP 配置。--inbox 配置隔离的 TLS 测试收件箱，只接收 ownwe.test 和 aigo.example。管理员可运行 ./molegoctl inbox --email 测试邮箱。
- 下文发布方打包、离线迁移命令运行在开发机或迁移环境，按需使用 Node.js 24 或 Python 3。日常安装和站点运维通过 Docker 即可。

## 联盟关系和绑定

联盟管理员用 alliance list 核对来源和公钥，再执行 alliance approve 申请编号 或 alliance revoke 申请编号。社区运行 alliance refresh、alliance status 或 alliance leave。资格有效期 15 分钟，每分钟刷新。撤销传播有延时。联盟离线不影响本地自管委托。

绑定时先登录联盟并 POST /molego/v1/alliance/link-code，提交 community。两分钟内在目标社区登录，向 /molego/v1/alliance/link 提交 code。解绑提交 unlink 为 true。GET link 查询本人绑定。使用 JSON 和本站 Origin。账号按签发站点及主体 ID 关联，绑定不授予角色。

## 插件运维

```sh
./molegoctl enable payment-mock
./molegoctl disable payment-mock
./molegoctl disable web admin
./molegoctl enable web admin
./molegoctl update web --image molego:tested-web
./molegoctl update --image molego:tested-kernel
./molegoctl rollback
```

保留上一份配置。选用唯一镜像版本，涉及数据结构更改时先冷备份。停用不会清除数据。未结托管单会阻止移除支付能力。无网页时使用 /molego/v1/capabilities 和运维 CLI。

第三方插件采用 Ed25519。发布方保管私钥，管理员须独立核对公钥与权限。

```sh
node packages/plugin-sdk/sign.mjs keygen /private/developer
node packages/plugin-sdk/sign.mjs pack plugins/example /private/developer.key /private/hello.mgp
./molegoctl plugin install /private/hello.mgp --trust /private/developer.pub
./molegoctl plugin install /private/hello.mgp --trust /private/developer.pub --grant REVIEWED_SHA256
./molegoctl disable site-info
./molegoctl plugin remove site-info
```

第一次安装预检后会因缺少授权退出。升级和回退也需要对应摘要。页面 /molego/v1/extensions/site-info/page 使用无脚本沙箱。独立后端监听 4080 并提供 /health。后端通过 PLUGIN_API 的 /profile 或 /events?after=游标 访问站点，携带 Bearer PLUGIN_TOKEN。允许 profile:read 和 events:read。插件数据卷挂载到 /home/node。当前支持一个后端模块和一个静态页面。通用插件数据升级脚本仍待实现。

## 备份和一次性迁移

```sh
./molegoctl backup --output /private/backup-01 --confirm
./molegoctl restore --backup /private/backup-01 --output /private/recovery-01 --tag drill-01 --confirm
```

backup 临时停止所选实例并恢复原运行服务。restore 生成隔离卷和未发布端口的独立编排。另行妥善保留镜像与 MOLEGO_HOME。

> 工具容器执行 restore 仍待复验。宿主 Docker 需要访问恢复辅助脚本，若两者看到的辅助脚本路径不同，恢复可能失败。请先在隔离副本核对挂载、启动和数据，保留原站及备份。

以下离线工具仅适用于旧版固定八卷结构的冷备。map.json 的 sites 对象含两个联盟键和 a、b 两个社区键。联盟记录使用 alliance 原 ID、to 新来源，社区记录使用 from 原来源、to 新来源。

```sh
python3 migrations/extract.py /private/backup /private/input
node migrations/split.mjs /private/input /private/map.json
node migrations/split.mjs /private/input /private/map.json /private/result
```

第二步只读预检，第三步原子提交转换结果。重复执行校验快照及文件摘要，不覆盖差异。安装全新目标时提供 --import /private/result/站点键 --inbox 以及原管理员邮箱。再逐一申请并审核入盟。不得二次导入覆盖使用中的站点。历史 sidecar 保留原始来源，migration_origins 记录地址映射。
