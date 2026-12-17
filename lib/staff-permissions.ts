export const staffPermissions = ['view', 'add-notes', 'change-status', 'publish', 'view-results', 'manage-results', 'manage-team', 'view-clinical'] as const;
export type Permission = typeof staffPermissions[number];
export type PermissionPolicy = { supervisor: Permission[]; staff: Permission[] };
export const defaultPolicy: PermissionPolicy = {
  supervisor: [...staffPermissions],
  staff: ['view', 'add-notes', 'change-status', 'view-clinical'],
};
export function validatePolicy(value: unknown): PermissionPolicy {
  if (!value || typeof value !== 'object') throw new Error('Invalid permissions.');
  const input = value as Record<string, unknown>;
  const result = {} as PermissionPolicy;
  for (const role of ['supervisor', 'staff'] as const) {
    const list = input[role];
    if (!Array.isArray(list) || list.some(p => !staffPermissions.includes(p)) || !list.includes('view')) throw new Error('Each role needs request access and recognized permissions.');
    result[role] = [...new Set(list)] as Permission[];
  }
  if (!result.supervisor.includes('manage-team') || result.staff.includes('manage-team')) throw new Error('Only supervisors can manage staff access.');
  // Supervisors always see clinical details; this also keeps policies saved before this permission existed working.
  if (!result.supervisor.includes('view-clinical')) result.supervisor.push('view-clinical');
  if (result.staff.includes('manage-results')) throw new Error('Only supervisors can edit results assumptions.');
  return result;
}
export function permissionsFor(role: string, policy: PermissionPolicy): Permission[] {
  if (role === 'owner') return [...staffPermissions];
  if (role === 'supervisor' || role === 'practice-admin') return [...policy.supervisor];
  if (['staff', 'scheduler', 'eligibility', 'clinical-triage'].includes(role)) return [...policy.staff];
  return role === 'viewer' ? ['view'] : [];
}
