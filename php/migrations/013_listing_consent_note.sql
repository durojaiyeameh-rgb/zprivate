-- How a staff-invited creator agreed to be listed (e.g. "replied by email 2026-12-10"). Required for every staff invitation.
ALTER TABLE creator_listings ADD COLUMN consentNote VARCHAR(200) NULL;
