-- ZEITGEIST PRIVATE core schema (MySQL 8 / MariaDB 10.6+). Timestamps are UTC DATETIME(3). IDs are UUID v4 strings.
CREATE TABLE users (
  id CHAR(36) NOT NULL,
  email VARCHAR(254) NOT NULL,
  emailVerifiedAt DATETIME(3) NULL,
  phone VARCHAR(20) NULL,
  phoneVerifiedAt DATETIME(3) NULL,
  passwordHash VARCHAR(255) NOT NULL,
  roles JSON NOT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'PENDING_VERIFICATION',
  mfaEnabled TINYINT(1) NOT NULL DEFAULT 0,
  mfaSecretEnc TEXT NULL,
  failedLoginCount INT NOT NULL DEFAULT 0,
  lockedUntil DATETIME(3) NULL,
  lastLoginAt DATETIME(3) NULL,
  settings JSON NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  deletionRequestedAt DATETIME(3) NULL,
  deletedAt DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_email (email),
  UNIQUE KEY uq_users_phone (phone),
  KEY ix_users_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE sessions (
  id CHAR(36) NOT NULL,
  userId CHAR(36) NOT NULL,
  tokenHash VARCHAR(64) NOT NULL,
  csrfHash VARCHAR(64) NOT NULL,
  userAgent VARCHAR(300) NULL,
  ipHash VARCHAR(64) NULL,
  mfaPassedAt DATETIME(3) NULL,
  createdAt DATETIME(3) NOT NULL,
  lastSeenAt DATETIME(3) NOT NULL,
  expiresAt DATETIME(3) NOT NULL,
  revokedAt DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_sessions_token (tokenHash),
  KEY ix_sessions_user (userId),
  KEY ix_sessions_expires (expiresAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE auth_tokens (
  id CHAR(36) NOT NULL,
  userId CHAR(36) NOT NULL,
  purpose VARCHAR(30) NOT NULL,
  tokenHash VARCHAR(64) NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  expiresAt DATETIME(3) NOT NULL,
  consumedAt DATETIME(3) NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_auth_tokens_hash (tokenHash),
  KEY ix_auth_tokens_user (userId, purpose)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE subscriber_profiles (
  id CHAR(36) NOT NULL,
  userId CHAR(36) NOT NULL,
  displayName VARCHAR(60) NOT NULL,
  avatarAssetId CHAR(36) NULL,
  locale VARCHAR(10) NOT NULL DEFAULT 'en-NG',
  discreetNotifications TINYINT(1) NOT NULL DEFAULT 1,
  ageAssuredAt DATETIME(3) NULL,
  ageAssuranceMethod VARCHAR(40) NULL,
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_subscriber_user (userId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE consent_records (
  id CHAR(36) NOT NULL,
  subjectUserId CHAR(36) NOT NULL,
  kind VARCHAR(40) NOT NULL,
  documentVersion VARCHAR(60) NOT NULL,
  version INT NOT NULL,
  contentId CHAR(36) NULL,
  participantRef VARCHAR(100) NULL,
  participantDetailsEnc TEXT NULL,
  participantVerificationId CHAR(36) NULL,
  documentKeyEnc TEXT NULL,
  grantedAt DATETIME(3) NOT NULL,
  revokedAt DATETIME(3) NULL,
  revokedReason VARCHAR(500) NULL,
  ipHash VARCHAR(64) NULL,
  PRIMARY KEY (id),
  KEY ix_consent_content (contentId),
  KEY ix_consent_subject (subjectUserId, kind)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE policy_settings (
  `key` VARCHAR(120) NOT NULL,
  `value` JSON NOT NULL,
  description VARCHAR(500) NULL,
  updatedById CHAR(36) NULL,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (`key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE audit_logs (
  id CHAR(36) NOT NULL,
  seq BIGINT NOT NULL,
  actorUserId CHAR(36) NULL,
  actorRoles JSON NOT NULL,
  action VARCHAR(120) NOT NULL,
  resourceType VARCHAR(60) NOT NULL,
  resourceId VARCHAR(80) NULL,
  outcome VARCHAR(20) NOT NULL DEFAULT 'SUCCESS',
  requestId VARCHAR(40) NULL,
  ipHash VARCHAR(64) NULL,
  userAgent VARCHAR(200) NULL,
  metadata JSON NOT NULL,
  prevHash CHAR(64) NULL,
  `hash` CHAR(64) NULL,
  occurredAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_audit_seq (seq),
  KEY ix_audit_actor (actorUserId, occurredAt),
  KEY ix_audit_resource (resourceType, resourceId),
  KEY ix_audit_action (action, occurredAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE rate_limits (
  k CHAR(64) NOT NULL,
  hits INT NOT NULL,
  expiresAt DATETIME(3) NOT NULL,
  PRIMARY KEY (k),
  KEY ix_rate_expires (expiresAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
