import { Body, Controller, Get, Header, Param, Patch, Post, Query } from '@nestjs/common';
import { AnalysesService } from './analyses.service';
import { renderAnalysisReport } from '../../core/services/analysis-report.builder';
import { CreateAnalysisDto } from './dto/create-analysis.dto';
import { ListAnalysisLogsDto } from './dto/list-analysis-logs.dto';
import { CurrentSession } from '../auth/auth.decorators';
import type { AuthSession } from '@impact-flow/contracts';
import { UpdateRegressionFeedbackDto } from './dto/update-regression-feedback.dto';

@Controller('analyses')
export class AnalysesController {
  constructor(private readonly analyses: AnalysesService) {}

  @Get()
  list() {
    return this.analyses.list();
  }

  @Get('logs')
  listLogs(@Query() query: ListAnalysisLogsDto) {
    return this.analyses.listLogs(query);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.analyses.get(id);
  }

  @Get(':id/report.md')
  @Header('Content-Type', 'text/markdown; charset=utf-8')
  async report(@Param('id') id: string) {
    return renderAnalysisReport(await this.analyses.get(id));
  }

  @Get(':id/test-plan')
  getTestPlan(@Param('id') id: string) {
    return this.analyses.getTestPlan(id);
  }

  @Post()
  create(@Body() input: CreateAnalysisDto) {
    return this.analyses.create(input.projectId);
  }

  @Post(':id/rerun')
  rerun(@Param('id') id: string) {
    return this.analyses.rerun(id);
  }

  @Patch(':id/regression-targets/:targetId/feedback')
  updateRegressionFeedback(
    @Param('id') id: string,
    @Param('targetId') targetId: string,
    @Body() input: UpdateRegressionFeedbackDto,
    @CurrentSession() session: AuthSession,
  ) {
    return this.analyses.updateRegressionFeedback(
      id,
      targetId,
      input,
      session.user,
    );
  }
}
