# 页面组件怎么用

新页面、新功能一律用 shadcn/ui 组件（`components/ui/`），不要再手写按钮、卡片、输入框的样式。组件的默认样子就是 NichePop 的品牌样式（#64）：黄色主按钮、米色弹窗、圆角卡片。

## 用哪些组件

| 要做的东西 | 用 | 说明 |
|---|---|---|
| 按钮 | `Button`（`@/components/ui/button`） | 见下一节 |
| 卡片 | `Card`、`CardHeader`、`CardTitle`、`CardContent`、`CardFooter` | 默认就是白底、细边、20px 圆角、品牌阴影 |
| 单行输入框 | `Input` | 40px 高、12px 圆角、聚焦时蓝色描边 |
| 多行输入框 | `Textarea` | 和 `Input` 一个样子，高度随内容 |
| 弹窗 | `Dialog`、`DialogContent`、`DialogHeader`、`DialogTitle`、`DialogDescription`、`DialogFooter` | 米色底、12px 圆角；里面可以直接用 `radar-*` 颜色 |
| 确认框（删除之类） | `AlertDialog` 一套 | 同上 |
| 小标签 | `Badge` | 圆形小胶囊；默认黄色，`variant="secondary"` 是米灰色，`variant="outline"` 是只有描边 |
| 提示（"已保存"、"失败了"） | `toast` / `toast.success` / `toast.error`（从 `sonner` 引入） | 提示组件已经挂在根布局上，直接调用就行，不用再放 `<Toaster />` |
| 下拉菜单、复选框、开关、选项卡、骨架屏等 | `components/ui/` 里对应的组件 | 颜色、圆角都从主题来 |

表单里的必填星号、提交失败时滚到第一个错误，规则不变，照旧做。

## 按钮怎么写

```tsx
import { Button } from "@/components/ui/button"

// 主按钮：黄色，一屏最多一个
<Button onClick={save}>保存</Button>

// 次按钮：白底细边
<Button variant="secondary" onClick={cancel}>取消</Button>

// 文字按钮：没有底色，悬停时变浅灰（和主按钮一样 40px 高、全圆角）
<Button variant="quiet">稍后再说</Button>

// 尺寸：sm 32px 高，默认 40px，lg 48px
<Button size="sm">升级</Button>

// 加载中：按钮自动变成不可点，原来的图标换成转圈
<Button loading={saving}><Sparkles />生成报告</Button>

// 链接长得像按钮：用 asChild 包住 Link
<Button asChild><Link href="/monitors/new">新建监控</Link></Button>

// 链接按钮暂时不能点：加 disabled 或 loading，链接会变淡、点了不跳、Tab 也跳过它
<Button asChild disabled={!ready}><Link href="/monitors/new">新建监控</Link></Button>
```

- 按钮里的图标默认 16px，要别的大小写 `size-3.5` 这种（写 `h-3.5 w-3.5` 不生效）。
- 悬停上浮、按下下沉、禁用变淡，都已经带上了，不用自己写。
- `variant="flat"` 是以前的蓝色平面按钮，只留给还没改的官网旧页面（`use-cases`、博客），新页面不要用。
- `variant="quiet"` 和 `variant="ghost"` 长得不一样：`quiet` 就是手写的 `btn--ghost`（40px 高、全圆角、粗一点的字），放在主按钮、次按钮旁边当"取消""稍后"用；`ghost` 是 shadcn 原来的（36px 高、10px 圆角），只用在菜单、工具栏里的小图标按钮这类地方。两者悬停时底色一样。
- 链接按钮（`asChild`）加 `loading` 时不会出现转圈（转圈要真正的按钮才能放），只是变淡、不能点；要转圈就用普通 `<Button>`，在点击里自己跳转。
- `outline`、`destructive`、`link` 是 shadcn 原来的样子，需要时可以用。

## 手写样式逐步替换

现在页面上还有两套手写的写法，**新代码不要再用**，以后改到哪页就顺手换成组件：

| 手写写法 | 换成 |
|---|---|
| `className="btn"`、`buttonStyles.primary` | `<Button>` |
| `btn btn--soft`、`buttonStyles.secondary` | `<Button variant="secondary">` |
| `btn btn--ghost`、`buttonStyles.ghost` | `<Button variant="quiet">`（不是 `ghost`，见上） |
| `btn--sm` / `btn--lg` | `size="sm"` / `size="lg"` |
| `cardStyles`（`components/radar/ui.ts`） | `<Card>`（只要外观、不要内边距时：`<Card className="gap-0 py-0">`） |
| `inputStyles`（`components/radar/ui.ts`） | `<Input>` / `<Textarea>` |
| 页面里自己写的 `fixed inset-0` 弹窗（比如 `LoginDialog.tsx`） | `<Dialog>` |
| 页面里的一行提示文字（"已保存"之类） | `toast.success(...)` |

`components/radar/ui.ts` 和 `app/globals.css` 里的 `.btn` 在全部换完之前保留，`<Button>` 本身也是靠 `.btn` 画出来的，所以两边的样子始终一致。

## 样式从哪里来

- 颜色、圆角、阴影、字体：`app/tokens.css`（品牌色 pear 黄、paper 米色、ink 墨色等）。
- 这些颜色对应到 shadcn 的名字（`--primary`、`--card`、`--border` 等）：`app/globals.css` 开头。注意 `--primary` 仍然是蓝色（链接、选中态在用），黄色只用在主按钮和标签上。
- 各组件的默认样式：`components/ui/variants.ts`，测试在 `tests/brand-theme.test.ts`。
