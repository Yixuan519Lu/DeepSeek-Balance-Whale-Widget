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

设置可从鲸鱼右键菜单或 DSH 设置页打开。平台会话凭据交给 DSH 凭据服务保存。人设、已确认的偏好和最近 40 条阅读记录保存在 `$DSH_HOME/whale-social.sqlite`。云端能看榜单但保存设置或总结时收到 403，请通过自己的 DSH 管理入口访问。插件支持用 `DSHW_ADMIN_HOSTS` 指定获准使用写操作的管理主机。

## 开发

`whale-social` 是默认分支。平台榜单与账号身份解析在 `lib/social-platforms.mjs`，浏览与模型调用在 `lib/social.mjs`，人格和账号管理分别在 `lib/whale-profile.mjs`、`lib/whale-connections.mjs`。宿主通过 29 个 `/dsh-whale/*` 路由提供挂件服务。

```sh
node --test tools/social-test.mjs tools/whale-settings-test.mjs
node tools/ci-audit.mjs
```

完整打包检查使用 Git、npm 和 tar。问题和功能建议可提交到本仓库的 [Issues](https://github.com/Yixuan519Lu/social-whale/issues)。

## 来源与许可

社牛鲸鱼由 Yixuan519Lu 在 MeteorNOX 和社区贡献者维护的余额挂件基础上开发。原有挂件、记账与自定义功能的详细说明见[上游使用手册与致谢](https://github.com/MeteorNOX/DeepSeek-Balance-Whale-Widget/blob/5247dd6813d6e4430728f39ccc63d43cda046022/README.md)。代码采用 [MIT 许可](LICENSE)，图标、角色图片、动图与音效的来源和使用范围见[素材说明](PROVENANCE.md)。
