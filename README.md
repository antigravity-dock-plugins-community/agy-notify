# AGY Notify · QQ 遥控与群通知 (`haoan33.agy-notify`)

- **作者 / Author**: **HaoAn**
- **开源协议 / License**: **GPL-3.0-only** ([LICENSE](./LICENSE))
- **社区仓库 / Repository**: https://github.com/antigravity-dock-plugins-community/agy-notify

> 版权声明：本插件源代码由 **HaoAn** 独立编写并按 `GPL-3.0` 开源发布；内嵌的 `@tencent-connect/qqbot-nodejs` 运行时依赖遵循其原 `MIT` 开源协议（详见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)）。

## 主要功能

- **QQ 机器人全功能交互遥控**：
  - 任务完成、等待确认/审批、AI 提问或出错时实时推送到 QQ；
  - 支持直接发消息继续对话、长按引用通知精准回到原对话、回复 `允许`/`拒绝` 审批；
  - 支持 `/projects`（汇总普通对话与所有项目）、`/sessions`（支持数字直选和 `p1`/`p2` 分组）、`/chat`（本地后台直接开新对话）、图片/视频/文件直传 Antigravity。
- **办公软件群通知（单向推送）**：
  - 支持飞书、企业微信、钉钉、Slack、Discord 与自定义 Webhook 通知推送，支持自定义中文文案模板、免打扰时段与后台窗口过滤。

## 开发与本地打包

```bash
npm install
npm test
npm run package
```

打包产物位于 `dist/haoan33.agy-notify-v<version>.zip`。
