CREATE TABLE private_identities (
  id CHAR(36) NOT NULL,
  userId CHAR(36) NOT NULL,
  legalNameEnc TEXT NOT NULL,
  dateOfBirthEnc TEXT NOT NULL,
  addressEnc TEXT NULL,
  idDocumentTypeEnc TEXT NULL,
  idDocumentNumberEnc TEXT NULL,
  idDocumentBlindIndex VARCHAR(64) NULL,
  encryptionKeyVersion INT NOT NULL DEFAULT 1,
  retainUntil DATETIME(3) NULL,
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  erasedAt DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_identity_user (userId),
  UNIQUE KEY uq_identity_doc (idDocumentBlindIndex)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE verification_records (
  id CHAR(36) NOT NULL,
  userId CHAR(36) NOT NULL,
  studioId CHAR(36) NULL,
  kind VARCHAR(30) NOT NULL,
  provider VARCHAR(40) NOT NULL,
  providerRef VARCHAR(120) NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  evidenceKeyEnc TEXT NULL,
  outcome JSON NOT NULL,
  reviewedById CHAR(36) NULL,
  reviewedAt DATETIME(3) NULL,
  rejectionReason VARCHAR(500) NULL,
  expiresAt DATETIME(3) NULL,
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_verif_provider_ref (provider, providerRef),
  KEY ix_verif_user (userId, kind),
  KEY ix_verif_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE creator_accounts (
  id CHAR(36) NOT NULL,
  userId CHAR(36) NOT NULL,
  type VARCHAR(20) NOT NULL DEFAULT 'INDIVIDUAL',
  status VARCHAR(20) NOT NULL DEFAULT 'DRAFT',
  submittedAt DATETIME(3) NULL,
  approvedAt DATETIME(3) NULL,
  suspendedAt DATETIME(3) NULL,
  suspensionReason VARCHAR(500) NULL,
  reviewNote VARCHAR(1000) NULL,
  reviewedById CHAR(36) NULL,
  reviewedAt DATETIME(3) NULL,
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_creator_user (userId),
  KEY ix_creator_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE creator_profiles (
  id CHAR(36) NOT NULL,
  creatorAccountId CHAR(36) NOT NULL,
  username VARCHAR(40) NOT NULL,
  displayName VARCHAR(60) NOT NULL,
  bio VARCHAR(2000) NOT NULL DEFAULT '',
  avatarAssetId CHAR(36) NULL,
  bannerAssetId CHAR(36) NULL,
  tags JSON NOT NULL,
  isListed TINYINT(1) NOT NULL DEFAULT 0,
  emergingUntil DATETIME(3) NULL,
  followerCount INT NOT NULL DEFAULT 0,
  accentTheme VARCHAR(30) NULL,
  seoTitle VARCHAR(120) NULL,
  seoDescription VARCHAR(300) NULL,
  seoIndexable TINYINT(1) NOT NULL DEFAULT 0,
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_profile_account (creatorAccountId),
  UNIQUE KEY uq_profile_username (username),
  KEY ix_profile_listed (isListed, emergingUntil)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE categories (
  id CHAR(36) NOT NULL,
  slug VARCHAR(60) NOT NULL,
  name VARCHAR(80) NOT NULL,
  sortOrder INT NOT NULL DEFAULT 0,
  isActive TINYINT(1) NOT NULL DEFAULT 1,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_category_slug (slug)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE creator_categories (
  creatorProfileId CHAR(36) NOT NULL,
  categoryId CHAR(36) NOT NULL,
  PRIMARY KEY (creatorProfileId, categoryId),
  KEY ix_cc_category (categoryId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE studios (
  id CHAR(36) NOT NULL,
  slug VARCHAR(60) NOT NULL,
  name VARCHAR(100) NOT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'PENDING_VERIFICATION',
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_studio_slug (slug)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE studio_members (
  id CHAR(36) NOT NULL,
  studioId CHAR(36) NOT NULL,
  userId CHAR(36) NOT NULL,
  role VARCHAR(10) NOT NULL,
  permissions JSON NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  revokedAt DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_studio_member (studioId, userId),
  KEY ix_studio_member_user (userId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE creator_studio_relationships (
  id CHAR(36) NOT NULL,
  creatorAccountId CHAR(36) NOT NULL,
  studioId CHAR(36) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'INVITED',
  grantedPermissions JSON NOT NULL,
  studioShareBps INT NOT NULL DEFAULT 0,
  agreementVersion VARCHAR(60) NULL,
  invitedAt DATETIME(3) NOT NULL,
  respondedAt DATETIME(3) NULL,
  revokedAt DATETIME(3) NULL,
  revokedByUserId CHAR(36) NULL,
  PRIMARY KEY (id),
  KEY ix_rel_creator (creatorAccountId, status),
  KEY ix_rel_studio (studioId, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
