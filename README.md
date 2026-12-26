# 复行智伴 V2.0

复行智伴是一款居家康复训练辅助工具。V2.0 在原有演示自评、训练计划、动作库、打卡目标和训练档案上，加入浏览器本地姿态推理、动作记录和训练报告。适用于研发和竞赛演示。

[已发布的历史版本](https://hrk20071130-beep.github.io/fuxing-zhiban/)

## 本地运行

在项目根目录运行：

```sh
preview_dir=$(mktemp -d)
cp -R index.html styles.css js "$preview_dir/"
python3 -m http.server 8000 --bind 127.0.0.1 --directory "$preview_dir"
node --test tests/*.test.mjs
```

用浏览器访问 `http://localhost:8000`。直接打开 HTML 可以运行原有演示流程。AI 视觉训练入口使用 ES 模块，摄像头需要 localhost 或 HTTPS。部署时仅发布 `index.html`、`styles.css` 和 `js/`，保持相对路径。当前开发分支为 `feature/v2-rehabilitation-ai`，生产上线需负责人确认发布源和合并。

## 体验流程

1. 完成今日自评。低风险演示分级可打开视觉训练，简化分级可体验原有演示流程，暂停分级关闭训练入口。
2. 选择肘关节屈伸或坐位膝关节伸展，再选择身体左侧或右侧。侧身拍摄，确保头部、训练侧脚踝、目标关节和躯干有足够光照并完整入镜。
3. 启动摄像头。测量稳定后可看到角度估算值、范围和计次。随时暂停并关闭摄像头，结束时保存摘要。
4. 在康复报告按动作和侧别查看可用帧比例、角度趋势、原型规则结果和个人训练基线，按需导出 CSV。

原有演示档案与摄像头报告使用独立的浏览器存储及导出。网页下载模型和运行时，摄像头画面和骨骼点只在本机内存中处理。当前浏览器会保存训练摘要与自评，导出的文件也包含这些信息。

## 技术来源

- [Google MediaPipe Pose Landmarker Web](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker?tab=Web) 提供姿态关键点。使用 `@mediapipe/tasks-vision@0.10.22-rc.20250304` 的 ESM 和 WASM 资源，以及 Pose Landmarker Lite float16 v1 模型。
- [MediaDevices.getUserMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia) 控制摄像头访问。浏览器支持中文本机语音时可选播报周期评价。
- [开发记录](docs/V2.0-DEVELOPMENT.md) · [测试报告](docs/TEST-REPORT.md) · [竞赛创新](docs/COMPETITION-INNOVATION.md) · [路线图](docs/ROADMAP.md)

角度为侧面二维估算。计次、安全分级及动作评价阈值用于原型验证，尚未开展临床验证。请遵循专业人员给出的训练范围。有身体不适时应停止训练并寻求专业帮助。
