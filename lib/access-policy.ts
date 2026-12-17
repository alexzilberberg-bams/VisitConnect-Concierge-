export type StaffRole = 'owner' | 'supervisor' | 'staff' | 'practice-admin' | 'scheduler' | 'eligibility' | 'clinical-triage' | 'viewer';
export type StaffAction = 'publish' | 'manage-requests' | 'manage-team' | 'view';
const permissions: Record<StaffRole, readonly StaffAction[]> = {
  supervisor: ['view', 'publish', 'manage-requests', 'manage-team'],
  staff: ['view', 'manage-requests'],
  owner: ['view', 'publish', 'manage-requests', 'manage-team'],
  'practice-admin': ['view', 'publish', 'manage-requests', 'manage-team'],
  scheduler: ['view', 'manage-requests'],
  eligibility: ['view', 'manage-requests'],
  'clinical-triage': ['view', 'manage-requests'],
  viewer: ['view'],
};
export function can(role: string, action: StaffAction): boolean {
  return Object.prototype.hasOwnProperty.call(permissions, role) && permissions[role as StaffRole].includes(action);
}
export function activeStaff(member: { status: string; role: string } | null | undefined): boolean {
  return member?.status === 'active' && can(member.role, 'view');
}
