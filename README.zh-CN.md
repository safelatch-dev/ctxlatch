<div align="center">

<img src="assets/logo.svg" alt="CtxLatch logo" width="88" height="88" />

# CtxLatch (`ctxlatch`)

**零安装透视 Turn-0 上下文 Token 消耗、零误报排查规则/技能死链，并安全切换多宿主工作区 MCP 场景（支持 Antigravity、Claude Code、Cursor 与 Codex）。**

| 宿主 | CtxLatch 支持范围 |
| :--- | :--- |
| Antigravity | Turn-0 体检、交互式 `ui://` 侧边栏开关面板、工作区规则瘦身与 Profile 切换、静默 `SessionStart` Hook |
| Claude Code | Turn-0 体检、`.mcp.json` 场景 Profile 与规则瘦身、静默 `SessionStart` Hook |
| Cursor | Turn-0 体检、`.cursor/mcp.json` 场景切换与 `.mdc` 渐进瘦身、静默 `sessionStart` Hook |
| Codex / Copilot | 透视 `AGENTS.md`、`~/.codex/config.toml` 与 `.github/copilot-instructions.md` |

[已经在用 `ccusage`、`rtk` 或 `SafeLatch`？查看它们如何与 CtxLatch 互补协同。](COMPARISONS.md)

[![CI](https://github.com/safelatch-dev/ctxlatch/actions/workflows/ci.yml/badge.svg)](https://github.com/safelatch-dev/ctxlatch/actions/workflows/ci.yml)
[![CodeQL](https://github.com/safelatch-dev/ctxlatch/actions/workflows/codeql.yml/badge.svg)](https://github.com/safelatch-dev/ctxlatch/actions/workflows/codeql.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-emerald.svg)](LICENSE)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-blue.svg)](package.json)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-339933.svg)](package.json)

**[English](README.md)** | **简体中文** | **[工具对比](COMPARISONS.md)**

</div>

## 快速开始

**1. 无需安装任何 Hook、无需 API Key，3 秒离线体检本机 Turn-0 上下文税与规则死链：**

```bash
npx -y ctxlatch@0.1.0 xray
```

**2. 安装 Antigravity 插件（内置 `ui://` 可视化侧边栏开关面板）：**

```bash
# Antigravity CLI
agy plugin install https://github.com/safelatch-dev/ctxlatch

# Antigravity Desktop / Node.js（绝不覆写 ~/.gemini/config/config.json）
npx -y ctxlatch@0.1.0 install
```

<div align="center">
  <img src="assets/demo.svg" alt="CtxLatch 终端演示：Turn-0 体检、工作区场景切换与 SHA-256 无损回滚" width="820" />
</div>

**3. 可选：为 Claude Code 或 Cursor 挂载「健康时 0 Token 静默」的 `SessionStart` Hook**（自动保留 `SafeLatch`、`cc-safety-net` 等现有 Hook）：

```bash
npx -y ctxlatch@0.1.0 install --host claude-code
npx -y ctxlatch@0.1.0 install --host cursor
# 或一次注册三大主力宿主：
npx -y ctxlatch@0.1.0 install --host all
```

随时可用 `npx -y ctxlatch@0.1.0 uninstall --host <host>` 仅清理 CtxLatch 自身条目。

[离线准确率与延迟基准复现说明](docs/benchmarks.md)

---

## CtxLatch 解决什么问题

`ccusage` 负责事后看账单，`rtk` 负责事中压缩终端输出；而开发者**在敲下第一个字之前（Turn-0）**，常驻 MCP Schema 与臃肿规则就已经悄悄吃掉 3 万～6 万 Tokens，且随着代码重构，`AGENTS.md` / `CLAUDE.md` 中残留的已删除文件路径（死链）会持续诱发模型幻觉。

CtxLatch 坚持 **0 运行时依赖**、**0 网络请求**，且默认体检、MCP Server 与 Hook **0 子进程调用**。同时做到极致自律：**`0` 常驻规则 Token**、**健康状态下 Hook 注入 `0` 字符**、对外仅暴露 **2 个懒加载 MCP 工具**。

![CtxLatch 三层架构流：从 4+1 宿主发现、Turn-0 体检到工作区安全操控、侧边栏面板与 SARIF CI](assets/context-flow.svg)

### 1. Turn-0 上下文透视与零误报规则腐烂体检（`xray` / `probe`）

- **健康分与瘦身空间双轨分离**：仅对真实结构缺陷扣健康分（`C001` 代码块外的失效本地路径、`C002` JSONC/Frontmatter/Antigravity 数组 `globs` 语法错误、`C003` 同宿主重复注入、`C004` 超出显式预算红线），自动豁免 `@scope/pkg` npm 包名、邮箱与占位符；重型 MCP 与大体积规则仅量化「可回收 Token 空间」（`C101`–`C104`），对合法官方配置保持 **0 误报**。
- **默认毫秒级离线 + 显式 CLI `--probe`**：默认读取 Antigravity 本地 Schema 缓存与内置热门 MCP 指纹库；需要精确测量冷门私有 stdio MCP 时，显式执行 `ctxlatch probe` 在 5 秒超时沙盒内握手 `tools/list` 并缓存到本地。
- **GitHub Actions + SARIF 2.1.0（`action.yml`）**：默认独立 `sarif-category: ctxlatch`，可与 `safelatch-dev/safelatch` 在同一流水线并行运行。

```yaml
- uses: safelatch-dev/ctxlatch@v0.1.0
  with:
    path: "."
    fail-on: "high"
    max-tokens: "15000"
    upload-sarif: "true" # 需要 security-events: write 权限
```

完整 CI 与本地 Git Hook 配方见 [CI 接入指南](docs/ci-recipes.md)。

### 2. 可逆的工作区场景切换与规则瘦身（`profile` / `slim` / `undo`）

- **工作区隔离安全边界**：`minimal` / `frontend` / `backend` / `full` 场景切换与大规则渐进式转换只写当前项目目录，绝不碰全局 `~/.gemini/config/config.json`。
- **默认预览 + SHA-256 秒级撤回**：CLI 默认 dry-run 预览，加 `--apply` 写入前自动在 `~/.ctxlatch/backups/` 记录 SHA-256 内容寻址快照，随时 `ctxlatch undo` 无损还原。

### 3. Antigravity `ui://` 交互式侧边栏与 0 Token 静默 Hook

- **原生侧边栏拨盘（`SEP-1865`）**：构建期内联打包的单文件 HTML 面板，自动跟随 IDE 深浅色主题，支持侧边栏 `"+"` 菜单与左侧全局导航栏打开；面板内所有写操作均声明 `visibility: ["app"]`（对大模型完全隐藏，仅真人点击触发），点击任意问题项可调用原生 `fileView` 直接打开目标文件。
- **零冲突静默 Hook**：健康时输出 `{}`（`0` 字符注入），不挂 `PreToolUse`，与 `SafeLatch` 100% 零延迟冲突。协议细节见 [Hook 与 MCP App 协议笔记](docs/hook-protocol-notes.md)。

---

## 工具对比

| 核心能力 | `ccusage` | `rtk` / `headroom` | `ruler` / `rulesync` | **CtxLatch (`v0.1.0`)** |
| :--- | :---: | :---: | :---: | :---: |
| **Turn-0 MCP + 规则 + 技能 Token 透视** | 事后账单 | 事中压输出 | — | **支持（4+1 宿主）** |
| **零误报规则死链 / Frontmatter 体检 + SARIF** | — | — | 部分 | **支持** |
| **工作区场景切换与渐进瘦身（SHA-256 撤回）** | — | — | 仅静态复制 | **支持** |
| **交互式 `ui://` 侧边栏拨盘（0 运行时依赖）** | — | — | — | **支持（`SEP-1865`）** |

详见 [COMPARISONS.md](COMPARISONS.md)。

---

## 非目标边界（Non-Goals）

- **不是终端输出压缩代理**：建议与 `rtk` 或 `agy-fast` 搭配，分别治理 Turn-0 启动税与运行期输出噪声。
- **不是安全防火墙与 Shell 快照回滚器**：建议与同组织兄弟项目 [`safelatch-dev/safelatch`](https://github.com/safelatch-dev/safelatch) 搭配使用。
- **绝不联网回传或索要 LLM API Key**：所有计量、体检与改写全部在本地确定性执行。

## 安全与开源协议

威胁模型与供应链说明见 [SECURITY.md](SECURITY.md)。本项目基于 [MIT License](LICENSE) 开源。
