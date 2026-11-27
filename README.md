# Shadowmoon Todo

> 快速捕获、行内编辑、今日专注

待办工具的通病是录入太慢、改一个字要开弹窗。这里双击就能改。

属于 **Shadowmoon** 桌面应用家族。每个应用都能单独使用，接入协作总线后可与其它应用联动 ——
散是满天星，聚是一个整体。

## 功能

- 快速捕获：输入回车即添加
- 项目分组，切换项目只看相关的
- 今日视图：今天到期和过期的自动浮上来
- 双击标题行内编辑，Enter 提交、Esc 取消
- 点标签弹出项目 / 到期菜单（今天、明天、下周）
- 搜索、清理已完成、删除项目二次确认

## 技术栈

- **外壳**：Tauri 2（Windows 原生窗口 + WebView2）
- **前端**：React 19 + TypeScript + Vite
- **后端**：Rust

## 开发

```bash
npm install

npm run dev        # 前端开发服务器，默认 http://localhost:1430
npm run tauri dev  # 启动桌面外壳（会自己拉起上面的 dev server）
```

后端测试：

```bash
cd src-tauri
cargo test
```

## 打包

```bash
npm run tauri build
```

产物在 `src-tauri/target/release/bundle/` 下（NSIS 安装包）。

## 许可

[MIT](LICENSE)
