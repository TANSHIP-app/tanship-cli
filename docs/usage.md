# tanship-cli 使用教程

> `tanship` 把一台模板仓库的私有克隆，在**一条命令的一次引导**里变成部署完成、资源就绪、仓库私有的、您自己的项目：Cloudflare D1/R2 创建 → 13 文件身份重写 + 残留扫描 → `.env` 生成与同步 → 本地/远程迁移 → 首次生产部署 → 私有 GitHub 仓库建立并推送 → 收尾报告。
>
> 用法：`npx tanship-cli@latest create`（约 15–25 分钟，首次装依赖占大头）。

---

## 1. 事前准备（Step 0 必查四关）

缺任何一样 CLI 会**指路不代装**，修好重跑即可：

| 需要 | 办法 |
|------|------|
| Node ≥ 22 | `nvm install 22 && nvm use 22` |
| pnpm | `npm install -g pnpm` |
| git | 系统自带或 Homebrew |
| GitHub CLI 已登录 | `gh auth login` |
| `CLOUDFLARE_API_TOKEN` | [api-tokens](https://dash.cloudflare.com/profile/api-tokens) 建 "Edit Cloudflare Workers" 模板，`export` 进终端 |
| `CLOUDFLARE_ACCOUNT_ID` | Dashboard 首页右侧栏复制，`export` 进终端 |
| 模板仓库访问权 | 被组织 `TANSHIP-app` 邀请您（否则 Step 2 clone 会 404） |

提前备好的**必填值**（问答时粘贴）：

- `RESEND_API_KEY`（[resend.com](https://resend.com) 建 API key）
- 激活支付 provider 的密钥与其公开 Product ID（默认 `creem`；三选一：creem / stripe / paypal）
- `CONTACT_TO_EMAIL`（联系表通知邮箱）

可选值：

- Google OAuth：**不粘贴 = 按钮自动隐藏**（推荐先关，部署后想要再开）
- Turnstile / Chatwoot：CLI 自动放中性占位值，**过校验但不生效**，部署后填真值重部署（见 §6）
- `RESEND_FROM_EMAIL`：默认 `noreply@example.com` 只过校验不发邮件，上线前务必换真值

---

## 2. 标准流程（交互式，推荐首次使用）

在**希望生成项目的父目录**里运行：

```bash
npx tanship-cli@latest create
```

逐项走完 11 步表（每步完成后写 `<项目>/.tanship/state.json`）：

| Step | 动作 | 备注 |
|------|------|------|
| 0 | 前置检查 | 六项全绿才放行 |
| 1 | 问答 + 总览确认 | 密钥只粘贴进内存，落 `.env`（gitignored），绝不进 state |
| 2 | clone 模板 + remote 改名 | `origin` → `upstream`；`origin` 留给您的客户仓 |
| 3 | `pnpm install` + `{}` 占位 | fresh clone 里任何 cf 命令都会评估 `cloudflare.config.ts`，缺 `cloudflare.vars.json` 即挂——CLI 写 `{}` 占位，Step 6 sync 时覆盖为真值 |
| 4 | D1 / R2 资源 | D1 `--name` 创建 + `cf d1 list` 回读复用；R2 桶名全局唯一，撞名时提示您改名重走 |
| 5 | 身份重写 + 残留扫描 | 13 个文件（worker 名、DB 名+id、origin、tail 名、测试 fixture…）；残留扫描强校验 0 命中， MISS = 立即失败，绝不静默 |
| 6 | `.env` 生成 + sync | 3 个独立生成 secret（≥32 位互不相同）+ 您粘贴的键值；跑 `pnpm cloudflare:sync-env` 覆盖 `{}` |
| 7 | D1 迁移（local → remote） | `cf d1 migrations apply` **不会自己退出**（已知缺陷，beta.13/14 复现）——CLI 按完成标记检测后主动结束进程，不信任裸 exit code |
| 8 | 首次 `pnpm deploy:production` | preflight → sync 检查 → build → `cf deploy --prebuilt --secrets-file`；产物上线后 CLI 主动探活 origin |
| 9 | 提交 + 建私仓推送 | `git config user.email/user.name` 缺失会把您引到设置；`gh repo create <owner>/<repo> --private --push` |
| 10 | 收尾报告 | 站点 URL、资源清单、**行动清单**（§6）——报告只列密钥名字，永不回显值 |

结束时报告里可以核对：

- 站点 `https://<worker>.<子域>.workers.dev`
- 私仓 `https://github.com/<owner>/<repo>`
- D1 id / R2 桶名 / worker 名

---

## 3. 想先看会出什么？dry-run

```bash
npx tanship-cli@latest create --dry-run
```

只跑 Step 0–1：预检 + 同一套问答 + 总览展示，**零创建、零写盘**。

ps. `--dry-run` 不能与 `--resume` 同时使用（语义冲突，CLI 会直接拒绝）。

---

## 4. 中断与恢复：`--resume`

中断（Ctrl-C / 断网 / 某步失败）不丢进度：每步完成后进度已写盘，重跑时

```bash
npx tanship-cli@latest create --resume
```

- 自动发现 `<项目>/.tanship/state.json`（在本目录或在子目录里找）
- **幂等重试**：D1 已存在 = 回读复用；R2 已属于本账户 = 复用；工作树干净 = 跳过 commit；origin 已建 = 跳过 `gh repo create`
- **Step 6 之前中断体会需要密钥**：粘贴的凭证只落 `.env`（还没写盘的话 state 里依法不存），resume 会请您再粘一次（非密默认值自动带出）
- 从 Step 6 起 resume 则不再问：`.env` 已有全部值

指定已被发现的项目目录：

```bash
npx tanship-cli@latest create --resume --resume-dir <path-to-project>
```

---

## 5. 可复跑自动化（`--answers`）

不想被问答打断、或要重放相同输入做回归验证时，把答案写成 JSON 再交给 CLI：

```bash
npx tanship-cli@latest create --answers ./tanship-answers.json
```

```jsonc
{
  "answers": {
    "projectName": "acme",        // = 目录 = worker = repo 默认名
    "dirName": "acme",
    "workerName": "acme",
    "dbName": "acme",
    "bucketName": "acme-assets",   // 全局唯一
    "ghOwner": "acme-org",
    "repoName": "acme",
    "provider": "creem",           // creem | stripe | paypal
    "googleEnabled": false,
    "contactToEmail": "ops@acme.dev",
    "resendFromEmail": "Acme <noreply@example.com>"
  },
  "providerInput": { /* 激活 provider 的全部密钥+公开 ID */ },
  "resendApiKey": "re_...",
  "googleInput": { }              // googleEnabled=true 时必须填两项
}
```

- 文件按**同一套校验**审（名字规则、provider 键全齐、邮箱、GitHub handle），坏值会被逐条列出而不创建任何资源
- **总览确认仍在**：宁可多按一次 Enter，也不让自动化跳过"人按下扳机"这一步
- `--answers` 可以与 `--resume` 组合（改 `bucketName` 后重跑即可走改名复验流程，无需交互重问答）
- 答案文件**不要提交**、不要公开——里面是您粘贴的凭证

---

## 6. 部署完成后的行动清单（报告也会列）

占位值过校验但不生效的三件事，"填真值→重部署"两连击即可：

```bash
pnpm cloudflare:sync-env && pnpm deploy:production
```

| 待换真值 | 说明 |
|----------|------|
| `VITE_TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY` | 用部署主机名去 Turnstile 生成真实 widget 钥匙 |
| `VITE_CHATWOOT_WEBSITE_TOKEN` | app.chatwoot.com 建 Website Inbox 后粘贴 |
| `RESEND_FROM_EMAIL` | 默认 `noreply@example.com` 只过校验不发邮件 |
| `CREEM_MODE` / 支付产品 id | 既是占位值也过校验，真实产出时替换即可 |
| `ADMIN_EMAILS` | 管理后台 bootstrap 白名单（public、可选）。CLI 默认留空 = 通道关闭；管理员改走远程 D1 手动授予，或在 `.env` 里填逗号分隔邮箱后跑上面两条命令 |

日常运维：

```bash
pnpm db:migrate:remote        # 改了 schema 后同步远程 D1
npx wrangler tail <worker>    # 按需抓日志（cf 不能常驻 tail）
git fetch upstream && git merge upstream/main   # 模板升级 = 客户端自行 merge，CLI 不参与
```

git tag：如果部署后想回滚到某个时刻，`git log --oneline` 里挑版本按需 `git checkout` 即可——**CLI 不代做回滚**。

---

## 7. 停机/拆除（手动，慎重）

CLI **不做任何删除**（防误伤）。要清理就自己手动，两条已知陷阱务必记住（非交互 `cf` 会 `Aborted.` + exit 0——**必须核对输出**）：

```bash
cf d1 delete <db> --force
cf r2 bucket delete <bucket> --force
cf workers delete <worker> --force
gh repo delete <owner>/<repo> --yes     # 需要 delete_repo scope
```

---

## 8. FAQ

- **`npx tanship-cli` 会下载我的产物吗？** 不会——包内只有 dist 编译产物与 README（无模板内容）；Customer 拿模板靠 GitHub 组织邀请那一道墙（CLI 只是一次普通 clone）。
- **`.env` 里是什么？** 您粘贴的凭证 + 3 个 CLI 生成 secret + Cloudflare 工具端变量；gitignored，**绝不入库、绝不进 state**。
- **`--resume` 没找到 state 怎么办？** 会报 "No resumable run found"——从父目录运行（它能扫子目录），或用 `--resume-dir` 指定。
- **R2 撞名**：交互身份会提示您换新名字；`--answers` 身份会把错误写死并指出改文件后重跑 resume。
- **迁移命令卡住**：CLI 不会卡住——按完成标记主动收尾进程。若真看到 "ended without a completion marker"，检查迁移 SQL 与网络，`--resume` 接着跑。
- **为什么部署前 CLI 把 token 写进 `.env`？** 模板的 `loadDeploymentEnv` 让 `.env` 值完全覆盖 shell 环境——空 `CLOUDFLARE_API_TOKEN` 行会**遮蔽**shell 里的 token（E2E 实测踩过）。回填以后，新终端直接 `pnpm deploy:production` 就能跑。
- **命令名/仓库升级**：契约点（模板地址、脚本名、env 名单、§3 Step 5 身份面清单）变化 = CLI 发新版本（见 README 的 Contract points）。
