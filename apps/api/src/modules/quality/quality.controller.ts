import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { AdminOnly } from '../auth/auth.decorators';
import { QualityService } from './quality.service';

@AdminOnly()
@Controller('quality-report')
export class QualityController {
  constructor(private readonly quality: QualityService) {}

  @Get()
  report(@Query('days') days?: string) {
    let numericDays: number | undefined;
    if (days !== undefined && days !== '') {
      numericDays = Number(days);
      if (!Number.isInteger(numericDays) || numericDays < 1 || numericDays > 3650) {
        throw new BadRequestException('days 必须是 1-3650 的整数');
      }
    }
    return this.quality.report(numericDays);
  }
}
