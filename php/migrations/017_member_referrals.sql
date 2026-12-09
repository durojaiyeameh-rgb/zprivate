-- Member referrals: N100 to the person who invited a new member, once that member follows a creator within 24 hours of signing up.
-- Plus the scheduled lifecycle emails (the welcome story, 7 hours after signup) and per-member email preferences.
CREATE TABLE referral_bonuses (
  id CHAR(36) NOT NULL,
  referredUserId CHAR(36) NOT NULL,
  referrerUserId CHAR(36) NOT NULL,
  creatorAccountId CHAR(36) NOT NULL,
  amountKobo BIGINT NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_bonus_referred (referredUserId),
  KEY ix_bonus_referrer (referrerUserId, createdAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE scheduled_emails (
  id CHAR(36) NOT NULL,
  userId CHAR(36) NOT NULL,
  kind VARCHAR(30) NOT NULL,
  sendAt DATETIME(3) NOT NULL,
  sentAt DATETIME(3) NULL,
  skippedReason VARCHAR(30) NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_sched_user_kind (userId, kind),
  KEY ix_sched_due (sentAt, skippedReason, sendAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE email_prefs (
  userId CHAR(36) NOT NULL,
  storyEmails TINYINT(1) NOT NULL DEFAULT 1,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (userId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
