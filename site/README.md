# 青禾种植监测 · Harness 版

系统支持咖啡、茶树和澳洲坚果。网页首页和 `/#field` 打开现场查看页，显示实际登记的地块、采样与摄像头。微信小程序使用 `/#field?embed=1`，隐藏管理入口。管理员可直接打开 `/#field-admin`。演示地址为 `/#demo`。

现场服务需要独立的 `FIELD_READ_TOKEN` 与 `FIELD_WRITE_TOKEN` 服务端绑定，采集网关可再绑定 `FIELD_INGEST_TOKEN`。所有令牌至少 16 位、无空白且互不相同。查看现场数据使用查看口令，后台建档、配置设备和处理任务使用管理口令。采集口令可提交采样、更新已登记镜头的播放地址、读取启用的萤石续签清单。管理口令只在当前页面内存中保留。新增地块的预警阈值由现场确定。手机交付包附初始化工具、数据模板、人工巡检录入与接入说明。开发服务器可将 `/api` 请求转发到本机 4318 端口。

D1 部署先按 `drizzle/meta/_journal.json` 的顺序应用尚未执行的迁移，再切换新版 Worker。养护复核迁移为 `0004_field_care_audit`，通知清单迁移为 `0005_field_notifications`。已应用 0004 的站点仅需追加 0005。迁移保留既有任务、处理记录和采样。升级后首次通过鉴权的现场数据请求会补登记可识别的退役编号，并核对已有自动恢复记录的同刻观测。

V0.3 增加今日事项、地块详情联动与养护任务闭环。今日事项由后台按优先级排序，点击进入对应地块或任务。地图选中地块后，测点、指标趋势、模拟摄像头和关联任务保持一致。

养护流程为创建→指派模拟人员→开始执行→提交反馈和模拟证据→复核通过或退回。只有复核通过才通过 Harness 更新模拟观测；退回可补充后重新提交。巡检可闭环解除示例标记，也可保留异常继续跟进。恢复场景会取消当前活跃任务并保留历史，旧任务不能再修改新场景。

## 结构与复用边界

`src/` 保留青禾界面。监测、问答、养护操作和历史记录通过 `/api/crops/*` 请求服务端；浏览器只保留匿名访问凭据和界面偏好。

`harness/` 是从 `../phase2-fusion-main/backend/src/` 同步的依赖白名单，同一个 `HarnessRuntime` 负责队列、冻结输入、生成、校验和运行审计。新增作物 profile 与 Worker Store 适配支持原流程。`harness/SOURCE_MANIFEST.json` 包含逐文件来源及 SHA-256，禁止在此副本单独修改业务逻辑。

本轮实际抽取并共用 `review-lifecycle.js`（原 ReviewWorkflow 的去重、证据前置、审核校验及事件快照）和 `brief-items.js`（原 workspaceBrief 的事项结构及优先级排序）。胶林原入口和作物适配都导入同一份模块。作物任务 API 不暴露直接改读数能力，旧 `/care` 返回 `WORKFLOW_REQUIRED`。

`worker/index.js` 提供静态资源、`/api/field/*` 现场接口与 `/api/crops/*` 演示接口。现场采样按基地、地块、指标、来源和采样时间保存。演示部分独立保存匿名访客的业务状态、运行输入、事件和结果。CAS 版本检查防止并发覆盖，requestId 防重复提交。演示保留最近 20 次完整运行、100 条养护记录，最多 1000 次问答/处理操作。

## 开发与验证

本机完整联调请在原项目运行 `npm --prefix frontend run dev:crops`，它同时启动 4318 后台与 4308 前端。需要在本目录修改页面时，可保留该后台，再运行本目录的 `npm run dev`。

```sh
npm run sync:harness
npm run build
```

需要 Node.js 24.14 或以上。构建将 React 资源内嵌到 Worker，输出 `dist/server/index.js`。先前输出移入忽略目录 `.sites-runtime/build-history/`，不会批量删除。`.openai/hosting.json` 保留现有 Site ID 与逻辑 `DB` 绑定；D1 表通过 `drizzle/` 的 schema-only 迁移部署。

原项目测试：`node --test backend/test/crop-integration.test.js backend/test/crop-worker.test.js backend/test/crop-workflow.test.js`。站点构建后运行 `node scripts/verify-worker.mjs`，验证打包 Worker 的完整闭环及隔离。本地 SQLite 与公开 D1 数据互相独立；不会上传原项目的环境变量、数据库、真实观测或模型配置。

## 现场交付包复验

从站点目录运行，使用项目现有 Node.js 和 Python 3。打包器会核对前端副本、数据库结构、Harness 来源、构建输入、Worker 和离线 HTML。最后一条命令在独立内存库中验证 ZIP 自带的 Worker 和 SQL。

```sh
npm run sync:harness && npx tsc -b && npm run build && node scripts/verify-worker.mjs
cp dist/server/index.js ../crop-monitor-portable/lan/site-worker.mjs
node ../crop-monitor-portable/scripts/build-offline.mjs
python3 ../crop-monitor-portable/scripts/package-mobile.py
node scripts/verify-worker.mjs '../crop-monitor-portable/dist/青禾种植监测-免VPN演示包.zip'
```
