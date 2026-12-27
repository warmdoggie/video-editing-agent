# 剪辑 Agent

Windows 本地眉胶剪辑试点。独立控制台和内容大脑共用 Python 剪辑引擎，使用 VideoSeek 检索素材、游龙 Gemini 生成方案、FFmpeg 渲染成片。详见[使用说明](眉胶自动剪辑/使用说明.md)。

## 运行前准备

仓库只包含模块代码。克隆后需先恢复以下本地依赖，目录均相对仓库根目录。

- 安装 Python 3.13、requests、Pillow、FFmpeg 和 ffprobe，确保命令行可用。渲染使用 Windows Arial 字体。
- 将项目脚本放在 `眉胶自动剪辑/眉胶2.docx`，将项目的 24 秒、120 BPM 配乐放在 `眉胶自动剪辑/音乐/`，该目录只放一个 WAV。
- 将对应的 `index.json`、`comparison.json` 和预览图放回 `悠觅素材库-分级标签版/实测/`。在 `%LOCALAPPDATA%\VideoSeekSamples\眉胶30条` 恢复匹配索引的 30 条原片，使用 VideoSeek 1.0.95 完成索引并启用本机 Agent API。

双击 `眉胶自动剪辑/启动剪辑Agent.cmd` 打开独立页。真实任务会向游龙提交脚本、标签和候选缩略图并产生费用。密钥仅通过本机页面或环境变量 `AIGEGE_API_KEY` 提供。

## 接入内容大脑 V1.8.6

`ContentBrain/V1.8.6/` 只含剪辑页面资源、接口、启动脚本和设置测试。需要另备内容大脑主项目和 Node.js。建议在副本中操作，保持主项目的 `server.js` 位于 `ContentBrain/V1.8.6/` 下，以便接口按相对路径找到同级项目。

1. 将剪辑专用文件按目录合并到主项目。若主项目已集成智能剪辑，跳过下一步。
2. [接入补丁](ContentBrain/local-edit.patch) 从本机交接版提取，涉及页面、路由、脚本入口、历史记录及测试。在仓库根目录先执行 `git apply --check --directory=ContentBrain/V1.8.6 ContentBrain/local-edit.patch`。通过后去掉 `--check` 执行。若版本不同导致检查失败，请对照补丁合并。
3. 双击 `启动内容大脑智能剪辑.cmd`，仅用于回环地址上的单机环境。`启动试点智能剪辑.cmd` 还需先启动本机素材库试点服务。

## 验证

在仓库根目录运行以下命令。Python 测试需要上述本地素材，使用模拟的模型响应和真实的本机检索、渲染服务。Node.js 测试在临时目录验证模型配置和密钥保护。

```powershell
python -X utf8 眉胶自动剪辑/test_local.py
node --test ContentBrain/V1.8.6/tools/local-edit-settings.test.js
```
