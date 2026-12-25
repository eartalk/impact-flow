import { ForbiddenException } from '@nestjs/common';
import { AdminGuard } from './admin.guard';

describe('AdminGuard', () => {
  function context(role: 'ADMIN' | 'MEMBER' | undefined) {
    return {
      getHandler: () => undefined,
      getClass: () => undefined,
      switchToHttp: () => ({
        getRequest: () => ({ auth: role ? { user: { role } } : undefined }),
      }),
    };
  }

  it('allows admin users', () => {
    const guard = new AdminGuard({
      getAllAndOverride: jest.fn().mockReturnValue(true),
    } as never);
    expect(guard.canActivate(context('ADMIN') as never)).toBe(true);
  });

  it('rejects members and unauthenticated requests', () => {
    const guard = new AdminGuard({
      getAllAndOverride: jest.fn().mockReturnValue(true),
    } as never);
    expect(() => guard.canActivate(context('MEMBER') as never)).toThrow(
      ForbiddenException,
    );
    expect(() => guard.canActivate(context(undefined) as never)).toThrow(
      ForbiddenException,
    );
  });

  it('skips routes without the admin-only marker', () => {
    const guard = new AdminGuard({
      getAllAndOverride: jest.fn().mockReturnValue(false),
    } as never);
    expect(guard.canActivate(context('MEMBER') as never)).toBe(true);
  });
});
