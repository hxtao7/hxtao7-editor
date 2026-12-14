# Codex 剪辑联动

从 04-开发 目录启动工作台。执行 node scripts/timeline-sync.mjs list 确认项目已在线，再用 read 读取目标时间轴。先确认项目和片段，保持用户手调和锁定片段。apply 提交修改，依据 src/engine/timelineSync.ts 组织批次，收到 applied 后核对实际时间轴。优先用发行版界面列出的动效。项目素材和密钥都放本机。
