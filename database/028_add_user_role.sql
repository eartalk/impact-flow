-- 全局基础访问控制：工作空间移除后，用账号级全局角色区分管理员与普通成员。
-- ADMIN 可以维护 AI 配置、通知配置、自动化策略并查看审计日志；
-- MEMBER 可以查看分析、触发巡检/分析和提交回归反馈。

SET NAMES utf8mb4;
USE impact_flow;

ALTER TABLE user_account
  ADD COLUMN role VARCHAR(20) NOT NULL DEFAULT 'MEMBER'
    COMMENT '全局角色：ADMIN/MEMBER' AFTER status;

UPDATE user_account SET role = 'ADMIN' WHERE username = 'admin';
