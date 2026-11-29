-- Legal & Compliance Centre: the register content ships in code (php/legal); this table set holds the HUMAN decisions about it.
-- Nothing here activates, unlocks or changes any feature gate.
CREATE TABLE compliance_items (
  ref VARCHAR(12) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'OPEN',
  owner VARCHAR(120) NULL,
  reviewDate DATE NULL,
  evidenceNote VARCHAR(1000) NULL,
  updatedById CHAR(36) NULL,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (ref)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE compliance_docs (
  slug VARCHAR(60) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'DRAFT_FOR_LEGAL_REVIEW',
  counselName VARCHAR(120) NULL,
  evidenceNote VARCHAR(1000) NULL,
  approvedById CHAR(36) NULL,
  approvedAt DATETIME(3) NULL,
  PRIMARY KEY (slug)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE compliance_history (
  id CHAR(36) NOT NULL,
  actorUserId CHAR(36) NOT NULL,
  subject VARCHAR(80) NOT NULL,
  action VARCHAR(40) NOT NULL,
  note VARCHAR(1000) NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_comp_hist (createdAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
