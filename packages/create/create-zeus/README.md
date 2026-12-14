# create-zeus

交互式生成 Zeus + Vite + TypeScript 项目，提供六类模板：

- `basic-ts`：最小 Zeus Native 应用。
- `application-ts`：Zeus Native 应用，包含 Vitest 测试命令。
- `admin-ts`：带登录态、用户/角色/审计视图的 Admin 起步应用，包含 Vitest 测试命令。
- `web-component-ts`：最小 Zeus Web Component。
- `component-library-ts`：Web Component、React/Vue wrapper、DTS 和组件 manifest 输出。
- `webc-consumer-ts`：消费已发布 Web Components 包的独立应用。

```bash
pnpm create zeus
```

运行后输入项目目录名并选择模板。目标不存在时创建；目标为空目录时直接写入。目标是非空目录时，默认报错并保留全部现有文件，不提供默认覆盖选项。

CI 或脚本可使用非交互参数：

```bash
pnpm create zeus --name my-app --template basic-ts
pnpm create zeus --help
```

`--template` 只接受下方六类内置名称；未知模板在提示前直接报错。

如需替换普通项目目录，必须显式传入 `--force`：

```bash
pnpm create zeus --force
```

选择模板后，CLI 会显示即将被永久清空的绝对路径和不可撤销提示。确认默认是“否”；取消或拒绝确认均保留文件。确认后、实际写入前还会重新检查目标。

以下路径即使使用 `--force` 也拒绝：

- 文件系统根、当前工作目录、用户家目录，以及这些受保护目录的祖先路径。
- 含 `.git` 文件或目录的 Git 仓库根目录，以及 `.git` 元数据路径。
- 目标自身、现有中间路径中的符号链接，包括悬空链接。
- 已存在的普通文件，以及与脚手架模板安装目录重叠的目标。

macOS 固定的 `/var`、`/tmp`、`/etc` 到 `/private/...` 系统目录别名仅可作为父路径使用，并先转换为真实路径检查；不能把这些链接自身作为生成目标。用户创建的链接不属于此例外。

`scaffold()` 内部写入边界也执行同一检查，调用方必须显式传入 `force: true` 才能替换普通非空目录；绕过交互界面不会绕过目录保护。模板名只接受内置名称，不能通过相对路径访问其他模板源。

验证命令：

```bash
pnpm exec vitest run --project unit packages/create/create-zeus
pnpm --filter create-zeus build
pnpm check:create-zeus
pnpm check:create-zeus-packed
pnpm check:create-zeus-candidate --ui-root /path/to/zeus-ui
pnpm check:create-zeus-registry
```

`check:create-zeus` 会为六种模板生成临时项目，运行 TypeScript 检查和 Vite
生产构建。`check:create-zeus-packed` 会打包当前 `create-zeus` 候选 tarball，在仓库外
安装并执行 `--name/--template`，随后从 registry 安装模板依赖并完成类型检查与生产构建。
`check:create-zeus-candidate` 打包当前工作区的 32 个 Core 包、vite-plugin 和
配对的 UI `@zeus-web` 闭包，在仓库外逐个安装六种模板并运行类型检查、生产构建；
报告写入 `temp/create-zeus-candidate/report.json`。CI 在 Linux 和 Windows 上执行。
UI RC 的 Core pin 在发布前可能尚不存在，先用 `check:create-zeus-candidate:prepare
--ui-root /path/to/zeus-ui` 打包/校验 Core tarball 并注入临时 UI checkout，再用
`--candidates temp/create-zeus-candidate/candidates.json` 运行矩阵；release 使用
`--require-pin-match` 拒绝陈旧的 Core/vite-plugin/UI pin。
`check:create-zeus-registry` 分别检查 Core 与 UI 的精确版本，Vite 插件使用独立版本。
它在仓库外逐个生成六种模板，从 npm 独立安装依赖，运行类型检查、构建、
模板测试和 dev / production 浏览器交互。计数按钮必须从 0 更新到 1、2；组件库必须
响应 attribute 更新并保留 slot 内容。仅安装成功或包版本存在不能代替交互验收。

先运行 `pnpm exec playwright install chromium` 安装验收浏览器。本地也可通过
`ZEUS_CREATE_BROWSER_CHANNEL=chrome` 使用已安装的 Chrome。报告写入
`temp/create-zeus-registry/report.json`，包含实际安装版本和解析入口。失败时会保留并打印
隔离项目目录，同时关闭验收浏览器与 Vite 进程。诊断时可传 `--framework-version` 与
`--vite-plugin-version` 覆盖临时项目依赖；发布工作流不传覆盖参数，以验证实际模板。

测试使用真实临时目录、文件、Git 标记和符号链接，并模拟 CLI 确认；不会对真实仓库根或家目录执行覆盖。
