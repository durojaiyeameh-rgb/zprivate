-- Notifications, private messaging, reports and appeals.
CREATE TABLE notifications (
  id CHAR(36) NOT NULL,
  userId CHAR(36) NOT NULL,
  kind VARCHAR(40) NOT NULL,
  title VARCHAR(120) NOT NULL,
  body VARCHAR(500) NOT NULL DEFAULT '',
  url VARCHAR(200) NULL,
  readAt DATETIME(3) NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_notif_user (userId, readAt, createdAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE message_threads (
  id CHAR(36) NOT NULL,
  memberId CHAR(36) NOT NULL,
  creatorUserId CHAR(36) NOT NULL,
  creatorAccountId CHAR(36) NOT NULL,
  memberUnread INT NOT NULL DEFAULT 0,
  creatorUnread INT NOT NULL DEFAULT 0,
  createdAt DATETIME(3) NOT NULL,
  lastMessageAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_thread_pair (memberId, creatorAccountId),
  KEY ix_thread_member (memberId, lastMessageAt),
  KEY ix_thread_creator (creatorUserId, lastMessageAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE messages (
  id CHAR(36) NOT NULL,
  threadId CHAR(36) NOT NULL,
  senderId CHAR(36) NOT NULL,
  bodyEnc TEXT NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_msg_thread (threadId, createdAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE user_blocks (
  blockerId CHAR(36) NOT NULL,
  blockedId CHAR(36) NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (blockerId, blockedId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE reports (
  id CHAR(36) NOT NULL,
  reporterId CHAR(36) NOT NULL,
  targetType VARCHAR(10) NOT NULL,
  targetId CHAR(36) NOT NULL,
  reason VARCHAR(20) NOT NULL,
  priority TINYINT NOT NULL DEFAULT 0,
  details VARCHAR(1000) NOT NULL DEFAULT '',
  status VARCHAR(12) NOT NULL DEFAULT 'OPEN',
  decidedById CHAR(36) NULL,
  decisionNote VARCHAR(500) NULL,
  createdAt DATETIME(3) NOT NULL,
  decidedAt DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_report_once (reporterId, targetType, targetId, status),
  KEY ix_report_queue (status, priority, createdAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE appeals (
  id CHAR(36) NOT NULL,
  userId CHAR(36) NOT NULL,
  contentId CHAR(36) NOT NULL,
  statement VARCHAR(2000) NOT NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'OPEN',
  decidedById CHAR(36) NULL,
  decisionNote VARCHAR(500) NULL,
  createdAt DATETIME(3) NOT NULL,
  decidedAt DATETIME(3) NULL,
  PRIMARY KEY (id),
  KEY ix_appeal_queue (status, createdAt),
  KEY ix_appeal_content (contentId, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
