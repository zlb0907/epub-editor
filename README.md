# EPUB 编辑器

手机端 EPUB / TXT / Markdown 文字编辑工具。主打「手机上能改 EPUB 正文」。

## 开源许可

本项目采用 MIT 许可证，详见 `LICENSE`。代码、构建脚本、测试脚本全部开放；发布包与敏感凭据（`.gitee-token`、Android 签名密钥、飞牛开发者私钥）不在仓库内。

- 产品名称：**EPUB 编辑器**
- 当前版本：**V1.29.1**（versionCode 23；Android / Windows 双端对齐；飞牛 FPK 1.0.0）
- **在线强制更新**：冷启动检查云端版本，发现新版且 `force=true` 时弹不可取消的门，未更新不能用；断网/站点休眠自动放行。部署见 `在线更新-部署说明.md`
- **防破解 L1+L2+L3**：release 正式签名（密钥不进仓库）、启动时校验签名指纹与 assets SHA-256、打包后混淆应用 JS。校验不通过只警告并转只读，不闪退；详见下方「防破解」一节
- 包名：`com.epub.editor`
- 技术栈：Web（CodeMirror 6 + IndexedDB + JSZip）+ Capacitor 打包安卓

---

## 一、MVP 已实现功能

- 新建 / 打开 / 保存 / 删除文档
- TXT、Markdown、EPUB 文件导入（自动识别编码 UTF-8 / UTF-16 LE·BE / UTF-32 / GBK·GB18030 / Big5 繁体，覆盖带 BOM 与无 BOM）
- **分享导入**：其他 App 选中文字点「分享」可直接送入编辑器（存为 TXT），也能接收分享过来的 EPUB/TXT 文件；从微信、浏览器、文件管理器都能导入
- **PC 拖拽导入**：把 TXT / MD / EPUB 直接拖进窗口即可导入，拖入时全屏提示；同时阻止 Chromium 默认用 `file://` 导航打开拖进来的文件（否则会白屏）。多份 TXT 一起拖入会合并成一本多卷
- **乱码智能拒绝**：打开文件时先评估解码质量（替换字符/控制字符比例、常用汉字命中率），确认是乱码或二进制就**明确提示原因、不写入文档**，不再产生一堆看不懂的乱码文件。GBK / Big5 / UTF-16 等真实中文编码经实测均能正常识别、不会误伤
- 编码手动切换：若自动识别为乱码，会立刻弹出编码列表让你改选编码重试（选对即正常导入，选错继续提示）；已打开的文档若显示乱码，点标题栏的编码按钮（如「UTF-16 LE」）改选其它编码即可重新解码
- **全中文界面**：查找替换面板的 Find / Replace / 下一个 / 区分大小写 / 正则 / 全字匹配等已全部汉化，界面无残留英文
- TXT / Markdown / EPUB 导出：**点「导出」后弹出手机系统分享面板**，文件名就是「文档标题.后缀」（如 `我的小说.epub`），在面板里选「保存到文件」即可存到手机任意位置，也可直接发给微信/网盘——名字、位置都看得见（不再丢进未知目录）
- **另存为按打开格式**：「另存为」按打开时的格式输出（TXT → TXT、MD → MD、EPUB → EPUB），只有「导出」固定出 EPUB。另存 TXT/MD 时会把编辑器内部的 `⟦CH:/VOL:/IMG:⟧` 标记还原成纯文本标题（MD 用 `#` / `##` 标题语法）；没有标记的普通文档原样输出，不做重排
- **EPUB 多章节 + 图片**：导入时按原书阅读顺序拆出章节、内嵌图片一并保留；正文里用 `⟦CH:章节名⟧` 标记章节、`⟦IMG:图片名⟧` 标记图片，可正常编辑。底部点「目录 N」查看章节并一键跳转；导出 EPUB 时自动还原多章节目录结构和内嵌图片（不再是挤成一章、丢图片）
- **EPUB 官方级封面与导航**：设了封面后导出生成独立 `cover.xhtml` 作为阅读顺序首页（Apple Books 等取书架缩略图靠它），`nav.xhtml` 附带 `landmarks`（封面/目录/正文起点）语义导航，兼容老阅读器的 NCX 目录同时保留
- **导出标识稳定**：首次导出为该书生成标准 UUID v4 并存入元数据，之后重复导出复用同一标识，改稿重导不会被阅读器当成另一本书；填了 ISBN 则按 ISBN 稳定标识
- **导出结构自检**：EPUB 生成后自动检查 mimetype 首条目/存储方式、container.xml、OPF、扉页、章节文件与图片引用，结果直接显示在导出提示里（问题同时打印到控制台）
- **码字目标**：底部点「码字」，可设每日目标（默认 2000 字）；进度环实时显示今日字数/完成度/连续打卡天数，附最近 7 天码字柱状图。统计只计你真实输入的新增字数，打开/恢复文档不计
- **全文查找替换**：顶栏 🔍 或 `Ctrl/Cmd+F` 打开，支持高亮全部匹配、上一个/下一个、全部选中、区分大小写、正则、按词匹配、单个/全部替换（全屏专注模式下无工具栏，退出全屏后再用）
- **桌面快捷键**：`Ctrl/Cmd+S` 保存、`Ctrl/Cmd+Shift+S` 另存为、`Ctrl/Cmd+E` 导出、`Ctrl/Cmd+N` 新建、`Ctrl/Cmd+O` 打开、`Ctrl/Cmd+F` 查找；只读模式下统一拦截
- 自动保存（停止输入 0.8 秒后自动存到本地，切后台也会保存）
- **自动换行**：正文长段落自动折行，手机上不用左右滑动就能看全
- **全屏编辑**：点顶栏 `⛶` 或**双击正文**进入全屏专注模式——顶栏/标题栏/状态栏/行号/工具条全部隐藏，只留正文占满整屏；再双击正文、按 Esc 或手机返回键退出。全屏下无按钮，调节字号/查找请先退出全屏
- **字号调节**：标题栏 `A− / A+` 按钮，字号 12–32 步进 2，自动记住上次设置（全屏下不显示）
- **自动备份**：每次改动前自动留一份旧版本，每篇保留最近 20 份；在文档列表右上角点「备份」可查看并一键恢复，防止误删/误改（文档 V1.0「文件管理」要求）
- **敏感词检测**（顶栏 🛠）：内置词表 + 自定义词，本机扫描正文、点结果跳转定位；词表与正文都不上传
- **整库备份 / 恢复**：备份面板切到「整库备份」页，一键把全部文档、版本快照、图片、回收站、设置打包成一个 JSON 文件导出（走系统分享保存）；换机或清数据后点「从备份恢复」，可选「覆盖恢复」或「合并导入」，完整还原
- **回收站**：删除文档不再直接消失，先进回收站保留 30 天，可一键恢复或彻底删除；超期自动清理。文档抽屉右上角点「回收站」进入
- **可视化大纲 / 章节管理**：底部点「大纲 N」打开章节面板，可直接改章节标题、上移/下移排序、新增/删除章节、点击跳转；改动即时保存，导出 EPUB 时按此顺序生成目录。删除章节时正文会并入相邻章节，不丢字
- **EPUB 多本合并**：文档抽屉点「合并」，一次选多本 EPUB，按选择顺序拼成一本新书；章节顺序标题保留，同名图片自动加书名前缀去重，合并结果可作为单本 EPUB 导出
- **书籍管理面板**（顶栏 📖 或底部「大纲 N」进入，含五个 Tab）：
  - **大纲**：卷/章二级结构，可＋卷／＋章节、改名、上下移排序、删除、点标题跳转，每章显示字数；导出 EPUB 时生成嵌套目录（卷为父、章为子），删章节正文并入相邻章不丢字
  - **图片**：列出书中所有图片缩略图与引用次数，可重命名（同步改正文标记）、删除（同步移除标记），未引用图片会标红提示。V1.12 起正文里直接显示图片（点开放大）、图片行 ↻ 可从相册替换原图（正文所有引用一起换）、缺图标记可点开补图；元数据页「从相册选」直接上传并设为封面
  - **信息**：全书总字数、章节数、卷数、按 400 字/分钟估算的预计阅读时长，以及各章字数明细
  - **元数据**：编辑书名、作者、简介、封面，导出 EPUB 时写入 opf（dc:title / creator / description / cover-image）
- 实时字数、行数统计
- 夜间模式
- 文档列表抽屉

所有数据只存在手机本地，不上传。

> 说明：文档里 V1.5 的「版本历史 / 找回误删（付费解锁）」属于变现阶段功能，当前实现的是 V1.0 范围内的轻量自动备份（免费、每篇最近 20 份），未做付费墙。

---

## 二、在开发电脑上预览（Windows）

### 1. 安装 Node.js（如果还没装）

到 https://nodejs.org 下载 LTS 版，一路下一步装完。

### 2. 进入项目目录，安装依赖

```bash
cd 文字工坊
npm install
```

### 3. 启动预览

```bash
npm run dev
```

浏览器打开终端里显示的地址（一般是 http://localhost:5173 ），就能看到界面。
手机和电脑在同一 WiFi 下，用手机浏览器访问终端显示的 Network 地址，可以直接在手机上试用。

### 4. 打包网页文件

```bash
npm run build
```

会生成 `dist` 文件夹，Capacitor 打包 APK 用的就是它。

---

## 三、从零到 APK（傻瓜式打包手册）

> 前提：Android Studio 已安装（见下方「安装 Android Studio」）。

### 第 0 步：一次性准备

在项目目录打开终端，依次执行：

```bash
npm install
npm run build
npx cap add android
```

`npx cap add android` 只需执行一次，会生成 `android` 文件夹。
以后每次改了代码，只需要执行：

```bash
npm run build
npx cap sync android
```

### 第 1 步：用 Android Studio 打开项目

1. 打开 Android Studio
2. 选择 `Open`（打开）
3. 选中项目里的 `android` 文件夹，点确定
4. 首次打开会提示下载 Gradle 和 SDK 组件，点同意/安装，耐心等（可能要十几分钟，需联网）

### 第 2 步：打包签名 APK（给别人安装用的包）

1. 顶部菜单：`Build` → `Generate Signed Bundle / APK`
2. 选 `APK`，点 Next
3. 第一次使用需要创建密钥库（Key store）：
   - 点 `Create new...`
   - Key store path：选一个安全的位置，比如 `D:\epub-editor-keys\epubeditor.jks`，记住这个路径和密码
   - Password：设置一个密码（务必记牢，丢了没法更新应用）
   - Key：Alias 填 `epubeditor`，密码同上，有效期填 10000 天，其余随便填
   - 点 OK
4. 回到上一步，勾选 `Remember passwords`，点 Next
5. Build type 选 `release`，点 Finish
6. 等构建完成，右下角会提示 `APK(s) generated successfully`，点 `locate` 打开文件夹

### 第 3 步：装到手机

1. 把生成的 APK 文件（在 `android/app/release/` 目录，名为 `app-release.apk`）传到手机
2. 手机上点开这个文件，系统提示「未知来源」时选择允许安装
3. 安装完成，打开「EPUB 编辑器」

### 常见问题

- **Gradle 下载慢/卡住**：Android Studio 需要联网下载构建工具， science 上网环境会快很多。
- **找不到 SDK**：`File` → `Project Structure` → `SDK Location`，确认 Android SDK 路径已设置。
- **打包报错**：把红色报错文字整段复制，发给 AI 助手排查。

---

## 四、Android Studio（本机已装好，全部在 D 盘）

- 程序位置：`D:\Android\AndroidStudio\`（版本 2026.2.2，自带 JDK）
- 启动方式：桌面或开始菜单的「启动 Android Studio.bat」，双击即可
- 首次打开：选择 `Open` 打开项目里的 `android` 文件夹；所需组件已配好，不会占 C 盘

**最快的打包方式（推荐，零基础无需打开 Android Studio）：**
双击项目根目录的 `一键打包APK.bat`，它会自动完成：版本号同步 → 构建网页 → L3 混淆 → 资源同步 → L2 生成 Integrity.java → release 签名编译 → 生成更新清单 → 输出 `EPUB编辑器.apk`。Gradle 依赖已缓存，之后打包通常 2-3 分钟。首次使用需先按下节配置 release 密钥。

> ✅ 正式发版产物：`EPUB编辑器.apk`（release 签名，包名 com.epub.editor，V1.11），传到手机即可安装；旧 debug 版必须先卸载。

**关键：为什么单独装了 JDK 17**
Android Studio 2026.2 自带的是 JDK 25，但 Gradle 8.2.1 不认识 JDK 25 的字节码（会报 `Unsupported class file major version 69`）。所以另外装了 `D:\Android\jdk-17\`，打包时用它编译。一键脚本已自动指向 JDK 17，你无需操心。

**已配置好的路径（无需你操心）：**

| 内容 | D 盘位置 |
|---|---|
| 程序本体 | `D:\Android\AndroidStudio\` |
| 打包用 JDK 17 | `D:\Android\jdk-17\`（Gradle 8.2.1 需要，不能用自带的 JDK 25） |
| Android SDK | `D:\ad\`（使用本机已有完整 SDK，已补装 API 34 / build-tools 34） |
| Gradle 缓存 | `D:\Android\.gradle\`（已缓存 Gradle 8.2.1 与全部依赖） |
| AVD 模拟器 | `D:\Android\avd\` |
| IDE 配置/缓存/日志 | `D:\Android\IDE\` |

打包脚本内部已把 `ANDROID_HOME`、`ANDROID_SDK_ROOT`、`GRADLE_USER_HOME`、`JAVA_HOME` 全部锁定到 D 盘，不依赖系统环境变量，也不占 C 盘。

**已做的加速配置（国内网络）**：Gradle 发行版改用腾讯云镜像、Maven 依赖改用阿里云镜像，项目路径含中文已通过 `android.overridePathCheck=true` 放行。这些都已写进工程配置，无需你处理。

若需重装 Android Studio，官网下载：https://developer.android.com/studio ，安装时自定义路径选 D 盘即可。

---

## 五、目录结构

```
文字工坊/
├── index.html              页面骨架
├── package.json            依赖与脚本
├── vite.config.js          构建配置
├── capacitor.config.json   安卓打包配置（包名、应用名）
├── version.json            版本号唯一真源（code/name/notes/force）
├── build-update.mjs        打包时同步版本号 + 生成更新清单
├── obfuscate.mjs           L3：混淆应用 JS（不动 Capacitor 插件块）
├── build-integrity.mjs     L2：生成签名指纹 + assets 哈希常量
├── publish/                打包自动生成：update.json + EpubEditor.apk（上传到云端）
├── 在线更新-部署说明.md     云端 /epub/ 路由与发版步骤
├── src/
│   ├── main.js             主逻辑：编辑器、文档管理、自动保存、事件
│   ├── db.js               IndexedDB 存储封装
│   ├── formats.js          TXT/MD/EPUB 导入导出、编码识别
│   └── style.css           样式 + 日/夜间主题
├── dist/                   build 生成的网页（打包 APK 用）
└── android/                cap add android 生成（打包 APK 用）
```

---

## 五点五、防破解（L1 + L2 + L3）

**L1 正式签名（一次性）**：用 JDK 的 keytool 生成密钥，只放本机、绝不进 git：

```
mkdir "D:\epub-editor-keys"
"D:\Android\jdk-17\bin\keytool.exe" -genkeypair -v -keystore "D:\epub-editor-keys\epubeditor.jks" -alias epubeditor -keyalg RSA -keysize 2048 -validity 10000
```

然后在 `android/local.properties`（已被 gitignore）追加四行：

```
epub.keystore.file=D:/epub-editor-keys/epubeditor.jks
epub.keystore.password=你的库密码
epub.key.alias=epubeditor
epub.key.password=你的库密码
```

⚠️ 密钥丢了就永远无法再用同一签名升级。把 `.jks` 和密码**离线备份两份**。换机器打包必须先放回同一个 jks，否则变成另一个应用。

**L2 完整性校验**：`build-integrity.mjs` 在打包期读取密钥证书指纹 + 对所有 assets 算 SHA-256，写进 `Integrity.java`（已 gitignore）。启动时比对；不一致则禁用 WebView 并弹警告，用户可选退出或「只读继续」（保存/导入/导出被禁用，整库备份导出保留用于救数据）。取不到签名信息时放行，避免冷门 ROM 误伤。

**L3 JS 混淆**：`obfuscate.mjs` 只混淆应用主包，`web-*.js`（Capacitor 插件块）保持原样，并从 export 名单生成 `reservedNames`，防止跨块 import 断掉。

**升级注意**：旧版是 debug 签名，升到 1.11 前必须**先卸载旧版**（签名不同无法覆盖），本地书库在 IndexedDB 里，卸载会清掉——先用「整库备份」导出 JSON，装完再导入。

验证命令：

```
"D:\ad\build-tools\34.0.0\apksigner.bat" verify --print-certs "EPUB编辑器.apk"
```

## 六、许可证与致谢

MIT 开源，免费使用。欢迎提 issue 和 PR。

---

生成日期：2026-12-06
