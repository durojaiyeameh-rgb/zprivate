-- Creator interest / lead capture from the public creators landing page.
CREATE TABLE creator_leads (
  id CHAR(36) NOT NULL,
  email VARCHAR(254) NOT NULL,
  name VARCHAR(80) NOT NULL,
  handle VARCHAR(80) NULL,
  audienceSize VARCHAR(20) NULL,
  note VARCHAR(500) NULL,
  source VARCHAR(40) NULL,
  consentVersion VARCHAR(20) NOT NULL,
  ipHash VARCHAR(64) NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'NEW',
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_creator_leads_email (email),
  KEY ix_creator_leads_status (status, createdAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
