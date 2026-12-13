#!/bin/sh
# The host only runs Docker. The short-lived management container shares the
# same absolute paths with the local Docker daemon for Compose bind mounts.
set -eu
umask 077
fail() { printf 'MoleGo · %s\n' "$*" >&2; exit 1; }
case "${1:-help}" in
  help|--help|-h)
    printf '%s\n' '安装联盟    ./install alliance --domain union.example' \
      '安装社区    ./install community --domain paper.example' \
      '本机体验    ./install community --local' \
      '查看状态    ./molegoctl status' \
      '启用插件    ./molegoctl enable web admin commission' \
      '其他命令    ./molegoctl commands'
    exit 0 ;;
  commands) shift; set -- help "$@" ;;
  install)
    case "${2:-}" in community|alliance) ;; *) fail '请指定 alliance 或 community，运行 ./install --help 查看用法。';; esac
    case " $* " in *' --domain '*|*' --local '*) ;; *) fail '缺少站点域名。使用 --domain 你的域名，或用 --local 在本机体验。';; esac ;;
esac
command -v docker >/dev/null 2>&1 || fail '请先安装 Docker Engine。'
docker info >/dev/null 2>&1 || fail '无法使用 Docker。请检查 Docker 服务及当前用户的访问权限。'
daemon=${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}' 2>/dev/null || true)}
case "$daemon" in unix://*) sock=${daemon#unix://} ;; '') sock=/var/run/docker.sock ;; *) fail '请在目标服务器上使用本机 Docker。';; esac
[ -S "$sock" ] || fail '找不到本机 Docker 套接字。'
root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd -P)
home=${MOLEGO_HOME:-"$HOME/.molego/sites"}
if [ -z "${MOLEGO_HOME:-}" ] && [ -d "$root/.molego/sites" ]; then
  for f in "$root"/.molego/sites/*/site.json; do
    [ ! -f "$f" ] || home="$root/.molego/sites"
  done
fi
mkdir -p "$home" || fail '站点目录不可写。'
home=$(CDPATH= cd -- "$home" && pwd -P)
case "$home" in /|/etc|/var|/root|/tmp|/home|/usr|/workspace|*,*) fail '请为 MOLEGO_HOME 指定独立的私有目录。';; esac
# Resolve input files before leaving the caller's directory.
last=''
for item do
  shift
  case "$last" in
    --cert|--key|--ca|--smtp|--import|--backup|--trust|--output|plugin-package)
      case "$item" in /*) ;; *) item="$PWD/$item" ;; esac
      case "$item" in *,*) fail '文件路径不可包含逗号。';; esac ;;
  esac
  set -- "$@" "$item"
  if [ "$last" = plugin ] && [ "$item" = install ]; then last=plugin-package; else last=$item; fi
done
cd "$root"
rev=dev
if [ -f VERSION ]; then rev=$(cut -c1-16 VERSION); fi
case "$rev" in ''|*[!a-z0-9]*) fail '发行版本号不合法。';; esac
app="molego:site-$rev"
tool="molego:ctl-$rev"
if [ "$rev" = dev ] || ! docker image inspect "$app" "$tool" >/dev/null 2>&1; then
  printf '%s\n' '正在准备运行环境，首次使用需要下载依赖…'
  docker build -q -f deploy/kernel.Dockerfile -t "$app" . >/dev/null || fail '应用镜像构建失败，请检查 Docker 镜像源和 npm 网络。'
  docker build -q --build-arg APP_IMAGE="$app" -f deploy/toolbox.Dockerfile -t "$tool" . >/dev/null || fail '安装工具构建失败，请检查 Docker 镜像源和软件源。'
fi
set -- "$tool" "$@"
last=''
for item do
  mount=''
  mode=',readonly'
  case "$last" in
    --cert|--key|--ca|--smtp|--backup|--trust|plugin-package) mount=$item ;;
    --import) mount=$(dirname "$item") ;;
    --output) mount=$(dirname "$item"); mode=''; mkdir -p "$mount" ;;
  esac
  case "$mount" in
    ''|"$home"|"$home"/*) ;;
    /|/etc|/usr|/var|/home|/workspace) fail '请将文件放在独立目录内。' ;;
    *) [ -e "$mount" ] || fail "找不到文件 $mount"
       set -- --mount "type=bind,src=$mount,dst=$mount$mode" "$@" ;;
  esac
  if [ "$last" = plugin ] && [ "$item" = install ]; then last=plugin-package; else last=$item; fi
done
uid=$(id -u); gid=$(id -g)
case "$(docker info --format '{{json .SecurityOptions}}')" in *rootless*) uid=0; gid=0 ;; esac
exec docker run -i --rm --network none --cap-drop ALL --user "$uid:$gid" \
  --group-add "$(stat -c '%g' "$sock")" -e HOME=/tmp -e MOLEGO_HOME="$home" \
  -e MOLEGO_IMAGE="$app" --mount "type=bind,src=$sock,dst=/var/run/docker.sock" \
  --mount "type=bind,src=$home,dst=$home" "$@"
