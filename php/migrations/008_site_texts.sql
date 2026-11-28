-- Editable site-wide notices (disclaimers). Only rows the owner has changed are stored; defaults live in code.
CREATE TABLE site_texts (
  textKey VARCHAR(40) NOT NULL,
  textValue VARCHAR(1000) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  updatedBy CHAR(36) NULL,
  PRIMARY KEY (textKey)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
