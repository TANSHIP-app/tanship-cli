# AGENTS.md — guidance for AI agents working in this repository

> 受众：在此仓库打开、审查或 extending `tanship-cli` 的任意 AI agent（OpenCode / pi / Claude 等）。
> 业务背景与对外契约见 `README.md` 与 `docs/tanship-cli-plan.md`；**本文件只写工作规则与已证事实**，
> 不写营销文案。大小写规范：文件名固定全大写 `AGENTS.md`。

## 项目一句话

CLI 把 `TANSHIP-app/tanship_template_1` 的一个私有克隆，在一条引导命令里变成已部署、资源就绪、仓库私有的客户项目：
Cloudflare D1/R2 → 13 文件身份重写 → `.env` → 迁移 → 首次生产部署 → 私有 GitHub 仓库。
Node ≥22 + TypeScript（NodeNext, strict）+ `@clack/prompts`（运行时依赖仅此一个）。

## 硬规则（红线——被测试/设计双重锁定，任何 agent 修改不得破坏）

1. **包面**：`files: ["dist", "README.md"]`。**绝不**把模板内容或任何 TANSHIP 自有 token 加进 npm 包。
2. **秘密只落 `.env`**：`.tanship/state.json` 只存进度与非秘密答案——`assertNoSecrets`（src/state.ts）会在任意深度拒绝
   匹配 KEY/SECRET/TOKEN/PASSWORD/CREDENTIAL 形状的键。别试图绕过它。
3. **两条输入路径一个校验**：交互问答与 `--answers` 回放**都必须**走 `src/names.ts`（单一事实源）。本地内联正则 = 漂移，
   曾被审查抓住（第三轮）。
4. **身份重写 = 精确字面量规则**（src/identity.ts，13 文件清单；README 见 Contract points）。克隆里找不到模式 = 硬错误
   （“模板契约变了？”），只有标 `optional` 的规则例外（如模板 README 可能不存在的桶名提及）。
5. **残留扫描**模式只允许精确字面量：worker 名 / D1 id / origin 主机。**禁止裸 `pang3fan`** ——依赖名
   `@pang3fan-creator/analytics-kit` 会被误伤（计划明文禁令）。
6. **每个 cf 子进程显式注入 `CLOUDFLARE_ACCOUNT_ID` / `CLOUDFLARE_API_TOKEN`**（src/proc.ts `cfEnv`）——原生 cf 不读 `.env`。
7. **绝不只信 exit code**：非交互 `cf` 的破坏性命令会 `Aborted.` + **exit 0**（模板 AGENTS.md 记录的陷阱）。看输出标记。
8. **`cf d1 migrations apply` 完成后不退出**（beta.13/14 两次实测，零迁移也一样）。只允许 `src/migrate.ts` 的标记检测路径
   跑迁移（JSON 数组收尾 / "No migrations to apply" + 静默窗 + SIGTERM→SIGKILL；**禁用 `--quiet`**——它把完成输出也吞掉）。
9. **remote 迁移形态 = 裸前进**：`pnpm exec cf d1 migrations apply <id>`（**没有** `--remote`，**没有** `--dir`——beta.13 会报
   `Unknown argument`，E2E r1 实测）；local 分支才加 `--local --persist-to .cloudflare/state`。
10. **模板 `loadDeploymentEnv` 让 `.env` 完全覆盖 shell 环境**：空 `CLOUDFLARE_API_TOKEN` 行会**遮蔽**终端 token（E2E r1 实测，
    修例 = Step 8 部署前 CLI 自动回填 token 进 `.env`）。别把这个防线删掉。
11. `--resume` 与 `--dry-run` 互斥，守卫在 `src/cli.ts`（resume 碰真资源，没有可模拟的问卷）。
12. **`--answers` 回放必须保留总览确认**——自动化不能跳过“人按下扳机”。未知 CLI 参数一律出警告，**绝不静默吞掉**
    （`--dryrun` 打字错不能静默变成真建资源，第三轮审查抓的回归）。

## 已证外部怪癖（改脚本前先想起来）

- **模板侧 GOOGLE 配对门**：`GOOGLE_CLIENT_ID` 与 `GOOGLE_CLIENT_SECRET` 要么双要么双空，单边 = sync 拒绝。
  曾经的“非空占位 `disabled`”方案被模板 ②（配对校验）推翻——**现在语义 = 关闭即双空**；部署侧 secrets 文件由模板
  `buildSecretsContents` 按全量名单生成（空值也在，required 名绝不缺席），E2E r1 证明空值服务端也收。
- **npm 发布必打官方源**：`--registry https://registry.npmmirror.com` 只读不能 publish；发布流程带
  `--registry https://registry.npmjs.org`。首包会先落一个 `0.0.0-stage` 审核暂存 stub，几分钟后真版本上挂 latest——正常，不是抢注。
- **路径拼接全走 `node:path`**（isAbsolute / resolve）——字符串缝 Windows 盘符路径会被重新定 scope（第二轮审查修过）。
- **clack 的 defaultValue 不复查**：validate 先跑、default 在 finalize 才替换。任何新 text 提问都必须进
  `collectAnswers` 收尾的 final-grid 复验（结果侧封死空提交越线）。
- **resume 的改名必须 merge 回 state 并写盘**（runResumeFlow）——只放 collected 的答案 pipeline 读不到，
  会把“改 bucketName 重跑”变死循环（P1 修复的教训）。

## 工作约定

- **测试只跑定向**：`pnpm exec vitest run test/<name>.test.ts`——本仓库政策**不跑一键全量**（主人硬规则）。
  新子系统/新修复**测试先行**（先写失败用例再实现）；单测必须子进程/网络全 mock。
- **真实资源 E2E**：`test/e2e/` 下 expect 驱动 + 日志工件（工件入库，`test/e2e/*.log` 被 .gitignore 的
  `!test/e2e/*.log` 白名单收着）。串行、一轮一清。**那些 log 是审查证据链的一部分，不要乱删**。
- **类型检查保持绿**：`pnpm exec tsc --noEmit`；`strict` + `noUncheckedIndexedAccess` 开着——数组下标注意判空（索引可能 undefined）。
- **dist/ 是构建产物**（`pnpm build` 由 `prepublishOnly` 带跑），不要手改；发布用 `npm publish --registry https://registry.npmjs.org`。
- 审查修复照惯例**带回归用例同 commit**（git history 的 fix(review-*) 系列是模板）。

## 模块地图（单行图）

- `src/index.ts` — 薄入口：parse → guard → 派发 create / resume
- `src/cli.ts` — 参数解析与组合门（未知参数警告；resume×dry-run 拒绝；`--resume-dir` 用 node:path 解析）
- `src/flow.ts` — 线性流程 Step 0→10；resume 幂等守卫；resume 改名 merge 回 state
- `src/proc.ts` — 子进程 helper + `cfEnv` 凭证注入
- `src/preflight.ts` — Step 0 六关
- `src/prompts.ts` — clack 问答 + 总览 + final-grid 复验
- `src/answers.ts` — `--answers` 文件加载与校验
- `src/envfile.ts` — `.env` 渲染、secret/占位生成、provider 配置映射
- `src/names.ts` — 名字校验单一事实源（pattern / 63 上限 / 桶 3–63 / GH handle / email）
- `src/identity-core.ts` / `src/identity.ts` — 身份面常量、重写规则 + 引擎、残留扫描
- `src/resources.ts` — D1/R2 ensure+回读+解析、workers.dev 子域 REST
- `src/migrate.ts` — 挂起迁移处理
- `src/deploy.ts` — 首次部署 + origin 探活轮询
- `src/github.ts` — git 身份、提交、私仓创建（含 origin 已存在跳过 create 的幂等）
- `src/state.ts` — state.json（无秘密守卫）
- `src/report.ts` — 收尾报告（只报名字，永不回显值）
- `test/e2e/` — 真资源 E2E：expect 驱动脚本 + 日志工件

## 外部仓库事实（不要在本仓库重复定义）

- 模板仓库 `TANSHIP-app/tanship_template_1` 的契约点与 identity 面全景表 = `README.md`（Contract points 节）。
- 模板自身有 `AGENTS.md`（根）与 `src/server/AGENTS.md`（cf CLI notes）——它的 changement 由模板仓库侧负责，
  本 CLI 通过 README 契约表对账，**不在此复制模板内容**。
