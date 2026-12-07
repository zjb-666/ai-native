# NativeOffice Desktop (Tauri 2)

桌面壳加载 Web 前端（开发态 `http://localhost:5173`，打包态 `apps/web/dist`），并提供托盘驻留。

## 本机工具链

1. 安装 [Rust](https://rustup.rs/)（Windows 选 MSVC toolchain）。
2. 安装 WebView2（Win10/11 一般已自带）。
3. 安装 Tauri CLI：

```bash
cargo install tauri-cli --version "^2" --locked
```

4. 先构建或启动 Web：

```bash
pnpm --filter @nativeoffice/web build   # 打包桌面时需要 dist
# 或开发：
pnpm --filter @nativeoffice/web dev
```

5. 启动桌面：

```bash
pnpm --filter @nativeoffice/desktop dev
# 或
cd apps/desktop/src-tauri && cargo tauri dev
```

## 打包

```bash
pnpm --filter @nativeoffice/web build
pnpm --filter @nativeoffice/desktop build
```

产物见 `apps/desktop/src-tauri/target/release/bundle/`（Windows 为 MSI）。

## 说明

- 关闭窗口默认隐藏到托盘，托盘菜单可「Show / Quit」。
- 通知依赖 `tauri-plugin-notification`；业务推送仍由 API `notification-endpoints` + worker 驱动。
