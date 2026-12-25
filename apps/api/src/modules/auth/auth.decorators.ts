import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { AuthSession } from '@impact-flow/contracts';

export const IS_PUBLIC_KEY = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export const ADMIN_ONLY_KEY = 'adminOnly';
export const AdminOnly = () => SetMetadata(ADMIN_ONLY_KEY, true);

export type AuthenticatedRequest = {
  headers: { cookie?: string };
  auth?: AuthSession;
};

export const CurrentSession = createParamDecorator(
  (_data: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<AuthenticatedRequest>().auth!,
);
