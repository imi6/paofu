-- 平台图文教程：可绑定到号台，支持后台编辑步骤或外链教程。
CREATE TABLE IF NOT EXISTS station_guides (
  id VARCHAR(128) NOT NULL PRIMARY KEY,
  title VARCHAR(160) NOT NULL,
  platform VARCHAR(64) NOT NULL DEFAULT '',
  model VARCHAR(64) NOT NULL DEFAULT '',
  summary VARCHAR(500) NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  mode VARCHAR(16) NOT NULL DEFAULT 'native',
  external_url VARCHAR(1024) NOT NULL DEFAULT '',
  station_id VARCHAR(128) NULL,
  publication_status VARCHAR(16) NOT NULL DEFAULT 'draft',
  sort_order INT NOT NULL DEFAULT 0,
  version BIGINT NOT NULL DEFAULT 1,
  created_at VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  KEY idx_station_guides_station (station_id),
  KEY idx_station_guides_status (publication_status, sort_order),
  CONSTRAINT fk_station_guides_station FOREIGN KEY (station_id) REFERENCES stations(id) ON DELETE SET NULL,
  CHECK (mode IN ('native', 'link')),
  CHECK (publication_status IN ('draft', 'published')),
  CHECK (version > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS station_guide_steps (
  id VARCHAR(128) NOT NULL PRIMARY KEY,
  guide_id VARCHAR(128) NOT NULL,
  title VARCHAR(200) NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  image_url VARCHAR(1024) NOT NULL DEFAULT '',
  sort_order INT NOT NULL DEFAULT 0,
  created_at VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  KEY idx_station_guide_steps_guide (guide_id, sort_order),
  CONSTRAINT fk_station_guide_steps_guide FOREIGN KEY (guide_id) REFERENCES station_guides(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
