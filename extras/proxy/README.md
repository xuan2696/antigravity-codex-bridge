# Optional proxy tools / 可选代理工具

The launchers set proxy variables only for the Antigravity process they start. Loopback is excluded, so the plugin can still reach local services. No TUN mode or system proxy change is required.

1. Start your local HTTP proxy and quit any running Antigravity instance.
2. On Windows, edit `PROXY_URL` at the top of `Antigravity-Proxy-Launch.vbs` if your port differs from `7897`, then double-click the script.
3. On macOS or Linux, run `sh extras/proxy/launch-antigravity-proxy.sh` from the checkout. Override the default with `PROXY_URL=http://127.0.0.1:8080 sh extras/proxy/launch-antigravity-proxy.sh`. If an unpacked Linux installation is not detected, add the directory containing `antigravity` to `PATH`.
4. To route OpenAI/Codex and Gemini/Antigravity separately in Clash Verge, add `clash-verge-ai-split.js` as a global extension script, reload the profile, and select a node for each new proxy group. Shared sign-in domains follow these routes too: `auth0.com` uses the OpenAI group, and `accounts.google.com` and `oauth2.googleapis.com` use the Gemini group.

启动脚本只为它启动的 Antigravity 进程及其子进程设置代理变量。本地回环仍直连，无需启用 TUN 或改动系统代理。

1. 先启动本地 HTTP 代理，并退出已运行的 Antigravity。
2. Windows：如果本地端口不是 `7897`，先修改 `Antigravity-Proxy-Launch.vbs` 顶部的 `PROXY_URL`，再双击运行。
3. macOS / Linux：在仓库根目录运行 `sh extras/proxy/launch-antigravity-proxy.sh`。自定义示例：`PROXY_URL=http://127.0.0.1:8080 sh extras/proxy/launch-antigravity-proxy.sh`。若找不到手动解压的 Linux 版本，请把包含 `antigravity` 的目录加入 `PATH`。
4. 需要在 Clash Verge 中为两种服务选择不同出口时，将 `clash-verge-ai-split.js` 加入全局扩展脚本，刷新订阅，再分别为两个新代理组选择节点。共享登录域也随服务分流：`auth0.com` 走 OpenAI 组，`accounts.google.com` 和 `oauth2.googleapis.com` 走 Gemini 组。
