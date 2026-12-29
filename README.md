# 复行智伴 V2.3 校赛版

[本地演示、实验与限制](docs/V2.3-CAMPUS.md) · [冻结方案](docs/V2.3-PROTOCOL.md) · [四算法聚合结果](research/results-campus.json)

新增坐位伸膝阶段反馈、逐次复盘和[免摄像头运动分析实验室](https://hrk20071130-beep.github.io/fuxing-zhiban/#demo)。实验室使用合成动作演示，公开数据复查结果单独展示。

[打开训练原型](https://hrk20071130-beep.github.io/fuxing-zhiban/) · [版本发布](https://github.com/hrk20071130-beep/fuxing-zhiban/releases/tag/v2.3.0) · [V2.2.2 外部验证报告](docs/V2.2.2-VALIDATION.md) · [数据来源与许可](docs/V2.2.2-SOURCES.md)

训练端提供六项视觉动作、手工训练、自评、计划、收藏、打卡、档案和报告。坐位伸膝支持 A/B 对照、个人参考和自愿科研导出。

V2.2.2 发布离线研究工具与聚合结果。实验算法 C 在 UL-RED 外部测试组检出 4/40 个光学规则周期，仍有大量漏检。站立角度校准和穿戴传感器分类独立评估。各实验均为技术验证，尚无临床有效性结论。

[初始公开数据验证](docs/V2.2-VALIDATION.md) · [自适应校准实验](docs/V2.2.1-ADAPTIVE-VALIDATION.md) · [外部验证协议](docs/V2.2.2-PROTOCOL.md)

## 本地运行

在项目根目录运行：

```sh
preview_dir=$(mktemp -d)
cp -R index.html styles.css js "$preview_dir/"
mkdir "$preview_dir/research"
cp research/results-campus.json "$preview_dir/research/"
python3 -m http.server 8000 --bind 127.0.0.1 --directory "$preview_dir"
```

用浏览器访问 `http://localhost:8000`。直接打开 HTML 可以运行原有演示流程。AI 视觉训练入口使用 ES 模块，摄像头需要 localhost 或 HTTPS。另开终端执行 `node --test tests/*.test.mjs`。Pages 当前从 main 根目录发布，合并前核对公开范围，私有材料和实际研究数据须置于仓库之外。

## 体验流程

1. 今日自评控制演示入口。仅在获得专业人员许可后使用摄像头。简化分级仅开放原有手工演示，暂停分级关闭训练。
2. AI 视觉训练可选肘屈伸、坐位伸膝、坐姿屈膝、直腿抬高、靠墙静蹲和踝泵放松。选择身体侧别。伸膝可切换 A 或 B，B 先在固定侧位稳定至少 0.8 秒。画面中断后重新校准。
3. 可单独勾选保存曲线。科研模式每次默认关闭，须完成所需审批和同意后使用。勾选后两套算法在本机处理同一帧。报告按动作、侧别筛选，可复盘、导出和确认删除科研数据。建立基线须填写一致的参与者与设备代号，并满足质量条件。
4. 普通摘要与手工档案沿用各自本机存储。视频和原始骨骼仅在内存处理。普通导出含自评，科研导出包含代号和派生数值，分享前核对授权范围。

[开发记录与参数](docs/V2.1-DEVELOPMENT.md) · [实测范围](docs/V2.1-TEST-REPORT.md) · [待执行协议](docs/V2.1-VALIDATION-PROTOCOL.md) · [局限](docs/V2.1-LIMITATIONS.md) · [答辩提要](docs/V2.1-COMPETITION-BRIEF.md)

## 技术来源

- [Google MediaPipe Pose Landmarker Web](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker?tab=Web) 提供姿态关键点。使用 `@mediapipe/tasks-vision@0.10.22-rc.20250304` 的 ESM 和 WASM 资源，以及 Pose Landmarker Lite float16 v1 模型。
- [MediaDevices.getUserMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia) 控制摄像头访问。浏览器支持中文本机语音时可选播报周期评价。
- [开发记录](docs/V2.0-DEVELOPMENT.md) · [测试报告](docs/TEST-REPORT.md) · [竞赛创新](docs/COMPETITION-INNOVATION.md) · [路线图](docs/ROADMAP.md)

角度为侧面二维估算。计次、安全分级及动作评价阈值用于原型验证，尚未开展临床验证。请遵循专业人员给出的训练范围。有身体不适时应停止训练并寻求专业帮助。
