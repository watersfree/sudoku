# 数独大师（Classic Sudoku Master）

一个 Web 与 Android 共用代码的离线数独应用。内置 42,275 道经构建校验的题目，覆盖 0–5 星六档难度，并支持每日挑战、数字优先输入、候选笔记、提示、撤销/重做、检查点、自动存档和通关复盘。

## 本地开发

要求 Node.js 20 或更高版本。

```powershell
npm install
npm run dev
```

应用不需要 API 密钥或服务端环境变量。开发服务器默认只监听 `127.0.0.1:3000`。

## 发布门禁

```powershell
npm test
npm run lint
npm run build
npm audit --registry=https://registry.npmjs.org
```

`npm run build` 会先验证完整题库，再构建 Web 资源并生成预缓存全部题库分片的 Service Worker。输出位于 `dist/`。

## Android

```powershell
npm run android:build
npm run android:test
npm run android:instrumentation:build
```

Android 构建要求 JDK 21。第一条命令会执行完整 Web 构建、同步 Capacitor Android 工程并生成 Debug APK；不要直接用过期的 `android/app/src/main/assets/public` 打包。
后两条分别运行 JVM 单元测试并编译设备端启动/WebView 冒烟测试；真正执行设备测试还需连接模拟器或 Android 设备后运行 `.\android\gradlew.bat connectedDebugAndroidTest`。

## 题库维护

六档人工校准题库必须通过事务化入口导入：

```powershell
python .\scripts\import_curated_puzzles.py --source C:\path\to\bank
```

该命令会在临时目录完成全部六档分片生成和全量校验，仅在所有步骤成功后一次性替换正式题库。

## 数据与隐私

- 游戏、统计、引导状态和音频偏好仅保存在设备本地。
- BGM 默认关闭；音频由本地 Web Audio 合成，不请求远程媒体。
- Web 首次完整加载后，应用外壳和所有题库分片可离线使用。
