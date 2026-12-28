/**
 * User preferences
 */
export interface UserPreferences {
  theme?: "light" | "dark" | "system";
  emailNotifications?: boolean;
  marketingEmails?: boolean;
}

/**
 * User entity
 */
export interface User {
  id: string;
  email: string;
  name: string | null;
  picture: string | null;
  emailVerified: boolean;
  preferences: UserPreferences;
  createdAt: string;
  updatedAt: string;
}

/**
 * Aggregate counts across all users, not just one paginated page.
 */
export interface UserStats {
  total: number;
  verified: number;
  newThisMonth: number;
}

/**
 * User profile (public-facing subset)
 */
export interface UserProfile {
  id: string;
  name: string | null;
  picture: string | null;
}

/**
 * Create user request
 */
export interface CreateUserRequest {
  email: string;
  name?: string;
  picture?: string;
}

/**
 * Update user request
 */
export interface UpdateUserRequest {
  name?: string;
  /** `null` removes the picture. */
  picture?: string | null;
}

/**
 * Update user preferences request
 */
export interface UpdatePreferencesRequest {
  theme?: "light" | "dark" | "system";
  emailNotifications?: boolean;
  marketingEmails?: boolean;
}
