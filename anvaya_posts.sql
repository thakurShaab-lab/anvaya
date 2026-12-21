-- Talent posts ("Create Post" / My Wall). Run once.
-- visibility: public = everyone, followers_only = the talent's followers, only_me = only the talent
CREATE TABLE `wl_posts` (
  `post_id` int unsigned NOT NULL AUTO_INCREMENT,
  `customer_id` int unsigned NOT NULL,
  `description` text COLLATE utf8mb4_unicode_ci,
  `location` varchar(150) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `visibility` enum('public','followers_only','only_me') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'public',
  `status` enum('0','1') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '1',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`post_id`),
  KEY `idx_posts_customer` (`customer_id`,`status`,`created_at`),
  KEY `idx_posts_visibility` (`visibility`,`status`,`created_at`),
  CONSTRAINT `fk_posts_customer` FOREIGN KEY (`customer_id`) REFERENCES `wl_customers` (`customer_id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Photos / videos of a post (files in the portfolio_media folder). media_type: 0 = image, 1 = video
CREATE TABLE `wl_post_media` (
  `post_media_id` int unsigned NOT NULL AUTO_INCREMENT,
  `post_id` int unsigned NOT NULL,
  `media_type` enum('0','1') COLLATE utf8mb4_unicode_ci NOT NULL,
  `file_name` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,
  `sort_order` tinyint unsigned NOT NULL DEFAULT '0',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`post_media_id`),
  KEY `idx_post_media_post` (`post_id`,`sort_order`),
  CONSTRAINT `fk_post_media_post` FOREIGN KEY (`post_id`) REFERENCES `wl_posts` (`post_id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Tagged talent categories of a post
CREATE TABLE `wl_post_categories` (
  `post_id` int unsigned NOT NULL,
  `category_id` int unsigned NOT NULL,
  PRIMARY KEY (`post_id`,`category_id`),
  KEY `idx_post_categories_category` (`category_id`),
  CONSTRAINT `fk_post_categories_post` FOREIGN KEY (`post_id`) REFERENCES `wl_posts` (`post_id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_post_categories_category` FOREIGN KEY (`category_id`) REFERENCES `wl_talent_categories` (`category_id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
