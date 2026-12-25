-- 回归分析预检支持：用户选择「连续跳过 N 次」后，后续 N-1 个新版本在预检时自动跳过，
-- 不再进入 AI 分析；配额消耗完后恢复人工确认。

SET NAMES utf8mb4;
USE impact_flow;

ALTER TABLE project
  ADD COLUMN skip_remaining INT NOT NULL DEFAULT 0
    COMMENT '连续跳过剩余的新版本数量；0 表示不跳过' AFTER pending_commits;
