CREATE TABLE IF NOT EXISTS wl_customer_follows (
  follow_id int unsigned NOT NULL AUTO_INCREMENT,
  follower_id int unsigned NOT NULL,
  following_id int unsigned NOT NULL,
  created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (follow_id),
  UNIQUE KEY uq_customer_follow (follower_id, following_id),
  KEY idx_customer_follows_following (following_id),
  CONSTRAINT fk_customer_follows_follower FOREIGN KEY (follower_id) REFERENCES wl_customers (customer_id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_customer_follows_following FOREIGN KEY (following_id) REFERENCES wl_customers (customer_id) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
