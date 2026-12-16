# dsh-syspulse

**DeepSeek Harness 的 Pulse 插件**——完全自研的跨平台系统监控（0.8 起加文件管理），
直接长在 DSH 里。不依赖任何第三方引擎二进制、不用下载、不连外部服务：一个约 0.6 MB
的 Rust sidecar（`pulse-engine`）通过 stdio 行协议 JSON-RPC 与 TS host 面通信，
client 面用 DSH 自己的设计语言渲染面板。

![Pulse 概览](assets/screenshots/pulse-v4-overview.png)

## 0.7.0 能力

- **概览 bento**：CPU 仪表+每核条、内存构成、每磁盘/每网卡速率（设备下拉）、top5 进程、实时曲线
- **进程**：CPU/内存/磁盘排序、`/` 名称过滤、平铺/**树状**、多选**批量结束/批量优先级**、行详情（exe/命令行/父子）、热力单元格
- **历史**：15m/1h/6h/24h、最多 6 读数（cpu/memory/diskRead/diskWrite/netRx/netTx）、1Hz 记录 24h ring、高占用时段检测
- **服务与启动项**：服务状态/启动类型；启动项（注册表 Run / LaunchAgents / autostart）
- **闸门操作**：kill/优先级/EcoQoS 效率模式(Win)/暂停恢复——propose→单次 nonce→你确认；拒绝 RealTime；API 仅 loopback
- **Agent 工具**：pulse_status/overview/processes/process/history/events/services/startup/operate
- **跨平台差异静默**：某 OS 拿不到的读数直接不显示（Win 每核温度需内核驱动我们不内置；mac 的 SMC 传感器有就显示）

## 安装

```
dsh plugin add dsh-syspulse
```

安装/升级后重启一次 DSH（host 启动时缓存 client bundle）。macOS(arm64/x64)、
Windows(x64/arm64)、Linux(x64/arm64) 均可用，对应引擎二进制随包内置。

## 已验证

mac arm64 真机（单测+集成+真引擎 GUI 审计）；CI mac/win 真引擎 E2E 全绿；CI ubuntu 单测+集成绿。

## DSH 版本兼容

`engines.dsh: >=0.2.0-0 <0.4.0-0`，已在 DSH 0.2.2-rc.5 与 0.3.0-rc.2 实测。

DSH 0.3 会把 client bundle 注册的 `meta` 字段当作 `ClientModuleMetaFactory`
调用（`() => ClientModuleMeta`），0.2.2 则忽略该字段。0.10.0 起注册
`meta: () => ({})`（面板样式仍由 client factory 安装），两条版本线均无控制台报错。

## 架构

engine/（Rust：sysinfo + per-OS API）→ stdio JSON-RPC → src/host（cordis：tools+loopback API+nonce 闸门）→ src/client（DSH module-loader bundle）。MIT，clean-room 无上游源码。

### 0.10.0
- 内容全文搜索、批量重命名（整批撤销）、校验和 md5/sha1/sha256
- 列宽拖拽、KiB/KB 与绝对日期偏好、在此打开终端（闸门）
- 设备级曲线（磁盘/网络/电池）、事件时间线、30 天历史
- 多标签、双栏+同步+文件夹比较、拖拽移动/复制+弹簧文件夹、压缩包当文件夹、暂存架
- 进程分组、效率模式/暂停/恢复、IO/内存优先级（Windows）、服务/启动项控制
- 低占用：自适应采样（活跃 1s/空闲 5s）、进程按需刷新、空闲约 8MB 内存/<1% CPU；引擎崩溃自动重启
