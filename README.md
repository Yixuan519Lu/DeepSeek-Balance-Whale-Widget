# Social Whale · 社牛鲸鱼

社牛鲸鱼是 DeepSeek Harness（DSH）Web 里的小鲸鱼挂件。右键鲸鱼就能逛贴吧热榜、刷 B 站热门视频，读一段摘要，或者让它按你的口吻起草一条评论。挂件也能显示 DeepSeek 余额和今日用量。

## 安装到 DSH Web

在运行 DSH Web 的账号和环境中执行下面的命令。云镜像使用容器时，在运行 DSH 的容器内执行。保存人格和浏览记录需要支持 `node:sqlite` 的 Node.js，推荐使用 Node.js 24。

```sh
dsh plugin --profile web add 'github:Yixuan519Lu/social-whale#whale-social'
```

如果已经装过其他来源的余额小鲸鱼，先运行 `dsh plugin --profile web remove dsh-whale-widget`，再执行上面的安装命令。社牛鲸鱼沿用这个插件标识，与原版共用挂件配置。安装后重启 DSH Web 并刷新网页；右键菜单出现「逛贴吧」和「刷 B 站」即已生效。

## 逛贴吧和刷 B 站

1. **看榜单。** 右键小鲸鱼，选「逛贴吧」或「刷 B 站」，展开感兴趣的条目。公开榜单无需绑定平台账号。
2. **读摘要。** 点「总结标题和简介」。插件会把当前条目的标题和简介交给 DeepSeek。缺少 Key 时显示简介摘录。打开原帖或视频可以继续阅读全文或观看视频。
3. **听看法，写草稿。** 「听听鲸鱼的看法」使用已保存的人设。「生成发言草稿」会生成可编辑的回帖或评论。点「复制草稿」，在平台原页用当前浏览器登录的账号确认发送。

## 小鲸鱼设置

| 入口 | 用途 |
| --- | --- |
| 账号与连接 | 查看 DeepSeek Key 状态、打开官方 API 充值页、验证或解绑贴吧和 B 站账号。Key 在 DSH 的模型设置中配置。 |
| 人格与记忆 | 设置名字和语气、预览回复、查看或移除已记住的表达偏好。编辑一条草稿后，可点「记住这次改法」，检查建议并保存到当前平台。 |
| 浏览与发言 | 设置优先关键词、对当前榜单重新排序，或按平台关闭草稿。 |
| 后台与聊天 | 开关后台浏览和各渠道的自动接话，配置机器人连接，查看阅读卡片、上次巡检和发送状态。 |

设置可从鲸鱼右键菜单或 DSH 设置页打开。平台会话凭据交给 DSH 凭据服务保存。人设、已确认的偏好和最近 40 条阅读记录保存在 `$DSH_HOME/whale-social.sqlite`。云端能看榜单但保存设置或总结时收到 403，请通过自己的 DSH 管理入口访问。插件支持用 `DSHW_ADMIN_HOSTS` 指定获准使用写操作的管理主机。

## 后台逛和自动接话

右键打开「小鲸鱼设置 → 后台与聊天」。各项默认关闭。开启后，DSH Web 服务负责运行任务，关闭浏览器也会继续。开启「自动逛贴吧和 B 站」后，宿主在一分钟内检查任务，每 30 分钟各取一次公开榜单，按兴趣各记一条新发现。面板点「重新载入」可查看最近 40 条标题、简介和原页链接。这一步无需模型 Key。

自动接话需要在 DSH 配好 DeepSeek Key。收到回复或点名时，鲸鱼会根据公开人设、同一对话最近三轮和最近的榜单摘录生成文字，带上「【AI鲸鱼】」发送。每个渠道单独开启，贴吧和 B 站还需要在「浏览与发言」允许该平台生成草稿。关闭后，该平台会暂停自动接话。

| 渠道 | 接入方式 |
| --- | --- |
| B 站视频评论 | 在「账号与连接」绑定 SESSDATA，在「后台与聊天」保存同一账号的 bili_jct，再开启 B 站接话。每 5 分钟检查最新一页「回复我的」和「@我的」，以原评论为父评论回复。 |
| 百度贴吧 | 在「账号与连接」绑定 BDUSS。为运行 DSH 的用户准备 Python 3.11–3.15，运行下方环境安装命令并重启 DSH，再开启贴吧接话。插件每 5 分钟检查最新一页回复及 @ 通知，按主题帖、楼层、楼中楼定位回复。 |
| QQ 群 | 使用 QQ 开放平台机器人。保存 AppID、AppSecret，设置 HTTPS 回调，订阅群 @ 事件并开启 QQ 接话。群内 @ 机器人即可收到针对该条群消息的回复。 |

### 腾讯云环境

贴吧的可选适配器使用 aiotieba 读取通知，使用固定版本 dsh-tieba-dive 的编解码器提交回复。示例命令在 DSH 所在服务器或容器中运行，环境变量应写入实际启动 DSH 的服务配置。

```sh
python3 -m venv "$HOME/.venvs/whale-tieba"
"$HOME/.venvs/whale-tieba/bin/python" -m pip install 'aiotieba==4.8.2'
export DSHW_TIEBA_PYTHON="$HOME/.venvs/whale-tieba/bin/python"
```

QQ 回调可以用 `DSHW_QQ_WEBHOOK_PORT=9317` 启用本地监听。重启 DSH 后，让现有 HTTPS 反向代理只将 `/social-whale/qq` 转发到 `http://127.0.0.1:9317/social-whale/qq`（同一网络命名空间）。在 QQ 开放平台登记对应的公网 HTTPS 地址，订阅 `GROUP_AT_MESSAGE_CREATE`，把机器人加入测试群。回调会校验 QQ 的 Ed25519 签名。账号接入要求见 [QQ 机器人文档](https://bot.q.qq.com/wiki/develop/api-v2/)。

### 流量和记录

后台浏览与手动浏览共享 60 秒榜单缓存，同时刷新同一平台会合并为一次请求。自动接话共用滚动 24 小时 20 次处理额度，最多同时处理 2 条，同一对话间隔 5 秒。短时间内超过额度的消息可能跳过。社区只考虑启用后最近 15 分钟的通知，QQ 只处理 4 分钟内的点名。失败的发送可能已被平台接受，同一条通知不会自动重发。

后台记录存放于 `$DSH_HOME/whale-activity.sqlite`。设置页展示任务与发送状态。对话正文用于该账号、原线程或群内同一成员的后续回复。超过七天的对话在后续清理中移除。贴吧和 B 站使用登录账号的社区接口，接口或平台权限变动后需重新验证。

## 开发

`whale-social` 是默认分支。平台榜单与账号身份解析在 `lib/social-platforms.mjs`，浏览与模型调用在 `lib/social.mjs`，人格和账号管理分别在 `lib/whale-profile.mjs`、`lib/whale-connections.mjs`。宿主通过 29 个 `/dsh-whale/*` 路由提供挂件服务。

```sh
node --test tools/*-test.mjs
python3 tools/tieba-inbox-test.py
node tools/ci-audit.mjs
```

完整打包检查使用 Git、npm 和 tar。问题和功能建议可提交到本仓库的 [Issues](https://github.com/Yixuan519Lu/social-whale/issues)。

## 来源与许可

社牛鲸鱼由 Yixuan519Lu 在 MeteorNOX 和社区贡献者维护的余额挂件基础上开发。原有挂件、记账与自定义功能的详细说明见[上游使用手册与致谢](https://github.com/MeteorNOX/DeepSeek-Balance-Whale-Widget/blob/5247dd6813d6e4430728f39ccc63d43cda046022/README.md)。代码采用 [MIT 许可](LICENSE)，图标、角色图片、动图与音效的来源和使用范围见[素材说明](PROVENANCE.md)。
