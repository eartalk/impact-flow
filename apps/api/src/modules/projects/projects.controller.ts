import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CreateProjectDto } from './dto/create-project.dto';
import { UpdateProjectDto } from './dto/update-project.dto';
import { ListInspectionLogsDto } from './dto/list-inspection-logs.dto';
import { ProjectsService } from './projects.service';
import { AdminOnly } from '../auth/auth.decorators';

@Controller('projects')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get()
  list() {
    return this.projects.list();
  }

  @Get('inspection-logs')
  listInspectionLogs(@Query() query: ListInspectionLogsDto) {
    return this.projects.listInspectionLogs(query);
  }

  @Post()
  @AdminOnly()
  create(@Body() input: CreateProjectDto) {
    return this.projects.create(input);
  }

  @Patch(':id')
  @AdminOnly()
  update(@Param('id') id: string, @Body() input: UpdateProjectDto) {
    return this.projects.update(id, input);
  }

  @Delete(':id')
  @AdminOnly()
  remove(
    @Param('id') id: string,
    @Query('force') force: string | undefined,
    @Query('confirmation') confirmation: string | undefined,
  ) {
    return this.projects.remove(id, force === 'true', confirmation);
  }

  @Get(':id/deletion-impact')
  deletionImpact(@Param('id') id: string) {
    return this.projects.getDeletionImpact(id);
  }

  @Post(':id/detect-version')
  detectVersion(@Param('id') id: string) {
    return this.projects.detectVersion(id);
  }

  /** 确定性预检：只读 diff + 文件分类，不调用 AI。 */
  @Post(':id/triage')
  triage(@Param('id') id: string) {
    return this.projects.triage(id);
  }

  /** 跳过当前待检测版本；count 表示本次 + 后续连续跳过的总次数。 */
  @Post(':id/skip')
  skip(@Param('id') id: string, @Body() input: { count?: number }) {
    return this.projects.skipCurrentChange(id, input?.count);
  }

  @Post(':id/test-connection')
  testConnection(@Param('id') id: string) {
    return this.projects.testConnection(id);
  }

  @Post('inspect-all')
  inspectAll() {
    return this.projects.inspectAll();
  }

  @Post(':id/inspect-version')
  inspectVersion(@Param('id') id: string) {
    return this.projects.inspectVersion(id);
  }
}
