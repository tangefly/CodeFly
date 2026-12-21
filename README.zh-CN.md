<p align="center">
  <img src="apps/web/src/assets/codefly-logo.png" alt="CodeFly logo" width="520" />
</p>

<p align="center">
  <a href="README.md">English</a> | 简体中文
</p>

CodeFly 是一个本地优先的单用户 AI 工作台：由本机 Node 服务提供模型与工具能力，浏览器通过一个界面完成聊天、代码执行、论文阅读和日程规划。所有会话与配置默认保存在本机 `data/` 目录。

## 核心功能

- **四种模式**：对话、Code、论文、日程各自拥有独立会话与历史。
  - **对话**：不绑定工作区，直接与模型聊天。
  - **Code**：绑定本机工作区，调用命令执行、文件读写/编辑、网页抓取、搜索与看图等工具；支持后台命令、任务清单与交互问答。
  - **论文**：多源学术检索（arXiv、Semantic Scholar、OpenAlex、Crossref，覆盖会议与期刊），可通过搜索 API 联网获取最新研究动态；支持下载并解析开放获取 PDF、按目录/页码/章节阅读、整理全局论文库，支持 BibTeX/Markdown 导出；内置中英翻译悬浮面板，支持画中画小窗。
  - **日程**：保存偏好与固定安排，管理任务并生成今天起未来 7 天的滚动计划，任务未完成可自动重排；支持导出议程 PNG 或通过 SMTP 发送到本人邮箱。
- **模型接入**：兼容 OpenAI `/chat/completions` 的服务，支持流式输出、多轮上下文、思考模式与思考强度、Markdown / GFM / KaTeX 渲染；内置 DeepSeek 预设，也可自定义任意兼容服务商。
- **安全与权限**：命令优先在 `bwrap` / Landlock 沙箱中执行，文件写操作限制在工作区与 `/tmp`；支持只读、工作区内修改、完全权限三级权限，越界操作触发一次性审批。
- **运行控制**：生成过程中可排队发送、插入下一步（steer）或立即停止；提供用量与花费统计、会话审计日志、离开提醒。
- **本地优先**：服务默认仅监听 `127.0.0.1`，API Key 与历史数据只保存在本机。

## 安装

要求：

- Node.js >= 20.19
- pnpm 11
- Linux（Landlock）或已安装 `bwrap`

```bash
git clone <repo-url>
cd CodeFly
pnpm install
pnpm dev
```

打开终端打印的地址（默认 `http://127.0.0.1:5173`）。`pnpm dev` 会同时启动服务端与 Vite 前端。

生产模式：

```bash
pnpm build
pnpm start
```

打开 `http://127.0.0.1:8787`。如需启用访问令牌：

```bash
CODEFLY_TOKEN=your-token pnpm dev
# 或 node apps/server/dist/index.js --token
```

随后使用启动日志中带 `?token=...` 的地址打开。

## 配置

1. 打开左下角「设置 → 模型」。
2. 选择内置的 DeepSeek 提供商，或点击「添加模型提供商」填写自定义 OpenAI-compatible 服务的 Base URL、API Key 与模型名。
3. 如需联网搜索，在「设置 → 联网搜索」中单独配置搜索服务（兼容 DeepSeek Search 的 `/v1/tools/search`）；Code 模式的 `web_search` 与论文助手的联网搜索共用该配置。
4. 在输入框的模型菜单中切换当前模型与思考等级。

模型与搜索配置分别保存在本机 `data/llm.json` 和 `data/search.json`，API Key 不会返回前端。

## 使用

1. 在侧栏顶部选择「对话」「Code」「论文」或「日程」，点击新建会话。
2. Code 模式需要先选择一个已存在的绝对路径作为工作区；输入框旁可切换当前会话权限。
3. 论文模式可按主题、会议/期刊（如 NeurIPS、ACL、Nature）检索论文，配置搜索 API 后还可让助手联网更新最新消息；检索或阅读论文只会临时保存在当前会话，明确要求后才会加入论文库；也可通过 arXiv ID、DOI 或论文链接直接加入论文库、上传 PDF，并在顶栏打开全局论文库；右侧边缘的「翻译」入口可做中英双向翻译。
4. 日程模式先告诉助手工作时段、固定安排与任务，随后生成并查看 7 天议程。
5. 顶栏可查看审计日志；输入框下方显示上下文、tokens、缓存命中率、速度与花费等用量信息。

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `CODEFLY_HOST` | `127.0.0.1` | 监听地址，不建议暴露到公网 |
| `CODEFLY_PORT` | `8787` | 监听端口 |
| `CODEFLY_TOKEN` | 无 | 设置后启用 Bearer token 验证 |
| `CODEFLY_DATA_DIR` | `<repo>/data` | 会话、配置、论文库与日程数据目录 |
| `CODEFLY_ALLOW_GPU` | `1` | 设为 `0` 禁止沙箱访问 GPU 设备、`/dev/shm` 与 `/proc` |
| `CODEFLY_SEMANTIC_SCHOLAR_API_KEY` | 无 | 可选的 Semantic Scholar API Key（更稳定的限流额度） |
| `CODEFLY_OPENALEX_API_KEY` | 无 | 可选的 OpenAlex API Key |
| `CODEFLY_SCHOLAR_CONTACT` | 无 | OpenAlex / Crossref polite pool 联系邮箱（默认沿用 `CODEFLY_ARXIV_CONTACT`） |

完整配置项见 `apps/server/src/config.ts`。

## 安全说明

- 默认只监听本机回环地址且不启用 token；切勿直接暴露到公网。
- Landlock / bwrap 只限制文件写入，**不隔离读取、网络与进程可见性**；不要执行不受信任的命令。
- 「完全权限」模式会移除沙箱与审批，请仅在明确知悉风险时使用。
- 使用云端模型、搜索或网页抓取时，相关上下文会发送到对应服务商；本地笔记与密钥仅保存在本机 `data/`。

## 开发

```bash
pnpm test       # 服务端测试
pnpm typecheck  # 类型检查
pnpm build      # 构建协议、服务端与前端
```

```text
packages/protocol/  # 共享类型与 zod schemas
apps/server/        # Fastify 服务端：sandbox / tools / llm / paper / schedule
apps/web/           # React + Vite + Tailwind 前端
```

## License

[MIT](LICENSE)
