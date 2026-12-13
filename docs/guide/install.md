# 安装社区

准备一台 Linux 主机，确保当前用户能访问本机 Docker Engine。安装工具会在容器中准备其余运行依赖。首次构建需要联网下载镜像和依赖，请预留磁盘空间。

## 在本机试用

在 Linux 主机上克隆仓库，进入目录后执行安装命令。若已下载并核对自行构建的通用包，解压后从 `./install` 开始即可。

```sh
git clone https://github.com/DepartureZSH/MoleGo.git
cd MoleGo
./install community --local
./molegoctl enable web admin commission
./molegoctl status
```

在**同一台机器**打开 `https://community.localhost:8443/molego/community`。本机试用使用自签证书，浏览器可能提示不受信任。另一台电脑上的 localhost 指向它自己。

按安装输出找到初始管理员邮箱和密码文件。登录后修改初始密码，妥善保管或清理初始凭据。站点数据默认位于 `~/.molego/sites`，换安装目录时请保留原数据目录和运行用户。

## 使用自己的域名

下面是另一种安装方式。在已解压的目录内执行。把 `paper.example.org` 替换为自己的域名，先配置 DNS，确保 TCP 80 和 443 可用。

```sh
./install community --domain paper.example.org
./molegoctl enable web admin commission --site paper.example.org
./molegoctl status --site paper.example.org
```

选择自动 HTTPS 时，请在实际网络验证证书签发和访问。使用现有证书时，安装命令加上 `--cert /绝对路径/fullchain.pem --key /绝对路径/privkey.pem`。此方式默认只监听本机，需要对外提供服务时再加 `--public`，并自行管理续期。

## 确认站点可用

- 用 `status` 核对实例名称和启用项。
- 用浏览器访问站点的 `/molego/v1/capabilities`，确认类型为 `community`。
- 打开社区首页，检查能否登录、进入委托广场。

只想提供 API 时，可以只开启 `commission`。需要加入联盟时继续阅读[部署联盟与申请入盟](./alliance.md)。
