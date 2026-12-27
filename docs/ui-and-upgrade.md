# 霜舞界面与升级验证

## 界面结构

应用使用 React、TypeScript、Tailwind CSS 和 Motion。控件及图表以源码形式安装，运行时无需连接 beUI。可在「设置 → 常规 → 开源许可」查看许可。组件来源见 [beUI 注册表](https://beui.dev/r)、[图表目录](https://beui.dev/charts) 和本地 [MIT 许可](../src/beui/LICENSE)。

| 使用场景 | beUI 组件 | 应用中的处理 |
| --- | --- | --- |
| Windows 导航 | AnimatedSidebar、SharedLayoutBg、Button | `Ctrl+B` 收起与展开，保留游戏原图、顺序和文字 |
| 移动端导航 | Button、Tabs | 固定五个入口，周期挑战细分成三个页签，设置和账号在顶栏 |
| 表单和筛选 | Input、Select、MultiSelect、Checkbox、Switch、InlineSlider、AdaptiveStepper | 支持键盘、触摸、数值校验和角色独立设置 |
| 操作与反馈 | RefreshButton、ResendButton、AnimatedToastStack、Alert、Loader、DigitSwap | 请求完成后更新结果，失败可重试，导入期间防止误操作 |
| 资料与更多操作 | Card、Collapsible、DropdownMenu、Popover、Tooltip、CenterMorphModal | 装备与技能、账号管理、公告、更新和二次确认 |
| 数据浏览 | Table、Timeline、PullToRefresh | 逐抽记录按可视范围渲染，活动期可拖动切换，手机便笺与主页可下拉刷新 |

### 祈愿首屏

手机端在顶栏切换存档和刷新，更多菜单提供导入、导出、账号和设置。各池保底与均抽并排显示，点按卡池行可展开星级占比、起止日期和抽数范围。没有记录的卡池不占空白卡片。

五星获取记录在两端共用 `src/five-star-grid.tsx`，按池分组，最新在前。默认仅显示方形头像、UP 或歪角标和抽数。名称和日期通过鼠标悬停、键盘聚焦或触屏点按查看。桌面每池 5 列，手机根据宽度排 5 列或更多。

### 图表的数据含义

| 图表 | 数据与用途 |
| --- | --- |
| DonutChart | 树脂当前量与待恢复量、各卡池星级占比 |
| BarChart | 月度祈愿数量按池堆叠，角色圣遗物按部位横向比较评分 |
| CompositionChart | 各月抽数按卡池归一化，零记录月份留空 |
| HeatCalendar | 按 UTC+8 的日期聚合，选一天或一段时间来筛选明细 |
| StatusBar | 按获取时间查看最近至多 60 次五星的 UP 结果 |
| DotHistogram | 每点代表一次五星获取，横坐标为该次抽数，可按年展开 |
| Treemap | 同星级内按获取次数分配角色或武器面积 |
| Sparkline、LineChart | 近 12 期挑战的简略趋势与可展开明细，缺少记录时保留间断 |

抽数明细保留后端的同秒顺序，避免用超出 JavaScript 安全整数范围的记录 ID 排序。UP 结果沿用后端判定。星级不完整的存档显示核对提示，暂停合并限定五星抽数。图表展示本地已有数据，无法补齐缺失的原始祈愿记录。

### Android 窗口与操作

- 紧凑窗口使用有文字和图标的底部导航，宽度达到 600 dp 后改为常驻导航轨。形态随应用窗口变化，参考 [Android 导航栏](https://developer.android.com/develop/ui/compose/components/navigation-bar)、[自适应导航](https://developer.android.com/develop/adaptive-apps/guides/build-adaptive-navigation)和[窗口尺寸分级](https://developer.android.com/develop/adaptive-apps/guides/use-window-size-classes)。
- 再次点按当前目的地回到顶部。切换一级页面后保留筛选与浏览位置，切换账号或角色时隔离数据。菜单和对话框优先处理系统返回，设置返回来源页，其他一级页面返回主页。参考 [Android 多返回栈](https://developer.android.com/guide/navigation/backstack/multi-back-stacks)。
- 系统栏、刘海和输入法边距由 `MainActivity` 传给 WebView。主导航和常用操作提供至少 48 dp 高的触控区，深浅主题同步系统栏图标颜色。参考 [Android 全面屏布局](https://developer.android.com/develop/ui/views/layout/edge-to-edge)和[触控目标建议](https://developer.android.com/guide/topics/ui/accessibility/apps)。
- 保留 `public/icons/nav` 中的 8 张原图。桌面「养成计划」仍为未开放的占位项。移动端一级导航只提供已经可用的页面。
- 「设置 → 常规 → 减少动态效果」与系统偏好任一开启即生效。

### 更新组件源码时

`@/` 指向 `src/beui/`。从公开注册表取单个组件时，先检查共享文件，避免覆盖以下本地适配。

- `lib/motion.ts` 让 beUI 遵循应用与系统的动效偏好。中文文案集中在 `src/locale.ts`。
- `src/game-icon.tsx` 统一映射导航、便笺、资源和深境螺旋的原图。手机和桌面共用映射。角色列表与选择器优先用游戏侧脸头像，SelectItem 的 leading 仅用于显示图片，保留原文字检索。
- DonutChart 为每段预留相同间隔，再按真实比例分配剩余弧长。任一弧段放不下两个圆头时，全环使用平头，交互区域同步切换。更新组件后用 2,798 抽中 45 个五星的用例检查遮挡和圆心读数切换。
- Tabs 的内容面板切换时保持相同组件类型，保留反馈草稿。弹窗避让软键盘，验证码重发采用后端给出的倒计时。
- HeatCalendar 支持季度起始边界、非零低频记录着色和单一 Tab 入口。方向键按网格移动，Home、End 跳到首尾，Esc 清除范围。
- 系统窗口、文件选择、安装、通知权限、官方扫码图和极验继续使用已有平台或服务实现。连续进度条和多行反馈输入沿用 beUI 的主题与 Motion 动效。

## 数据保护

升级沿用应用标识 `com.learnrepo.hoyoauth`、Android 包名、Windows 主程序名 `hoyo-auth.exe`、原数据库和 WebView 存储。无需导出后再导入，也无需重选数据目录。升级请使用相同签名的覆盖安装，保留原应用数据。

1. 默认目录下的 `data_location.json` 仍指向已有自定义位置。找不到指定数据库、配置损坏、检测到孤立的 SQLite 辅助文件时会暂停启动，避免回退到另一套存档。接回磁盘或恢复原文件后选择「重新检查」。
2. 旧库禁止以创建模式打开。通过 SQLite 完整性检查后，在一个事务里初始化各模块，任一步失败均回滚。已有 v0.2.9 数据无需转换，旧版缺列只走原有兼容逻辑。不会创建额外的明文凭证备份。
3. 旧版目录迁移留下的清理任务不会在跨版本启动时删除原目录。用户主动更改目录仍须单独确认。遇到损坏时应保留原文件，勿直接删除 `users.db`、`-wal` 或 `-shm`。
4. 安装与启动检查不会改写角色、祈愿和挑战历史。正常运行的账号续期、提醒重新计算和战绩刷新仍会按业务规则更新数据。缺少期号的挑战快照只在读取时补充已有数据库期号。
5. 继续读取 `hoyo-theme`、`hoyo-selected-role:<账号 ID>`、`hoyo-settings-tab`、`hoyo-avatar-property-sort`、`hoyo-avatar-property-layout`、`hoyo-device-id` 和 `hoyo-last-changelog`。不会清空 WebView 的本地存储。

## 复核方法

`npm test` 运行前端与数据脚本回归。`npm run test:ui` 启动本地 Playwright 测试，Windows 默认使用已安装的 Chrome，其他平台使用 Playwright Chromium。测试注入模拟 IPC，不会操作真实账号、通知、文件选择器、反馈提交或安装器。设置环境变量 `PW_PREVIEW=1` 可在 `npm run build` 后测试生产构建。

`cargo test --locked --manifest-path src-tauri/Cargo.toml --lib startup::tests` 在独立临时目录用冻结的 [v0.2.9 建表语句](../src-tauri/src/startup/v0.2.9.sql) 和合成记录建库。测试逐表逐字段比较，并检查重复打开时的数据库字节、缓存文件和目录指针。还覆盖 WAL、旧库缺列时的事务回滚、断盘恢复、外部数据库和损坏文件。

Android 覆盖安装复核应使用独立的空白模拟器和同一调试签名。先运行旧版、完成引导并选择主题，在隔离的测试库中准备合成记录。停止旧进程后记录数据库摘要，覆盖安装版本号更高的测试包，再次比对摘要。启动后核对账号、祈愿存档、挑战记录、提醒、主题和选中设置页。战绩请求会递增 `game_record_revision`，需与业务数据分开核对。调试包不能用来覆盖正式签名的应用。
