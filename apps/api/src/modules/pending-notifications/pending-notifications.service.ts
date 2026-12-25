import {
  BadGatewayException,
  BadRequestException,
  Inject,
  Injectable,
} from '@nestjs/common';
import type {
  CommitSummary,
  NotificationDeliveryLogPage,
  NotificationDeliveryLogQuery,
  PendingNotificationConfig,
  Project,
  UpdatePendingNotificationConfigInput,
} from '@impact-flow/contracts';
import {
  NOTIFICATION_GATEWAY,
  isNotificationDeliveryError,
  type NotificationGateway,
} from '../../core/ports/notification.gateway';
import {
  PENDING_NOTIFICATION_REPOSITORY,
  type PendingNotificationRepository,
  type StoredPendingNotificationConfig,
} from '../../core/ports/pending-notification.repository';
import { SecretCipher } from '../../infrastructure/security/secret-cipher';

const CHANNEL = 'DINGTALK';

@Injectable()
export class PendingNotificationsService {
  constructor(
    @Inject(PENDING_NOTIFICATION_REPOSITORY)
    private readonly repository: PendingNotificationRepository,
    @Inject(NOTIFICATION_GATEWAY)
    private readonly gateway: NotificationGateway,
    private readonly cipher: SecretCipher,
  ) {}

  async getConfig() {
    return this.publicConfig(await this.repository.findConfig());
  }

  async listDeliveries(query: NotificationDeliveryLogQuery) {
    return this.repository.listDeliveries(query);
  }

  async updateConfig(input: UpdatePendingNotificationConfigInput) {
    const existing = await this.repository.findConfig();
    const webhook = input.dingTalkWebhook?.trim();
    if (webhook) this.validateWebhook(webhook);
    if (input.enabled && !webhook && !existing.webhookEncrypted) {
      throw new BadRequestException('开启待检测通知前请先填写钉钉 Webhook');
    }
    const saved = await this.repository.saveConfig({
      enabled: input.enabled,
      webhookEncrypted: webhook ? this.cipher.encrypt(webhook) : undefined,
      webhookHint: webhook ? this.webhookHint(webhook) : undefined,
    });
    return this.publicConfig(saved);
  }

  async test() {
    const config = await this.repository.findConfig();
    if (!config.webhookEncrypted) {
      throw new BadRequestException('请先保存钉钉 Webhook');
    }
    try {
      await this.gateway.test(this.cipher.decrypt(config.webhookEncrypted));
    } catch (error) {
      // 测试接口面向 HTTP 调用，保持 502 语义，同时不丢失失败原因
      throw new BadGatewayException(this.describe(error).message);
    }
    return {
      success: true,
      message: '钉钉测试通知发送成功',
      checkedAt: new Date().toISOString(),
    };
  }

  async notifyIfNeeded(input: {
    project: Project;
    baseCommit: string;
    targetCommit: string;
    commits: CommitSummary[];
  }) {
    if (!input.commits.length) return false;
    const config = await this.repository.findConfig();
    if (!config.enabled || !config.webhookEncrypted) return false;
    if (
      await this.repository.wasDelivered(
        input.project.id,
        input.targetCommit,
      )
    ) {
      return false;
    }

    const base = {
      projectId: input.project.id,
      targetCommit: input.targetCommit,
      channel: CHANNEL,
    } as const;

    try {
      await this.gateway.sendPendingChange({
        webhook: this.cipher.decrypt(config.webhookEncrypted),
        projectName: input.project.name,
        projectCode: input.project.code,
        branch: input.project.productionBranch,
        baseCommit: input.baseCommit,
        targetCommit: input.targetCommit,
        commits: input.commits,
      });
    } catch (error) {
      const failure = this.describe(error);
      // 失败也要留痕；不标记成功，下次巡检会继续重试（at-least-once）
      await this.repository.recordDelivery({
        ...base,
        status: 'FAILED',
        errorCode: failure.code,
        errorMessage: failure.message,
      });
      throw error;
    }

    await this.repository.recordDelivery({ ...base, status: 'SUCCESS' });
    return true;
  }

  /**
   * 仅在巡检状态发生「成功 → 失败 / 失败 → 成功」切换时通知，
   * 避免持续失败时每 5 分钟重复刷屏。复用的仍是“待检测通知”的钉钉配置。
   */
  async notifyInspectionTransitions(input: {
    failed: Project[];
    recovered: Project[];
  }) {
    if (!input.failed.length && !input.recovered.length) return false;
    const config = await this.repository.findConfig();
    if (!config.enabled || !config.webhookEncrypted) return false;
    await this.gateway.sendInspectionAlert({
      webhook: this.cipher.decrypt(config.webhookEncrypted),
      failed: input.failed.map((project) => ({
        projectName: project.name,
        projectCode: project.code,
        errorMessage: project.checkError ?? '未知巡检错误',
      })),
      recovered: input.recovered.map((project) => ({
        projectName: project.name,
        projectCode: project.code,
      })),
    });
    return true;
  }

  private describe(error: unknown): { code: string; message: string } {
    const message = error instanceof Error ? error.message : String(error);
    if (isNotificationDeliveryError(error)) {
      return { code: error.code, message };
    }
    return { code: 'UNKNOWN', message };
  }

  private publicConfig(
    config: StoredPendingNotificationConfig,
  ): PendingNotificationConfig {
    return {
      enabled: config.enabled,
      webhookConfigured: Boolean(config.webhookEncrypted),
      webhookMasked: config.webhookHint
        ? '钉钉 Webhook ••••' + config.webhookHint
        : null,
      updatedAt: config.updatedAt,
    };
  }

  private validateWebhook(value: string) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new BadRequestException('钉钉 Webhook 地址格式不正确');
    }
    const allowedHosts = new Set(['oapi.dingtalk.com', 'api.dingtalk.com']);
    if (
      url.protocol !== 'https:' ||
      !allowedHosts.has(url.hostname.toLowerCase()) ||
      !url.pathname.includes('/robot/send')
    ) {
      throw new BadRequestException('仅支持钉钉机器人 HTTPS Webhook');
    }
  }

  private webhookHint(value: string) {
    try {
      const token = new URL(value).searchParams.get('access_token');
      return (token || value).slice(-4);
    } catch {
      return value.slice(-4);
    }
  }
}
