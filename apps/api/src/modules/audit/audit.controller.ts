import { Controller, Get, Query } from '@nestjs/common';
import { AuditService } from './audit.service';
import { ListAuditLogsDto } from './dto/list-audit-logs.dto';
import { AdminOnly } from '../auth/auth.decorators';

@AdminOnly()
@Controller('audit-logs')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  list(@Query() query: ListAuditLogsDto) {
    return this.audit.list(query);
  }
}
