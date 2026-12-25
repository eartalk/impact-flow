import { BadRequestException, Body, Controller, Get, Post, Query, Res } from '@nestjs/common';
import { AdminOnly, Public } from '../auth/auth.decorators';
import { RequirementSourcesService } from './requirement-sources.service';

@Controller('requirement-sources')
export class RequirementSourcesController {
  constructor(private readonly sources: RequirementSourcesService) {}

  @AdminOnly()
  @Get()
  list() {
    return this.sources.listSources();
  }

  /** 发起钉钉文档 MCP OAuth 授权，返回钉钉登录授权 URL。 */
  @AdminOnly()
  @Post('dingtalk/connect')
  connect() {
    return this.sources.startDingTalkOAuth();
  }

  @AdminOnly()
  @Get('dingtalk/tools')
  tools() {
    return this.sources.getDingTalkTools();
  }

  @AdminOnly()
  @Post('dingtalk/tools/call')
  callTool(@Body() input: { name?: string; arguments?: Record<string, unknown> }) {
    if (!input?.name) return { error: '缺少工具名称' };
    return this.sources.callDingTalkQueryTool(input.name, input.arguments ?? {});
  }

  @AdminOnly()
  @Post('dingtalk/sync')
  sync(@Body() input?: { nodeId?: string }) {
    return this.sources.startDingTalkSync(input?.nodeId);
  }

  /** 调试/验收用：查看一组关键词会命中哪些需求文档片段。 */
  @AdminOnly()
  @Post('retrieve')
  retrieve(@Body() input: { queries?: string[]; limit?: number }) {
    return this.sources.retrieveRequirementContext(input?.queries ?? [], input?.limit);
  }

  /** 钉钉 OAuth 回调地址，不能要求浏览器 Cookie。 */
  @Public()
  @Get('oauth/callback')
  async callback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') error: string | undefined,
    @Res() response: any,
  ) {
    if (error) {
      response.status(400).type('text/html').send(page('授权未完成', `钉钉返回：${escapeHtml(error)}`));
      return;
    }
    try {
      const result = await this.sources.completeDingTalkOAuth(code, state);
      response.type('text/html').send(
        page('钉钉文档已连接', result.status === 'CONNECTED'
          ? '授权成功，可以关闭此页面回到 Impact Flow。'
          : `授权状态：${escapeHtml(result.status)}`),
      );
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      response.status(400).type('text/html').send(page('授权失败', escapeHtml(message)));
    }
  }
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[character] ?? character));
}

function page(title: string, message: string) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${title}</title></head>
<body style="font-family:system-ui;padding:48px;color:#263445"><h1>${title}</h1><p>${message}</p></body></html>`;
}
