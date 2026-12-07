export function resolveApprovers(input: {
  explicitApproverIds?: string[] | null;
  ownerUserId?: string | null;
  conversationOwnerId?: string | null;
  taskAssigneeUserId?: string | null;
  spaceAdminIds?: string[];
  initiatorUserId?: string | null;
  riskLevel: string;
}): string[] {
  const set = new Set<string>();
  for (const id of input.explicitApproverIds ?? []) if (id) set.add(id);
  if (set.size === 0 && input.ownerUserId) set.add(input.ownerUserId);
  if (set.size === 0 && input.taskAssigneeUserId) set.add(input.taskAssigneeUserId);
  if (set.size === 0 && input.conversationOwnerId) set.add(input.conversationOwnerId);
  if (set.size === 0) for (const id of input.spaceAdminIds ?? []) set.add(id);
  if (input.riskLevel === "L3") {
    if (input.ownerUserId) set.add(input.ownerUserId);
    if (input.initiatorUserId) set.add(input.initiatorUserId);
  }
  return [...set];
}
