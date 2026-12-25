# 安全三遍审核与修复报告

**项目：** ccmax-station-catalog
**审核日期：** 2026-12-25
**审核方式：** 三遍审核（架构边界 → 代码数据流 → 依赖/部署/验证）
**结论：** 已完成关键代码修复；当前不建议直接标记“生产发布通过”，因为构建和完整回归仍有环境/工具阻断，且依赖审计存在上游暂无修复的告警。

## 一、老板摘要

### 已完成的修复

1. **修复 SSRF 的 IPv6 绕过**
   - 原逻辑只识别压缩形式的 `::ffff:` IPv4-mapped 地址。
   - 展开形式如 `0:0:0:0:0:ffff:7f00:1` 可能被误判为公网地址，从而绕过图标抓取的内网地址检查。
   - 现在对 IPv6 完整展开，识别 IPv4-mapped、IPv4-compatible、ULA、link-local、site-local、multicast、文档网段和 NAT64 前缀。

2. **管理员会话 Cookie 强化**
   - 生产环境改为 `__Host-ccmax_admin_session`。
   - 强制 `Secure`、`HttpOnly`、`SameSite=Strict`、`Path=/`，且不设置 Domain。

3. **安全封禁查询改为故障关闭**
   - IP/会员封禁查询遇到安全存储数据库异常时，不再返回“未封禁”，而是默认拒绝访问。

4. **蜜罐记录查询增加硬上限**
   - `listHoneypots(limit)` 现在将结果数量限制在 `0..500`，避免后台参数导致无界查询和资源放大。

5. **Compose 禁止静态占位密钥启动**
   - `ADMIN_PASSWORD`、`SESSION_SECRET`、`MYSQL_PASSWORD` 改为必须从未跟踪 `.env` 或运行环境注入。
   - 缺少变量时 Compose 在启动前直接失败，不再把示例字符串带入部署流程。

## 二、第一遍：架构、边界与信任模型

### 审核结论：整体边界设计合格，未发现已确认的未登录直接改数据路径

已确认的正向控制：

- 管理后台页面和 Server Action 逐入口调用管理员会话检查，未把隐藏后台路径当作唯一授权手段。
- 管理员会话存数据库哈希，服务端检查过期时间和配置轮换后的账户绑定值。
- 管理员登录具备 scrypt、TOTP、Turnstile 和尝试次数限制。
- 会员会话使用随机令牌，数据库只保存哈希；会员对象操作均复核当前会话所属会员。
- 收款信息、供应商凭据、绑定密码、账单回执和外部快照使用字段级加密封装。
- 数据库访问使用参数化查询；未发现可直接利用的字符串拼接 SQL 注入点。
- Telegram Webhook 校验密钥、私聊、发送者和更新幂等性。
- 公开路由与管理员 QR/导出路由分别设置 no-store、同源资源策略和响应安全头。

### 架构层残余风险

- `docker-compose.yaml` 仍使用 `network_mode: host`。这与当前连接本机 MySQL 的部署方式有关，本次没有擅自改成 bridge，避免破坏现网拓扑。生产环境应评估改为 bridge + 明确端口/主机网关，并补充容器最小权限配置。
- `TRUST_PROXY=true` 只能在可信反向代理覆盖 `X-Real-IP`/协议头时开启；直连应用时必须保持 `false`。
- 管理后台路径隐藏只降低扫描噪声，真正安全边界仍是服务端会话检查；当前代码符合这一原则。

## 三、第二遍：代码、输入输出与敏感数据流

### [SEC-001] 高危：IPv4-mapped IPv6 SSRF 绕过（已修复）

- **位置：** [lib/station-icons.ts](<E:\跑\lib\station-icons.ts:40>)
- **影响：** 管理员提交网站/图标地址时，服务端会主动抓取外部 URL。攻击者可利用 IPv6 表示法绕过公网地址判断，尝试访问回环、链路本地或内网目标。
- **根因：** 旧代码仅处理 `::ffff:127.0.0.1` 这类压缩写法，没有规范化完整 IPv6 地址。
- **修复：** 新增完整 IPv6 展开和字节级判断，统一处理 IPv4-mapped、IPv4-compatible、保留网段和重定向目标。
- **回归：** 新增展开式回环/链路本地地址断言，独立 SSRF 断言通过；现有自定义图标抓取 2/2 通过。

### [SEC-002] 中危：封禁检查数据库异常时故障开放（已修复）

- **位置：** [lib/honeypot.ts](<E:\跑\lib\honeypot.ts:39>)
- **影响：** 封禁查询失败时原逻辑返回 `false`，在安全存储不可用期间可能放行已封禁 IP 或会员。
- **修复：** 封禁检查异常默认返回 `true`，安全存储异常时拒绝访问；该选择牺牲部分可用性，避免安全故障变成授权放行。

### [SEC-003] 中危：蜜罐历史查询数量无界（已修复）

- **位置：** [lib/honeypot.ts](<E:\跑\lib\honeypot.ts:192>)
- **影响：** 动态 `LIMIT` 虽然不是 SQL 注入，但超大整数会造成后台数据库和内存资源放大。
- **修复：** 结果数量收敛到最多 500 条。

### 未发现的高风险代码模式

- 未发现 `dangerouslySetInnerHTML`、`innerHTML`、`eval`、`new Function` 等直接 XSS/动态执行点。
- CSV 导出已有公式注入防护，字段会对 `= + - @` 等前缀进行转义。
- 会员、收款码、提现、绑定凭据等对象级操作均复核当前会话和所属关系，未确认 IDOR。
- 外部响应失败多数映射为通用错误，未确认上游 token、密码或数据库诊断回显。

## 四、第三遍：依赖、部署、日志与供应链

### [SEC-004] 中危：生产管理员 Cookie 属性不足（已修复）

- **位置：** [lib/auth.ts](<E:\跑\lib\auth.ts:14>)
- **修复内容：** 生产名称改为 `__Host-ccmax_admin_session`，并使用 `SameSite=Strict`、`Secure`、`HttpOnly`、`Path=/`。
- **测试同步：** [tests/admin-auth.test.cjs](<E:\跑\tests\admin-auth.test.cjs:83>) 已更新生产 Cookie 断言。

### [SEC-005] 中危：Compose 示例密钥容易被直接带入部署（已修复）

- **位置：** [docker-compose.yaml](<E:\跑\docker-compose.yaml:1>)
- **修复内容：** 管理员密码、会话密钥、MySQL 密码均使用 `${VAR:?required}`，缺失时 Compose 立即停止。
- **验证：** 使用临时环境变量和 `COMPOSE_PROJECT_NAME=paofu-audit` 执行 `docker compose config --quiet` 通过。

### [SEC-006] 依赖审计：PostCSS 告警（未清零，暂无上游修复）

- **命令：** `npm audit --omit=dev --audit-level=moderate`
- **结果：** 2 个告警（1 moderate、1 high），来自 `next@15.5.29` 依赖的 `postcss@8.4.31`。
- **npm 结论：** `No fix available`。
- **处理结论：** 本次没有强行改锁文件或升级 Next 大版本，避免未经回归测试引入更大风险。应持续跟踪 Next/PostCSS 上游修复，并在可用后单独升级、构建和全量回归。

### [SEC-007] 供应链硬化建议（未自动改动）

- `.github/workflows/docker-publish.yml` 使用 `actions/*@v4/v5/v6` 大版本标签，生产级供应链应固定到经审查的 commit SHA。
- Docker 发布仍生成 `latest` 标签；生产部署应使用不可变 digest 或带版本/commit 的镜像引用，避免标签漂移。
- 当前 CI 已设置最小 GitHub 权限、关闭 checkout 持久凭据、隔离 MySQL 测试实例，这些控制保留。

### [SEC-008] 容器隔离建议（未自动改动）

- 仍使用 `network_mode: host`。
- 建议后续评估 `read_only: true`、`tmpfs: /tmp`、`cap_drop: [ALL]`、`no-new-privileges` 和 bridge 网络。
- 因为这会改变 MySQL 访问拓扑，本次只报告，不直接改线上部署语义。

## 五、验证记录

| 检查项 | 结果 | 说明 |
|---|---|---|
| `npm run typecheck` | 通过 | TypeScript 无错误 |
| SSRF IPv6 独立断言 | 通过 | 展开式 IPv4-mapped/内网地址被拒绝，公网地址保留 |
| `tests/station-icon-url.test.cjs` | 通过 | 2/2 通过 |
| `git diff --check` | 通过 | 无空白错误 |
| `docker compose config --quiet` | 通过 | 注入临时变量和项目名后通过；未写入真实密钥 |
| `npm audit --omit=dev --audit-level=moderate` | 未通过 | PostCSS 2 个上游告警，npm 明确无修复可用 |
| `npm test` | 环境阻断 | 当前缺少 `.env.test`，完整运行统计为 413 pass、341 fail、1 skipped；失败集中在 MySQL fixture 初始化，不应计为代码通过 |
| `npm run build` | 工具/工作区阻断 | Next 15.5.29 在 Windows 构建阶段报 `EISDIR: illegal operation on a directory, readlink 'E:\\跑\\app\\admin\\apihub\\query\\route.ts'`；该路径在 Git 中是普通文件且未被本次改动，`.next` 中也未发现对应旧产物 |

## 六、发布判定与下一步

### 当前判定

**安全代码修复：通过。生产发布：暂缓。**

暂缓原因不是已确认的未修复越权，而是：

1. 完整测试缺少隔离 MySQL 测试配置；
2. Windows 本地生产构建被现有 Next 路由构建错误阻断；
3. 依赖审计存在上游暂无修复的 PostCSS 告警；
4. 镜像 `latest`、Action 标签和 host network 仍有供应链/隔离硬化空间。

### 发布前阻断清单

1. 按 `.env.test.example` 配置仅限本机的 `paofutest` MySQL 账号，重新执行 `npm test`，目标是 0 个夹具初始化失败。
2. 在确认允许清理生成物后删除 `.next` 并重新构建；若仍报 `route.ts`，在 CI 的 Linux 环境复现并按 Next/Windows 兼容性问题单独处理。
3. 跟踪 Next/PostCSS 修复版本；修复可用后升级锁文件并重跑 typecheck、build、全量测试和 npm audit。
4. 发布时使用不可变镜像 digest，并把 GitHub Actions 固定到审查过的 commit SHA。
5. 评估取消 host network，并补容器只读根文件系统和 capability drop。

**最终建议给老板：** 本次发现的代码级高风险 SSRF 已修复并有回归证据；会话、封禁故障处理、查询资源上限和密钥注入已完成加固。当前可以作为“安全修复完成、等待发布门禁清零”的报告，不应写成“所有发布检查均已通过”。
