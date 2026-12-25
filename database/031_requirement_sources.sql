-- 通用需求文档源 + 钉钉文档 MCP OAuth 凭证。
-- token / client information / PKCE verifier 仅以密文形式存储。

SET NAMES utf8mb4;
USE impact_flow;

CREATE TABLE IF NOT EXISTS requirement_source (
  id VARCHAR(36) NOT NULL,
  provider VARCHAR(64) NOT NULL,
  name VARCHAR(255) NOT NULL,
  oauth_url VARCHAR(1024) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'DISCONNECTED',
  client_information_encrypted MEDIUMTEXT NULL,
  tokens_encrypted MEDIUMTEXT NULL,
  code_verifier_encrypted TEXT NULL,
  oauth_state VARCHAR(128) NULL,
  authorization_url TEXT NULL,
  tools_json JSON NULL,
  last_error VARCHAR(2000) NULL,
  last_synced_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_requirement_source_provider (provider)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS requirement_document (
  id VARCHAR(36) NOT NULL,
  source_id VARCHAR(36) NOT NULL,
  external_id VARCHAR(500) NOT NULL,
  title VARCHAR(500) NOT NULL,
  url VARCHAR(1000) NULL,
  content LONGTEXT NOT NULL,
  content_hash CHAR(64) NOT NULL,
  metadata JSON NULL,
  updated_at_external DATETIME(3) NULL,
  synced_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uk_requirement_document_source_external (source_id, external_id),
  KEY idx_requirement_document_source (source_id)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
