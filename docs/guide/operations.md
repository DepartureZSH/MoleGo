# 运行与维护

在安装目录运行 `./molegoctl`。单站点时自动选中，多站点时加 `--site`。操作前先确认站点，特别是同机运行多个社区时。

## 日常检查

```sh
./molegoctl status --site paper.example.org
```

先核对实例与启用的插件，再访问站点的 `/molego/v1/capabilities`。功能出现在清单里后，还要检查相应页面或 API 能否返回预期结果。

| 现象 | 先查什么 |
| --- | --- |
| 安装工具连不上 Docker | 当前 Linux 用户能否执行 `docker info` |
| 打不开前台 | 域名、证书、监听地址和 `web` 是否开启 |
| 看不到委托功能 | `commission` 开关、成员状态和发单或接单权限 |
| 入盟后仍不可用 | HTTPS 双向可达性，以及刷新后的联盟资格 |

## 做一次冷备份

选择维护时间，预先准备只有管理员可访问的目录。把示例域名替换成站点标识，给每次备份使用新路径。

```sh
./molegoctl backup --site paper.example.org --output /private/backup-01 --confirm
./molegoctl status --site paper.example.org
```

备份会暂时停止所选实例，随后恢复原运行服务。检查站点是否恢复，再把备份安全存放到独立位置。同时保留部署镜像和 `MOLEGO_HOME` 下的站点配置。

## 升级和恢复前

沿用原 Linux 用户。自定义过 `MOLEGO_HOME` 时始终指定原绝对路径。重复运行安装会复用实例，不会自动更新现有业务镜像。

> [!WARNING]
> **请先做恢复演练**
> RC2 的工具容器恢复路径仍在验证中。请在隔离环境验证挂载、启动、登录和业务记录。确认恢复可用之前，保留原站与原始备份。
