export const BUILTIN_WORKFLOW_TEMPLATES = [
  {
    key: "requirement_full",
    name: "需求全流程",
    description: "飞书/群聊建任务 → 开发 → 提测 → 测试链 → 验收 → 文档",
    definition: {
      statuses: ["backlog", "ready", "in_progress", "in_review", "to_test", "testing", "done"],
      humanGates: ["方案选择", "提测确认", "发布确认"],
      automations: [
        { trigger: { type: "task_status", to: "to_test" }, actions: [{ type: "assign_agent", capability: "test" }] },
        { trigger: { type: "task_status", to: "done" }, actions: [{ type: "assign_agent", capability: "docs" }] },
      ],
    },
  },
  {
    key: "api_test_baseline",
    name: "接口测试基建",
    description: "按域拆批、三方对账、分层场景、清理三跑、覆盖率",
    definition: {
      automations: [{ trigger: { type: "manual" }, actions: [{ type: "assign_agent", capability: "api_test" }] }],
    },
  },
  {
    key: "api_test_incremental",
    name: "版本增量接口测",
    description: "待测试分析 → 打包建版本任务 → Apifox 分支 → 跑测回写 → 上线合并",
    definition: {
      automations: [
        { trigger: { type: "task_status", to: "to_test" }, actions: [{ type: "assign_agent", capability: "api_test", mode: "analyze_only" }] },
      ],
    },
  },
  {
    key: "auto_bugfix",
    name: "自动修 bug",
    description: "复现 → 最小修复 → 回归 → 人工确认合入",
    definition: { humanGates: ["方案选择", "合入确认"] },
  },
  {
    key: "unattended_intake",
    name: "无人值守接需求",
    description: "群助手整理讨论成任务草稿，人确认后 ready",
    definition: {},
  },
  {
    key: "docs_follow_release",
    name: "文档跟随发版",
    description: "done/release 触发文档 Agent",
    definition: {
      automations: [{ trigger: { type: "task_status", to: "done" }, actions: [{ type: "assign_agent", capability: "docs" }] }],
    },
  },
  {
    key: "baseline_patrol",
    name: "基线巡检",
    description: "定时扫描门禁漂移并开任务追责",
    definition: {
      automations: [{ trigger: { type: "cron", expr: "0 */2 * * *" }, actions: [{ type: "assign_agent", capability: "ops" }] }],
    },
  },
] as const;
