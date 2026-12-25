-- 支持显式 base/target commit 区间分析：此类任务成功时不推进项目的上次分析版本基线。
-- 普通生产巡检分析保持 advance_baseline = 1 的默认行为。

SET NAMES utf8mb4;
USE impact_flow;

ALTER TABLE analysis_task
  ADD COLUMN advance_baseline TINYINT(1) NOT NULL DEFAULT 1
    COMMENT '成功分析后是否推进项目上次分析版本基线' AFTER target_commit;
