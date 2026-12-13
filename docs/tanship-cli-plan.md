# TANSHIP CLI — `tanship-cli` v1 实施计划(v3,经 OpenCode 二审修订)

> 状态:v3(v1→v2:审查定位盲区与清单;v2→v3:修复 4 处必改 + 收编模板侧前置清单;OpenCode 复扫通过后开工)。
> 参考:https://docs.tanstarter.dev/cli/
> 已实测结案项:`cf d1 create`/`cf r2 buckets create` 用 **`--name`**(位置参数被拒,exit 1),回读 `cf d1 list` / `cf r2 buckets list`;子域走 REST `GET /accounts/{id}/workers/subdomain`;npm 名 `tanship-cli` 可注册;gh sourceInit 分析成立;身份面 13 文件 36 处表全覆盖。

## 0. 目标(一句话)

`npx tanship-cli create` 一条引导式命令,5-10 分钟内完成:**新项目目录就绪 + Cloudflare 资源(D1/R2)创建 + 身份重写 + `.env` 生成 + 本地/远程迁移 + 一次生产部署 + 私有 GitHub 仓库建立并推送**。

### v1 不做(边界)

- 支付 API 自动建品/建价——只引导填 `.env`;Stripe 自动建价留 v2;
- `delete` 一键清理(v2;v1 文档写手动路径);
- GitHub Actions / 自动部署——本项目为方案 B,后续部署 = `pnpm deploy:production`;
- CLI 不参与模板升级:客户仓库 `upstream` 指向模板,升级 = 客户自行 merge。

### 付费墙原则(不可妥协)

付费墙 = **GitHub 组织邀请权限**。CLI 的 clone 只是一次普通 `git clone`,无权限者被 GitHub 拒绝。
**红线:npm 包内绝不内嵌模板内容;绝不内嵌 TANSHIP 自己的任何 token**;只用运行者自己的 gh/git 登录态。

## 1. 已定决策

| 决策 | 结论 |
|------|------|
| 包名 / 命令 | `tanship-cli`,命令 `tanship`(`npx tanship-cli@latest create`) |
| 代码住处 | 独立私库 `TANSHIP-app/tanship-cli`,发布公共 npm 包 |
| `--resume` | v1 内置,进度存 `<project>/.tanship/state.json`(**绝不存 secrets/凭证**) |
| v1 范围 | 资源+身份重写+`.env`+迁移+部署+GitHub 仓,全自动;支付引导填值 |
| 技术栈 | Node ≥22 + TypeScript + `@clack/prompts`;子进程编排 gh / cf / pnpm |
| 工具调用 | **cf 走项目锁定的 `pnpm exec cf`;gh 是系统安装的二进制**(非 npm 依赖),从 PATH 取,Step 0 校验 |

## 🔴 2. 模板侧前置清单(开工前,于模板仓库一次做掉)

> 其中只有 ① 涉及 force push(需用户届时单独点头);②③④ 为普通提交。

### ① 真值清洗 —— 精确配方(在克隆上已实测跑通)

**不要**按"27 个值逐条替换"的字面执行:`--replace-text` 是全历史字面替换,`production`/`test`/`sandbox`/`creem`/`false`/Chatwoot URL/origin/tweet IDs 这类通用词入库会被一起改烂;origin 更不能替(它既是 CLI 身份重写的锚点,也是我们自有部署链的常量)。

**安全思路:敏感值只存在于 `cloudflare.vars.json` 与 `wrangler.jsonc` 两个文件 → 直接把这两个文件从全历史移除,值就没了**(抽查 7 个值=全历史 0 命中)。唯一例外:真实 Ahrefs key 还在 HEAD 的测试夹具里,用表达式替换。

```bash
git filter-repo --force \
  --invert-paths --path cloudflare.vars.json --path wrangler.jsonc \
  --replace-text <expressions.txt>
```

`expressions.txt`(只保留真正需要换内容的):
```
# hUwJ2fOL8ZSbkUitEpMJ7Q 是示例写法,动工时以实际 key 为准
hUwJ2fOL8ZSbkUitEpMJ7Q==>test-analytics-key
# 可选:Google 项目号前缀(仅出现在 deploy-preflight 测试)
771434670475==>000000000000
```

- 明确**不替换**:origin、worker 名、D1 id、`support@tanship.app`(LICENSE 有意保留)、tweet IDs、通用词;
- `--force` 不能忘(仓库非 fresh clone);
- 清洗后验证:`git log --all -S <敏感值>` 逐项 + `git rev-list --all --objects \| rg "cloudflare.vars.json\|wrangler.jsonc"` 应为 0;HEAD/工作区同步改写,无需额外 commit;未跟踪的 `.env`、本地 vars.json 原样保留;origin 被自动移除后重挂;
- 洗后旧 SHA 再成 GitHub 孤儿对象,沿用"公开前 GC 检查"清单。

### ② Google 认证真正可选化(模板一致性 bug)

- `scripts/cloudflare-env.mjs`:`GOOGLE_CLIENT_ID` 加入 `REQUIRED_PUBLIC_ENV_NAMES` 排除表;`GOOGLE_CLIENT_SECRET` 从必填 secrets 豁免(三个核心 secret 的 ≥32/互异校验保留);加**配对校验**:只填一边 = 报错;
- 已静态追证(cf 1.0.0-beta.13):客户端解析允许空字符串(仅过滤 null);**但**全 11 个 `bindings.secret()` 都编入 `secrets.required`——required 名字缺席 = 新 Worker 首部署硬失败("required secrets have not been set"),老 Worker 走继承也过不去(API 10057)。若空值真被服务端拒,**绝不能省略该行**——改写为非空占位(如 `GOOGLE_CLIENT_SECRET="disabled"`,运行时因 CLIENT_ID 为空仍关闭 Google,无副作用);服务端收不收空值 = E2E 第一轮(新 Worker + Google 留空)天然实测,首轮盯此点;
- `src/tests/cloudflare-env-sync.test.ts` 补两个用例:全空通过 / 单边报错;`.env.example` 注释已是 optional,不动;
- **契约定型,必须在 CLI E2E 之前落地。**

### ③ `.tanship/` 进模板 `.gitignore`

否则 Step 9 的 `git add -A` 会把 state.json 提交进客户仓库。

### ④ README First Deployment 顺序 + AGENTS.md 怪癖记录

- README 部署章节第 2 步 `pnpm db:migrate:remote` 目前在 `cp .env`/sync **之前**——fresh clone 会撞"缺 vars.json",调到之后;
- 两条新怪癖记入 `src/server/AGENTS.md` CLI notes:**① fresh clone/项目目录内任何 cf 命令都会评估 `cloudflare.config.ts`,缺本地 vars.json 即挂(先写 `{}` 占位可过);② `cf d1 migrations apply` 完成后进程不退出**(见 §3 Step 7 注)。

## 3. CLI 流程(每步:动作 → 命令 → 失败处理)

> **牢规则:所有子进程调用显式注入 `CLOUDFLARE_ACCOUNT_ID` / `CLOUDFLARE_API_TOKEN`**(原生 cf 不自动读 `.env`);校验输出关键字,**不只看 exit code**。

### Step 0 前检
- node ≥22、pnpm、git、`gh auth status`、`CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID`;缺失 = 指路,不代装。

### Step 1 问答收集(`@clack/prompts`)
- 项目名(=目录名=Worker 名=仓库名,可逐项覆盖);D1 名、R2 桶名;
- GitHub 仓库归属(用户/组织;私库);
- 支付 provider(默认 `creem`);**必粘贴**:`RESEND_API_KEY` + 激活 provider 的密钥与其公开 ID;
- **同轮显式收集**:`CONTACT_TO_EMAIL`(sync 与 deploy-check 双必填,示例为空)、`RESEND_FROM_EMAIL`(默认 `noreply@example.com` 只过校验、发不出信——要么收,要么进收尾行动清单);
- 创建任何资源前展示总览,一次确认。

### Step 2 clone + remote 编排
- `gh repo clone TANSHIP-app/tanship-template <dir>`;失败(404)= 提示"未获模板访问权";
- `git remote rename origin upstream`(HTTPS;origin 留给 Step 9 的 gh 自建——sourceInit 无条件 `git remote add origin`)。

### Step 3 安装 + 占位 vars 文件
- `pnpm install`;
- **若 `cloudflare.vars.json` 不存在则写入 `{}`**:fresh clone 的目录里任何 cf 命令都会评估 `cloudflare.config.ts`(静态 import 该文件),缺文件=全部挂死(已实测);`{}` 占位可让 cf 命令通过——文件本就被 gitignore,Step 6 的 sync 会覆盖为真值,部署侧另有同步闸门兜底。

### Step 4 创建 Cloudflare 资源
- D1:`cf d1 create --name <db>` → 回读 `cf d1 list`;已存在 = 复用;
- R2:`cf r2 buckets create --name <bucket>`;**桶名全局唯一**——"已存在"区分:本账号已有 = 复用;名字被占 = 强制客户改名重走本步;
- KV 不创建。

### Step 5 身份重写(全清单 = 必改项;**找到即改,找不到即报错**;改完**残留扫描**:模式精确到 `tanship-template-1`/origin URL/D1 id/worker 名,**不得用裸 `pang3fan`**(依赖包名 `@pang3fan-creator/analytics-kit` 不可误伤);命中即 fail)

> **2026-12-13 模板重构后修订**:模板把 Cloudflare 资源身份搬进 `.env`(`scripts/cloudflare-resources.mjs`),`cloudflare.config.ts` 与部署脚本不再携带字面量。下表 1/2/3/4/5/7/13 行已失效;8/9 行只剩 D1 id;存活项为 6(改成 Step 6 写四个 `CLOUDFLARE_*`)、8、9、10、11、12,共 6 个文件。**以 `README.md` Contract points 的表为准。**

| # | 位置 | 内容 | 备注 |
|---|------|------|------|
| 1 | `cloudflare.config.ts` | worker 名、DB 名+id、R2 桶名 | |
| 2 | `scripts/cloudflare-env.mjs` | `PRODUCTION_BASE_URL` | |
| 3 | `scripts/build-cloudflare.mjs` | `PRODUCTION_BASE_URL` | |
| 4 | `scripts/deploy-check.mjs` | worker/db 名、db id 常量 | 预检硬比较 |
| 5 | `package.json` | `db:migrate:*` 的 D1 id | |
| 6 | `.env` | `VITE_BASE_URL`、`CLOUDFLARE_DATABASE_ID`、生成的 secrets | **Step 6 生成**(Step 5 时点尚不存在——不套"找不到即报错") |
| 7 | `src/tests/cloudflare-build.test.ts` | origin 断言 | |
| 8 | `src/tests/cloudflare-env-sync.test.ts` | origin fixture | |
| 9 | `src/tests/deploy-preflight.test.ts` | 名/id fixtures | |
| 10 | `README.md` | worker/db 名、origin、tail 名 | |
| 11 | `src/server/AGENTS.md` | 示例桶名、tail 名 | |
| 12 | `src/tests/analytics-host.test.tsx`、`auth-handler-identity.test.ts` | origin fixtures | **必改**(扫描可直接命中) |
| 13 | `scripts/deploy-production.mjs` | tmp 前缀等装饰常量 | **必改**(改动很小) |
- 新 origin = `https://<worker>.<子域>.workers.dev`(子域查 REST `GET /accounts/{id}/workers/subdomain`;未注册子域的账号先注册,否则部署失败;Dashboard 兜底);
- 动工实测:fresh clone 下 Step 4/5 各 cf 命令在 `{}` 占位下的真实行为按实测收尾;
- (可选 v2)身份收敛到单处常量供测试引用。

### Step 6 生成 `.env` 并同步
- `cp .env.example .env` 后写入:
  - `VITE_BASE_URL` = 新 origin;
  - **模板 2026-12 起**:`CLOUDFLARE_WORKER_NAME` / `CLOUDFLARE_DATABASE_NAME` / `CLOUDFLARE_BUCKET_NAME` 必填(空值 = 资源校验失败,`cloudflare.config.ts` 解析出空名);`VITE_BRAND_NAME` 写成项目名,否则客户站点保留 `.env.example` 的 `TANSHIP Template` 品牌;
  - 自动生成 3 个独立 secret(`BETTER_AUTH_SECRET`/`NEWSLETTER_TOKEN_SECRET`/`CONTACT_FORM_SECRET`,crypto 随机 ≥32、互不相同);
  - 激活 provider:密钥(Step 1 粘贴)+ 该 provider 公开 ID;
  - 未激活 provider:**secret 与其公开 ID 一起占位随机值**(sync 的 REQUIRED 清单含三家全部公开名);安全依据:webhook/上行仅在 provider 激活时进入代码路径,占位永不进路径;
  - `GOOGLE_CLIENT_ID/SECRET`:启用者粘贴真值;不启用者**留空**(②修完后的行为:按钮自动隐藏);
  - `TURNSTILE_*`/`CHATWOOT_*` 未填 = 占位 + 进收尾行动清单;
- `CLOUDFLARE_ACCOUNT_ID` 顺手写入 `.env`(与模板 `.env.example` 口径一致);若 `CLOUDFLARE_API_TOKEN` 只存在于终端环境,收尾报告提醒写入 `.env`,日后新开终端可直接 `pnpm deploy:production`;
- `pnpm cloudflare:sync-env`(此步同时把 `{}` 占位覆盖为真值)。

### Step 7 迁移(⚠️ cf 迁移命令完成后**进程不退出**——已实测,beta.13/14 同,连"无迁移可跑"也挂)

> **2026-12-13 复验(cf 1.0.0,模板 12-10 起锁定该版本)**:**挂起已消失**。真实 D1 上实测四个场景——远程 9 个待跑 3.0s、远程无迁移 1.1s、本地 `--local` 1.9s、Nonexistent id 报错退出 787ms;三个成功场景的耗时都**低于 5s 静默窗**,说明是进程自己退出而非被 SIGTERM。裸调用 `pnpm exec cf d1 migrations apply <id>` 1.234s 退出码 0。标记检测机制**保留**作为回归兜底。证据:`test/e2e/cf-1.0.0-migrations-2026-12-13.log`。另:`--dir` 在 1.0.0 已存在(默认 `./migrations`),`--remote` 仍不存在。

- **用异步 spawn**:监听完成标记(JSON 数组收尾 / `No migrations to apply`)+ 完成后主动 SIGTERM;**禁用 `--quiet`**(它把完成输出也吞掉);`--local` 与 `--remote` 同防;
- 顺序:`--local`(`--persist-to .cloudflare/state`)→ `--remote --dir migrations`(**先于首次部署**);
  - **⚡ E2E 实测修正(2026-10-11):cf beta.13 无 `--remote`/`--dir` 参数面**(报 `Unknown argument: remote`,cli 仓库 test/e2e/e2e-round1-resume.log:81)——真实命令与模板 `db:migrate:remote` 一致:`cf d1 migrations apply <id>`(裸前进即远程);CLI 已按此对齐;
- 前提:Step 5 已改掉 `package.json` 的 D1 id。

### Step 8 部署
- `pnpm deploy:production`(预检 → 同步检查 → build → `cf deploy --prebuilt --mode production --secrets-file`)。

### Step 9 提交 + GitHub 私有仓库(按 gh 源码行为)
- 先查 `git config user.email` **和 `user.name`** 存在(缺=引导设置);
- `git add -A && git commit -m "chore: initialize project with tanship-cli"`(否则 `gh --push` 只推旧 HEAD);
- `gh repo create <owner>/<name> --private --source . --remote origin --push`;
- 随后 `git push -u origin main` 建跟踪;
- `upstream` 已在 Step 2 备好(HTTPS)。

### Step 10 收尾报告
- 站点 URL、仓库 URL、资源清单;
- **行动清单**:填真值项(TURNSTILE/CHATWOOT/RESEND_FROM_EMAIL 默认值提示等)+ 重跑 `sync-env` + 再部署;升级(upstream merge);清理(手动路径与命令,注明非交互需 force + 查输出);
- **报告只列密钥名字,永不回显值**。

## 4. `--resume` 与 state

- `<project>/.tanship/state.json`:`{ step, answers(**不含任何 secret/凭证**), createdResources }`;粘贴的凭证只落 `.env`(本被 ignore);
- `.tanship/` 已由模板侧前置 ③ 加入 `.gitignore`;
- 重试幂等:D1 已存在 = 回读复用;R2 本账号同名 = 复用 / 全局被占 = 强制改名;
- `--dry-run`:只跑 Step 0/1,零创建。

## 5. 仓库与发布

- 新私库 `TANSHIP-app/tanship-cli`:`src/`(steps/rewrite/env/secret/state)+ `test/`(vitest,子进程 mock:含"迁移挂起→标记检测→SIGTERM"用例)+ README;
- **开工即发 `0.0.1` 占名**(公共包;npm 2FA/OTP);
- 独立 semver;契约点(模板仓库地址、脚本名、env 名清单、配置结构、§3 Step 5 全清单)写入 CLI README,契约变化 = 同步发版。

## 6. 测试与验收

- 单测:重写器(快照 + 找不到即报错 + 残留扫描)、`.env` 渲染、占位规则、state.json(验证不含 secret)、子进程 env 注入、**迁移挂起处理**;
- **E2E(主要成本)**:真实资源全流程,**严格串行**(逐轮跑、测后清干净,再进下一轮——内存规矩;每轮资源名带唯一后缀防清理失败互相污染);2-3 轮;
- 清理注意:cf 删资源非交互会 `Aborted.`+exit 0 → 强制标志 + 查输出;`gh repo delete` 需 `delete_repo` scope;
- 验收工件:一条新命令从零到"部署完成+仓库就绪"的可复跑日志;**CLI 的第一次 E2E 由 OpenCode 验收**。

## 7. 风险与开放点(已结案项打勾存档)

| 风险 | 处置 |
|------|------|
| 模板历史含真值 | §2① 精确配方清洗(force push 单独点头) |
| ~~cf 命令参数形态 / 回读~~ | ✅ 结案:`--name` 必用,`cf d1 list`/`cf r2 buckets list` 回读 |
| ~~workers.dev 子域通道~~ | ✅ 结案:REST 端点存在;**新风险**:未注册子域的账号须先注册 |
| ~~npm 名占用~~ | ✅ 结案:`tanship-cli` 可注册;开工先发 0.0.1 |
| ~~fresh clone 下 cf 是否读项目配置~~ | ✅ 结案:**读**,缺 vars.json 即挂 → Step 3 占位 `{}` |
| `cf d1 migrations apply` 完成后不退出 | 异步 spawn + 完成标记 + SIGTERM;不要 --quiet |
| 空字符串 secrets file 是否被 cf 接受(Google 可选化) | 客户端允许;服务端未实测 → E2E 第一轮天然实测;**万一被拒:补非空占位(disabled),绝不省略行**(required 缺席 = 部署硬失败) |
| R2 桶名全局唯一 | 双分支:本账号复用 / 被占强制改名 |
| 残留扫描误伤依赖名 | 模式精确(禁裸 `pang3fan`);表内全部必改 |
| 模板契约将来变化 | 契约点 + 身份面全景表(§3 Step 5)对账 |

## 8. 工作量评估

- 代码 ≈ 500-700 行 TS(编排 + 全清单重写器 + 生成器 + state + 残留扫描 + 迁移挂起处理);
- 成本大头:模板侧前置 4 项(清洗 force push 一次)+ 真实资源 E2E **串行** 2-3 轮 + 首次 npm 发布;
- 预计 **1-2 个工作日量级**;难度中等,无未知技术面。
