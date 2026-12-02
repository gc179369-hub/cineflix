CREATE TABLE IF NOT EXISTS cineflix_profile_sessions (
  token_hash CHAR(64) NOT NULL PRIMARY KEY,
  profile_id VARCHAR(32) NOT NULL,
  expires_at_ms BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_cineflix_sessions_expiry (expires_at_ms)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS cineflix_brayan_history (
  id VARCHAR(96) NOT NULL PRIMARY KEY,
  tmdb_id INT UNSIGNED NOT NULL,
  media_type ENUM('movie', 'tv') NOT NULL,
  title VARCHAR(255) NOT NULL,
  poster_path VARCHAR(512) NULL,
  backdrop_path VARCHAR(512) NULL,
  season_number SMALLINT UNSIGNED NULL,
  episode_number SMALLINT UNSIGNED NULL,
  episode_title VARCHAR(255) NULL,
  progress_seconds INT UNSIGNED NOT NULL DEFAULT 0,
  duration_seconds INT UNSIGNED NOT NULL DEFAULT 0,
  percentage DECIMAL(6,2) NOT NULL DEFAULT 0,
  last_watched_ms BIGINT UNSIGNED NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_cineflix_brayan_last_watched (last_watched_ms)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
