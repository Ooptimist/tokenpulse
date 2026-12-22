# TokenPulse

面向多平台 AI 编程工具的本地 Token 消耗统计与额度监控桌面客户端，基于 **Tauri v2 + Rust + React 19 + TypeScript** 构建。

> **隐私优先**：所有会话日志、账本与数据库均在本机并发增量解析，不收集、不上传任何对话内容或个人数据。

## 核心特性

### 1. 多平台 Token 消耗统计
- **统一看板**：顶部 KPI 卡片汇总今日、近 7 天、本月及历史累计 Token 消耗，清晰区分新鲜输入、缓存命中（Cache Read）与输出 Token。
- **年度活跃热力图**：支持按年份切换，并提供 **每天 / 每周 / 累计总量** 三种视图，支持按单个平台筛选查看趋势。
- **平台与模型明细**：展示各平台文件扫描状态、最近活跃日期，以及不同模型的 Token 与轮次占比分析。
- **高性能本地引擎**：Rust 后端结合 `rayon` 多线程并发解析与文件级 mtime/size 增量缓存，支持直接解压读取 `.jsonl.zst` 归档日志与 SQLite 历史库去重。

### 2. 多平台额度监控中心
- **Codex**：自动读取本地会话日志中的 `rate_limits` 快照，展示 5 小时与每周剩余额度、套餐类型及动态重置倒计时。
- **Antigravity**：优先调用本机已登录的官方 `agy --no-server usage --json` 获取精确剩余百分比与重置时间；未配置 CLI 时自动回退至本地近 5 小时 / 近 7 天滚动消耗统计。
- **DeepSeek Harness**：解析 `cost-meter` 本地计费账本，展示账户可用余额、本月 / 今日 API 费用及近 14 天每日消费趋势。
- **WorkBuddy**：读取本地积分数据库统计近 24 小时 / 近 7 天 / 近 30 天积分消耗，支持自定义月度积分上限以计算剩余预算比例。

### 3. 桌面悬浮球与额度浮窗
- **轻量悬浮球**：独立置顶小窗实时展示今日 Token 消耗，支持拖拽定位、左右屏幕边缘自动贴边收纳与透明度调节。
- **悬停额度卡片**：鼠标移至悬浮球可快速展开多平台额度概览卡片，支持自定义展示平台与固定高度，无需频繁切回主窗口。

### 4. 原生桌面体验
- **三态主题切换**：完整支持 **深色 / 浅色 / 跟随系统** 模式，并同步刷新操作系统窗口主题与底色。
- **双外观风格**：支持「极简纯色」与 Windows 11 亚克力「毛玻璃」效果，毛玻璃强度可自由调节。
- **托盘驻留与单实例**：支持最小化到系统托盘、记住关闭行为、重复启动自动唤醒主窗口与窗口尺寸记忆。

## 支持平台与默认数据源

各平台数据目录均可通过应用内「设置 → 平台数据源」自定义或一键恢复默认路径：

| 平台 | 默认数据目录 | Token 统计数据源 | 额度监控数据源 |
| --- | --- | --- | --- |
| **OpenAI Codex** | `USER_HOME/.codex` | `sessions` 与 `archived_sessions` 下的 `.jsonl` / `.jsonl.zst` 及 `state_5.sqlite` | 最新会话日志中的 `rate_limits` 快照 |
| **Google Antigravity** | `USER_HOME/.gemini/antigravity/brain` | 各会话目录下的 `transcript.jsonl` | 优先 `agy usage --json`，否则回退本地窗口统计 |
| **腾讯 WorkBuddy** | `USER_HOME/.workbuddy` | `projects` 目录下的 `.jsonl`（按 `messageId` 自动去重） | `workbuddy.db` 中的 `session_usage` 积分记录 |
| **DeepSeek Harness** | `USER_HOME/.dsh` | `storages/cost-meter/ledger.json` 与增量调用日志 | `ledger.json` 账户余额与每日费用账本 |

> 注：表格中 `USER_HOME` 代表当前操作系统用户主目录（Windows 上通常为 `C:\Users\<用户名>`）。

## 安装与使用

### 直接下载安装包或便携版（推荐）

前往 [GitHub Releases](https://github.com/Ooptimist/tokenpulse/releases) 下载最新版本的 Windows 发行包：

- **安装版（推荐）**：下载 `TokenPulse_0.1.0_x64-setup.exe`，按向导完成安装并创建桌面/开始菜单快捷方式。
- **便携免安装版**：下载 `TokenPulse_0.1.0_x64_portable.zip`，解压后直接运行 `tokenpulse.exe`。

> **关于 Windows SmartScreen 提示**：由于开源个人项目暂未购买商业代码签名证书，首次运行安装包时 Windows Defender 可能会弹出「Windows 已保护你的电脑」提示，点击「更多信息」→「仍要运行」即可。

### 从源码构建与开发

#### 环境要求
- **Node.js**：18 或更高版本（含 npm）
- **Rust 工具链**：最新稳定版（含 `cargo`）
- **Windows 运行时**：Microsoft Edge WebView2（Windows 11 默认内置）

#### 启动开发环境

```bash
# 安装前端依赖
npm install

# 启动 Tauri 桌面应用开发模式（前端热更新 + Rust 自动编译）
npm run tauri dev
```

#### 构建发布安装包

```bash
# 前端类型检查与打包 + Tauri 正式构建（生成 NSIS 安装包）
npm run tauri build
```

#### 运行后端单元测试

```bash
cd src-tauri
cargo test
```

## 技术栈

- **桌面框架**：[Tauri v2](https://v2.tauri.app/)
- **后端核心**：Rust（`rayon`、`rusqlite`、`zstd`、`chrono`、`walkdir`、`window-vibrancy`）
- **前端界面**：React 19、TypeScript 5、Vite 6、Tailwind CSS v4、Lucide React

## 项目结构

```text
tokenpulse/
├── index.html                  # 前端入口页面
├── package.json                # 前端依赖与脚本
├── vite.config.ts              # Vite 构建配置
├── src/                        # React 前端源码
│   ├── App.tsx                 # 主应用布局与状态管理
│   ├── types.ts                # 前后端 IPC 类型定义
│   ├── components/             # 热力图、KPI、额度页、悬浮窗、设置弹窗等组件
│   └── utils/                  # 外观主题与数值格式化工具
└── src-tauri/                  # Tauri / Rust 后端源码
    ├── Cargo.toml              # Rust 依赖配置
    ├── tauri.conf.json         # 窗口、托盘与打包配置
    ├── icons/                  # 应用与托盘图标
    └── src/
        ├── lib.rs              # 窗口/托盘/悬浮窗控制与 Tauri Commands
        ├── models.rs           # 配置与聚合数据结构
        ├── cache.rs            # 文件级增量解析缓存
        ├── quotas.rs           # 多平台额度查询与快照解析
        └── parsers/            # 各平台日志解析器（codex / antigravity / workbuddy / deepseek_harness）
```

## 隐私与安全说明

- 应用所有数据解析均在本地完成，不内置任何遥测、统计上报或第三方追踪代码。
- 用户配置与解析缓存仅保存在操作系统标准应用数据目录（Windows 下为 `%APPDATA%\com.tokenpulse.dashboard` 与 `%LOCALAPPDATA%\com.tokenpulse.dashboard`），不写入项目目录。
- 除在「额度监控」页面按需调用本机已安装的 `agy` CLI（仅当用户本机已安装并登录）外，应用本身不主动发起网络请求。

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
