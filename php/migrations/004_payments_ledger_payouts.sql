-- Manual bank-transfer payments, double-entry ledger, refunds, payout destinations (encrypted) and payouts.

CREATE TABLE ledger_accounts (
  id CHAR(36) NOT NULL,
  code VARCHAR(120) NOT NULL,
  name VARCHAR(120) NOT NULL,
  type VARCHAR(12) NOT NULL,
  ownerType VARCHAR(10) NOT NULL,
  ownerId CHAR(36) NULL,
  currency VARCHAR(3) NOT NULL DEFAULT 'NGN',
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_ledger_code (code),
  KEY ix_ledger_owner (ownerType, ownerId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE ledger_transactions (
  id CHAR(36) NOT NULL,
  kind VARCHAR(16) NOT NULL,
  idempotencyKey VARCHAR(190) NOT NULL,
  paymentId CHAR(36) NULL,
  refundId CHAR(36) NULL,
  payoutId CHAR(36) NULL,
  description VARCHAR(300) NOT NULL,
  postedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_ledger_idem (idempotencyKey),
  KEY ix_ltx_payment (paymentId),
  KEY ix_ltx_payout (payoutId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE ledger_entries (
  id CHAR(36) NOT NULL,
  transactionId CHAR(36) NOT NULL,
  accountId CHAR(36) NOT NULL,
  direction VARCHAR(6) NOT NULL,
  amountKobo BIGINT NOT NULL,
  currency VARCHAR(3) NOT NULL DEFAULT 'NGN',
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_lentry_tx (transactionId),
  KEY ix_lentry_acct (accountId, createdAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE payments (
  id CHAR(36) NOT NULL,
  userId CHAR(36) NOT NULL,
  creatorAccountId CHAR(36) NOT NULL,
  purpose VARCHAR(24) NOT NULL,
  subscriptionId CHAR(36) NULL,
  purchaseId CHAR(36) NULL,
  provider VARCHAR(30) NOT NULL,
  providerRef VARCHAR(40) NULL,
  idempotencyKey VARCHAR(190) NOT NULL,
  amountKobo BIGINT NOT NULL,
  currency VARCHAR(3) NOT NULL DEFAULT 'NGN',
  commissionBps INT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'INITIATED',
  failureCode VARCHAR(60) NULL,
  refundedKobo BIGINT NOT NULL DEFAULT 0,
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  settledAt DATETIME(3) NULL,
  bankReference VARCHAR(64) NULL,
  confirmedById CHAR(36) NULL,
  rejectionReason VARCHAR(300) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_pay_idem (idempotencyKey),
  UNIQUE KEY uq_pay_ref (provider, providerRef),
  UNIQUE KEY uq_pay_bankref (provider, bankReference),
  KEY ix_pay_user (userId, createdAt),
  KEY ix_pay_creator (creatorAccountId, createdAt),
  KEY ix_pay_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE refunds (
  id CHAR(36) NOT NULL,
  paymentId CHAR(36) NOT NULL,
  amountKobo BIGINT NOT NULL,
  reason VARCHAR(300) NOT NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'REQUESTED',
  requestedById CHAR(36) NULL,
  approvedById CHAR(36) NULL,
  providerRef VARCHAR(64) NULL,
  createdAt DATETIME(3) NOT NULL,
  completedAt DATETIME(3) NULL,
  PRIMARY KEY (id),
  KEY ix_refund_payment (paymentId),
  KEY ix_refund_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE payout_destinations (
  id CHAR(36) NOT NULL,
  ownerType VARCHAR(10) NOT NULL,
  ownerId CHAR(36) NOT NULL,
  bankCode VARCHAR(6) NOT NULL,
  accountNumberEnc TEXT NOT NULL,
  accountNameEnc TEXT NOT NULL,
  isVerified TINYINT(1) NOT NULL DEFAULT 0,
  createdAt DATETIME(3) NOT NULL,
  revokedAt DATETIME(3) NULL,
  PRIMARY KEY (id),
  KEY ix_dest_owner (ownerType, ownerId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE payouts (
  id CHAR(36) NOT NULL,
  ownerType VARCHAR(10) NOT NULL,
  ownerId CHAR(36) NOT NULL,
  destinationId CHAR(36) NOT NULL,
  amountKobo BIGINT NOT NULL,
  currency VARCHAR(3) NOT NULL DEFAULT 'NGN',
  status VARCHAR(12) NOT NULL DEFAULT 'REQUESTED',
  idempotencyKey VARCHAR(190) NOT NULL,
  requestedById CHAR(36) NOT NULL,
  approvedById CHAR(36) NULL,
  providerRef VARCHAR(64) NULL,
  failureReason VARCHAR(300) NULL,
  requestedAt DATETIME(3) NOT NULL,
  approvedAt DATETIME(3) NULL,
  paidAt DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_payout_idem (idempotencyKey),
  KEY ix_payout_owner (ownerType, ownerId, status),
  KEY ix_payout_status (status, requestedAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
