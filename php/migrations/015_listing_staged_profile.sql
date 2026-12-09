-- Staff bulk import: a pre-filled (staged) profile and the date the person agreed, kept on the unclaimed listing.
-- Nothing here is public and no login account exists until the person claims the page, registers and passes the age/ID review.
ALTER TABLE creator_listings ADD COLUMN consentDate VARCHAR(10) NULL;
ALTER TABLE creator_listings ADD COLUMN stagedDisplayName VARCHAR(60) NULL;
ALTER TABLE creator_listings ADD COLUMN stagedUsername VARCHAR(30) NULL;
ALTER TABLE creator_listings ADD COLUMN stagedBio VARCHAR(2000) NULL;
ALTER TABLE creator_listings ADD COLUMN stagedTags VARCHAR(600) NULL;
CREATE UNIQUE INDEX uq_creator_listings_username ON creator_listings (stagedUsername);
