-- 需求文档同步改为后台任务，页面/接口可立即返回并轮询同步进度。
SET NAMES utf8mb4;
USE impact_flow;

ALTER TABLE requirement_source
  ADD COLUMN sync_status VARCHAR(20) NOT NULL DEFAULT 'IDLE' AFTER last_synced_at,
  ADD COLUMN sync_total INT NOT NULL DEFAULT 0 AFTER sync_status,
  ADD COLUMN sync_completed INT NOT NULL DEFAULT 0 AFTER sync_total,
  ADD COLUMN sync_message VARCHAR(500) NULL AFTER sync_completed,
  ADD COLUMN sync_started_at DATETIME(3) NULL AFTER sync_message,
  ADD COLUMN sync_finished_at DATETIME(3) NULL AFTER sync_started_at;
