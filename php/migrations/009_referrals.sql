-- Creator-to-creator referrals. Rewards are a share of the platform's own commission, posted to the ledger when a payment is confirmed.
CREATE TABLE referral_codes (
  userId CHAR(36) NOT NULL,
  code VARCHAR(12) NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (userId),
  UNIQUE KEY uq_referral_code (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE referrals (
  id CHAR(36) NOT NULL,
  referrerUserId CHAR(36) NOT NULL,
  referredUserId CHAR(36) NOT NULL,
  code VARCHAR(12) NOT NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'PENDING',
  activatedAt DATETIME(3) NULL,
  expiresAt DATETIME(3) NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_referred (referredUserId),
  KEY ix_referrer (referrerUserId, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE referral_rewards (
  id CHAR(36) NOT NULL,
  referrerAccountId CHAR(36) NOT NULL,
  referredAccountId CHAR(36) NOT NULL,
  paymentId CHAR(36) NOT NULL,
  amountKobo BIGINT NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_reward_payment (paymentId),
  KEY ix_reward_referrer (referrerAccountId, createdAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
