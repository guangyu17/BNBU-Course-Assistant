# BNBU_Course_Helper · BNBU 选课助手

为北师香港浸会大学学生做的开源桌面工具。把想上的课排成清单，检查上课时间，提前演练「首选满员，改选哪个班」。打开软件即可操作，无需安装 Python、ChromeDriver 或编辑配置文件。

## 第一次使用

1. 选择 **用示例体验**，先看看两门课在同一时间、首选班满员时会发生什么。
2. 切到 **我的课程**，粘贴课表、导入 CSV 或手动添加。把同一门课的不同班次排成首选和备选。
3. 在 **模拟提交** 设置演练场景，立即运行或预约。逐条查看回执，调整顺序后可以再试。
4. 按当期教务通知设置开选提醒。到点打开内置浏览器，使用自己的账号登录 [BNBU MIS](https://mis.bnbu.edu.cn/mis/login.jsp)，进入 **Course Registration → Course Selection**，本人确认并核对结果。

## 使用范围

BNBU_Course_Helper 由学生独立开发。模拟提交在本机运行，模拟名额和回执只用于演练。真实选课由本人在学校页面完成。时间、资格和最终结果以 [教务处通知](https://ar.bnbu.edu.cn/current_students/course_registration/Course_Selection.htm) 和 MIS 为准。

## 项目来源

参考 [iloveuic/UIC-MIS-ROBBER](https://github.com/iloveuic/UIC-MIS-ROBBER/tree/63eaf92d8f678f6da1fc2045eedb0a6f429a4652) 的选课准备流程及课程列表格式。桌面端、界面与本机演练逻辑独立实现。代码按 [Apache License 2.0](./LICENSE) 开源。
