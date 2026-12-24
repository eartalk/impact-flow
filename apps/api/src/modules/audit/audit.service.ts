import { Inject, Injectable } from '@nestjs/common';
import type { AuditLogPage, AuditLogQuery } from '@impact-flow/contracts';
import {
  AUDIT_REPOSITORY,
  type AuditRepository,
} from '../../core/ports/audit.repository';

@Injectable()
export class AuditService {
  constructor(
    @Inject(AUDIT_REPOSITORY)
    private readonly audit: AuditRepository,
  ) {}

  list(query: AuditLogQuery): Promise<AuditLogPage> {
    return this.audit.list(query);
  }
}
