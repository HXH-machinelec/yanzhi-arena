# 言值擂台 · 斗蛐蛐大厅

一个可以自己部署的全栈小游戏集合：主界面选玩法，账号系统 + 内置大模型 API 授权 + 五子棋单机观战 / 联机对战 + AI 谁是卧底。

## 玩法

- **AI 辩论（单机）**：`/debate.html`，原版《言值擂台·AI 辩论》，浏览器直连模型，无需登录。
- **AI 五子棋（单机观战）**：`/gomoku.html` 的「单机观战」页，自己填 API（任意 OpenAI 兼容接口），黑/白各配模型、思考深度和提示词，浏览器直连，看两家大模型下棋互聊。
- **AI 五子棋（联机对战）**：同一页面「联机对战」页，需注册登录。
  - 房主创建房间、选模式并配置 API（内置 API 或自备 API），好友用邀请码加入，**直接使用房主的 API**。
  - 两种模式：**提示词大战**（模型与思考深度双方一致，由房主决定，玩家只写提示词）、**诸神黄昏**（模型 / 深度 / 提示词全自由）。
  - 双方准备 → 90 秒配置倒计时（都确认可提前开始）→ 服务端自动对弈：每步 30 秒限时，带上对方上一手和当前棋盘，双方可互相聊天（每步 ≤ 40 字），各自保留整局对话记忆，节奏放缓。
  - 对局结束自动判定胜负，结果写入 `matches` 表；房主离开则房间关闭。
- **谁是卧底（人机混战 / 全 AI 观战）**：`/undercover.html`，需登录。
  - 房主建房：人数 4~8、卧底数 1~3（4 人 1 个、5/6 人最多 2 个、7/8 人最多 3 个），API 用内置（需 `allow_builtin`）或房主自备；好友凭邀请码加入，直接用房主的 API。
  - 席位自动编号 1号、2号…并配不同颜色头像；房主可在空位上添加 AI 玩家（昵称、模型、思考深度、人设提示词），随时编辑/移除；勾选「观战模式」则房主不参与，全部席位由 AI 补齐，纯 AI 自己玩。
  - 只有 1 个真人（房主）时可勾选「我当卧底」；一旦有第 2 个真人加入自动取消并禁止再勾。
  - 开局由大模型现场出一对相近的词，每人只拿到自己的词（卧底本人也不知道自己是卧底）；按顺序轮流发言 → 全员投票「投谁 / 弃票」→ 最高票出局并公开身份（词到结算才公布）；卧底全部出局平民胜，卧底人数不少于平民则卧底胜。
  - 前两轮可弃票（没把握就没人出局），第 3 轮起或上一轮无人出局时必须投一人；连续平票/弃票时会由主持人随机决定，避免死局；每轮发言、投票都带节奏停顿，前端逐字打字机展示。
  - 管理员账号在游戏进行中可「强制出局」任意在场玩家（即使自己票数最多也有效），系统按普通被投票出局公示、不显示是管理员操作。
  - 添加 AI 玩家时默认自动填好配置（模型默认 deepseek-v4.1-flash-1214 / ds1214、昵称自动生成），房主可直接加入或改完再加入。
  - 对局结果写入 `uc_matches` 表。

## 账号与管理员

- 注册采用**邀请码制**：管理员在后台生成 8 位邀请码，玩家在大厅注册时填「账号 + 密码 + 邀请码」，一个码只能注册一个账号；注册后登录只需账号和密码（不需要邮箱，也不再发验证码）。
- 初始管理员账号：用户名 `ADMINHXC`，首次启动自动建。**代码里不写死密码**：首次建号时读取环境变量 `ADMIN_INIT_PASSWORD`（至少 10 位）；没配置就随机生成一个强密码并只打印一次到启动日志。登录后请在后台及时改密码。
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
  rooms.mjs      五子棋房间状态机（等待→配置90s→对弈→结束）+ 对弈循环
  undercover.mjs 谁是卧底房间状态机、出题、发言/投票循环、防僵局
public/
  index.html     大厅（玩法选择 + 登录注册）
  gomoku.html    五子棋（单机观战 / 联机对战）
  undercover.html 谁是卧底
  admin.html     管理后台
  debate.html    辩论页（build.mjs 从 src/ 生成）
  app.css        样式
  js/            common.js lobby.js gomoku-core.js gomoku.js undercover.js admin.js
  assets/avatars 14 家大模型图标
src/             辩论页源码（01..10 分段）
build.mjs        拼装 public/debate.html
```