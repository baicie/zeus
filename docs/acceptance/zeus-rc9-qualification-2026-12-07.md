# Zeus 0.2.0-rc.9 资格状态

日期：2026-12-07
候选：Core `289a5eec` / UI `f3326dfa` / Terminal `7dce4368`
运行时：Node `v24.16.0`、pnpm `10.34.3`
结论：**NO_GO**

本文件只记录实际执行过的检查。状态由证据计算，不由编辑本文件升级。

## 1. 门禁

| 门禁                           | 状态     | 证据                                                                                                                     |
| ------------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------ |
| G0 基线                        | PASS     | 三仓 main SHA 与 tree 已冻结；本分支只追加设计与工具                                                                     |
| G1 Core audit / SBOM / pairing | PASS     | high/critical 0；SBOM 81 components / 25 runtime deps；`release pairing records passed`                                  |
| G1 Core registry               | **FAIL** | `0.2.0-rc.9` 在 32 个固定包上 **0 found / 32 NOT_FOUND / 0 UNKNOWN**                                                     |
| G2 UI rc.9 闭包                | **FAIL** | UI manifests 与 `@zeus-js/*` 仍为 `rc.8`；切 `rc.9` 后安装报 `ERR_PNPM_NO_MATCHING_VERSION @zeus-js/compiler@0.2.0-rc.9` |
| G3 Terminal 新闭包             | NOT_RUN  | 依赖 G1 registry 与 G2；当前只能验证 rc.8 闭包                                                                           |
| G4 O03 原生重连                | NOT_RUN  | deterministic 覆盖存在；原生同 tab 真实验收未完成                                                                        |
| G5 L03 联合 trace              | PARTIAL  | 真实模型 5/5×3 与真实 SSH e2e-12 各自通过；尚无同一 correlation id 贯穿 model/tool/SSH/surface/refresh                   |
| G6 三平台                      | PARTIAL  | macOS 资源卡与 e2e-12 PASS；Windows/Linux qualification 因声明缺口为 PARTIAL                                             |
| G7 发布预检                    | **FAIL** | `release:rc-dry-run` NO_GO，三项见 §3                                                                                    |

## 2. Registry 实态

对 `scripts/release.config.ts` 中 32 个固定包逐个执行
`npm view <pkg>@0.2.0-rc.9 version --json --registry=https://registry.npmjs.org`：

```text
found=0 missing=32 unknown=0
```

`npm view @zeus-js/compiler dist-tags` 的 `rc` 仍是 `0.2.0-rc.8`。
因此 Core rc.9 从未发布，UI 不能从 registry 安装 rc.9 的 Core pins。

这不是“同名 digest 不一致”的 `PUBLISHED_MISMATCH`，而是版本不存在。
按设计 §3.2，它允许进入候选准备，但不允许把 UI/G3 写成 PASS。

## 3. Strict dry-run

```bash
pnpm release:rc-dry-run --mode release-strict \
  --core-commit 289a5eec200799d151cd8d934f516711930b6183 \
  --ui-root ../zeus-ui \
  --ui-commit f3326dfa35cd29bbd87baf1cab54e86cedd2f754 \
  --version 0.2.0-rc.9 --skip-registry
```

输出 NO_GO：

1. Core checkout 不在候选 SHA；
2. UI manifests 是 `0.2.0-rc.8`，计划切 `0.2.0-rc.9`；
3. `@zeus-web/zeus-compat` peer 固定 `@zeus-js/zeus@0.2.0-rc.8`。

## 4. 已实现的资格工具

`scripts/release/rc9-evidence-reducer.ts`：

- `validateEvidenceRecord`：schema、verdict、platform、40 位 SHA、attempt、非空
  assertions 逐项校验；
- `reduceEvidence`：缺记录、`FAIL`、`NOT_RUN`、必需断言失败、`not run/missing/
unknown/secret unavailable` note、重复 id、非法记录一律不能 PASS；
- `classifyRegistry`：`PUBLISHED_MATCH` / `PUBLISHED_MISMATCH` / `NOT_FOUND` /
  `UNKNOWN` 四态；缺 integrity 不得判 match；
- `probeRegistry`：只读 `npm view`，404 与网络/认证错误分开。

测试：`scripts/release/__tests__/rc9-evidence-reducer.spec.ts`，13/13 通过。

## 5. 解除阻断的唯一顺序

设计 §11.2 的 DAG 不能跳过：

```text
Core rc.9 发布或提供候选 tarball feed
  -> UI 切 rc.9、重钉所有 @zeus-js/*
  -> UI pack 11+ tarball
  -> Terminal 重建 vendor + lockfile
  -> 三平台与真实模型联合取证
```

当前缺的是第一步的授权：`npm publish`、Tag、dist-tag 均未执行，也不应在本轮执行。

## 6. 状态

`NO_GO`。技术工作已推进到“只差 Core rc.9 发布授权”的位置：
其它仓库的版本号、tarball 和 Terminal 消费闭包都依赖这一个不可跳过的输入。

## 7. 授权后的发布复核（2026-12-07）

用户已明确授权发布。执行前三项复核，全部阻断：

### 7.1 npm 认证不可用

```text
$ npm whoami --registry=https://registry.npmjs.org
npm error code E401
npm error 401 Unauthorized - GET https://registry.npmjs.org/-/whoami
```

`~/.npmrc` 中虽有 `//registry.npmjs.org/:_authToken`，但该 token 已被拒绝；
`//127.0.0.1:4874/` 的本地 registry 也不在监听。没有可用发布凭据，
`npm publish` 不能执行。

### 7.2 pairing 记录与 UI 提交自相矛盾

`meta/release/pairing/v0.2.0-rc.9.json` 声明：

```text
uiVersion: 0.2.0-rc.9
uiCommit:  62f75be750d05bcccdde5fdf8ec94bc8590da4de
```

但该 commit 的 `package.json` 实际是：

```text
root version: 0.2.0-rc.8
@zeus-js/zeus: 0.2.0-rc.8
```

当前 UI main `f3326dfa` 也是 `rc.8`。因此 pairing 记录的 `uiVersion` 与它所
指向的 UI 提交不一致。按 ADR-RC9-002，这属于 source/version mismatch，
不能靠发布后 read-back 修复，也不能直接覆盖同名版本。

### 7.3 native 预检缺产物

```text
$ pnpm release:precheck
Error: Command failed: pnpm check:native-binaries
```

本地 worktree 没有 8 平台 native 产物；该门禁需要 CI matrix 的构建结果。

### 7.4 结论

本轮**未执行** `npm publish`、Tag、dist-tag 或部署。发布需要先：

1. 在具备有效 `NPM_TOKEN` 的受控环境（CI secret）执行；
2. 修正 pairing：要么新建一个与该 UI 提交/版本一致的 Core RC 版本，要么使用
   现有 amendment 流程，禁止手改后直接发布；
3. 由 CI 构建并上传 native 产物后重跑 `release:precheck`。

状态仍是 `NO_GO`，但阻断已从“未授权”变为“凭据与 pairing 数据不一致”。
