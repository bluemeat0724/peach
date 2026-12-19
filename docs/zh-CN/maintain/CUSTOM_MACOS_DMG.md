# 自定义 macOS 应用封装与 DMG 构建指南

本文档记录如何在定制分支（例如 `feat/g-patch`）上新增功能或同步上游新版后，快速封装独立的 macOS `Peach.app` 与拖放安装镜像（`.dmg`）。

核心思路是**复用官方 DMG 中的预编译运行时组件**（`amane-runtime`、`ffmpeg`、`untrunc`、`face-models`、`cloudflared`、`Sparkle.framework`），仅对当前仓库的 Python 代码与前端产物 `web/dist` 重新执行 PyInstaller 打包、签名和制镜，省去从头编译 FFmpeg / untrunc 与拉取模型的时间。

> 如需从零构建全部第三方二进制组件，见官方流程 [BUILDING.md](BUILDING.md)。

---

## 前置条件

1. **硬件与系统**：Apple Silicon（`arm64`）macOS。
2. **Python 环境**：项目根目录的 `.venv` 已安装打包依赖（`PyInstaller`、`dmgbuild`、`resvg-py`）。可先核对：
   ```bash
   .venv/bin/python -c "import PyInstaller, dmgbuild, resvg_py; print('OK:', PyInstaller.__version__)"
   ```
3. **前端环境**：Node.js（`>=24`）及 `frontend/node_modules`（修改前端代码后用于重建 `web/dist`）。
4. **官方基准镜像**：准备对应版本的官方 `Peach-<版本>-macos-arm64.dmg`，放至 `build/official-<版本>/Peach-<版本>-macos-arm64.dmg`（例如 `build/official-0.65.0/Peach-0.65.0-macos-arm64.dmg`）。
5. **运行环境干净**：封装前确认没有残留的 `Peach` 进程，且没有已挂载的同名 DMG：
   ```bash
   pgrep -fl "Peach" || true
   ls /Volumes
   ```

---

## 第一步：整理定制分支代码

本工作流约定：**`web/dist` 构建产物始终独立作为 `feat/g-patch` 的最顶层提交（`build(web)`）**，源码提交全部位于其下方，避免日后变基产生构建产物冲突。

### 场景 A：新增或修改定制功能

```bash
git checkout feat/g-patch

# 1. 若当前 HEAD 是旧的 build(web) 提交，先退回一层（仅移除构建产物提交）
git log -n 1 --oneline
git reset --hard HEAD~1

# 2. 开发、测试并逐文件提交新功能源码
git add <改动文件...>
git commit -m "feat(<scope>): <中文说明>"

# 3. 若改动涉及 frontend/，重建前端产物并单独提交到最顶层
(cd frontend && npm run build)
git add web/dist/peach-app.css web/dist/peach-app.js web/dist/peach-pages.js
git commit -m "build(web): 重建定制版前端产物"

# 4. 备份到个人 Fork
git push --force-with-lease origin feat/g-patch
```

### 场景 B：上游发布新版本后合入更新

```bash
# 1. 拉取上游最新代码并快进本地 master
git fetch upstream master --tags
git branch -f master upstream/master

# 2. 丢弃旧的 build(web) 提交，仅将源码提交变基到新版 master
git checkout feat/g-patch
git reset --hard HEAD~1
git rebase upstream/master

# 3. 基于新版源码重建前端产物并单独提交
(cd frontend && npm run build)
git add web/dist/peach-app.css web/dist/peach-app.js web/dist/peach-pages.js
git commit -m "build(web): 重建定制版前端产物"

# 4. 推送备份到个人 Fork
git push --force-with-lease origin feat/g-patch
```

> 升级上游大/小版本后，建议同步下载该版本对应的官方 `Peach-<新版本>-macos-arm64.dmg` 到 `build/official-<新版本>/`，确保随包运行时组件与新版代码匹配。

---

## 第二步：执行应用封装与 DMG 打包

在仓库根目录执行以下命令即可完成 PyInstaller 打包、运行时组件装配、`Info.plist` 更新、ad-hoc 深度签名与 DMG 制镜。将 `OFFICIAL_DMG` 和 `SUFFIX` 按实际版本调整：

```bash
OFFICIAL_DMG="build/official-0.65.0/Peach-0.65.0-macos-arm64.dmg" \
SUFFIX="g-patch" \
.venv/bin/python - <<'PY'
from __future__ import annotations

from datetime import datetime, timezone
import json
import os
from pathlib import Path
import platform
import plistlib
import shutil
import subprocess
import sys

ROOT = Path.cwd().resolve()
sys.path.insert(0, str(ROOT / "src"))
sys.path.insert(0, str(ROOT / "scripts"))

from peach import __version__, seed_pack, sparkle_update
from build_amane_runtime import verify as verify_amane_runtime
from build_macos_standalone import install_sparkle, minimum_system_version, package_dmg
from write_reporting_config import write as write_reporting_config

architecture = platform.machine()
official_dmg = (ROOT / os.environ["OFFICIAL_DMG"]).resolve()
suffix = os.environ.get("SUFFIX", "g-patch").strip()
work = ROOT / "build" / "macos-standalone" / architecture
mount_point = official_dmg.parent / "mnt"
destination = (ROOT / "dist" / "macos.noindex" / architecture).resolve()

if not official_dmg.is_file():
    raise SystemExit(f"找不到官方镜像：{official_dmg}")

seed_pack.load(ROOT / "resources/seed/entities.json")
work.mkdir(parents=True, exist_ok=True)
mount_point.mkdir(parents=True, exist_ok=True)
destination.mkdir(parents=True, exist_ok=True)

commit = subprocess.run(
    ["git", "-C", str(ROOT), "rev-parse", "HEAD"],
    capture_output=True, text=True, encoding="utf-8", check=True,
).stdout.strip()
branch = subprocess.run(
    ["git", "-C", str(ROOT), "branch", "--show-current"],
    capture_output=True, text=True, encoding="utf-8", check=True,
).stdout.strip()
dirty = bool(subprocess.run(
    ["git", "-C", str(ROOT), "status", "--porcelain", "--untracked-files=no"],
    capture_output=True, text=True, encoding="utf-8", check=True,
).stdout.strip())

identity = {
    "commit": commit,
    "version": __version__,
    "built_at": datetime.now(timezone.utc).isoformat(),
    "architecture": architecture,
    "dirty": dirty,
    "branch": branch,
}
(work / "build-info.json").write_text(json.dumps(identity), encoding="utf-8")
reporting = write_reporting_config(work / "sentry.json", require=False)

subprocess.run(
    ["hdiutil", "attach", "-nobrowse", "-readonly", "-mountpoint", str(mount_point), str(official_dmg)],
    check=True,
)
try:
    official_app = mount_point / "Peach.app"
    # 1. 运行 PyInstaller 生成 Peach.app 外壳与最新 Python / web/dist 代码
    subprocess.run(
        [
            sys.executable, "-m", "PyInstaller", "--noconfirm", "--clean",
            "--distpath", str(destination), "--workpath", str(work / "app"),
            str(ROOT / "scripts" / "peach_macos.spec"),
        ],
        check=True,
        cwd=ROOT,
        env={
            **os.environ,
            "PEACH_MACOS_BUILD_INFO": str(work / "build-info.json"),
            "PEACH_MACOS_REPORTING_CONFIG": str(reporting),
            "PEACH_MACOS_AMANE_RUNTIME": str(official_app / "Contents/Frameworks/tools/amane-runtime"),
            "PEACH_MACOS_TARGET_ARCH": architecture,
        },
    )

    app = destination / "Peach.app"

    # 2. 按原包双目录符号链接结构完整还原 amane-runtime，并做自检
    for rel in ("Contents/Frameworks/tools/amane-runtime", "Contents/Resources/tools/amane-runtime"):
        src = official_app / rel
        dst = app / rel
        if dst.is_symlink() or dst.is_file():
            dst.unlink()
        elif dst.exists():
            shutil.rmtree(dst)
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copytree(src, dst, symlinks=True)
    verify_amane_runtime(app / "Contents/Frameworks/tools/amane-runtime")

    # 3. 拷贝媒体工具、人脸模型、cloudflared 与 Sparkle.framework
    tools = app / "Contents/Resources/tools"
    tools.mkdir(exist_ok=True)
    for name in ("ffmpeg", "untrunc", "face-models"):
        target = tools / name
        if target.exists():
            shutil.rmtree(target)
        shutil.copytree(official_app / "Contents/Resources/tools" / name, target, symlinks=True)

    shutil.copyfile(official_app / "Contents/MacOS/cloudflared", app / "Contents/MacOS/cloudflared")
    (app / "Contents/MacOS/cloudflared").chmod(0o755)
    for name in ("LICENSE-cloudflared.txt", "NOTICE-cloudflared.md", "cloudflared-manifest.json"):
        shutil.copyfile(official_app / "Contents/Resources" / name, app / "Contents/Resources" / name)

    sparkle_dst = app / "Contents/Frameworks/Sparkle.framework"
    if sparkle_dst.exists():
        shutil.rmtree(sparkle_dst)
    shutil.copytree(official_app / "Contents/Frameworks/Sparkle.framework", sparkle_dst, symlinks=True)
    shutil.copyfile(
        official_app / "Contents/Resources/LICENSE-Sparkle.txt",
        app / "Contents/Resources/LICENSE-Sparkle.txt",
    )
finally:
    subprocess.run(["hdiutil", "detach", str(mount_point)], check=False)

# 4. 写入最低系统版本与 Sparkle 键，执行 ad-hoc 深度签名与校验
minimum = minimum_system_version(app)
info_path = app / "Contents" / "Info.plist"
info = plistlib.loads(info_path.read_bytes())
info["LSMinimumSystemVersion"] = minimum
info.update(sparkle_update.info_plist_keys(architecture))
info_path.write_bytes(plistlib.dumps(info))

subprocess.run(["codesign", "--force", "--sign", "-", str(app)], check=True)
subprocess.run(["codesign", "--verify", "--deep", "--strict", str(app)], check=True)

# 5. 生成拖放安装 DMG 并清理 PyInstaller 中间目录
tag = f"-{suffix}" if suffix else ""
image = destination / f"Peach-{__version__}{tag}-macos-{architecture}.dmg"
if image.exists():
    image.unlink()
package_dmg(app, image)

collect_dir = destination / "Peach"
if collect_dir.exists():
    shutil.rmtree(collect_dir)

print(json.dumps({
    "app": str(app),
    "dmg": str(image),
    "version": __version__,
    "commit": commit,
    "architecture": architecture,
    "minimum_macos": minimum,
}, ensure_ascii=False, indent=2))
PY
```

产出路径：
- 应用包：`dist/macos.noindex/arm64/Peach.app`
- 安装镜像：`dist/macos.noindex/arm64/Peach-<版本>-g-patch-macos-arm64.dmg`

---

## 第三步：封装后核验与版本标记

```bash
# 1. 核对产物大小与深度签名
ls -lh dist/macos.noindex/arm64/Peach-*.dmg
du -sh dist/macos.noindex/arm64/Peach.app
codesign --verify --deep --strict dist/macos.noindex/arm64/Peach.app

# 2. 核对构建元数据（确认 commit、branch、dirty=false）
cat build/macos-standalone/arm64/build-info.json

# 3. 为本次封装打上版本标签并推送到个人 Fork，方便日后追溯
git tag -a v0.65.0-g.1 -m "基于官方 v0.65.0 的定制版封装"
git push origin v0.65.0-g.1
```

安装到本机时，先退出正在运行的旧版 Peach，再打开生成的 `.dmg` 将 `Peach.app` 拖入 `/Applications` 覆盖即可。

---

## 常见问题与注意事项

1. **`amane-bridge --self-check` 报 `Failed to import encodings module` 或找不到 `manifest.json`**
   - **原因**：`amane-runtime` 在官方 `.app` 中被拆成 `Contents/Frameworks/tools/amane-runtime`（二进制与符号链接）和 `Contents/Resources/tools/amane-runtime`（`base_library.zip`、`manifest.json` 等数据文件）。若只拷贝了前者，符号链接会断链。
   - **解决**：必须按上文步骤同时保留两处目录并使用 `symlinks=True` 拷贝。

2. **`codesign` 报 `bundle format unrecognized ... curl_cffi-*.dist-info`**
   - **原因**：macOS `codesign` 不允许在 `Contents/Frameworks/` 下直接放置带点号的非框架目录（如 `.dist-info`）；若用 `symlinks=False` 实体拷贝 `amane-runtime`，就会触发此错误。
   - **解决**：保持 `symlinks=True`，让 `.dist-info` 留在 `Contents/Resources/tools/amane-runtime/`。

3. **工作区有未跟踪的 `.DS_Store`**
   - 上述脚本统计 `dirty` 时已使用 `--untracked-files=no`，不会因为 `.DS_Store` 误报脏工作区；提交代码时仍需逐文件 `git add`，避免误提交 `.DS_Store`。
