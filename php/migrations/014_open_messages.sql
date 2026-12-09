-- A creator may choose to accept messages from any registered, active member (default off: members need an active membership).
ALTER TABLE creator_profiles ADD COLUMN openMessages TINYINT(1) NOT NULL DEFAULT 0;
