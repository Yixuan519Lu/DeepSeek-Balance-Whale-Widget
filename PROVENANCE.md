# 素材来源与许可范围（PROVENANCE）

本仓库的**代码**按 MIT 许可（见 [`LICENSE`](LICENSE)）。`assets/` 目录下的**美术素材**（图片 / 动图 / 音效）**不在 MIT 覆盖范围内**，按下面的说明「原样提供」。

## 一、许可范围

| 范围 | 许可 |
|---|---|
| 本项目的程序代码、配置、文档与维护脚本 | **MIT**（见 `LICENSE`） |
| `lib/data/pokemon-dex.json` | 名字、属性、世代与种族值从 [PokéAPI CSV 快照](https://github.com/PokeAPI/pokeapi/tree/5787c890a4d0650e4c624bf1d17e5e7286b4500c/data/v2/csv) 整理。发行包附[上游版权、商标声明与许可](lib/data/POKEAPI-LICENSE.md)。 |
| `icon.png`（插件列表图标） | **不适用 MIT**：与 `assets/` 下的美术素材同属"原样提供"，仅用于标识本插件；不授予再许可，也不声明为原创作品。 |
| `assets/**`（图片 / 动图 / 音效） | **不适用 MIT**：由维护者提供或使用 AI 工具生成，按 **as-is** 随插件分发，仅用于运行本插件；不授予再许可，也不声明为原创作品。 |
| `artwork/`（角色原图） | 与对应的角色美术素材适用同一许可范围。 |

这样划分的原因：代码可以明确授权，而美术素材的来源与权利状态往往无法百分之百举证 —— 与其给一个站不住的授权，不如如实标注范围，并承诺收到权利主张就处理（见第四节）。

## 二、逐项来源

B 站自主观影的作息、日记、长期记忆与分享流程参考了 [Alterssss/dsh-bili-whale](https://github.com/Alterssss/dsh-bili-whale)。`lib/bili-video.mjs` 中的 WBI 签名和投递参数参考该项目的 [评论](https://github.com/Alterssss/dsh-bili-whale/blob/main/tools/commands/comment.mjs)与[私信](https://github.com/Alterssss/dsh-bili-whale/blob/main/tools/commands/dm.mjs)实现。相关部分的 [MIT 声明](https://github.com/Alterssss/dsh-bili-whale/blob/main/LICENSE)已随本项目 LICENSE 分发。

| 文件 | 来源 / 说明 |
|---|---|
| `DSniang1.png`（鲸鱼本体，气泡由代码绘制） | **AI 工具生成**的图像，经人工挑选与裁切。生成工具与原始出处**已不可考**（文件内元数据已被剥离，见第三节）。 |
| `DSniang02.png` | 与 `DSniang1.png` 同系列的备用整图，兼容旧版手动安装路径。 |
| `artwork/window-whale.png` | 使用 OpenAI ImageGen 参考用户提供的蓝发鲸鱼娘盆帽形象绘制，表现角色挤出窗口的动作。 |
| `artwork/whale-portrait.png` | 使用 OpenAI ImageGen 参考本仓库的 `DSniang1.png` 绘制的鲸鱼娘大头照。 |
| `artwork/sleep/{moon,rice,tail}.png` | 内置 OpenAI ImageGen 参考仓库里的「挤出窗口」鲸鱼娘生成。三款分别以赛璐璐绘制枕着月牙、手搭饭盆的睡姿，以水彩绘制趴在海绿色被子上梦见饭团的睡姿，以羊毛毡表现盖着小毯、抱住尾巴的睡姿。插件使用 `assets/sleep/` 中的透明 WebP 缩略图。 |
| `assets/roles/*.png`、`icon.png` | 两张桌宠图片由对应原图缩至 512×512，插件图标由「挤出窗口」缩至 256×256，均保留透明背景。 |
| `rua.gif`、`bubble-petpet.gif` | 内置动图素材。 |
| `bubble-money1.gif` | 内置泡泡图（余额预警默认内容的配图）。 |
| `Ya1.mp3` / `Ya2.mp3`、`D1.mp3` / `D2.mp3` | 内置音效（按压 / 松开）。 |
| `minecraft-exp-orb.wav`、`task-end-a.wav` | 内置任务结束音（Minecraft·经验球 / 预设 A）。 |

## 三、元数据清理

图片素材曾内嵌过设计工具的 XMP 归属信息（工具名、模板名、账号 id，甚至第三方品牌名）。自 **0.3.1** 起，随包 PNG **一律剥离** `eXIf` / `iTXt` / `tEXt` / `zTXt` 元数据块，只保留渲染必需的 `IHDR` / `sRGB` / `gAMA` / `pHYs` / `IDAT` / `IEND`。

- 复核：解析每个 PNG 的块序列，确认不再有文本 / EXIF 块；
- 剥离：逐块重写，不触碰像素数据（IHDR/IDAT/IEND 原样保留），因此画面完全不变。

## 四、权利主张 / Takedown

如果你认为 `assets/` 中有素材侵犯了你的权利，请在本仓库开一条 issue，说明**文件名**与**依据**，我们会在核实后**立即替换或移除**，不附加其它条件。我们也欢迎直接提供可自由再分发的替代素材。
