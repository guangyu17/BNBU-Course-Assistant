# BNBU 选课助手 · Android 0.1.1

[下载 Android 0.1.1 APK](https://github.com/guangyu17/BNBU_Course_Helper/releases/download/v0.1.1/BNBU_Course_Helper-0.1.1-Android.apk)。支持 Android 8.0 及以上，使用 Android System WebView 105 或更新版本，只声明网络权限。

## 使用

1. **准备方案**：手动添加班次、从系统文件选择器导入 CSV，或在「学校 MIS」打开类别后读取课程。按勾选顺序加入，同课号归为一组。「预览选后课表」可以切换备选班次、查看冲突，原方案顺序不变。
2. **登录**：在「我的方案 → 定时选课」保存账号密码后，应用自动登录并显示个人课表。下次启动时自动刷新，有效会话直接复用，过期时登录一次。也可在「学校 MIS」手动登录或完成额外验证。导入可选课时点「选课页」并展开所需课程类别。工具栏可以切换个人课表、教务通知和全校课表、放大网页、清除登录会话。清会话会保留方案与已保存的账号；删除账号在定时选课面板操作。
3. **逐门办理**：在清单中选课，点「在 MIS 定位班次」，核对高亮行后点「确认并提交一次」。定位有效期 60 秒。换页、点动校方页面或离开应用后重新定位。
4. **定时办理**：在个人方案设置未来的北京时间，点「进入 MIS 待选」并确认。启动时读取学校服务器时间，校时失败时采用手机时间。开选前 1 分钟检查登录并打开选课页，剩余不足 1 分钟时立即准备。请保持应用在前台并展开所需课程类别。到点核对当前班次，优先通过 `select.do` 直接提交；缺少有效字段时改点学校网页按钮。每个班次最多提交一次，明确满员才继续同组备选；未找到课程、结果未知或应用退至后台时停止。切回后不会自动恢复。
5. **核验**：在学校正式已选清单中打开「集中核验 → 比对当前页」，确认后标记结果。换账号或学期前清理旧标记。提醒模式只做前台提醒，可选到点切换到 MIS。
6. **课表记录**：在「课表记录 → 实际课表」查看已同步的[个人课表](https://mis.bnbu.edu.cn/mis/student/tts/timetable.do)。需要其他学期时，先在学校网页切换到「个人课表」，查询后再点「读取课表」。定时操作结束后会刷新实际课表；手动操作时可以点「查看实际课表与记录」。历史只记录本机班次结果，未明确的保留为待核验。重置标记会保留历史。

## 代码与构建

在项目根目录运行：

```powershell
npm ci
node android/build.mjs
node android/build.mjs --qa
```

- 使用项目已有 Node 依赖、JDK 21、Android SDK Platform 35 和 Build Tools 35.0.0。工具优先读取项目 `.tools/jdk` 和 `.tools/android-sdk`，也支持 `JAVA_HOME`、`ANDROID_HOME`。
- 安卓入口与移动样式位于 `android/ui/`，原生代码位于 `android/java/`。构建复用 `src/`、`public/book.svg`、`public/android-bridge.js` 以及 `desktop/selection.cjs` 和 `desktop/timetable.cjs` 的页面识别函数。Vite 缓存、中间文件和产物均放在安卓目录。
- 正式包 `cn.bnbuhelper.mobile` 输出到 `android/release/`，附 SHA-256 文件。首次构建会生成独立签名材料，后续覆盖安装须沿用本机 `android/.signing/`，请私下备份该目录。
- 测试包 `cn.bnbuhelper.mobile.qa` 输出到 `android/.qa/offline.apk`，使用独立签名和本地网页。清空测试包数据后启动，看到「第一阶段通过」后强制停止并重启测试包，继续验证冷启动自动同步和选课流程。正式包不包含测试页与测试脚本。
- 本地界面和学校网页使用独立 WebView。只有本地界面注册原生桥；学校页只能访问允许的 HTTPS 入口。保存的凭据经 Android Keystore 的 AES-GCM 密钥加密。导入、导出使用系统文件选择器。
