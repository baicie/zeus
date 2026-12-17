# Terminal 命令输入预测

评审稿 · 2026-12-09。依据 Terminal `main@dbc677a4`。本稿供产品和 DS 评审，以下交互、接口和延迟数字均为拟议设计或验收目标。

## 建议采用的交互

**用户打字时，光标后显示一条可接受的命令后缀。** 在行尾按 `→` 把后缀填入当前行，按 Enter 执行当前行。空提示符的「建议下一条命令」由用户主动发起。右侧 AI 助手负责解释、追问和生成新命令。首版建议先在 macOS 本机 zsh 验证这三个动作。[Terminal 对话侧栏设计](./README.md)

| 我在做什么                                                  | 终端如何回应                                                                                                                                                                                           | 下一次按键                                                                                      |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| 在项目目录输入 `git sta`                                    | 如果同一目录近期用过 `git status --short`，光标后以次要文字显示 `tus --short`。本地完成，即使没配模型也能用。                                                                                          | 在行尾按 `→` 接受后缀。可以继续改为 `git status`，再按 Enter 运行。继续打字则按新前缀重新匹配。 |
| 刚运行 `git status --short`，在空提示符里想知道接下来做什么 | 通过命令面板选择「建议下一条命令」。如果同一目录以往常接 `git diff --stat`，可以推荐它，标明来自历史。启用模型时，也可从本机生成的候选中挑选。退出码只能说明上次命令是否成功，不能证明工作区存在改动。 | 用户主动选中才填入编辑行。在空提示符直接按 Enter 仍是提交空行。                                 |
| 正在写陌生的命令，候选里都没有想要的                        | 同一个右侧 AI 助手提供「起草命令」，展示这次选择带入的上下文。用户可解释意图、查看回答并复制草稿。                                                                                                     | 用户自行粘贴、检查和运行。草稿沿用现有审批与复制入口。                                          |
| 正在用 Vim、输入密码、使用串口或处于无法识别的远端提示符    | 原有输入和按键照常工作。支持原生预测的 shell 可继续使用自己的提示。                                                                                                                                    | 不增加按键处理，不记录此处输入，不发模型请求。                                                  |

只显示一条行内建议。默认保留 Tab 的 shell 补全、上下键的历史导航和行中的光标移动。Esc 可收起本次提示；在没有提示、自定义键位或 vi 命令模式下交回原按键。组合输入期间由输入法处理按键，中文上屏后才重新匹配。亮色模式使用可辨识的次要文字，暗色使用对应的明亮灰色。可关闭提示，读屏用户按需听取建议全文与来源。

这一交互有成熟参照。fish 会按历史、补全和合法路径显示淡色后缀，行尾可用右方向键接受。PowerShell 的 PSReadLine 可分别使用历史或插件提供候选，原有 Tab 补全仍然可用。[fish 交互说明](https://fishshell.com/docs/current/interactive.html#autosuggestions) · [Microsoft PSReadLine 预测](https://learn.microsoft.com/en-us/powershell/scripting/learn/shell/using-predictors?view=powershell-7.5)

## 当前代码能直接复用什么

| 现有位置（相对 Terminal 仓库）                                                                                                    | 现场情况                                                                                                                                                         | 接入决定                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `packages/frontend/src/hooks/command-completion-matching.ts`、`components/terminal-completion/terminal-completion-overlay.tsx`    | 已有匹配逻辑、静态子命令和列表控件。路径匹配会读取本机目录。                                                                                                     | 复用适合的静态候选和排序规则。远端上下文不查询本机目录。                                                                       |
| `features/terminal/components/terminal-container/use-terminal-completion.ts`、`hooks/command-completion-terminal.ts`              | 前者的 `select` 调 `term.write(item.text)`；后者也向输出缓冲写转义序列和文本。当前主工作台未找到调用该补全 Hook 的生产入口。定位辅助还假定固定 9×18 像素单元格。 | 这些函数能改变屏幕，无法证明 shell 的可编辑缓冲区已改变。首版由行编辑器绘制、插入并回显，随字体、缩放和字符宽度自然布局。      |
| `src-tauri/src/session/shell_startup.rs`、`shell_integration.rs`，前端 `features/terminal/services/terminal-shell-integration.ts` | 本地 Bash/Zsh 已有会话级启动包装和 prompt 钩子。OSC 133/7 给出部分阶段、工作目录和退出状态。前端初始 `phase='prompt'`，现有钩子也未提供逐编辑的可信缓冲和光标。  | 沿用本地包装，在用户 rc 加载之后注册可撤销的 zsh 编辑适配。收到 OSC 只用于呈现或失效，远端输出不能申请模型调用或取得输入权限。 |
| `service/database/command-history.ts`、`service/ssh.ts`                                                                           | SQLite 有主机和会话字段，无主机参数的查询读取全库。现有 `saveCommandHistory` 不能作为每条交互 Shell 命令均已入库的证据；记录也没有目录字段。                     | 首版只在内存维护经过筛选的本会话历史及同目录转移记录。以后使用持久化历史时显式限定主机、来源和保留期限。                       |
| `hooks/terminal-input-registration.ts`、`features/terminal/components/terminal-container/use-terminal-instance.ts`                | 现有 `onData/onBinary` 承担正常输入，连接前可排队，已注册 xterm 快捷键与粘贴策略。                                                                               | 不在按键转发上等待模型，不将建议放入待连接队列。普通粘贴、广播、分屏和原有快捷键维持自己的契约。                               |
| `features/ai/ai-runner.ts`、`src-tauri/src/ai/mod.rs`、`transport.rs`，以及既有 `draft-command`                                   | 现有模型配置、Rust vault、已批准上下文字节验证、终点校验、取消和分阶段工具能力都可复用。                                                                         | 明确请求模型排序时复用上述入口和同一执行容量。新增无工具的排序动作，响应只选择候选 ID。右栏模型忙时仍可用本地预测。            |

上表未写前缀的前端路径均相对 `packages/frontend/src/`。已有代码可在基线复核。[终端组件](https://github.com/baicie/terminal/tree/dbc677a4aef1fe0c86922095b5c1e0a1f954d6fc/packages/frontend/src/features/terminal/components/terminal-container) · [历史数据库](https://github.com/baicie/terminal/blob/dbc677a4aef1fe0c86922095b5c1e0a1f954d6fc/packages/frontend/src/service/database/command-history.ts) · [模型入口](https://github.com/baicie/terminal/blob/dbc677a4aef1fe0c86922095b5c1e0a1f954d6fc/src-tauri/src/ai/mod.rs)

## 候选从哪里来

**本地层。** 同一会话维护最多 128 条可推荐记录。仅在受支持的顶层编辑器明确提交命令且取得匹配的完成状态后更新。首版保留成功的单行常用命令，先匹配当前前缀，再按同目录、最近使用和频次排序。空行的「下一条」使用相同目录中实际发生的相邻命令对；首次使用或样本不足时回到可说明来源的固定模板，允许无建议。工作目录仅在本机作分组。私密会话、显式隐藏历史、前导空格、含敏感参数及无法可靠识别的语法均跳过收集，连日志也不记录原文。

**模型层。** 第一版由用户点「用 AI 建议」，选定配置后预览实际发送的字段。本机先取最多 6 个候选。传给现有 Provider 的内容为 shell 家族、补后缀或猜下一步、上条操作类别、成功/失败/未知，以及候选的受控动作类别和「同目录」「最近用过」等标签。每个 ID 在本次请求内分配。原始工作目录、主机名、完整历史、终端滚屏、环境变量和正在键入的字面参数均留在本机。模型可以选一个 ID，也可以放弃。候选表固定后，用户继续输入会立即作废该次排序。

例如，当前目录有两条历史 `git diff --stat`、`git diff --name-only`。在用户主动请求下一步时，模型可收到 `previous=git_status`、`exit=ok` 和两个候选的语义类别 `diff_summary`、`changed_names`。返回 `id=c2` 时，宿主从本次候选表取回完整文本，再按当前编辑状态展示。只有经过内置词表识别的类别可发送。现有用户命令及参数不会通过一个看似匿名的标签透出。没有匹配候选而用户想要全新命令时，转给右栏草稿。

**候选何时更新。** 本地候选随输入更新。用户主动选择「用 AI 建议」时，冻结当前候选表并收起旧提示，焦点回到发起操作的终端。等待时仍可打字。若输入或光标已变，丢弃旧回复；仍在同一处时才显示模型选中的候选，超时恢复当前版本的本地结果。用户看到一条建议后，后台返回值不能在按 `→` 前悄悄把它换成另一条。切换模型配置、标签页或连接会取消该请求。

将来可依据使用反馈评审「为此会话自动排序」。建议从输入停顿 350 ms、每会话一个在途请求、1.5 秒超时及同一编辑版本最多请求一次起步。已显示的建议维持原位，自动排序只填补尚未展示建议的位置。这些数字为调试起点。

## 编辑器和宿主的分工

```text
顶层 zsh 行编辑器 ──→ 过滤后的同会话历史 / 内置候选 ──→ 光标后的淡色后缀
       ↑                                                       │
       └──────── 用户在同一编辑版本按 →，填入可编辑缓冲 ─────┘

用户主动选择 AI 建议 → 宿主冻结候选与脱敏字段 → 既有 Rust AI 路径（无工具）
                    → 返回本次候选 ID → 复核会话和编辑版本 → 展示 / 丢弃
```

首版 zsh 使用 `LBUFFER`、`RBUFFER` 与 `POSTDISPLAY`。只在主提示符、行尾、单行、受支持的键位模式及可确认的编辑状态展示；在 shell 自己的 widget 里将通过检查的后缀追加到 `LBUFFER`，支持继续编辑与撤销。ZLE 退出、切换 keymap、补全菜单占用、粘贴或行编辑重启时清除本适配的显示。用户已有 autosuggestions、其他 `POSTDISPLAY` 所有者或自定义接受键时，让原编辑器继续拥有提示和键位。注册时保留原绑定，只在仍拥有该绑定时撤销。shell 钩子随项目已有的会话启动包装装载，保持用户 rc 原样。[Zsh 行编辑器](https://zsh.sourceforge.io/Doc/Release/Zsh-Line-Editor.html)

本地规则完全在会话内运行。引入模型排序时才需要应用与编辑器交换候选票据。拟在已启用功能的本机 zsh 会话上建立限本用户、会话私有的本地通道，复用会话启动和清理时机；上行只含票据及允许的候选元数据，下行只含票据及候选 ID。原始候选文本保留在行编辑器。编辑器异步读取返回值，再自行校验并重绘。键盘处理不做阻塞读。Rust 将端点绑定在当前后端会话；只有用户在应用中发起的手势和已批准的 profile 可以启动模型。通道不存在、能力未协商或清理失败时退回本地。第一阶段可完全独立于这个通道交付。

| 环境                                                     | 首版体验                                                                                                                              |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| macOS 本地 zsh，适配能力确认                             | 首版交付本地行内后缀，后续接入按需模型排序。Linux 本地 zsh 可复用同一适配，单独完成真实 PTY 与键位验证后再启用。                      |
| 已开启原生建议的 fish / PowerShell PSReadLine / zsh 插件 | 保留已有行内预测。右侧命令草稿可独立使用。后续 Windows 接入优先评估 PSReadLine Predictor。                                            |
| Bash、普通 SSH、嵌套 Shell、串口、TUI 和不明编辑器       | 使用原生 shell 的既有补全；用户可向右栏明确提供问题或选区。首版不在远端安装脚本。后续接入的前提是能证明活动编辑缓冲和真正的单次插入。 |

## 关键接口草案

以下为拟议边界。编辑器端的 `frame` 与候选表属于同一次编辑。`cursorAtEnd` 由编辑器判断，避免 WebView 的 UTF-16 下标与 zsh 字符单位混用。`promptId` 由每次顶层行编辑开始时分配，`editRevision` 在输入、删除、移动光标、历史回填等状态变化后单调递增。

```ts
type Stamp = Readonly<{
  paneId: string
  tabId: string
  backendSessionId: string
  generation: number
  promptId: number
  editRevision: number
}>
type ActionClass = 'git_status' | 'diff_summary' | 'changed_names' | 'print_cwd'
type Choice = Readonly<{
  id: string
  action: ActionClass
  sameDirectory: boolean
  recentlyUsed: boolean
}>
type RankRequest = Readonly<{
  mode: 'suffix' | 'next'
  shell: 'zsh'
  previous: ActionClass | 'unknown'
  exit: 'ok' | 'failed' | 'unknown'
  choices: readonly Choice[]
}>
type RankReply = { id: string | null }
```

Rust 保存 requestId 到宿主票据的本地映射。向 Provider 只序列化 `RankRequest`。响应验证限制字节数、JSON 形状和 ID 成员关系；额外字段、任意自由文本或 tool call 直接丢弃。存在取消、超时或会话变化时，只由本次 requestId 结束自己的运行。

以下草案由 zsh widget 实现。同步的 `takeExact` 核对当前活动提示、全部 `Stamp` 字段、请求 ID 和用户看见的候选 ID，一次性取回本地的文本和模式。只有用户主动请求下一条时才会建立 `next` 模式的候选。返回 `false` 时交还原绑定。

```ts
function acceptVisible(editor: LineEditor, shown: VisibleChoice) {
  const frame = editor.readNow()
  if (!frame.eligible || !frame.cursorAtEnd || frame.composing) return false
  const choice = editor.takeExact(
    frame.stamp,
    shown.requestId,
    shown.candidateId,
  )
  if (!choice || (!frame.line && choice.mode !== 'next')) return false
  if (!choice.text.startsWith(frame.line) || choice.text === frame.line)
    return false
  if (!editor.isAllowedSingleLine(choice.text)) return false
  editor.appendLiteralToBuffer(choice.text.slice(frame.line.length))
  return true
}
```

`eligible` 包括当前 pane、会话处于 connected、顶层正常编辑、私密状态关闭以及没有其他编辑器接管。`isAllowedSingleLine` 在建表和插入两侧执行，首版用允许的命令和参数语法，排除换行、制表符、ANSI/控制字符、多命令和命令替换。模型始终无法取得 `session_write`、SSH、执行工具或 shell 文本生成权限。显示提示不会改动编辑缓冲；接受时只插入一次可编辑的字面文本，Enter 只走原有 shell 提交路径。空行只接受用户主动请求的可见建议。会话断开、标签切换、重连、输入法组合、旧响应晚到或重复按键都必须先重新核对票据，失配时沿用原键语义。

## 核心 ADR

| 决策                                          | 原因与代价                                                                                                                                        |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 01 · 本地建议默认可用，模型排序由用户主动开启 | 高频打字对延迟敏感，历史匹配可离线完成。按需调用能让用户理解上下文去向；首次使用历史稀疏时，宁可少给一条。                                        |
| 02 · 单个 Shell 行编辑器拥有提示和接受操作    | 写 xterm 输出会造成「看见了但执行的还是原行」。由 ZLE 确认编辑版本并插入，可保留用户改字、撤销、历史和提交的正常语义。代价是按 shell 分阶段适配。 |
| 03 · 续写和下一条命令分别触发                 | 非空前缀有明确意图，空提示符常常只是用户在阅读输出。下一步由用户发起，历史共同出现过仅作为推荐信号。                                              |
| 04 · 模型在有限候选中排序                     | 具体参数留在设备，输出可校验。全新复杂命令通过已有右栏起草。两者复用相同的模型配置、vault 和审批，终端无需第二套 Agent 执行系统。                 |
| 05 · 按会话代次、提示符和编辑版本接收         | 同 tab 重连、分屏和快速继续输入都会使旧预测失真。取消后仍可能收到结果，插入时重新校验能保护当前输入。                                             |

## 实施次序和验收

| 切片             | DS 交付和退出条件                                                                                                                                                                                                                                                           |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 · 本地手感     | 先做 macOS 本地 zsh，以 `git sta` 验证后缀、接受、继续编辑、撤销及 Enter。展示期间编辑缓冲与命令历史不变。通过真实 PTY 获取最终 argv 或测试命令的实际输出，确认接受只改一次缓冲。覆盖宽字符、粘贴、行中光标、原生 Tab、上下键、Esc 和手动键位。                             |
| 2 · 与产品共存   | 两个标签页和分屏有各自历史，关闭右侧 AI 面板不影响本地续写；关闭会话释放候选。fish、已有 zsh 插件、PowerShell、TUI 和隐藏输入使用原有行为。断网及没有模型配置也可完成切片 1。实测亮色、暗色和系统输入法。                                                                   |
| 3 · 上下文排序   | 用户主动请求后仅发预览中出现的字段。用同一个 requestId 记录请求次数和结果类别；用隔离 Provider 验证错误 ID、超时、重复和晚到返回，分别验证接受和不接受。切 A→B、同 tab 重连、光标移动及新打一个字都应使旧建议无法插入。最后用一个已授权模型实跑一次，报告中只记状态与延迟。 |
| 4 · 决定是否扩大 | 在真实输入中测每次本地匹配耗时、有效展示次数、接受后立即撤销的比例和模型请求数量。初始本地匹配 p95 目标 20 ms，单独记录网络耗时。根据反馈再决定是否增加会话级自动模型排序、第二种 shell 或远端适配。                                                                        |

评审若认可，建议 DS 先交付切片 1 的真实终端演示。用「只按右键后继续改字」和「直接按 Enter 只执行原行」这两个动作，即可判断这个功能是否值得继续接模型。
