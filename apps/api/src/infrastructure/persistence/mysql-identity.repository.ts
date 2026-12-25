import { ConflictException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { RowDataPacket } from 'mysql2/promise';
import type { AuthSession } from '@impact-flow/contracts';
import type {
  IdentityRepository,
  StoredUser,
} from '../../core/ports/identity.repository';
import { DatabaseService } from './database.service';

type UserRow = RowDataPacket & {
  id: string;
  username: string;
  password_hash: string;
  display_name: string;
  status: StoredUser['status'];
  role: StoredUser['role'];
};

type SessionRow = RowDataPacket & {
  user_id: string;
  username: string;
  display_name: string;
  user_status: StoredUser['status'];
  role: StoredUser['role'];
};

@Injectable()
export class MysqlIdentityRepository implements IdentityRepository {
  constructor(private readonly database: DatabaseService) {}

  async hasUsers() {
    const db = await this.database.connection();
    const [rows] = await db.query<(RowDataPacket & { total: number })[]>(
      'SELECT COUNT(*) AS total FROM user_account',
    );
    return Number(rows[0]?.total ?? 0) > 0;
  }

  async createInitialUser(input: {
    username: string;
    passwordHash: string;
    displayName: string;
  }) {
    const db = await this.database.connection();
    const connection = await db.getConnection();
    const userId = randomUUID();
    try {
      await connection.beginTransaction();
      const [counts] = await connection.query<(RowDataPacket & { total: number })[]>(
        'SELECT COUNT(*) AS total FROM user_account FOR UPDATE',
      );
      if (Number(counts[0]?.total ?? 0) > 0) {
        throw new ConflictException('系统已经完成初始化');
      }
      await connection.execute(
        `INSERT INTO user_account
         (id, username, password_hash, display_name, role)
         VALUES (?, ?, ?, ?, 'ADMIN')`,
        [userId, input.username, input.passwordHash, input.displayName],
      );
      await connection.commit();
      return (await this.findUserByUsername(input.username))!;
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  async findUserByUsername(username: string) {
    const db = await this.database.connection();
    const [rows] = await db.query<UserRow[]>(
      `SELECT id, username, password_hash, display_name, status, role
       FROM user_account WHERE username = ? LIMIT 1`,
      [username],
    );
    return rows[0] ? this.mapUser(rows[0]) : null;
  }

  async createSession(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }) {
    const db = await this.database.connection();
    await db.execute(
      `INSERT INTO auth_session
       (id, user_id, token_hash, expires_at)
       VALUES (?, ?, ?, ?)`,
      [randomUUID(), input.userId, input.tokenHash, input.expiresAt],
    );
    await db.execute(
      'UPDATE user_account SET last_login_at = CURRENT_TIMESTAMP(3) WHERE id = ?',
      [input.userId],
    );
  }

  async findSession(tokenHash: string): Promise<AuthSession | null> {
    const db = await this.database.connection();
    const [rows] = await db.query<SessionRow[]>(
      `SELECT u.id AS user_id, u.username, u.display_name,
              u.status AS user_status, u.role
       FROM auth_session s
       JOIN user_account u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.revoked_at IS NULL
         AND s.expires_at > CURRENT_TIMESTAMP(3)
         AND u.status = 'ACTIVE'
       LIMIT 1`,
      [tokenHash],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      user: {
        id: row.user_id,
        username: row.username,
        displayName: row.display_name,
        status: row.user_status,
        role: row.role,
      },
    };
  }

  async revokeSession(tokenHash: string) {
    const db = await this.database.connection();
    await db.execute(
      `UPDATE auth_session SET revoked_at = CURRENT_TIMESTAMP(3)
       WHERE token_hash = ? AND revoked_at IS NULL`,
      [tokenHash],
    );
  }

  private mapUser(row: UserRow): StoredUser {
    return {
      id: row.id,
      username: row.username,
      passwordHash: row.password_hash,
      displayName: row.display_name,
      status: row.status,
      role: row.role,
    };
  }
}
