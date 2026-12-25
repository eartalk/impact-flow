import type { AuthSession } from '@impact-flow/contracts';

export const IDENTITY_REPOSITORY = Symbol('IDENTITY_REPOSITORY');

export interface StoredUser {
  id: string;
  username: string;
  passwordHash: string;
  displayName: string;
  status: 'ACTIVE' | 'DISABLED';
  role: 'ADMIN' | 'MEMBER';
}

export interface IdentityRepository {
  hasUsers(): Promise<boolean>;
  createInitialUser(input: {
    username: string;
    passwordHash: string;
    displayName: string;
  }): Promise<StoredUser>;
  findUserByUsername(username: string): Promise<StoredUser | null>;
  createSession(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<void>;
  findSession(tokenHash: string): Promise<AuthSession | null>;
  revokeSession(tokenHash: string): Promise<void>;
}
