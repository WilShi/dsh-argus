# Argus + Arke for DSH（dsh-argus）

把 **[Argus](https://github.com/Ray-lea/Argus)**（Rust 编写的 Windows 任务管理器）接入 **[DeepSeek Harness](https://www.deepseek.com/en/harness)**：DSH 侧栏内的实时系统面板、基于官方 Argus MCP 协议的 Agent 诊断、带确认闸门的系统操作。

> 状态：**Stage 1（伴随式深度集成）**。面板与 Agent 通过官方文档化的只读 MCP 桥接访问**真实 Argus 引擎**；写操作走白名单 + 确认闸门执行器。Stage 2（fork 无窗口引擎 + DSH 内完整复刻界面）见 [ROADMAP.md](ROADMAP.md)。

## 功能

- **DSH 右侧栏 Argus 标签页**（Windows）：引擎状态、一键安装/启动、实时概览（CPU/内存/磁盘/网络/GPU、温度、功耗、疑似泄漏）、CPU 趋势曲线、进程表（排序/筛选/详情）、24 小时高占用时段与历史进程排行、服务与启动项。
- **Agent 工具**：`argus_status`、`argus_setup`（安装/启动/引导）、`argus_operate`（受审批闸门），以及注册为 `mcp__argus__*` 的 **10 个官方 Argus MCP 工具**（概览、进程、进程详情、历史指标/曲线/事件/进程/时刻、服务、启动项）。
- **操作安全链**：面板操作两步式（提议 → 确认对话框 → 一次性 nonce）；Agent 操作先过 DSH 审批策略。白名单：结束进程、设置优先级（不含 RealTime）、在资源管理器中定位、打开 Argus 窗口。
- **开箱即用引擎**：插件内置官方 Argus v0.8.0 免安装版（x64，AGPL 再分发，附 LICENSE + NOTICE）；首次激活自动落盘、托盘启动（`--hidden`），仅在全新安装时预置 AI 访问开关并在面板明示。ARM64 自动下载官方版本并 SHA256 校验。已有 Argus 安装会被检测且绝不修改；桥接层每种拒绝语义都映射为可操作指引。

## 截图（mock 模式开发捕获）

在真实 DSH web GUI（0.2.2-rc.5）中以 mock 引擎捕获；真实引擎数据路径已在 Windows CI 上单独验证（见 ROADMAP）。

| 概览 | 确认对话框 |
|---|---|
| ![Argus 概览面板](assets/screenshots/redesign-argus.png) | ![确认对话框](assets/screenshots/argus-confirm-dialog.png) |

![Argus 进程页](assets/screenshots/argus-processes.png)

![Arke 资源管理器面板与预览栏](assets/screenshots/redesign-arke.png)

## Arke 集成（v0.3.0+）

- 左导航 **Arke** 行 + 全局面板 + 右侧栏标签：基于 Arke 索引的全盘搜索（ext:/size:/dm: 语法）、当前窗口/标签/pane 状态、在 Arke 中打开。
- Agent 工具：arke_status、arke_state、arke_search、arke_open、arke_commands、arke_run、arke_provision。
- **DSH 内文件浏览（只读）**：面板内列目录、导航、富预览（host fs 走鉴权 loopback API）；Arke 搜索命中可直接在面板内浏览；"在 Arke 中打开"仅为可选跳转（重操作才用原生窗口）。
- **富预览**：Markdown 渲染（marked + DOMPurify 消毒）、HTML 于禁脚本 sandbox iframe 渲染、图片/音频/视频内嵌、CSV 转表格、JSON 美化、代码带行号+换行开关+复制；渲染/源码切换、Esc 关闭。
- Arke x64 随插件内置（AGPL 再分发，附 LICENSE + NOTICE，构建与落盘双重校验和门禁），首次激活**零下载**落盘；ARM64 自动下载官方版本（单文件 SHA-256 校验）。其集成接口仅本机、无需开关、按设计不提供改文件操作。

## DSH 版本兼容

声明范围：`engines.dsh: ">=0.2.0-0 <0.3.0-0"`——覆盖全部 0.2.x（含 alpha/rc 预发布）；排除 0.1.x 及更早、以及 0.3.x（含已发布的 0.3.0-alpha/rc）。范围在安装与 profile 启动时强制检查。

| DSH 版本 | 状态 |
|---|---|
| 0.2.0-rc.1 | 运行时验证：web 启动、客户端 bundle 供给、面板 API、内置代理提供 Agent 工具（该线无 mcp-manager） |
| 0.2.1-rc.5 | 运行时验证（同代理路径）；安装验证 |
| 0.2.2-rc.5 | 完整验证：安装、host 运行时、真实 GUI 面板闭环、Windows 真实引擎 E2E、官方 manager 注册 |
| 0.2.3-alpha.4 | 安装/manifest 级验证（engines 通过、平台门控正确）；manager 路径 |
| 其他 0.2.x | 在声明范围内；同一稳定插件面（tools/webServer/inject/effect + 客户端 module-loader 契约） |
| 0.3.0-alpha.1 / 0.3.0-rc.1 | 被范围排除；安装器提供显式 `allow-version ... --accept-risk` 越权选项（未测试领域） |

Agent 工具随宿主自适应：0.2.2+ 走官方 dsh-mcp-manager 注册；0.2.0/0.2.1（无 manager）由插件注册同名同 schema 的内置代理工具，经自有 MCP 桥转发。注意：0.2.0/0.2.1 的插件管理器不强制 bundle 平台门控，bundle 会在任意 OS 加载；非 Windows 上引擎仅报告 unsupported。

激活仅限 Windows（`dsh.bundle.platforms: ["win32"]`），与版本无关。0.3.0 正式版发布后将重新验证并放宽范围。

## 环境要求

- Windows 10 22H2（19045）+ 或 Windows 11，x64 / ARM64（bundle 声明 `platforms: ["win32"]`，其他平台显示为不支持）。
- DSH 桌面/网页版 ≥ 0.2（针对 0.2.2-rc.5 验证）。
- Argus 引擎：x64 内置 v0.8.0；ARM64 自动下载官方版本；或用 `argusPath` 指向已有副本。
- 查询数据需要 Argus **正在运行**（托盘即可）且 **AI 访问已开启**。

## 安装

```sh
# npm（发布后）
dsh plugin add dsh-argus

# 或 git（钉住 commit）
dsh plugin add github:WilShi/dsh-argus#<commit>
```

或在 DSH 内浏览：启用「自定义插件索引」插件后，在 **插件 → 发现** 添加索引源：

```
https://raw.githubusercontent.com/WilShi/dsh-argus/main/market/index.json
```

## 配置

| 键 | 默认 | 说明 |
|---|---|---|
| `argusPath` | `''` | 显式指定 `argus.exe` 路径（免安装版）。留空 = 自动检测。 |
| `autoLaunch` | `true` | 插件激活时把 Argus 启动到托盘。 |
| `mock` | `false` | 开发模式：模拟引擎 + mock MCP。生产环境勿开。 |

## 安全与隐私

- 面板 API 仅限 loopback，走 web 服务器的认证路由策略；操作需要提议步骤签发的一次性 60 秒 nonce，提议时展示确切目标（进程名 + PID）。
- Agent 操作经过 DSH 审批/权限系统；白名单不含注册表、服务删除或任意命令。
- Argus 的 AI 访问按设计排除命令行、账户、网络连接/地址、序列号/SMART 详情、文件占用详情；本插件不绕过任何限制。
- **Agent 查询的数据会发送给模型服务**；Argus 已匿名化用户目录，但进程/路径名仍反映已安装软件。面板内有明示。
- **全新** Argus 安装时插件预置 `aiAccess: true`（仅本机同用户只读管道），免去手动开关；面板明示此事，可在 Argus 设置关闭。已有设置文件绝不改动。
- 不捆绑任何 Argus 二进制：应用户请求从官方 GitHub Releases 下载、校验 SHA256，Argus 保持其 AGPL-3.0 许可。

## 开发（任意操作系统）

```sh
pnpm install && pnpm build && pnpm typecheck && pnpm test
```

mock 模式（`mock: true`）用确定性模拟引擎跑通全部面板/API/工具面，mock 服务器实现了文档化协议与全部六种拒绝语义，macOS/Linux 即可开发与 CI。真机行为（管道安全、真实读数、PowerShell 操作）需要 Windows，验证计划见 ROADMAP.md。

## 限制（Stage 1，如实列出）

- 写操作是 OS 级（PowerShell `Stop-Process`、`PriorityClass`、Explorer 定位），不是 Argus 内部命令层；服务/启动项的**管理**在面板中只读（请用原生 Argus 窗口）。
- 无连接/端口、文件占用、SMART 详情视图（Argus MCP 隐私排除项）。
- 历史图表为简化曲线；深度历史回放原生应用体验最佳（面板一键「打开 Argus 窗口」）。
- Windows 真实引擎 E2E **已在 GitHub Actions windows-latest 通过**（官方 Argus v0.8.0：安装→托盘启动→MCP 桥接→插件 API→对牺牲进程的真实优先级/结束操作）。UAC/管理员场景与 Windows 桌面端视觉验证待完成（见 ROADMAP）。

## 收录声明

本插件已提交至 [DSH Plugin Hub](https://dsh-plugin.org) 申请收录（dsh-plugin.org）。仓库 topic：`dsh-plugin`。各分发渠道与状态见 [market/submissions/README.md](market/submissions/README.md)。

## 许可

本插件自有代码 MIT。`vendor/argus/` 以 **AGPL-3.0** 再分发未修改的官方 Argus x64 免安装版（附全文许可证 + NOTICE：版本、SHA-256、对应源码 URL）；插件代码未复制 Argus 源码。与 Argus 项目及 DeepSeek 无隶属关系。
