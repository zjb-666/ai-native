import type { RiskLevel } from "@nativeoffice/shared";

export interface RiskRuleLike {
  toolName?: string | null;
  commandRegex?: string | null;
  pathPrefix?: string | null;
  level: string;
  enabled: boolean;
}

export function classifyRisk(
  input: { actionType: string; command?: string; paths?: string[]; suggested?: RiskLevel },
  rules: RiskRuleLike[],
): RiskLevel {
  for (const rule of rules.filter((r) => r.enabled)) {
    if (rule.toolName && rule.toolName === input.actionType) return rule.level as RiskLevel;
    if (rule.commandRegex && input.command) {
      try {
        if (new RegExp(rule.commandRegex, "i").test(input.command)) return rule.level as RiskLevel;
      } catch {
        /* ignore bad regex */
      }
    }
    if (rule.pathPrefix && input.paths?.some((p) => p.startsWith(rule.pathPrefix!))) {
      return rule.level as RiskLevel;
    }
  }
  // conservative default when no rule matches
  return input.suggested === "L1" ? "L2" : (input.suggested ?? "L2");
}

export const DEFAULT_RISK_RULES: Array<Omit<RiskRuleLike, "enabled"> & { name: string; enabled: boolean }> = [
  { name: "destructive-rm", commandRegex: "\\brm\\b|\\bdel\\b|Remove-Item", level: "L3", enabled: true },
  { name: "git-push-force", commandRegex: "git\\s+push.*--force", level: "L3", enabled: true },
  { name: "shell-write", toolName: "shell", level: "L2", enabled: true },
  { name: "read-file", toolName: "read_file", level: "L1", enabled: true },
];
