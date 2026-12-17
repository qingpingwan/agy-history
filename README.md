# AGY History Manager (`agy-history`)

Google Antigravity（AGY）原生对话历史管理插件，提供可视化交互界面（MCP App），支持在侧边栏（`aux_pane`）和左侧全页导航（`global`）中打开。

## 核心功能

- **按项目浏览全部对话历史**：自动识别 `~/.gemini/config/projects/` 中的各个项目与未归属会话，同时展示活跃与**已归档（清晰徽章标注）**对话，支持实时搜索与状态筛选。
- **会话管理**：支持单条及批量**归档**、**取消归档**、**重命名**、**置顶 / 星标**、**永久删除（带二次确认）**。
- **跨 Agent 对话历史复制与导出**：
  - 支持读取完整 `transcript_full.jsonl`（自动回退 `transcript.jsonl`）并实时预览字数与估算 Token；
  - **输出模式**：直接复制到系统剪贴板 / 保存为对话文件（自定义保存目录，支持 `~/`）；
  - **导出格式**：Markdown (`.md`)、纯文本 (`.txt`)、JSON (`.json`)；
  - **内容过滤开关**：可配置是否包含**工具调用（Tool Calls）**、**工具返回结果（完整保存）**、**思考过程（Thinking）**、会话元信息头及时间戳；
  - **默认前置引导文本（Prefix Prompt）**：内置中英文常用预设并支持自定义，且在文件模式下可自由选择「仅加到文件内 / 仅加到剪贴板（引导文本+文件路径）/ 两者都加」；
  - 在对话侧边栏打开时，支持一键**附加到当前对话上下文**。

## 安装方式

本仓库已预构建 `dist/server.mjs` 与 `dist/index.html`，无需额外执行 `npm install` 即可直接安装使用（仅需本机已安装 Node.js 18+）。

### 从 GitHub 安装

```bash
agy plugin install https://github.com/qingpingwan/agy-history
```

### 从本地目录安装

```bash
git clone https://github.com/qingpingwan/agy-history.git
agy plugin install ./agy-history
```

## 本地开发与构建

```bash
npm install
npm run typecheck
npm run build
agy plugin validate --strict .
```
