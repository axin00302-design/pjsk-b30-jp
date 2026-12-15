# PJSK B30 (Project SEKAI JP)

一个用于 **世界计划 缤纷舞台！ feat. 初音未来（日服）** 的个人成绩卡片生成器，支持直接查询账号成绩、生成 B30 成绩图，并打包为 Android App。

> 非官方项目，与 SEGA、Colorful Palette 及其关联公司无关。

## 功能

- 通过继承码登录日服账号，或复用本机已保存的登录
- 查询玩家名、等级、称号、综合力、角色等级、挑战 LIVE 等级、FC / AP 数量等主页信息
- 展示账号全部 FC / AP 曲目，按难度与定数排序
- B30 排名（AP 优先，同曲有 AP 时隐藏其 FC 记录）
- 内置 750 首曲目的真实封面与社区定数表，离线可用
- 将成绩导出为一张长图并保存到相册
- 内置「直连协议参数」面板，游戏版本更新后可自行修改参数
- 未登录时提供示例数据，可直接预览卡片效果

更多版本改动见 [修复说明.md](修复说明.md)。

## 下载与安装

- 前往本仓库的 [Releases](../../releases) 下载最新的 Debug APK（文件名形如 `pjsk_b30_v2.2_debug.apk`）。
- 也可以从 GitHub Actions 的 `Build Android APK` 工作流下载构建产物。
- 当前只提供 Debug 签名安装包，适合个人测试使用。

首次使用需要在 App 内填写当前日服的协议参数，或等待仓库更新默认值。登录、验证码与凭据都只保存在本机，本项目没有自有服务器。

### 登录注意事项

- 继承码是一次性的，有效期 24 小时。
- 使用继承码登录会顶掉原设备上的游戏登录状态，并使该继承码失效。
- 建议在明确知道后果的情况下使用；账号风险由使用者自行承担。

## 从源码构建

环境要求：Node.js 18+、JDK 17、Android SDK（compileSdk 34）。

```bash
npm ci
npx cap sync android
cd android
./gradlew assembleDebug
```

生成文件：

```text
android/app/build/outputs/apk/debug/app-debug.apk
```

仓库里已经包含 `android/` 工程，因此不需要再次执行 `npx cap add android`。修改 `www/` 下的网页资源后，需要重新执行 `npx cap sync android`。

## 项目结构

```text
www/                      网页端与业务逻辑
  index.html              界面
  pjsk-client.js          日服协议、登录、成绩解析
  chart_data.js           曲目定数表
  character_data.js       角色数据
  honor_data.js           称号数据
  jackets/                曲目封面（WebP）
  vendor/                 crypto-js、msgpack
android/                  Capacitor Android 工程
  app/src/main/java/com/pjsk/b30card/
    SekaiHttpPlugin.java  原生 HTTP / WebView / 图片保存插件
.github/workflows/        GitHub Actions 构建
修复说明.md               版本改动与协议排查记录
```

## 协议参数

日服协议参数（`appVersion`、`appHash`、`dataVersion`、`assetVersion`、AES Key / IV、继承 JWT Secret 等）会随游戏版本变化。当前默认值见 `www/pjsk-client.js` 顶部的 `DEFAULT_CONFIG` 与 `CREDENTIAL_JWT_KEYS`，也可以在 App 的「直连协议参数」面板中修改。

相关数据参考：

- [Team-Haruki/haruki-sekai-master](https://github.com/Team-Haruki/haruki-sekai-master)
- [StarMoe-org/moesekai-app-meta](https://github.com/StarMoe-org/moesekai-app-meta)

## 免责声明与素材说明

- 本项目仅供学习、研究与个人成绩展示，请勿用于商业用途或破坏游戏正常运营。
- 本项目不是官方客户端，不提供游戏本体，也不修改游戏客户端。
- 游戏名称、角色、曲目、封面、称号、协议参数等内容的著作权归 SEGA / Colorful Palette 及其他权利人所有。本仓库中的曲目封面与部分数据来自游戏或社区整理，**不在 MIT 许可证的覆盖范围内**；权利人如认为内容不宜分发，请联系删除。
- 使用继承码、直连接口可能带来账号风险，作者不对封号、数据丢失等后果负责。
- 请遵守所在地区法律及游戏用户协议。

## 开源协议

本仓库代码以 [MIT License](LICENSE) 开源。第三方依赖：

- [crypto-js](https://github.com/brix/crypto-js)（MIT）
- [msgpack](https://github.com/msgpack/msgpack-javascript)（ISC）
- [Capacitor](https://github.com/ionic-team/capacitor)（MIT）

## 贡献

欢迎提交 Issue 或 Pull Request，尤其是游戏版本更新后的协议参数、构建修复和界面改进。提交前请确保不要包含任何账号凭据、继承码、Session Token 或玩家个人信息。
