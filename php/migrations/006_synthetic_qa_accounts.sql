-- Synthetic QA accounts. ADDITIVE ONLY: three nullable/defaulted columns on users and one new table. Nothing is rewritten, so every existing row
-- keeps accountEnvironment = 'PRODUCTION', isSynthetic = 0 and publicNumber = NULL. Safe to apply on a live database.
ALTER TABLE users ADD COLUMN accountEnvironment VARCHAR(20) NOT NULL DEFAULT 'PRODUCTION' CHECK (accountEnvironment IN ('PRODUCTION','SYNTHETIC_QA'));
ALTER TABLE users ADD COLUMN isSynthetic TINYINT(1) NOT NULL DEFAULT 0 CHECK (isSynthetic IN (0,1));
ALTER TABLE users ADD COLUMN publicNumber BIGINT NULL CHECK (publicNumber BETWEEN 1 AND 1000000000);
CREATE UNIQUE INDEX uq_users_public_number ON users (publicNumber);
CREATE INDEX ix_users_synthetic ON users (isSynthetic);

CREATE TABLE qa_accounts (
  userId CHAR(36) NOT NULL,
  qaId VARCHAR(20) NOT NULL,
  qaGroup VARCHAR(40) NOT NULL,
  gender VARCHAR(10) NOT NULL,
  firstName VARCHAR(60) NOT NULL,
  lastName VARCHAR(60) NOT NULL,
  displayName VARCHAR(60) NOT NULL,
  username VARCHAR(40) NOT NULL,
  slug VARCHAR(60) NOT NULL,
  permalink VARCHAR(100) NOT NULL,
  country CHAR(2) NOT NULL,
  zone VARCHAR(20) NOT NULL,
  state VARCHAR(40) NOT NULL,
  city VARCHAR(60) NOT NULL,
  accountType VARCHAR(12) NOT NULL,
  ageBand VARCHAR(8) NOT NULL,
  bio VARCHAR(2000) NOT NULL,
  tags JSON NOT NULL,
  avatarAssetId CHAR(36) NULL,
  bannerAssetId CHAR(36) NULL,
  profileComplete TINYINT(1) NOT NULL DEFAULT 0,
  creationStatus VARCHAR(20) NOT NULL,
  datasetVersion INT NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (userId),
  UNIQUE KEY uq_qa_id (qaId),
  UNIQUE KEY uq_qa_username (username),
  UNIQUE KEY uq_qa_slug (slug),
  UNIQUE KEY uq_qa_permalink (permalink),
  KEY ix_qa_zone (zone, state),
  KEY ix_qa_type (accountType, gender),
  CONSTRAINT chk_qa_gender CHECK (gender IN ('FEMALE','MALE')),
  CONSTRAINT chk_qa_type CHECK (accountType IN ('CREATOR','SUBSCRIBER')),
  CONSTRAINT chk_qa_country CHECK (country = 'NG'),
  CONSTRAINT chk_qa_adult CHECK (ageBand IN ('18-24','25-34','35-44','45-54','55+'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
