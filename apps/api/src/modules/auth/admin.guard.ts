import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  ADMIN_ONLY_KEY,
  type AuthenticatedRequest,
} from './auth.decorators';

/** 全局管理员守卫：与 AuthGuard 一样以 APP_GUARD 注册，必须在 AuthGuard 之后执行。 */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext) {
    const adminOnly = this.reflector.getAllAndOverride<boolean>(ADMIN_ONLY_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!adminOnly) return true;
    const request = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();
    if (request.auth?.user.role !== 'ADMIN') {
      throw new ForbiddenException('当前账号没有管理员权限');
    }
    return true;
  }
}
