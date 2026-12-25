import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import type { RowDataPacket } from 'mysql2/promise';
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import { auth } from '@modelcontextprotocol/sdk/client/auth.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js';
import { DatabaseService } from '../../infrastructure/persistence/database.service';
import { SecretCipher } from '../../infrastructure/security/secret-cipher';

const DINGTALK_SOURCE_ID = 'dingtalk-docs';
const DINGTALK_OAUTH_URL = 'https://mcp-gw.dingtalk.com/oauth/server/doc';
const DEFAULT_DINGTALK_FOLDER_ID = 'a9E05BDRVQNEvOl1spOlY15DJ63zgkYA';

interface SourceRow extends RowDataPacket {
  id: string;
  provider: string;
  name: string;
  oauth_url: string;
  status: string;
  client_information_encrypted: string | null;
  tokens_encrypted: string | null;
  code_verifier_encrypted: string | null;
  oauth_state: string | null;
  authorization_url: string | null;
  tools_json: unknown;
  last_error: string | null;
  last_synced_at: string | null;
  sync_status: string;
  sync_total: number;
  sync_completed: number;
  sync_message: string | null;
  sync_started_at: string | null;
}

@Injectable()
export class RequirementSourcesService {
  private readonly logger = new Logger(RequirementSourcesService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly config: ConfigService,
    private readonly cipher: SecretCipher,
  ) {}

  async listSources() {
    await this.ensureDingTalkSource();
    const db = await this.database.connection();
    const [rows] = await db.query<SourceRow[]>(
      `SELECT id, provider, name, oauth_url, status, tools_json, last_error,
              last_synced_at, sync_status, sync_total, sync_completed,
              sync_message, sync_started_at, sync_finished_at, updated_at,
              (SELECT COUNT(*) FROM requirement_document d WHERE d.source_id = requirement_source.id) AS document_count
       FROM requirement_source ORDER BY created_at`,
    );
    return rows.map((row) => ({
      id: row.id,
      provider: row.provider,
      name: row.name,
      oauthUrl: row.oauth_url,
      status: row.status,
      connected: row.status === 'CONNECTED',
      tools: this.parseJson(row.tools_json),
      lastError: row.last_error,
      lastSyncedAt: row.last_synced_at,
      documentCount: Number((row as unknown as { document_count?: number }).document_count ?? 0),
      syncStatus: row.sync_status,
      syncTotal: row.sync_total,
      syncCompleted: row.sync_completed,
      syncMessage: row.sync_message,
      syncStartedAt: row.sync_started_at,
      syncFinishedAt: (row as unknown as { sync_finished_at?: string }).sync_finished_at ?? null,
      updatedAt: (row as unknown as { updated_at?: string }).updated_at ?? null,
    }));
  }

  async startDingTalkOAuth() {
    const source = await this.ensureDingTalkSource();
    const registered = this.decryptJson(source.client_information_encrypted) as
      | { redirect_uris?: string[] }
      | undefined;
    const redirectUri = this.redirectUri();
    if (registered?.redirect_uris?.length && !registered.redirect_uris.includes(redirectUri)) {
      // localhost 注册的客户端不能用于生产回跳地址，丢弃后按当前回跳地址重新动态注册。
      const db = await this.database.connection();
      await db.execute(
        'UPDATE requirement_source SET client_information_encrypted = NULL WHERE id = ?',
        [source.id],
      );
    }
    const state = randomBytes(24).toString('hex');
    const db = await this.database.connection();
    await db.execute(
      `UPDATE requirement_source
       SET oauth_state = ?, authorization_url = NULL, tokens_encrypted = NULL,
           code_verifier_encrypted = NULL, last_error = NULL, status = 'AUTHORIZING'
       WHERE id = ?`,
      [state, source.id],
    );
    const fresh = await this.getSource();
    const provider = this.createProvider(fresh, state);
    try {
      const result = await auth(provider, { serverUrl: fresh.oauth_url });
      const updated = await this.getSource();
      if (result === 'AUTHORIZED') {
        await this.markConnected();
      }
      return {
        status: result,
        authorizationUrl: updated.authorization_url,
      };
    } catch (error) {
      await this.recordError(error);
      throw error;
    }
  }

  async completeDingTalkOAuth(code: string | undefined, state: string | undefined) {
    if (!code || !state) throw new BadRequestException('缺少 OAuth code 或 state');
    const source = await this.ensureDingTalkSource();
    if (!source.oauth_state || source.oauth_state !== state) {
      throw new BadRequestException('OAuth state 不匹配，请重新发起钉钉授权');
    }
    const provider = this.createProvider(source, state);
    try {
      const result = await auth(provider, {
        serverUrl: source.oauth_url,
        authorizationCode: code,
      });
      if (result === 'AUTHORIZED') await this.markConnected();
    } catch (error) {
      await this.recordError(error);
      throw error;
    }
    await this.refreshTools().catch(async (error) => {
      this.logger.warn(`钉钉 MCP 工具读取失败：${error instanceof Error ? error.message : String(error)}`);
      await this.recordError(error);
    });
    return { ok: true, status: (await this.getSource()).status };
  }

  async getDingTalkTools() {
    const source = await this.getSource();
    if (source.status !== 'CONNECTED') throw new BadRequestException('钉钉文档尚未授权');
    return this.refreshTools();
  }

  /** 只开放查询类工具，禁止从该入口调用创建、删除、改权限等写操作。 */
  async callDingTalkQueryTool(name: string, args: Record<string, unknown>) {
    const allowed = new Set([
      'search_documents',
      'search_doc_templates',
      'get_document_content',
      'get_document_info',
      'get_recent_list',
      'list_nodes',
      'list_document_blocks',
      'list_doc_versions',
      'list_doc_templates',
    ]);
    if (!allowed.has(name)) throw new BadRequestException('该钉钉文档工具不允许通过接口调用');
    const source = await this.getSource();
    if (source.status !== 'CONNECTED') throw new BadRequestException('钉钉文档尚未授权');
    const provider = this.createProvider(source, source.oauth_state ?? randomBytes(16).toString('hex'));
    const transport = new StreamableHTTPClientTransport(new URL(source.oauth_url), { authProvider: provider });
    const client = new Client({ name: 'impact-flow', version: '0.1.0' }, { capabilities: {} });
    try {
      await client.connect(transport);
      return await client.callTool({ name, arguments: args });
    } finally {
      await client.close().catch(() => undefined);
    }
  }

  /** 后台启动同步并立即返回；前端/脚本轮询 listSources 中的 syncStatus 和同步进度。 */
  async startDingTalkSync(input?: string) {
    const nodeId = (input || DEFAULT_DINGTALK_FOLDER_ID).match(/nodes\/([A-Za-z0-9]+)/)?.[1]
      ?? input ?? DEFAULT_DINGTALK_FOLDER_ID;
    if (!nodeId || nodeId.length < 10) throw new BadRequestException('缺少钉钉文件夹 nodeId');
    const source = await this.getSource();
    if (source.status !== 'CONNECTED') throw new BadRequestException('钉钉文档尚未授权');
    if (source.sync_status === 'RUNNING') {
      return { started: false, status: 'RUNNING', syncTotal: source.sync_total, syncCompleted: source.sync_completed };
    }
    const db = await this.database.connection();
    await db.execute(
      `UPDATE requirement_source SET sync_status = 'RUNNING', sync_total = 0, sync_completed = 0,
       sync_message = '正在读取需求文件夹...', sync_started_at = CURRENT_TIMESTAMP(3),
       sync_finished_at = NULL, last_error = NULL WHERE id = ?`,
      [source.id],
    );
    void this.syncDingTalkFolder(nodeId).catch(async (error) => {
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 1900);
      this.logger.error(`需求文档同步失败：${message}`);
      const db = await this.database.connection();
      await db.execute(
        `UPDATE requirement_source SET sync_status = 'FAILED', sync_message = ?,
         last_error = ?, sync_finished_at = CURRENT_TIMESTAMP(3) WHERE id = ?`,
        [message.slice(0, 480), message, source.id],
      ).catch(() => undefined);
    });
    return { started: true, status: 'RUNNING' };
  }

  async syncIfStale(maxAgeMs = 24 * 60 * 60 * 1000) {
    const source = await this.ensureDingTalkSource();
    if (source.status !== 'CONNECTED' || source.sync_status === 'RUNNING') {
      return { started: false, reason: 'NOT_ELIGIBLE' };
    }
    const db = await this.database.connection();
    const [rows] = await db.query<any[]>(
      `SELECT (last_synced_at IS NULL OR last_synced_at < DATE_SUB(NOW(3), INTERVAL ? SECOND)) AS stale
       FROM requirement_source WHERE id = ?`,
      [Math.floor(maxAgeMs / 1000), source.id],
    );
    if (!Number(rows[0]?.stale)) return { started: false, reason: 'FRESH' };
    return this.startDingTalkSync();
  }

  /** 递归读取指定钉钉文件夹（含子文件夹）下的在线文档，写入需求文档库。 */
  async syncDingTalkFolder(input: string) {
    const nodeId = input.match(/nodes\/([A-Za-z0-9]+)/)?.[1] ?? input;
    if (!nodeId || nodeId.length < 10) throw new BadRequestException('缺少钉钉文件夹 nodeId');
    const source = await this.getSource();
    if (source.status !== 'CONNECTED') throw new BadRequestException('钉钉文档尚未授权');
    const provider = this.createProvider(source, source.oauth_state ?? randomBytes(16).toString('hex'));
    const transport = new StreamableHTTPClientTransport(new URL(source.oauth_url), { authProvider: provider });
    const client = new Client({ name: 'impact-flow', version: '0.1.0' }, { capabilities: {} });
    const queue = [nodeId];
    const seen = new Set<string>();
    const docs: Array<{ nodeId: string; name: string; docUrl?: string; workspaceId?: string }> = [];
    let folderCount = 0;
    let failed = 0;
    try {
      await client.connect(transport);
      while (queue.length) {
        const folderId = queue.shift()!;
        if (seen.has(folderId)) continue;
        seen.add(folderId);
        folderCount += 1;
        const listed = unwrapToolData(await client.callTool({ name: 'list_nodes', arguments: { folderId } }));
        for (const node of listed.nodes ?? []) {
          if (node.nodeType === 'folder') queue.push(node.nodeId);
          else if (node.extension === 'adoc' || node.contentType === 'ALIDOC') {
            docs.push({ nodeId: node.nodeId, name: node.name, docUrl: node.docUrl, workspaceId: node.workspaceId });
          }
        }
      }
      const db = await this.database.connection();
      let completed = 0;
      await db.execute(
        `UPDATE requirement_source SET sync_total = ?, sync_completed = 0,
         sync_message = ?, sync_status = 'RUNNING' WHERE id = ?`,
        [docs.length, `正在同步 0/${docs.length} 篇需求文档`, source.id],
      );
      for (const doc of docs) {
        try {
          const data = unwrapToolData(await client.callTool({
            name: 'get_document_content',
            arguments: { nodeId: doc.nodeId },
          }));
          const content = String(data.markdown ?? '');
          const title = String(data.title ?? doc.name);
          const url = String(data.docUrl ?? doc.docUrl ?? '');
          const hash = createHash('sha256').update(content).digest('hex');
          await db.execute(
            `INSERT INTO requirement_document
               (id, source_id, external_id, title, url, content, content_hash, metadata)
             VALUES (UUID(), ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               title = VALUES(title), url = VALUES(url), content = VALUES(content),
               content_hash = VALUES(content_hash), metadata = VALUES(metadata),
               synced_at = CURRENT_TIMESTAMP(3)`,
            [source.id, doc.nodeId, title.slice(0, 500), url.slice(0, 1000), content, hash,
              JSON.stringify({ workspaceId: doc.workspaceId ?? null, nodeId: doc.nodeId })],
          );
        } catch (error) {
          failed += 1;
          this.logger.warn(`需求文档读取失败 ${doc.name}: ${error instanceof Error ? error.message : String(error)}`);
        }
        completed += 1;
        await db.execute(
          'UPDATE requirement_source SET sync_completed = ?, sync_message = ? WHERE id = ?',
          [completed, `正在同步 ${completed}/${docs.length} 篇需求文档`, source.id],
        );
      }
      await db.execute(
        `UPDATE requirement_source SET last_synced_at = CURRENT_TIMESTAMP(3),
         last_error = NULL, sync_status = 'SUCCESS', sync_total = ?,
         sync_completed = ?, sync_message = ?, sync_finished_at = CURRENT_TIMESTAMP(3)
         WHERE id = ?`,
        [docs.length, completed, `同步完成：${docs.length - failed}/${docs.length} 篇`, source.id],
      );
      return { folders: folderCount, documents: docs.length, synced: docs.length - failed, failed };
    } finally {
      await client.close().catch(() => undefined);
    }
  }

  /**
   * 为一次代码变更检索需求文档。只返回文档片段和原文链接，不把整份文档注入 AI。
   */
  async retrieveRequirementContext(queries: string[], limit = 3) {
    const db = await this.database.connection();
    const [rows] = await db.query<any[]>(
      `SELECT id, title, url, content FROM requirement_document
       WHERE title <> '' OR content <> '' ORDER BY synced_at DESC LIMIT 1000`,
    );
    const stopWords = new Set([
      '新增', '修改', '修复', '优化', '支持', '功能', '需求', '接口', '问题', '调整',
      '增加', '提高', '更新', '项目', '系统', '页面', '数据', '实现', '处理', '返回',
    ]);
    const terms = new Set<string>();
    for (const query of queries) {
      const text = query.toLowerCase().replace(/\s+/g, ' ');
      for (const word of text.match(/[a-z][a-z0-9_]{3,}/g) ?? []) {
        if (!stopWords.has(word)) terms.add(word);
      }
      for (const chunk of text.match(/[\u4e00-\u9fff]{2,}/g) ?? []) {
        if (chunk.length <= 8 && !stopWords.has(chunk)) terms.add(chunk);
        for (let i = 0; i < chunk.length - 1; i += 1) {
          const term = chunk.slice(i, i + 2);
          if (!stopWords.has(term)) terms.add(term);
        }
      }
    }
    const candidates = rows.map((row) => {
      const title = String(row.title ?? '');
      const content = String(row.content ?? '');
      let score = 0;
      let matchedTerm = '';
      for (const term of terms) {
        if (!term) continue;
        const weight = term.length >= 4 ? 4 : term.length === 3 ? 3 : term.length === 2 ? 1 : 1;
        if (title.toLowerCase().includes(term)) {
          score += weight * 5;
          matchedTerm ||= term;
        }
        if (content.toLowerCase().includes(term)) {
          score += weight;
          matchedTerm ||= term;
        }
      }
      const clean = content.replace(/\s+/g, ' ').trim();
      const at = matchedTerm ? Math.max(0, clean.toLowerCase().indexOf(matchedTerm)) : 0;
      const excerpt = clean ? clean.slice(Math.max(0, at - 100), at + 300) : title;
      return {
        documentId: String(row.id),
        title,
        url: String(row.url ?? ''),
        excerpt,
        score,
      };
    }).filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
    return candidates.map(({ score: _score, ...item }) => item);
  }

  private async refreshTools() {
    const source = await this.getSource();
    const provider = this.createProvider(source, source.oauth_state ?? randomBytes(16).toString('hex'));
    const transport = new StreamableHTTPClientTransport(new URL(source.oauth_url), { authProvider: provider });
    const client = new Client({ name: 'impact-flow', version: '0.1.0' }, { capabilities: {} });
    try {
      await client.connect(transport);
      const result = await client.listTools();
      const tools = result.tools.map((tool) => ({
        name: tool.name,
        description: tool.description ?? '',
      }));
      const db = await this.database.connection();
      await db.execute('UPDATE requirement_source SET tools_json = ? WHERE id = ?', [JSON.stringify(tools), source.id]);
      return tools;
    } finally {
      await client.close().catch(() => undefined);
    }
  }

  private createProvider(source: SourceRow, state: string): OAuthClientProvider {
    const service = this;
    const redirectUri = this.redirectUri();
    return {
      get redirectUrl() {
        return redirectUri;
      },
      get clientMetadata(): OAuthClientMetadata {
        return {
          client_name: 'Impact Flow 回归分析',
          redirect_uris: [redirectUri],
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          token_endpoint_auth_method: 'none',
        };
      },
      state: () => state,
      clientInformation: async (): Promise<OAuthClientInformationMixed | undefined> =>
        service.decryptJson((await service.getSource()).client_information_encrypted) ?? undefined,
      saveClientInformation: async (information) => {
        const db = await service.database.connection();
        await db.execute(
          'UPDATE requirement_source SET client_information_encrypted = ? WHERE id = ?',
          [service.cipher.encrypt(JSON.stringify(information)), source.id],
        );
      },
      tokens: async (): Promise<OAuthTokens | undefined> =>
        service.decryptJson((await service.getSource()).tokens_encrypted) ?? undefined,
      saveTokens: async (tokens) => {
        const db = await service.database.connection();
        await db.execute(
          `UPDATE requirement_source SET tokens_encrypted = ?, status = 'CONNECTED', last_error = NULL WHERE id = ?`,
          [service.cipher.encrypt(JSON.stringify(tokens)), source.id],
        );
      },
      redirectToAuthorization: async (authorizationUrl) => {
        const db = await service.database.connection();
        await db.execute(
          'UPDATE requirement_source SET authorization_url = ?, status = ? WHERE id = ?',
          [authorizationUrl.toString(), 'AUTHORIZATION_REQUIRED', source.id],
        );
      },
      saveCodeVerifier: async (verifier) => {
        const db = await service.database.connection();
        await db.execute(
          'UPDATE requirement_source SET code_verifier_encrypted = ? WHERE id = ?',
          [service.cipher.encrypt(verifier), source.id],
        );
      },
      codeVerifier: async () => {
        const verifier = service.decryptString((await service.getSource()).code_verifier_encrypted);
        if (!verifier) throw new Error('未找到 OAuth PKCE verifier，请重新发起授权');
        return verifier;
      },
      invalidateCredentials: async (scope) => {
        const db = await service.database.connection();
        if (scope === 'tokens' || scope === 'all') {
          await db.execute(
            `UPDATE requirement_source SET tokens_encrypted = NULL, status = 'NEEDS_REAUTH' WHERE id = ?`,
            [source.id],
          );
        }
        if (scope === 'client' || scope === 'all') {
          await db.execute(
            'UPDATE requirement_source SET client_information_encrypted = NULL WHERE id = ?',
            [source.id],
          );
        }
      },
    };
  }

  private redirectUri() {
    const origin = (this.config.get<string>('WEB_ORIGIN') ?? 'http://localhost:5173').replace(/\/+$/, '');
    return `${origin}/api/requirement-sources/oauth/callback`;
  }

  private async ensureDingTalkSource(): Promise<SourceRow> {
    const db = await this.database.connection();
    await db.execute(
      `INSERT IGNORE INTO requirement_source (id, provider, name, oauth_url, status)
       VALUES (?, 'DINGTALK_DOCS', '钉钉需求文档', ?, 'DISCONNECTED')`,
      [DINGTALK_SOURCE_ID, DINGTALK_OAUTH_URL],
    );
    return this.getSource();
  }

  private async getSource(): Promise<SourceRow> {
    const db = await this.database.connection();
    const [rows] = await db.query<SourceRow[]>(
      'SELECT * FROM requirement_source WHERE id = ? LIMIT 1',
      [DINGTALK_SOURCE_ID],
    );
    if (!rows[0]) throw new BadRequestException('需求文档来源尚未初始化');
    return rows[0];
  }

  private async markConnected() {
    const db = await this.database.connection();
    await db.execute(
      `UPDATE requirement_source SET status = 'CONNECTED', last_error = NULL, authorization_url = NULL WHERE id = ?`,
      [DINGTALK_SOURCE_ID],
    );
  }

  private async recordError(error: unknown) {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 1900);
    const db = await this.database.connection();
    await db.execute(
      `UPDATE requirement_source SET last_error = ?, status = IF(status = 'CONNECTED', 'NEEDS_REAUTH', status) WHERE id = ?`,
      [message, DINGTALK_SOURCE_ID],
    );
  }

  private decryptJson(value: string | null): any {
    const plain = this.decryptString(value);
    if (!plain) return undefined;
    return JSON.parse(plain);
  }

  private decryptString(value: string | null): string | undefined {
    if (!value) return undefined;
    try {
      return this.cipher.decrypt(value);
    } catch {
      return undefined;
    }
  }

  private parseJson(value: unknown) {
    if (typeof value === 'string') {
      try { return JSON.parse(value); } catch { return null; }
    }
    return value ?? null;
  }
}

function unwrapToolData(result: any): any {
  if (result?.structuredContent) return result.structuredContent;
  const text = result?.content?.find((item: any) => item?.type === 'text')?.text;
  if (typeof text === 'string') {
    try { return JSON.parse(text); } catch { return { text }; }
  }
  return result ?? {};
}
