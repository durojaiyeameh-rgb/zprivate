-- Creator page reservations: a creator lists their email, then claims the page by verifying that email.
-- Nothing here is a public profile. A listing only becomes a creator once the person registers and passes the normal age/ID review.
CREATE TABLE creator_listings (
  id CHAR(36) NOT NULL,
  email VARCHAR(254) NOT NULL,
  source VARCHAR(8) NOT NULL DEFAULT 'SELF',
  status VARCHAR(12) NOT NULL DEFAULT 'LISTED',
  ipHash VARCHAR(64) NULL,
  createdAt DATETIME(3) NOT NULL,
  claimedAt DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_creator_listings_email (email),
  KEY ix_creator_listings_status (status, createdAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE creator_listing_tokens (
  id CHAR(36) NOT NULL,
  listingId CHAR(36) NOT NULL,
  tokenHash VARCHAR(64) NOT NULL,
  expiresAt DATETIME(3) NOT NULL,
  consumedAt DATETIME(3) NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_listing_tokens_hash (tokenHash),
  KEY ix_listing_tokens_listing (listingId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
