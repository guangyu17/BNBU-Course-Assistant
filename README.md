<p align="center">
  <img src="./assets/readme/hero.svg" width="100%" alt="BNBU_Course_Helper · 面向北师港浸大（BNBU）学生的 Windows、macOS、Android 选课规划、课表预览、提前校时和定时选课与 MIS 并排核验工具">
</p>

> [!IMPORTANT]
> **仅限非商业使用，严禁利用本软件或修改版直接、间接获利。** 禁止收费代抢、售卖源码或安装包、付费群分发、捆绑收费及广告引流变现。
>
> **下载即表示你已阅读、理解并同意[《非商业使用许可、使用条款与免责声明》](./LICENSE)。** 请在下载前阅读，若不同意请勿下载或使用。本条款适用于自 v0.1.2 起随附本条款的版本。旧版授权见[许可范围](#许可范围与致谢)。

<p align="center">
  <a href="#下载与安装"><strong>下载与安装</strong></a>
  · <a href="#使用条款与免责声明">使用条款与免责声明</a>
  · <a href="#快速上手">快速上手</a>
  · <a href="#课表与记录">课表与记录</a>
  · <a href="android/README.md">安卓版说明</a>
  · <a href="#开发与构建">开发与构建</a>
</p>

**BNBU 选课助手**帮助北师港浸大的同学整理首选和备选班次、检查时间冲突，并在内置浏览器中使用学校 MIS。

## 使用条款与免责声明

**BNBU 选课助手由学生独立开发，非学校官方产品。** 仅用于本人选课及非商业学习、教学、研究。请遵守学校选课规定和 MIS 使用规则，保护个人账号、密码及课表信息。

- **真实操作**：确认提交或启用定时选课后，软件会按设置向学校发送真实申请。请核对学期、课程、班次、备选顺序和时间。停止任务无法撤回已发送的申请。
- **选课风险**：本软件免费按现状提供，不承诺抢课成功、操作准时或课表完整。网络、设备、账号状态及学校系统变更都可能影响结果。请以 MIS 正式记录为准，结果不明时先核验再重试。
- **责任范围**：因错误配置、违规操作、账号保管不当或第三方系统故障造成的损失，由相应责任方依法承担。依法不得免除或限制的责任不受本声明影响。

完整条款见 [LICENSE](./LICENSE)，也可在三端「我的方案 → 使用条款与免责声明」离线查阅。如需说明或举报收费行为，请通过 [Issues](https://github.com/guangyu17/BNBU_Course_Helper/issues) 联系维护者，隐去个人信息。

## 下载与安装

**当前正式版：[v0.1.2](https://github.com/guangyu17/BNBU_Course_Helper/releases/tag/v0.1.2)。** 下载前请阅读[非商业使用许可、使用条款与免责声明](./LICENSE)。选择与你的设备对应的安装包，下载后可用下方的 SHA-256 文件核对完整性。

| 平台 | 正式版下载 | 使用方式 |
| --- | --- | --- |
| Windows x64 | [下载 ZIP](https://github.com/guangyu17/BNBU_Course_Helper/releases/download/v0.1.2/BNBU_Course_Helper-0.1.2-Win64.zip) | 完整解压后运行 `BNBU_Course_Helper.exe`，保留同目录的文件。 |
| macOS 13+ · Apple 芯片 | [下载 ZIP](https://github.com/guangyu17/BNBU_Course_Helper/releases/download/v0.1.2/BNBU_Course_Helper-0.1.2-Mac-arm64.zip) | 解压后打开 `00-安装指南.html`，将应用拖入「应用程序」。本版未使用 Apple 开发者 ID 签名或公证。 |
| Android 8.0+ | [下载 APK](https://github.com/guangyu17/BNBU_Course_Helper/releases/download/v0.1.2/BNBU_Course_Helper-0.1.2-Android.apk) | 在手机上打开 APK 安装，需要 Android System WebView 105 或更新版本。 |

[正式版更新说明](https://github.com/guangyu17/BNBU_Course_Helper/releases/tag/v0.1.2) · [SHA-256 校验文件](https://github.com/guangyu17/BNBU_Course_Helper/releases/download/v0.1.2/SHA256SUMS.txt)

## 快速上手

1. **保存账号，自动读取课表。** 打开「我的方案」，在桌面端的「抢课自动化」或安卓端的「定时选课」中保存 MIS 账号密码。三端都会自动登录并展示「实际课表」，空方案也能使用。以后启动客户端时自动刷新，已设置的定时任务优先。也可以不保存密码，直接在内置浏览器手动登录。
2. **准备方案。** 支持手动添加、粘贴表格、导入 CSV。也可以打开 MIS 的 Course Registration → Course Selection，展开 Select Course / Item 对应类别，点击「读取本页课程」并勾选班次。同一课号的班次会放在一组，顺序可调整。
3. **检查时间。** 点击「预览选后课表」，切换首选和备选班次，查看它们与已选课程的时间冲突。预览不会修改提交顺序，也不会向学校提交选课。
4. **办理与核验。** 手动操作时点「在 MIS 定位班次」，核对高亮行后再点「确认并提交一次」。定时操作结束后自动刷新实际课表。仍待核验的班次，请在学校已选清单中逐项确认。

## 课表与记录

v0.1.1 将原来的「模拟提交」替换为「课表与记录」（安卓端为「课表记录」）。

| 入口 | 查看内容 |
| --- | --- |
| 选课历史 | 按班次筛选成功、失败、待核验记录。仅点击或确认的班次保留为待核验，重置本机标记后仍可查看历史。 |
| 选后预览 | 把方案叠加在最近一次读取的个人课表上。时段缺失的班次单列为「时间待补」，不参与冲突检查。 |
| 实际课表 | 显示 [MIS 个人课表](https://mis.bnbu.edu.cn/mis/student/tts/timetable.do) 的课程、班次、教师、时段和教室。读取失败会保留上次课表和读取时间。 |

**「读取本页课程」用于导入候选班次，「读取课表」用于核对已选课程。** 如需查看特定学期，先在「学校 MIS」切换到「个人课表」，选择学期并查询，再点「读取课表」。

自动同步会先复用有效会话。会话过期时，用本机保存的账号登录一次，再读取个人课表。桌面端「试登录」和三端「读取课表」保留为手动刷新入口。若学校要求额外验证或拒绝登录，请在学校网页处理，或回到方案页更新账号密码。

<p align="center">
  <img src="./assets/readme/selection-preview.png" width="100%" alt="桌面端选后预览：切换备选班次并查看一周的课程安排">
</p>

<p align="center">
  <img src="./assets/readme/selection-history.png" width="100%" alt="选课历史按班次列出成功、失败和待核验记录">
</p>

以上截图使用示例课程和离线测试数据。

## 定时选课

**三端在开选前 1 分钟检查登录并准备选课页。** 距开选不足 1 分钟时启用，会立即开始准备。有效会话直接复用，启用自动登录后，未登录时使用已保存账号。准备阶段不会提交选课。到点核对班次后，首轮优先通过 MIS 的 `select.do` 提交，缺少直发字段时改用页面上的选课按钮。手动选课仍需确认。

**v0.1.3 源码版**会预读已展开的班次，开选前 3 秒复查当前页面。到点复用已读取的列表，先发出同批中能直接提交的申请，再处理需要点击的班次。课程列表重绘后自动重新读取，准备阶段不发送试单。上方正式版下载仍为 v0.1.2。

- **提交顺序**：先提交各门课的首选，直发每批最多 6 门并行。所有首选处理完后，明确满员的课程一起进入第一备选，再按相同规则处理第二备选。例：A、B、C 三门首选中，A 先报满员，B 还在等回执，A 的备选会等 B、C 处理完再提交。
- **Windows / macOS**：在「抢课自动化」设置北京时间和满员处理方式，确认方案后点击「武装自动化」。准备时自动切换到「学校 MIS」，请保持窗口可见，按需展开课程类别。单页支持多门直发；增加页面数可同时定位多个班次。具体时间以[当期教务通知](https://ar.bnbu.edu.cn/current_students/course_registration/Course_Selection.htm)为准。
- **Android**：选择未来的开选时间，点击「进入 MIS 待选」。请保持应用在前台并打开课程列表。离开应用会停止定时任务。详见[安卓版说明](android/README.md)。
- **结果核对**：结果未知时保留待核验，暂停同组备选。安卓直发无回执时会先读课表，未查到该课且原表单仍有效才补交一次。请在「学校 MIS → 集中核验」中比对学校已选清单，确认后标记结果。

<p align="center">
  <img src="./assets/readme/workflow.svg" width="100%" alt="桌面端流程：方案预览、校时、选课与核验">
</p>

## 本机数据

桌面端通过 Electron `safeStorage` 加密密码，安卓端通过 Android Keystore 加密账号和密码。方案、历史和最近一次课表保存在本机。清除学校会话会保留已保存的账号；如需移除登录信息，请在账号旁点击「删除」。保存新账号会清除旧会话和旧课表，再同步新课表。方案与核验标记由本机共享，换账号或学期前请核对。

<details>
<summary><strong>导入格式规范与常见问题排查</strong></summary>

- **标准 CSV 示例**：
  ```csv
  课程代码,课程名称,班次,教师,上课时间,教室
  COMP2013,数据结构与算法,1001,陈老师,周一 09:00-10:50,T4-201
  COMP2013,数据结构与算法,1002,陈老师,周二 10:00-11:50,T4-203
  ```
- **旧版 `courseList.csv` 兼容**：支持 `courseId,electiveTypeId,courseName`，例如 `081,081_type,Seminar (0001)`。导入时保留内部 ID 的前导零，提取括号内的班次。提交前仍须在当前 MIS 页面匹配到唯一、可用的班次。方案导出的 CSV 另含优先级、备选顺位和上课时间。**请勿导入含账号密码的配置文件。** [字段对照与测试样例](docs/开选高峰与安卓并行.md#表格与提交字段对照)
- **提示「本页没有找到匹配班次」**：请确认已登录 MIS、已点开对应课程类别（`Select Course / Item`），且课号与班次（含前导零）与网页表格一致；多页表格请翻到对应页再读取。
- **定位过期或已锁定**：手动定位有效期为 60 秒，翻页或点击校方网页后请重新定位；已操作过的班次会处于「待核验」保护状态，确认未提交后可在核验页解除标记重试。

</details>

## 开发与构建

桌面端需要 Node.js 22.18 或更新版本。安卓端另需 JDK 21、Android SDK Platform 35 和 Build Tools 35.0.0。

```bash
npm ci
npm run dev            # 前端预览，不含内置 MIS 浏览器
npm start              # 启动 Electron 桌面端
npm test               # 调度、导入、课表预览与历史核验测试
npm run test:desktop   # 在隔离的离线学校页面上测试桌面端
npm run package:win    # Windows x64 便携目录和 ZIP
npm run package:mac    # macOS Apple Silicon 应用和 ZIP
node android/build.mjs # 在 android/release/ 生成本机签名的 APK
```

桌面构建输出到 `release/`。各安装包均附 SHA-256 校验文件。安卓签名文件只保存在本机，更新安装需要沿用原签名。

## 许可范围与致谢

本项目自 v0.1.2 起采用[非商业使用许可](./LICENSE)。允许非商业学习、修改和无偿分享，分发时须保留许可及署名，修改版须标明改动。**严禁以任何形式利用本软件或修改版获利。**

[v0.1.0](https://github.com/guangyu17/BNBU_Course_Helper/blob/v0.1.0/LICENSE) 和 [v0.1.1](https://github.com/guangyu17/BNBU_Course_Helper/blob/v0.1.1/LICENSE) 保留原 Apache 2.0 授权。第三方组件继续适用各自的许可证，详见 [NOTICE](./NOTICE) 和安装包内的 `licenses` 目录。

本项目由学生独立设计与实现，课程表格识别兼容了 [UIC-MIS-ROBBER](https://github.com/iloveuic/UIC-MIS-ROBBER/blob/63eaf92d8f678f6da1fc2045eedb0a6f429a4652/get_courses.py) 的三列课程表格式（未复用其源码、浏览器驱动或账号配置方式）。更多交互与安全边界设计详见 [docs/design.md](./docs/design.md)。
