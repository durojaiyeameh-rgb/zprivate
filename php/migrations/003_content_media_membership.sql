-- Content, media, access rules, membership tiers, subscriptions, purchases, entitlements, follows.
-- MySQL reserved words avoided on purpose: "rank" -> tierRank, "interval" -> billingInterval, "position" -> sortOrder.

CREATE TABLE follows (
  id CHAR(36) NOT NULL,
  followerId CHAR(36) NOT NULL,
  creatorAccountId CHAR(36) NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_follow (followerId, creatorAccountId),
  KEY ix_follow_creator (creatorAccountId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE membership_tiers (
  id CHAR(36) NOT NULL,
  creatorAccountId CHAR(36) NOT NULL,
  name VARCHAR(40) NOT NULL,
  description VARCHAR(300) NOT NULL DEFAULT '',
  benefits JSON NOT NULL,
  tierRank INT NOT NULL DEFAULT 1,
  monthlyPriceKobo BIGINT NOT NULL,
  annualPriceKobo BIGINT NULL,
  currency VARCHAR(3) NOT NULL DEFAULT 'NGN',
  isActive TINYINT(1) NOT NULL DEFAULT 1,
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_tier_name (creatorAccountId, name),
  KEY ix_tier_creator (creatorAccountId, isActive)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE content (
  id CHAR(36) NOT NULL,
  creatorAccountId CHAR(36) NOT NULL,
  authoredByUserId CHAR(36) NOT NULL,
  type VARCHAR(10) NOT NULL,
  title VARCHAR(120) NOT NULL,
  body TEXT NULL,
  classification VARCHAR(12) NOT NULL DEFAULT 'GENERAL',
  status VARCHAR(20) NOT NULL DEFAULT 'DRAFT',
  tags JSON NOT NULL,
  priceKobo BIGINT NULL,
  currency VARCHAR(3) NOT NULL DEFAULT 'NGN',
  scheduledAt DATETIME(3) NULL,
  publishedAt DATETIME(3) NULL,
  archivedAt DATETIME(3) NULL,
  takenDownAt DATETIME(3) NULL,
  takedownReason VARCHAR(500) NULL,
  rightsComplete TINYINT(1) NOT NULL DEFAULT 0,
  viewCount INT NOT NULL DEFAULT 0,
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_content_creator (creatorAccountId, status),
  KEY ix_content_pub (status, publishedAt),
  KEY ix_content_sched (status, scheduledAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE media_assets (
  id CHAR(36) NOT NULL,
  creatorAccountId CHAR(36) NOT NULL,
  contentId CHAR(36) NULL,
  kind VARCHAR(10) NOT NULL,
  storageKey VARCHAR(190) NOT NULL,
  mimeType VARCHAR(40) NOT NULL,
  sizeBytes BIGINT NOT NULL,
  sha256 VARCHAR(64) NULL,
  sortOrder INT NOT NULL DEFAULT 0,
  processingStatus VARCHAR(20) NOT NULL DEFAULT 'PENDING_UPLOAD',
  malwareScanStatus VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  isPublicPreview TINYINT(1) NOT NULL DEFAULT 0,
  failureReason VARCHAR(300) NULL,
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_media_key (storageKey),
  KEY ix_media_content (contentId, sortOrder),
  KEY ix_media_creator (creatorAccountId),
  KEY ix_media_status (processingStatus)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE upload_sessions (
  id CHAR(36) NOT NULL,
  creatorAccountId CHAR(36) NOT NULL,
  contentId CHAR(36) NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'OPEN',
  declaredMime VARCHAR(40) NOT NULL,
  declaredSize BIGINT NOT NULL,
  storageKey VARCHAR(190) NOT NULL,
  expiresAt DATETIME(3) NOT NULL,
  completedAt DATETIME(3) NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_upload_key (storageKey),
  KEY ix_upload_creator (creatorAccountId, status),
  KEY ix_upload_exp (expiresAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE content_access_rules (
  id CHAR(36) NOT NULL,
  contentId CHAR(36) NOT NULL,
  kind VARCHAR(16) NOT NULL,
  tierId CHAR(36) NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_rule_content (contentId),
  KEY ix_rule_tier (tierId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE subscriptions (
  id CHAR(36) NOT NULL,
  subscriberId CHAR(36) NOT NULL,
  creatorAccountId CHAR(36) NOT NULL,
  tierId CHAR(36) NOT NULL,
  billingInterval VARCHAR(10) NOT NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'INCOMPLETE',
  priceKobo BIGINT NOT NULL,
  currency VARCHAR(3) NOT NULL DEFAULT 'NGN',
  currentPeriodStart DATETIME(3) NULL,
  currentPeriodEnd DATETIME(3) NULL,
  cancelAtPeriodEnd TINYINT(1) NOT NULL DEFAULT 0,
  cancelledAt DATETIME(3) NULL,
  cancellationReason VARCHAR(300) NULL,
  failedPaymentCount INT NOT NULL DEFAULT 0,
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_sub_subscriber (subscriberId, status),
  KEY ix_sub_creator (creatorAccountId, status),
  KEY ix_sub_period (status, currentPeriodEnd)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE purchases (
  id CHAR(36) NOT NULL,
  buyerId CHAR(36) NOT NULL,
  product VARCHAR(20) NOT NULL,
  contentId CHAR(36) NULL,
  creatorAccountId CHAR(36) NOT NULL,
  priceKobo BIGINT NOT NULL,
  currency VARCHAR(3) NOT NULL DEFAULT 'NGN',
  status VARCHAR(12) NOT NULL DEFAULT 'PENDING',
  createdAt DATETIME(3) NOT NULL,
  completedAt DATETIME(3) NULL,
  PRIMARY KEY (id),
  KEY ix_purchase_buyer (buyerId, status),
  KEY ix_purchase_creator (creatorAccountId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE entitlements (
  id CHAR(36) NOT NULL,
  userId CHAR(36) NOT NULL,
  resourceType VARCHAR(16) NOT NULL,
  source VARCHAR(16) NOT NULL,
  creatorAccountId CHAR(36) NULL,
  tierId CHAR(36) NULL,
  contentId CHAR(36) NULL,
  subscriptionId CHAR(36) NULL,
  purchaseId CHAR(36) NULL,
  validFrom DATETIME(3) NOT NULL,
  validUntil DATETIME(3) NULL,
  revokedAt DATETIME(3) NULL,
  revokedReason VARCHAR(300) NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_ent_user (userId, resourceType, revokedAt),
  KEY ix_ent_content (userId, contentId),
  KEY ix_ent_sub (subscriptionId),
  KEY ix_ent_purchase (purchaseId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
