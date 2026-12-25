import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Param,
  Post,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'node:crypto';
import { Public } from '../auth/auth.decorators';
import { AnalysesService } from '../analyses/analyses.service';
import { ProjectsService } from '../projects/projects.service';
import { renderAnalysisReport } from '../../core/services/analysis-report.builder';

/**
 * 面向 CI 的最小入口，使用 X-CI-Token 鉴权而不是浏览器 Cookie。
 * 适合由 CI runner 或部署流水线调用；没有配置 CI_API_TOKEN 时整个接口关闭。
 */
@Controller('ci')
export class CiController {
  constructor(
    private readonly config: ConfigService,
    private readonly projects: ProjectsService,
    private readonly analyses: AnalysesService,
  ) {}

  /** 巡检指定项目；有新的待检测提交时创建一次分析并返回任务。 */
  @Public()
  @Post('projects/:id/inspect-and-analyze')
  async inspectAndAnalyze(
    @Param('id') id: string,
    @Headers('x-ci-token') token?: string,
  ) {
    this.assertToken(token);
    const project = await this.projects.inspectVersion(id, 'MANUAL');
    if (project.checkStatus !== 'SUCCESS') {
      return {
        project,
        analysis: null,
        message: project.checkError ?? '巡检失败',
      };
    }
    if (project.pendingCommitCount < 1) {
      return { project, analysis: null, message: '没有待检测变更' };
    }
    const analysis = await this.analyses.create(id);
    return { project, analysis };
  }

  /** 对任意 base/target commit 组合创建区间分析，不推进项目生产基线。 */
  @Public()
  @Post('projects/:id/range-analyses')
  async createRangeAnalysis(
    @Param('id') id: string,
    @Body() input: { baseCommit?: string; targetCommit?: string },
    @Headers('x-ci-token') token?: string,
  ) {
    this.assertToken(token);
    if (!input?.baseCommit || !input?.targetCommit) {
      throw new BadRequestException('baseCommit 和 targetCommit 必填');
    }
    const analysis = await this.analyses.createRange(
      id,
      input.baseCommit,
      input.targetCommit,
    );
    return { analysis };
  }

  /** 供 CI 轮询任务状态。 */
  @Public()
  @Get('analyses/:id')
  getAnalysis(
    @Param('id') id: string,
    @Headers('x-ci-token') token?: string,
  ) {
    this.assertToken(token);
    return this.analyses.get(id);
  }

  /** 可直接写入 GITHUB_STEP_SUMMARY 的 Markdown 报告。 */
  @Public()
  @Get('analyses/:id/report.md')
  @Header('Content-Type', 'text/markdown; charset=utf-8')
  async report(
    @Param('id') id: string,
    @Headers('x-ci-token') token?: string,
  ) {
    this.assertToken(token);
    return renderAnalysisReport(await this.analyses.get(id));
  }

  /** 供自动化接口项目消费：按业务模块返回 pytest 路径和命令。 */
  @Public()
  @Get('analyses/:id/test-plan')
  getTestPlan(
    @Param('id') id: string,
    @Headers('x-ci-token') token?: string,
  ) {
    this.assertToken(token);
    return this.analyses.getTestPlan(id);
  }

  private assertToken(token: string | undefined) {
    const expected = this.config.get<string>('CI_API_TOKEN')?.trim();
    if (!expected) {
      throw new ServiceUnavailableException('CI 接口未启用，请先配置 CI_API_TOKEN');
    }
    if (!token) throw new UnauthorizedException('缺少 CI Token');
    const actualBuffer = Buffer.from(token);
    const expectedBuffer = Buffer.from(expected);
    if (
      actualBuffer.length !== expectedBuffer.length ||
      !timingSafeEqual(actualBuffer, expectedBuffer)
    ) {
      throw new UnauthorizedException('CI Token 无效');
    }
  }
}
