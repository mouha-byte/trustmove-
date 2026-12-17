// ============================================
// USER ROLES - single source of truth
// ============================================

export const USER_ROLES = {
  CLIENT: 'CLIENT',
  TRANSITAIRE: 'TRANSITAIRE',
  TRANSPORTEUR: 'TRANSPORTEUR',
  RESPONSABLE_OPERATIONS: 'RESPONSABLE_OPERATIONS',
  SUPER_ADMIN: 'SUPER_ADMIN',
} as const;

export type UserRole = (typeof USER_ROLES)[keyof typeof USER_ROLES];

// Self-registering public roles (cahier §7.x): anyone may sign up as these.
export const PUBLIC_ROLES: readonly UserRole[] = [
  USER_ROLES.CLIENT,
  USER_ROLES.TRANSITAIRE,
];

// Administrative roles with elevated access across modules.
export const ADMIN_ROLES: readonly string[] = [
  USER_ROLES.SUPER_ADMIN,
  USER_ROLES.RESPONSABLE_OPERATIONS,
];

// Professional/provider roles.
export const PROVIDER_ROLES: readonly string[] = [USER_ROLES.TRANSITAIRE];
