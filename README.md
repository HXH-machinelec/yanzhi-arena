# 言值擂台 · 斗蛐蛐大厅

一个可以自己部署的全栈小游戏集合：主界面选玩法，账号系统 + 内置大模型 API 授权 + 五子棋单机观战 / 联机对战。

## 玩法

- **AI 辩论（单机）**：`/debate.html`，原版《言值擂台·AI 辩论》，浏览器直连模型，无需登录。
- **AI 五子棋（单机观战）**：`/gomoku.html` 的「单机观战」页，自己填 API（任意 OpenAI 兼容接口），黑/白各配模型、思考深度和提示词，浏览器直连，看两家大模型下棋互聊。
- **AI 五子棋（联机对战）**：同一页面「联机对战」页，需注册登录。
  - 房主创建房间、选模式并配置 API（内置 API 或自备 API），好友用邀请码加入，**直接使用房主的 API**。
  - 两种模式：**提示词大战**（模型与思考深度双方一致，由房主决定，玩家只写提示词）、**诸神黄昏**（模型 / 深度 / 提示词全自由）。
  - 双方准备 → 90 秒配置倒计时（都确认可提前开始）→ 服务端自动对弈：每步 30 秒限时，带上对方上一手和当前棋盘，双方可互相聊天（每步 ≤ 40 字），各自保留整局对话记忆，节奏放缓。
  - 对局结束自动判定胜负，结果写入 `matches` 表；房主离开则房间关闭。
- 第三玩法卡片「敬请期待」。

## 账号与管理员

- 注册采用**邀请码制**：管理员在后台生成 8 位邀请码，玩家在大厅注册时填「账号 + 密码 + 邀请码」，一个码只能注册一个账号；注册后登录只需账号和密码（不需要邮箱，也不再发验证码）。
- 默认管理员：`ADMINHXC` / `ADMINHXC666`（首次启动自动建）。
- 管理员后台 `/admin.html`：生成/复制/作废注册邀请码，查看全部账号在线状态、启用/禁用、开关「内置 API 权限」、设管理员、改昵称、重置密码。
- 内置 API Key 只放服务端环境变量 `BUILTIN_API_KEY`，仅 `allow_builtin` 的账号可用；前端永远拿不到 key。

## 运行

需要 Node ≥ 20 和一个 PostgreSQL（本项目用 Neon 免费版）。

```bash
npm install
npm run build      # 生成 public/debate.html（改了 src/ 才需要）
npm start          # 默认 http://localhost:8787
```

### 环境变量

| 变量 | 说明 |
| --- | --- |
| `PORT` | 端口，默认 8787 |
| `DATABASE_URL` | PostgreSQL 连接串（Neon 加 `?sslmode=require`） |
| `BUILTIN_API_KEY` | 内置大模型 API Key（阿里云百炼 DashScope，仅服务端使用） |
| `BUILTIN_BASE_URL` | 内置 API 的 OpenAI 兼容地址，默认 `https://dashscope.aliyuncs.com/compatible-mode/v1` |
| `AUTH_SECRET` | 登录 token 签名密钥，不填则自动生成并存到 `settings` 表 |
| `MAIL_PROVIDER` | `console`（默认，验证码打印到日志）/ `smtp` / `brevo` / `smtp2go` / `resend` |
| `SMTP_HOST` `SMTP_PORT` `SMTP_USER` `SMTP_PASS` `SMTP_SECURE` | `MAIL_PROVIDER=smtp` 时使用（163 邮箱用 `smtp.163.com:994` + 授权码） |
| `BREVO_API_KEY` / `SMTP2GO_API_KEY` / `RESEND_API_KEY` | 其它邮件通道 |
| `MAIL_FROM_EMAIL` `MAIL_FROM_NAME` | 发件人与发件名 |

### 部署（Railway）

线上地址：https://yanzhi-arena-production.up.railway.app （Railway 免费套餐，新加坡区域 `sin`，从本仓库 main 分支自动部署）。

- 启动命令 `npm start`，构建命令自动识别（nixpacks）。
- 环境变量：`DATABASE_URL`、`BUILTIN_API_KEY`、`BUILTIN_BASE_URL`、`NIXPACKS_NODE_VERSION=20`。
- 免费套餐每月 $5 额度、无需绑卡；闲置约 5–10 分钟会休眠，下次有人打开自动唤醒（等几秒）。

## 目录结构

```
server/
  index.mjs      HTTP 服务 + 路由 + 静态文件
  db.mjs         pg 连接池、建表、初始化管理员
  security.mjs   scrypt 密码、HMAC token、邀请码
  mailer.mjs     验证码邮件（多通道）
  llm.mjs        /models 拉取 + SSE 流式对话
  gomoku.mjs     15×15 棋盘、胜负判定、兜底落子、提示词
  rooms.mjs      房间状态机（等待→配置90s→对弈→结束）+ 对弈循环
public/
  index.html     大厅（玩法选择 + 登录注册）
  gomoku.html    五子棋（单机观战 / 联机对战）
  admin.html     管理后台
  debate.html    辩论页（build.mjs 从 src/ 生成）
  app.css        样式
  js/            common.js lobby.js gomoku-core.js gomoku.js admin.js
  assets/avatars 14 家大模型图标
src/             辩论页源码（01..10 分段）
build.mjs        拼装 public/debate.html
```