# 霜舞工具箱 · FrostDance

<img src="public/app-icon.png" alt="霜舞工具箱应用图标" width="128" />

基于 Tauri 2、React 和 [beUI](https://beui.dev/) 的原神工具箱，参考 [Snap Hutao Remastered](https://github.com/SnapHutaoRemasteringProject/Snap.Hutao.Remastered) 的本地功能与交互。项目供学习与交流。

## 已实现的功能

- 主页的实时便笺摘要、各卡池保底计数、本期挑战、当期祈愿和游戏公告；支持手机布局
- 米哈游账号的扫码、手机验证码和 Cookie 登录；凭证恢复与懒刷新
- 祈愿记录的刷新、总览、活动期历史、角色与武器统计、UP 计时、UIGF v4.x 导入导出
- 实时便笺、我的角色，以及深境螺旋、幻想真境剧诗、幽境危战的周期记录
- 养成计划与材料计算器。同步角色后可设置角色等级、三项战斗天赋和当前武器的目标，首页按开放日提醒还需刷取的材料
- 首次引导和设置页可查看图片所需空间、下载进度，按组预下载或继续未完成的任务
- 资源提醒：树脂与洞天宝钱支持多个自定义数值节点、分类和节点独立开关；探索派遣支持全部完成提醒，设置按账号与角色保存
- 设置、反馈中心、自动更新

桌面端保留游戏导航图标，可用 **Ctrl+B** 收起或展开侧栏。手机底部可直接切换主页、祈愿、便笺、角色和挑战，在挑战页切换三种玩法。账号与设置在顶栏。进入「设置 → 常规」可切换主题和减少动态效果。

「祈愿记录 → 分析」可查看每月抽数、各卡池占比与五星分布。点选日历中的一天或两个日期可查看当天或区间总抽数，角色与武器页可切换图鉴和数量占比。所有图表使用本地归档，按 UTC+8 汇总。全球祈愿统计、颂愿和胡桃云不在复刻范围内。

### 养成计划

桌面从侧栏进入「养成计划」，手机从「角色 → 养成计划」进入。也可以在「我的角色」选中一位角色，点击「制定养成目标」。调整角色等级、突破、普通攻击、元素战技、元素爆发和当前武器后，点击「加入养成计划」。切换「合计 / 角色 / 天赋 / 武器」查看材料明细，多人计划可合计同一种材料。

计算器使用米哈游官方的逐阶消耗和常规秘境开放日，按基础天赋等级计算，未扣背包库存。未登录也能在「全部角色」或「武器」中手动试算。临时活动开放时间以游戏内为准。材料图标随应用安装，更多图片可以在「设置 → 存储与图像资源」查看预估空间并下载。

首页的「今日可刷」按游戏服务器凌晨 4 点切换。只提醒进行中且还需升级的天赋和武器。同步时会自动更新进度，全部达成后移入「已完成」。更换武器会暂停原武器的材料提醒，换回后可以继续。详见[养成与图片数据维护](docs/cultivation.md)。

**升级请保留原有安装和应用数据。** 新界面沿用原目录与存档。使用自定义目录时，如果原磁盘暂时断开，接回后选择「重新检查」。具体保护与测试方法见[界面与升级验证](docs/ui-and-upgrade.md)。

资源提醒位于「设置 → 提醒」，实时便笺页面也有快捷入口。Windows 在应用运行期间发送系统通知，最小化或切换页面不影响提醒，关闭应用后停止；不注册 Windows 系统定时任务。安卓会提前安排本地系统通知，需允许通知权限，省电限制可能造成延迟。提醒依据最近一次同步的数据，运行期间每 8 分钟同步；在游戏中消耗资源或领取奖励后，返回应用同步可更新预计提醒时间。

## 开发与验证

建议使用 Node.js 22.15 或更高版本、Rust 工具链和 Windows WebView2。

```bash
npm install
npm run tauri dev
```

```bash
npm run build
npm test
npm run test:ui
cargo test --manifest-path src-tauri/Cargo.toml --lib
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo fmt --manifest-path src-tauri/Cargo.toml --check
```

### 核对安装包签名

在仓库根目录执行以下命令，传入下载好的清单和安装包。检查不会安装文件或触发发布。

```bash
cargo run --locked --manifest-path scripts/verify-updater/Cargo.toml -- latest.json FrostDance_0.2.5_x64-setup.exe
bash scripts/verify-apk.sh FrostDance_0.2.5_android-arm64.apk
```

Windows 检查使用应用内置公钥，验签库版本与更新器一致。工具会逐项验证文件与受信注释，再确认改动一个字节的内存副本会被拒绝。

安卓检查需要 JDK 和指向 Android SDK 的 `ANDROID_HOME`，会核对 APK 签名及正式版证书的 SHA-256 指纹。计划轮换证书时需先确认旧版本可覆盖升级，再调整 `scripts/verify-apk.sh` 中的指纹。

### UIGF 导入

UIGF 导入会在后台按批写入 SQLite，并向前端发送 `uigf://progress` 事件。相同文件重复导入时，已有记录自动跳过。真实文件的往返验证可运行：

```bash
cargo test --manifest-path src-tauri/Cargo.toml --lib uigf_roundtrip_real_file -- --ignored --nocapture
```

该测试默认读取桌面的 `Snap Hutao UIGF.json`，也可设置 `UIGF_SAMPLE` 指向其他文件；测试数据库建在系统临时目录，不会修改应用数据。

## 代码结构

| 模块 | 职责 |
| --- | --- |
| `src/main.tsx`、`src/app.tsx`、`src/session.ts` | 启动、分平台导航、账号与角色状态 |
| `src/beui/`、`src/components.tsx`、`src/ui.tsx` | beUI 源码、应用控件、通用对话框与提示 |
| `src/gacha.tsx`、`src/gacha-*` | 存档操作、祈愿统计、分析与导入进度 |
| `src/cultivation*.ts(x)`、`src-tauri/src/cultivation.rs` | 养成计算、目标、同步与进度 |
| `src/image-download.tsx`、`src-tauri/src/static_res/plan.rs` | 离线图片清单、空间预估与下载管理 |
| `src-tauri/src/startup.rs` | 旧库检查、在原目录初始化、故障恢复 |
| `src/*.css` | 按通用界面和功能页拆分的样式 |
| `src-tauri/src/commands.rs` | 账号与记录的 IPC 命令 |
| `src-tauri/src/gacha.rs`、`gacha_stats.rs`、`gacha_history.rs`、`gacha_events.rs` | 祈愿记录持久化与统计 |
| `src-tauri/src/uigf.rs`、`uigf_commands.rs` | UIGF 数据转换与文件对话框 |
| `src-tauri/src/http.rs` | 统一网络请求和安全日志 |

SQLite 数据位于应用数据目录。日志由 `tauri-plugin-log` 写入本地并供反馈中心采集；日志格式和敏感字段处理须遵守 [AGENTS.md](AGENTS.md)。

活动期和物品元数据由 `scripts/` 维护。更新说明只在 [CHANGELOG.md](CHANGELOG.md) 编写。发版、分发和日志约定以 [AGENTS.md](AGENTS.md) 为准；仅在明确要求发版时触发发布流程。

## 应用图标与名称

应用图标采用奥黛塔「芭蕾 V2」定稿，原图保存在 `src-tauri/icons/source.png`。
运行 `npm run icons` 可重新生成 Windows ICO、PNG、网页图标，以及 Android 普通、圆形和自适应启动图标。

「霜舞工具箱」是本项目的应用名称，英文名为 FrostDance。仓库地址仍为 `icimence/OpenHoyo`。
为兼容已有安装，应用标识、数据目录、Windows 主程序名和 Android 包名沿用原值；
Windows 安装器会识别旧安装目录并迁移应用快捷方式，原有账号、记录与日志路径保持兼容。
