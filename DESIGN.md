# FacetVault 设计规范 v3.0 — Apple 原生视觉

> 主题：Apple Passwords（macOS Sequoia / iOS 18）。界面退后，内容是主角。
> 告别「白底画灰框」：靠背景层级反差组织界面，而不是靠描边和阴影堆盒子。
> 本文件是唯一视觉真相源；改 UI 前先读它，改完对照它验收。
> 功能、路由、零知识加密与 API 不受本规范影响——纯视觉层。

## 1. 层级模型（Inset Grouped）

三层背景，从后到前：

| 层 | 浅色 | 深色 | 用途 |
|---|---|---|---|
| Canvas 画布 | `#f5f5f7` | `#000000` | 页面底、详情/设置滚动区 |
| Sidebar 侧栏 | `#efeff2` | `#141416`（浮动面可用 `#161618`） | 左导航、中间列表栏 |
| Surface 卡面 | `#ffffff` | `#1c1c1e` | Inset Grouped 分组卡、弹窗 |
| Hover/交互面 | `#e8e8ed` | `#2c2c2e` | 悬停、选中、按下、输入底 |

浅色：`#f5f5f7` 画布托 `#fff` 分组卡。深色：`#000` 画布、侧栏 `#141416`/`#161618`、
托 `#1c1c1e` 卡、`#2c2c2e` 交互面。禁止反过来（白画布 + 灰卡）。

## 2. 色彩 Tokens

### 浅色
```
--canvas        #f5f5f7
--sidebar       #efeff2
--surface       #ffffff
--hover         #e8e8ed
--hairline      rgba(0,0,0,.08)
--text-primary  #1d1d1f
--text-secondary #515154
--text-muted    #86868b
--apple-blue    #0071e3   （填充型主按钮）
--apple-link    #005bb5   （文字链接/文字型强调；蓝底胶囊上 ≥4.5:1）
```

### 深色
```
--canvas        #000000
--sidebar       #141416
--surface       #1c1c1e
--hover         #2c2c2e
--hairline      rgba(255,255,255,.10)
--text-primary  #f5f5f7
--text-secondary #a1a1a6
--text-muted    #6e6e73
--apple-blue    #0071e3
--apple-link    #409cff   （深色蓝底胶囊上 ≥4.5:1）
```

### 色彩铁律
- **唯一强调色是 Apple 蓝**（`#0071e3` 填充 / 链接色按主题）。选中、主按钮、
  焦点环、进度、链接只用它，不引入第二品牌色。
- 语义色仅三色：危险红 `#ff3b30`（深 `#ff453a`）、成功绿 `#34c759`、
  警告琥珀 `#ff9f0a`。只用于状态语义，不做装饰。
- **清除 Slate 默认观感**：禁止 `slate-*`/`zinc-*`/旧蓝 `#2563eb`/`#3b82f6`/
  旧红 `#dc2626`/`#ef4444`/旧琥珀 `#f59e0b`/旧绿 `#10b981` 等 Tailwind 默认色
  出现在界面骨架上；一律走 token。
- 语义色保留的合理范围（不算违规，但须克制、低饱和）：
  - 服务品牌图标色（Simple Icons 官方 hex、favicon 本色）——品牌识别；
  - 身份色 / 状态色（用户数据里存的 hex）——用户语义；
  - 密码强度/安全等级、TOTP 倒计时等状态指示——语义；
  - 图标字母块的低饱和底色——仅图标容器内部。
  以上不得蔓延到按钮、导航、卡面、文字层级。

## 3. 字体

- 标题（≥20px）：`SF Pro Display, -apple-system, BlinkMacSystemFont,
  "PingFang SC", "Helvetica Neue", sans-serif`，600，行高 1.15，
  字距 `-0.022em`。
- 正文：`SF Pro Text, -apple-system, BlinkMacSystemFont, "PingFang SC",
  "Helvetica Neue", sans-serif`，字距 `-0.01em`。
- 字号阶梯（像素 QA 定版）：页面标题 20–22px/600/`-0.022em`；
  卡片与分组标题 15px/600；正文与桌面输入 14px（移动输入 16px 防 iOS 放大）；
  按钮 13–14px/500；辅助文案 12px，数字 `tabular-nums`。功能文案不得小于
  12px，唯一例外是 `⌘K`/`esc` 键盘徽标 11px。次级文字用 `text-sub`
  达 4.5:1，不用 opacity 压暗功能文案。
- 等宽（密码、验证码、数字）：`"SF Mono", ui-monospace, Menlo, monospace`，
  `font-variant-numeric: tabular-nums`。
- 不加载 Inter / JetBrains Mono 等外置字体；系统字体即原生感。

## 4. 材质、阴影、圆角

- **毛玻璃**：`backdrop-filter: saturate(180%) blur(20px)`；
  浅 `rgba(245,245,247,.82)`、深 `rgba(28,28,30,.82)`。
  只用于：顶栏、命令面板、移动底栏、浮动条（批量条/更新胶囊/剪贴板胶囊）。
  卡片不用毛玻璃。
- **卡片几乎零阴影**：靠背景反差 + 至多 `0 1px 2px rgba(0,0,0,.04)`；
  深色无阴影。禁止灰框描边堆叠（hairline 只做分隔线）。
- **弹窗阴影**：浅 `0 12px 36px rgba(0,0,0,.18)`；
  深 `0 16px 48px rgba(0,0,0,.55)`。
- **圆角四档**：Popover/日历/命令面板/菜单 14px；卡片/Modal/Inset 12px；
  输入/菜单项/按钮 8px（Tailwind `rounded-lg`，含 `rounded` 默认档）；
  胶囊/分段控件/开关 `rounded-full`。复选框视觉框 5px 例外。
  图标 Squircle 约 28%。
- **按钮三档**：移动端（<md）所有可点击按钮/图标/胶囊/菜单项/Tab/
  格式切换/显隐热区 ≥44px，图标按钮 44×44；桌面主操作与表单控件 36px；
  桌面次级胶囊/工具栏图标 32px（图标 32×32）。禁止用 `p-1`/`py-0.5`/
  `py-1` 裸拼按钮高度，高度写 `min-h-*`/`h-*`。日期选择器内部为
  macOS 紧凑例外（桌面胶囊/顺延行 h-7、总宽 372px、总高 <390px）。
- **按压反馈**：实心/次级/胶囊/图标按钮 `transition duration-150
  active:scale-[0.98]`；纯文字按钮（`.fv-textbtn`）只降 opacity 到 0.7
  不缩放；菜单项/选项/复选框/开关不缩放；reduced-motion 取消缩放。

## 5. 三栏骨架

- 左侧栏（sidebar 底）：导航柔和胶囊选中态（hover 面 + 主文字，
  图标 `strokeWidth 1.75`，选中图标可蓝），计数右对齐等宽小字。
- 侧栏底部配额：极简单行「账号 x/y · 身份 x/y」+ 2px 细进度条，
  不再三张配额卡。超限/到期才变红/琥珀。
- 中间列表栏：sidebar/canvas 底，行选中用 hover 面胶囊，无描边盒子。
- 右详情栏：canvas 底，分组卡浮于其上。
- 拖拽栏宽、断点行为沿用既有实现，不因视觉改版回归。

## 6. 账号详情

- 容器：`max-w-[660px] mx-auto px-5 py-6 md:px-8`，canvas 底。
- Hero：48px Squircle 图标 + 标题 22px/600/`-0.022em` + 网址（链接蓝）
  + 状态胶囊；右侧紧凑操作：`#0071e3`「复制并打开」主按钮 +
  编辑 / 置顶 / ⋯ 图标按钮（无灰框，hover 面）。
- 分组：凭据 / 2FA / 关联身份资产 / 备注各自独立 surface 分组卡
  `rounded-[12px]`，行间 `divide-y` hairline 分隔，组标题小字在卡外上方。
- 凭据行：桌面左 88px 标签列、行高 ≥44px、整行悬停出复制提示、
  点击复制；窄容器标签上置、复制图标常显。

## 7. 设置 / 安全 / 回收站

- 容器：canvas 底 `max-w-[660px]` 居中（Admin 可更宽，表格需要）。
- Apple Settings 式：分组白卡（surface，12px 圆角），行高 48px，
  左图标 + 标题，右灰摘要 + `ChevronRight`，点行开弹窗操作。
- 分段控件：hover 面轨道 + surface 选中块；开关：蓝开 / 灰关。

## 8. 弹窗与浮层

- 弹窗：surface、12px 圆角、弹窗阴影；移动端近全宽。
- 命令面板：毛玻璃面 + 14px 圆角 + 弹窗阴影，选中行 hover 面。
- 菜单/下拉：surface + hairline + 14px 圆角 + 弹窗级阴影，行 hover 面。
- Toast/胶囊：毛玻璃浮动条。

## 9. 移动端

- 顶栏与底栏毛玻璃；底栏 5 项、选中蓝、44px 热区、安全区内边距。
- 详情抽屉：canvas 底（非白底），分组卡同桌面。
- 输入字号 16px 防 iOS 自动放大。

## 10. 无障碍（不可回退）

- 触控热区 ≥44px（移动端）；语义化按钮/角色/aria 标签保留。
- 键盘：焦点环可见（蓝）、Esc/方向键/⌘K 等既有行为保留。
- 对比度 ≥4.5:1：主/次文字达标；`muted` 仅用于低优先级辅助信息
  （占位、脚注、计数），不承载正文。
- `prefers-reduced-motion` 尊重；颜色不作为唯一状态指示。

## 11. 禁止清单

- 白画布 + 灰卡、灰框描边盒子套盒子。
- Slate/Zinc/旧 Tailwind 默认色骨架；第二强调色；渐变装饰背景。
- 卡片重阴影、彩色光晕、玻璃拟态装饰（毛玻璃只在 §4 指定位置）。
- 外置字体、emoji 图标、粗描边图标（统一 Lucide 1.75）。
