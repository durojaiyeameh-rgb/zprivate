-- Community feed (daily content engine) and Zeitgeist Circle integration.
-- Every post here is editorial / platform-generated and is always labelled as such. There are no fabricated members or interactions.

CREATE TABLE feed_series (
  id CHAR(36) NOT NULL,
  slug VARCHAR(60) NOT NULL,
  name VARCHAR(80) NOT NULL,
  tagline VARCHAR(200) NOT NULL,
  category VARCHAR(30) NOT NULL,
  cadence VARCHAR(80) NOT NULL,
  accent VARCHAR(7) NOT NULL DEFAULT '#C9A96A',
  active TINYINT(1) NOT NULL DEFAULT 1,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_feed_series_slug (slug)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE circle_series (
  slug VARCHAR(60) NOT NULL,
  kind VARCHAR(12) NOT NULL DEFAULT 'NEWSLETTER',
  name VARCHAR(80) NOT NULL,
  tagline VARCHAR(240) NOT NULL,
  topic VARCHAR(30) NOT NULL,
  schedule VARCHAR(80) NOT NULL,
  author VARCHAR(120) NOT NULL,
  adultsOnly TINYINT(1) NOT NULL DEFAULT 0,
  accent VARCHAR(7) NOT NULL DEFAULT '#C9A96A',
  seriesUrl VARCHAR(300) NOT NULL,
  subscribeUrl VARCHAR(300) NOT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  position INT NOT NULL DEFAULT 0,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (slug)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE circle_issues (
  id CHAR(36) NOT NULL,
  seriesSlug VARCHAR(60) NOT NULL,
  slug VARCHAR(160) NOT NULL,
  title VARCHAR(240) NOT NULL,
  summary VARCHAR(600) NULL,
  coverUrl VARCHAR(400) NULL,
  issueUrl VARCHAR(400) NOT NULL,
  publishedOn VARCHAR(10) NULL,
  discoveredAt DATETIME(3) NOT NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'DISCOVERED',
  holdReason VARCHAR(200) NULL,
  announceAfter DATETIME(3) NULL,
  postId CHAR(36) NULL,
  attempts INT NOT NULL DEFAULT 0,
  lastError VARCHAR(400) NULL,
  notifiedAt DATETIME(3) NULL,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_circle_issue (seriesSlug, slug),
  KEY ix_circle_issue_status (status, announceAfter)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE circle_follows (
  userId CHAR(36) NOT NULL,
  seriesSlug VARCHAR(60) NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (userId, seriesSlug),
  KEY ix_circle_follow_series (seriesSlug)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE circle_sync_log (
  id CHAR(36) NOT NULL,
  startedAt DATETIME(3) NOT NULL,
  finishedAt DATETIME(3) NULL,
  triggeredBy VARCHAR(12) NOT NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'RUNNING',
  found INT NOT NULL DEFAULT 0,
  created INT NOT NULL DEFAULT 0,
  announced INT NOT NULL DEFAULT 0,
  failed INT NOT NULL DEFAULT 0,
  detail VARCHAR(1000) NULL,
  PRIMARY KEY (id),
  KEY ix_circle_sync_started (startedAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE feed_posts (
  id CHAR(36) NOT NULL,
  kind VARCHAR(14) NOT NULL DEFAULT 'EDITORIAL',
  format VARCHAR(12) NOT NULL DEFAULT 'TEXT',
  seriesId CHAR(36) NULL,
  seriesSlug VARCHAR(60) NULL,
  circleIssueId CHAR(36) NULL,
  category VARCHAR(30) NOT NULL,
  title VARCHAR(200) NOT NULL,
  body TEXT NOT NULL,
  prompt VARCHAR(300) NULL,
  tags VARCHAR(400) NOT NULL DEFAULT '[]',
  ctaLabel VARCHAR(60) NULL,
  ctaUrl VARCHAR(400) NULL,
  coverUrl VARCHAR(400) NULL,
  authorLabel VARCHAR(60) NOT NULL DEFAULT 'Zeitgeist Private',
  sourceKey VARCHAR(190) NOT NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'DRAFT',
  scheduledFor DATETIME(3) NULL,
  publishedAt DATETIME(3) NULL,
  evergreen TINYINT(1) NOT NULL DEFAULT 0,
  pinned TINYINT(1) NOT NULL DEFAULT 0,
  reactionCount INT NOT NULL DEFAULT 0,
  commentCount INT NOT NULL DEFAULT 0,
  shareCount INT NOT NULL DEFAULT 0,
  clickCount INT NOT NULL DEFAULT 0,
  viewCount INT NOT NULL DEFAULT 0,
  createdById CHAR(36) NULL,
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_feed_post_source (sourceKey),
  KEY ix_feed_post_status (status, scheduledFor),
  KEY ix_feed_post_pub (status, publishedAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE feed_poll_options (
  id CHAR(36) NOT NULL,
  postId CHAR(36) NOT NULL,
  label VARCHAR(120) NOT NULL,
  position INT NOT NULL,
  votes INT NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY ix_poll_option_post (postId, position)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE feed_poll_votes (
  postId CHAR(36) NOT NULL,
  userId CHAR(36) NOT NULL,
  optionId CHAR(36) NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (postId, userId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE feed_reactions (
  postId CHAR(36) NOT NULL,
  userId CHAR(36) NOT NULL,
  kind VARCHAR(10) NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (postId, userId),
  KEY ix_feed_reaction_user (userId, createdAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE feed_comments (
  id CHAR(36) NOT NULL,
  postId CHAR(36) NOT NULL,
  userId CHAR(36) NOT NULL,
  body VARCHAR(1000) NOT NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'VISIBLE',
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_feed_comment_post (postId, createdAt),
  KEY ix_feed_comment_user (userId, createdAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- What each member has already been shown: the basis for "never the same post again and again".
CREATE TABLE feed_seen (
  userId CHAR(36) NOT NULL,
  postId CHAR(36) NOT NULL,
  seenCount INT NOT NULL DEFAULT 1,
  firstSeenAt DATETIME(3) NOT NULL,
  lastSeenAt DATETIME(3) NOT NULL,
  PRIMARY KEY (userId, postId),
  KEY ix_feed_seen_last (userId, lastSeenAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Analytics events. userId is null for logged-out visitors. kind: FEED_OPEN, CLICK, SHARE, SUBSCRIBE_CLICK, FOLLOW.
CREATE TABLE feed_events (
  id CHAR(36) NOT NULL,
  kind VARCHAR(16) NOT NULL,
  postId CHAR(36) NULL,
  issueId CHAR(36) NULL,
  seriesSlug VARCHAR(60) NULL,
  userId CHAR(36) NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_feed_event_kind (kind, createdAt),
  KEY ix_feed_event_post (postId, kind),
  KEY ix_feed_event_issue (issueId, kind)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Optional, off-by-default notifications. Circle alerts only ever go to members who followed that series.
CREATE TABLE feed_prefs (
  userId CHAR(36) NOT NULL,
  circleAlerts TINYINT(1) NOT NULL DEFAULT 1,
  dailyPrompt TINYINT(1) NOT NULL DEFAULT 0,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (userId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
