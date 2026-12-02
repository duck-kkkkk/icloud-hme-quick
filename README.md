# iCloud 隐私邮箱快填 (`icloud-hme-quick`)

极简 Chrome / Edge 浏览器扩展（Manifest V3），默认面向 **中国大陆区 iCloud（`icloud.com.cn`）**，同时支持一键切换国际版（`icloud.com`）。

适合已经使用密码管理器（如 1Password）的用户：注册账号时点击邮箱输入框，在输入框上方轻量弹出两个高频操作——**随机复用一个已有隐私邮箱**，或**一键生成新隐私邮箱并填入**。

## 界面预览

### 1. 页内悬浮快填（默认停靠在输入框上方，自适应浅色 / 深色）

| 浅色模式 | 深色模式 |
| :---: | :---: |
| <img src="docs/inline-light.png" alt="页内悬浮卡片（浅色）" width="420"> | <img src="docs/inline-dark.png" alt="页内悬浮卡片（深色）" width="420"> |

### 2. 工具栏状态面板（一键随机复制 / 新建复制 / 切换区域）

| 浅色模式 | 深色模式 |
| :---: | :---: |
| <img src="docs/popup-light.png" alt="工具栏面板（浅色）" width="280"> | <img src="docs/popup-dark.png" alt="工具栏面板（深色）" width="280"> |

## 核心特点

- **极简浮层，不与 1Password 抢位置**：采用 Shadow DOM + Top-Layer Popover，默认停靠在邮箱输入框**上方**，完整保留下方区域给 1Password 与浏览器自动填充；自适应系统浅色/深色模式，兼容原生 `<dialog>` 弹窗。
- **只保留两个高频一键操作**：
  - **随机用已有邮箱**：从活跃的隐藏邮件地址中随机抽取一个直接填入（后台 60 秒内存缓存，尽量不连续抽到同一个）。
  - **生成新隐私邮箱**：自动以当前网站域名作为标签，一键生成、保留到 iCloud 并直接填入。
- **中英文表单识别 + 右键菜单兜底**：自动识别 `type="email"` 及包含「邮箱 / 电子邮箱 / 注册邮箱」等中文提示的空白输入框；遇到非标准控件时，右键输入框也可直接填入。
- **轻量工具栏小面板**：展示连接状态与活跃地址数量，支持一键随机复制/新建复制/填入当前页、即时开关自动弹出、切换中国大陆/国际版。
- **本地运行、隐私优先**：直接复用浏览器内已登录的 iCloud 会话（`credentials: include`），不读取账号密码、无自建后端；网页端脚本永远无法读取你的隐私邮箱列表。

## 安装使用

### 方式一：直接下载安装包（推荐）

1. 前往本仓库的 [Releases](https://github.com/duck-kkkkk/icloud-hme-quick/releases) 页面，下载最新版 `icloud-hme-quick-v*.zip` 并解压到本地目录。
2. 打开 Chrome 的 `chrome://extensions`（或 Edge 的 `edge://extensions`），开启右上角 **开发者模式**。
3. 点击 **加载已解压的扩展程序**，选择刚刚解压出的目录。
4. 在同一浏览器配置文件中登录 [https://www.icloud.com.cn/](https://www.icloud.com.cn/)（需已订阅 **iCloud+**；国际版账号请在扩展面板底部切换为「国际版」并登录 `icloud.com`）。
5. 点击浏览器右上角扩展图标确认显示「中国大陆 · N 个可用」，随后在任意注册页点击空白邮箱框即可使用。

### 方式二：从源码加载

克隆本仓库后，直接在扩展管理页加载仓库内的 `extension` 目录即可（纯原生 Manifest V3，无需构建）。

## 开发与测试

需要 Node.js 20+：

```bash
npm run icons        # 重新生成扩展图标
npm run check        # 校验 manifest.json 与全部 JS 语法
npm test             # 运行核心逻辑与后台服务单元测试
npm run package      # 打包扩展为 dist/icloud-hme-quick-v*.zip
npm run test:browser # 运行真实 Chromium MV3 端到端测试（需 playwright-core）
```

## 说明与声明

- 本项目调用 Apple iCloud 网页版非公开接口，属于个人独立开源工具，与 Apple Inc. 无任何关联。
- 基于 MIT License 开源。
