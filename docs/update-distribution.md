# 更新分发

客户端优先读取 CNB Release 的公开附件，GitHub 为备用。
安装包继续由 GitHub Actions 构建；CNB 访问令牌仅用于工作流，不进入客户端。

| 数据 | CNB | GitHub |
| --- | --- | --- |
| 当前版本与灰度 | 最新 Release 的 `notice.json`，安卓包指向 CNB | 最新 Release 的 `notice.json`，安卓包指向 GitHub |
| 桌面更新清单 | 最新 Release 的 `latest.json`，安装包指向 CNB | 最新 Release 的 `latest.json`，安装包指向 GitHub |
| 指定版本说明 | `vX.Y.Z` 的 `notes.md` 与发布正文 | `vX.Y.Z` 的 `notes.md` 与发布正文 |

CNB 最新附件地址形如 `https://cnb.cool/openhoyo/openhoyo-release/-/releases/latest/download/notice.json`。
指定版本附件地址形如 `https://cnb.cool/openhoyo/openhoyo-release/-/releases/download/v0.1.15/notes.md`。
两个来源都无法提供指定版本的说明附件时，客户端尝试读取 GitHub Release 正文。

## 发版与日常维护

- `release.yml`：发版前生成非空说明并保存为构建产物；Windows、Android 和分发固定使用同一提交。
  `publish-update.py release` 上传安装包与三类元数据，保留签名。手动发版可选初始灰度
  `initial_gray`（0 到 10，默认 0，10 为全量），
  `version-release.yml` 自动发版初始灰度为 10。GitHub 备用源写入成功、CNB 元数据公开读取内容一致后，
  才将 CNB 版本设为 latest。
- `update-gray.yml`：`publish-update.py gray` 只读取 CNB 当前最新版本的通告，修改两源灰度，
  保留各自的安卓下载地址。CNB 通告缺失或版本不匹配时，停止操作，不写入任一源。
- `publish-release-notes.yml`：从 `CHANGELOG.md` 提取非空说明，只更新指定版本在 CNB 和 GitHub
  的 `notes.md`、`latest.json` 与发布正文。修订历史说明不会切换最新版本。
- 以上工作流使用同一并发组排队，避免放量、改说明与发版交错覆盖。

自动卡池发布会先运行 `compose-release-notes.mjs --record`，把对应上/下半卡池角色信息写入
`CHANGELOG.md` 并随卡池数据提交。正式发版再次提取，全部渠道使用相同文案。
手动发版缺少段落时使用固定用户文案，任何情况下都不能发布空白说明。

## v0.1.11 空白说明的原因

当时没有 `## v0.1.11` 段落，提取脚本用 `console.log("")` 输出了一个换行。
工作流的 `-s` 只检查文件字节数，误判为存在说明，跳过兜底并成功发布空正文。
提取脚本现在缺失时输出零字节，统一生成器按 `trim()` 判断，分发脚本再做非空校验。
启动弹窗也只在用户确认阅读后记为已读；网络失败或空说明会在下次启动重试。

## v0.2.6 后停用 OSS

发布工作流和新客户端不再访问 OSS。已安装的 v0.2.6 仍内置第三个回退地址，
仅在 CNB 和 GitHub 对应数据都不可用时尝试读取，可能读到停更时的旧版本。
只能通过 OSS 获取更新的旧客户端无法从该源发现后续版本，可手动安装新版。
停推不删除历史对象，也不撤销云端授权。重跑旧工作流仍会执行旧脚本，如需禁止旧任务写入，
可单独撤销发布角色对该存储桶的写权限。

## 本地验证

```text
node --test scripts/release-notes.test.mjs scripts/validate-gacha-icons.test.mjs src/html.test.mjs src/gacha-combined.test.mjs
python -m unittest discover -s scripts -p test_publish_update.py
npm run build
cargo test --manifest-path src-tauri/Cargo.toml --lib
```

分发测试使用模拟 CNB 和 GitHub 调用，不需要发布凭证，不写入线上数据。
