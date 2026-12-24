-- 移除多工作空间（租户）功能
--
-- 数据保留策略：
--   1. 项目、分析、巡检、通知投递、AI 配置、审计日志等业务数据全部保留，只是不再按工作空间隔离。
--   2. 自动化策略与待检测通知配置原本是工作空间级配置，这里各自收敛为一份全局配置，
--      取最近更新的一条策略作为全局值。
--   3. workspace / workspace_member / workspace_automation_policy 三张工作空间专属表删除。
--
-- 执行方式（必须显式指定字符集，否则中文注释会乱码）：
--   pnpm --filter @impact-flow/api migrate 027_remove_workspace_feature.sql

SET NAMES utf8mb4;
USE impact_flow;

-- 1) 自动化策略改为全局表：automation_code 主键。
--    旧表仍在时不能复用同名外键，所以先建表、后添加外键约束。
CREATE TABLE automation_policy (
  automation_code VARCHAR(100) NOT NULL COMMENT '自动化策略编码',
  enabled TINYINT(1) NOT NULL DEFAULT 0 COMMENT '是否启用：0否/1是',
  settings JSON NULL COMMENT '自动化策略非敏感参数（JSON）',
  config_version INT NOT NULL DEFAULT 1 COMMENT '配置结构版本',
  updated_by CHAR(36) NULL COMMENT '最后修改用户ID',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间',
  PRIMARY KEY (automation_code)
) ENGINE=InnoDB
  DEFAULT CHARACTER SET utf8mb4
  COLLATE utf8mb4_0900_ai_ci
  COMMENT='自动化策略表';

INSERT INTO automation_policy
  (automation_code, enabled, settings, config_version, updated_by, created_at, updated_at)
SELECT automation_code, enabled, settings, config_version, updated_by, created_at, updated_at
FROM (
  SELECT
    automation_code,
    enabled,
    settings,
    config_version,
    updated_by,
    created_at,
    updated_at,
    ROW_NUMBER() OVER (
      PARTITION BY automation_code
      ORDER BY updated_at DESC, config_version DESC, workspace_id
    ) AS row_num
  FROM workspace_automation_policy
) ranked
WHERE row_num = 1
  AND automation_code IN (
    'AUTO_VERSION_INSPECTION',
    'AUTO_CHANGE_ANALYSIS_AFTER_INSPECTION'
  );

DROP TABLE workspace_automation_policy;

ALTER TABLE automation_policy
  ADD CONSTRAINT fk_automation_policy_updater
    FOREIGN KEY (updated_by) REFERENCES user_account (id) ON DELETE SET NULL;

-- 2) 待检测通知配置改为单例表（id 固定为 1）。
CREATE TABLE pending_notification_config_new (
  id TINYINT NOT NULL DEFAULT 1 COMMENT '单例配置ID（固定为1）',
  enabled TINYINT(1) NOT NULL DEFAULT 0 COMMENT '是否启用待检测通知：0否/1是',
  webhook_encrypted TEXT NULL COMMENT '加密后的钉钉机器人Webhook',
  webhook_hint VARCHAR(32) NULL COMMENT 'Webhook脱敏展示尾段',
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间',
  PRIMARY KEY (id)
) ENGINE=InnoDB
  DEFAULT CHARACTER SET utf8mb4
  COLLATE utf8mb4_0900_ai_ci
  COMMENT='待检测通知全局配置表';

INSERT INTO pending_notification_config_new
  (id, enabled, webhook_encrypted, webhook_hint, updated_at)
SELECT 1, enabled, webhook_encrypted, webhook_hint, updated_at
FROM pending_notification_config
ORDER BY enabled DESC, updated_at DESC, workspace_id
LIMIT 1;

-- 如果旧表没有任何配置，也初始化一条关闭状态的全局配置。
INSERT IGNORE INTO pending_notification_config_new (id, enabled) VALUES (1, 0);

DROP TABLE pending_notification_config;
RENAME TABLE pending_notification_config_new TO pending_notification_config;

-- 3) 业务表去掉 workspace_id / last_workspace_id，并收紧全局唯一约束。
ALTER TABLE project
  DROP FOREIGN KEY fk_project_workspace,
  DROP INDEX idx_project_workspace,
  DROP INDEX uk_project_workspace_code,
  ADD UNIQUE KEY uk_project_code (code),
  DROP COLUMN workspace_id;

ALTER TABLE ai_provider_config
  DROP FOREIGN KEY fk_ai_provider_workspace,
  DROP INDEX idx_ai_provider_workspace,
  DROP COLUMN workspace_id;

ALTER TABLE auth_session
  DROP FOREIGN KEY fk_auth_session_workspace,
  DROP INDEX fk_auth_session_workspace,
  DROP COLUMN workspace_id;

ALTER TABLE audit_log
  DROP FOREIGN KEY fk_audit_workspace,
  DROP INDEX idx_audit_workspace_time,
  ADD KEY idx_audit_time (created_at),
  DROP COLUMN workspace_id;

ALTER TABLE pending_notification_delivery
  DROP FOREIGN KEY fk_pending_notification_delivery_workspace,
  DROP INDEX idx_pending_notification_workspace_time,
  DROP COLUMN workspace_id;

ALTER TABLE user_account
  DROP FOREIGN KEY fk_user_account_last_workspace,
  DROP INDEX idx_user_account_last_workspace,
  DROP COLUMN last_workspace_id;

-- 4) 删除工作空间成员与工作空间表。
DROP TABLE workspace_member;
DROP TABLE workspace;
