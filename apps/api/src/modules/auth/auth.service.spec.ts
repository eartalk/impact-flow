import { createHash } from 'node:crypto';
import type { AuthSession } from '@impact-flow/contracts';
import { AuthService } from './auth.service';

const user = {
  id: 'user-1',
  username: 'admin',
  passwordHash: 'hashed',
  displayName: '管理员',
  status: 'ACTIVE' as const,
  role: 'ADMIN' as const,
};

function newSession(): AuthSession {
  return {
    user: {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      status: 'ACTIVE',
      role: 'ADMIN',
    },
  };
}

describe('AuthService', () => {
  function setup() {
    const identities = {
      hasUsers: jest.fn().mockResolvedValue(true),
      createInitialUser: jest.fn().mockResolvedValue(user),
      findUserByUsername: jest.fn().mockResolvedValue(user),
      createSession: jest.fn().mockResolvedValue(undefined),
      findSession: jest.fn().mockResolvedValue(newSession()),
      revokeSession: jest.fn().mockResolvedValue(undefined),
    };
    const audit = { write: jest.fn().mockResolvedValue(undefined) };
    const passwords = {
      verify: jest.fn().mockResolvedValue(true),
      hash: jest.fn().mockResolvedValue('hashed'),
    };
    const service = new AuthService(identities as never, audit as never, passwords as never);
    return { identities, audit, passwords, service };
  }

  it('bootstraps the first user and issues a session', async () => {
    const { identities, audit, passwords, service } = setup();
    identities.hasUsers.mockResolvedValue(false);

    const result = await service.bootstrap(
      { username: ' Admin ', password: 'password-123', displayName: ' 管理员 ' },
      '10.0.0.1',
    );

    expect(passwords.hash).toHaveBeenCalledWith('password-123');
    expect(identities.createInitialUser).toHaveBeenCalledWith({
      username: 'admin',
      passwordHash: 'hashed',
      displayName: '管理员',
    });
    expect(identities.createSession).toHaveBeenCalledWith(
      expect.objectContaining({ userId: user.id }),
    );
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        operatorId: user.id,
        action: 'SYSTEM_BOOTSTRAPPED',
        ipAddress: '10.0.0.1',
      }),
    );
    expect(result.session).toEqual(newSession());
  });

  it('rejects bootstrap after the system is initialized', async () => {
    const { identities, service } = setup();

    await expect(
      service.bootstrap({
        username: 'admin2',
        password: 'password-123',
        displayName: '管理员 2',
      }),
    ).rejects.toThrow('系统已经完成初始化');
    expect(identities.createInitialUser).not.toHaveBeenCalled();
  });

  it('logs in with a valid password and hashes the issued token for storage', async () => {
    const { identities, audit, service } = setup();

    const result = await service.login({ username: ' Admin ', password: 'password-123' }, '10.0.0.2');

    expect(identities.findUserByUsername).toHaveBeenCalledWith('admin');
    expect(result.session).toEqual(newSession());
    const stored = identities.createSession.mock.calls[0]?.[0] as { tokenHash: string };
    expect(stored.tokenHash).toBe(createHash('sha256').update(result.token).digest('hex'));
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ operatorId: user.id, action: 'USER_LOGIN' }),
    );
  });

  it('rejects an invalid password or a disabled account', async () => {
    const { identities, passwords, service } = setup();
    passwords.verify.mockResolvedValue(false);
    await expect(
      service.login({ username: 'admin', password: 'wrong' }),
    ).rejects.toThrow('用户名或密码错误');

    passwords.verify.mockResolvedValue(true);
    identities.findUserByUsername.mockResolvedValue({ ...user, status: 'DISABLED' });
    await expect(
      service.login({ username: 'admin', password: 'password-123' }),
    ).rejects.toThrow('账号已停用');
    expect(identities.createSession).not.toHaveBeenCalled();
  });

  it('revokes the session on logout and records an audit entry', async () => {
    const { identities, audit, service } = setup();
    const token = 'session-token-value';
    const tokenHash = createHash('sha256').update(token).digest('hex');

    await service.logout(token, '10.0.0.3');

    expect(identities.revokeSession).toHaveBeenCalledWith(tokenHash);
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'USER_LOGOUT', operatorId: user.id }),
    );
  });
});
