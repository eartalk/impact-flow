import {
  ConflictException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import type { BootstrapInput, LoginInput } from '@impact-flow/contracts';
import {
  IDENTITY_REPOSITORY,
  type IdentityRepository,
} from '../../core/ports/identity.repository';
import {
  AUDIT_REPOSITORY,
  type AuditRepository,
} from '../../core/ports/audit.repository';
import { PasswordHasher } from '../../infrastructure/security/password-hasher';
import { SESSION_MAX_AGE_MS } from './auth.constants';

@Injectable()
export class AuthService {
  constructor(
    @Inject(IDENTITY_REPOSITORY)
    private readonly identities: IdentityRepository,
    @Inject(AUDIT_REPOSITORY)
    private readonly audit: AuditRepository,
    private readonly passwords: PasswordHasher,
  ) {}

  async bootstrapStatus() {
    return { required: !(await this.identities.hasUsers()) };
  }

  async bootstrap(input: BootstrapInput, ipAddress?: string) {
    if (await this.identities.hasUsers()) {
      throw new ConflictException('系统已经完成初始化');
    }
    const user = await this.identities.createInitialUser({
      username: input.username.trim().toLowerCase(),
      passwordHash: await this.passwords.hash(input.password),
      displayName: input.displayName.trim(),
    });
    await this.audit.write({
      operatorId: user.id,
      action: 'SYSTEM_BOOTSTRAPPED',
      resourceType: 'USER',
      resourceId: user.id,
      ipAddress,
    });
    return this.issueSession(user.id);
  }

  async login(input: LoginInput, ipAddress?: string) {
    const username = input.username.trim().toLowerCase();
    const user = await this.identities.findUserByUsername(username);
    if (!user || !(await this.passwords.verify(input.password, user.passwordHash))) {
      throw new UnauthorizedException('用户名或密码错误');
    }
    if (user.status !== 'ACTIVE') {
      throw new UnauthorizedException('账号已停用');
    }
    const issued = await this.issueSession(user.id);
    await this.audit.write({
      operatorId: user.id,
      action: 'USER_LOGIN',
      resourceType: 'USER',
      resourceId: user.id,
      ipAddress,
    });
    return issued;
  }

  getSession(token: string) {
    return this.identities.findSession(this.hashToken(token));
  }

  async logout(token: string | null, ipAddress?: string) {
    if (!token) return;
    const tokenHash = this.hashToken(token);
    const session = await this.identities.findSession(tokenHash);
    await this.identities.revokeSession(tokenHash);
    if (session) {
      await this.audit.write({
        operatorId: session.user.id,
        action: 'USER_LOGOUT',
        resourceType: 'USER',
        resourceId: session.user.id,
        ipAddress,
      });
    }
  }

  private async issueSession(userId: string) {
    const token = randomBytes(32).toString('base64url');
    await this.identities.createSession({
      userId,
      tokenHash: this.hashToken(token),
      expiresAt: new Date(Date.now() + SESSION_MAX_AGE_MS),
    });
    const session = await this.identities.findSession(this.hashToken(token));
    if (!session) throw new UnauthorizedException('无法创建登录会话');
    return { token, session };
  }

  private hashToken(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }
}
