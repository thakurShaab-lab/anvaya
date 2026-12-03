-- phpMyAdmin SQL Dump
-- version 5.2.3
-- https://www.phpmyadmin.net/
--
-- Host: 127.0.0.1:3306
-- Generation Time: Dec 02, 2026 at 06:22 AM
-- Server version: 8.4.7
-- PHP Version: 8.5.12

SET SQL_MODE = "NO_AUTO_VALUE_ON_ZERO";
START TRANSACTION;
SET time_zone = "+00:00";


/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!40101 SET NAMES utf8mb4 */;

--
-- Database: `anvaya`
--

-- --------------------------------------------------------

--
-- Table structure for table `migrations`
--

DROP TABLE IF EXISTS `migrations`;
CREATE TABLE IF NOT EXISTS `migrations` (
  `id` bigint UNSIGNED NOT NULL AUTO_INCREMENT,
  `version` varchar(255) COLLATE utf8mb4_general_ci NOT NULL,
  `class` varchar(255) COLLATE utf8mb4_general_ci NOT NULL,
  `group` varchar(255) COLLATE utf8mb4_general_ci NOT NULL,
  `namespace` varchar(255) COLLATE utf8mb4_general_ci NOT NULL,
  `time` int NOT NULL,
  `batch` int UNSIGNED NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=MyISAM AUTO_INCREMENT=9 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

--
-- Dumping data for table `migrations`
--

INSERT INTO `migrations` (`id`, `version`, `class`, `group`, `namespace`, `time`, `batch`) VALUES
(1, '2026-12-01-100000', 'App\\Database\\Migrations\\CreateAdminTables', 'default', 'App', 1796122819, 1),
(2, '2026-12-01-100100', 'App\\Database\\Migrations\\CreateContentTables', 'default', 'App', 1796122819, 1),
(3, '2026-12-01-100200', 'App\\Database\\Migrations\\CreateMembersTable', 'default', 'App', 1796122819, 1),
(4, '2026-12-02-100000', 'App\\Database\\Migrations\\RenameTblTablesToWl', 'default', 'App', 1796123407, 2),
(5, '2026-12-03-100000', 'App\\Database\\Migrations\\AddPublicLandingPages', 'default', 'App', 1796125225, 3),
(6, '2026-12-04-100000', 'App\\Database\\Migrations\\AddArtistsSection', 'default', 'App', 1796127952, 4),
(7, '2026-12-05-100000', 'App\\Database\\Migrations\\RenameMembersToCustomers', 'default', 'App', 1796128710, 5),
(8, '2026-12-06-100000', 'App\\Database\\Migrations\\AddOrganizationVerification', 'default', 'App', 1796129122, 6);

-- --------------------------------------------------------

--
-- Table structure for table `wl_admin`
--

DROP TABLE IF EXISTS `wl_admin`;
CREATE TABLE IF NOT EXISTS `wl_admin` (
  `admin_id` int UNSIGNED NOT NULL AUTO_INCREMENT,
  `admin_type` tinyint UNSIGNED NOT NULL DEFAULT '2' COMMENT '1 = super admin, 2+ = sub-admin (section permissions)',
  `admin_name` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `admin_username` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `admin_email` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL,
  `phone` varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `password_hash` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'password_hash() output; never plaintext',
  `admin_password` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'Legacy plain-text password; always empty (AdminAuth converts it to a hash)',
  `status` tinyint UNSIGNED NOT NULL DEFAULT '1' COMMENT '1 = active, 0 = inactive',
  `last_login_at` datetime DEFAULT NULL,
  `last_login_ip` varchar(45) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `failed_attempts` smallint UNSIGNED NOT NULL DEFAULT '0' COMMENT 'Consecutive wrong passwords',
  `locked_until` datetime DEFAULT NULL COMMENT 'Sign-in refused until this time',
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL,
  PRIMARY KEY (`admin_id`),
  UNIQUE KEY `uq_admin_username` (`admin_username`),
  UNIQUE KEY `uq_admin_email` (`admin_email`),
  KEY `idx_admin_status` (`status`),
  KEY `idx_admin_type` (`admin_type`)
) ENGINE=InnoDB AUTO_INCREMENT=65 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--
-- Dumping data for table `wl_admin`
--

INSERT INTO `wl_admin` (`admin_id`, `admin_type`, `admin_name`, `admin_username`, `admin_email`, `phone`, `password_hash`, `admin_password`, `status`, `last_login_at`, `last_login_ip`, `failed_attempts`, `locked_until`, `created_at`, `updated_at`) VALUES
(1, 1, 'Anvaya Administrator', 'admin', 'admin@anvaya.local', NULL, '$2y$12$spswk2m2.49m6wBsv/4wHexOqOMqoi/IRIqk6nwq5ljmIXwwDg6IS', NULL, 1, '2026-12-02 11:49:02', '127.0.0.1', 0, NULL, '2026-12-01 16:30:29', '2026-12-01 17:56:34');

-- --------------------------------------------------------

--
-- Table structure for table `wl_admin_allowed_sections`
--

DROP TABLE IF EXISTS `wl_admin_allowed_sections`;
CREATE TABLE IF NOT EXISTS `wl_admin_allowed_sections` (
  `id` int NOT NULL AUTO_INCREMENT,
  `subadmin_id` int UNSIGNED NOT NULL,
  `sec_parent_id` int NOT NULL,
  `sec_id` int NOT NULL,
  `permission` varchar(25) COLLATE utf8mb4_unicode_ci DEFAULT '1' COMMENT '1=View,2=Add,3=Edit,4=Activate,5=Deactivate,6=Delete',
  `allow_category_ids` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_allowed_admin_section` (`subadmin_id`,`sec_id`),
  KEY `idx_allowed_section` (`sec_id`)
) ENGINE=InnoDB AUTO_INCREMENT=48 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------

--
-- Table structure for table `wl_admin_password_resets`
--

DROP TABLE IF EXISTS `wl_admin_password_resets`;
CREATE TABLE IF NOT EXISTS `wl_admin_password_resets` (
  `id` int UNSIGNED NOT NULL AUTO_INCREMENT,
  `admin_id` int UNSIGNED NOT NULL,
  `token_hash` char(64) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'sha256 of the emailed token; the token itself is never stored',
  `expires_at` datetime NOT NULL,
  `used_at` datetime DEFAULT NULL COMMENT 'Set when the link was used (single use)',
  `request_ip` varchar(45) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `created_at` datetime NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_admin_reset_token` (`token_hash`),
  KEY `idx_admin_reset_admin` (`admin_id`,`created_at`)
) ENGINE=InnoDB AUTO_INCREMENT=10 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--
-- Dumping data for table `wl_admin_password_resets`
--

INSERT INTO `wl_admin_password_resets` (`id`, `admin_id`, `token_hash`, `expires_at`, `used_at`, `request_ip`, `created_at`) VALUES
(4, 1, 'fe94104c6fcad59f30c86e31806dbb12b3a29d1a573b6f14c8be4b1a4695e96b', '2026-12-01 17:46:41', NULL, '::1', '2026-12-01 17:32:25'),
(5, 1, '549641e5ebcbc71bb36e94f7fbde35e7c45fb598c6bdff394d802f09206735b8', '2026-12-01 18:16:41', NULL, '::1', '2026-12-01 17:46:41');

-- --------------------------------------------------------

--
-- Table structure for table `wl_admin_sections`
--

DROP TABLE IF EXISTS `wl_admin_sections`;
CREATE TABLE IF NOT EXISTS `wl_admin_sections` (
  `id` int NOT NULL AUTO_INCREMENT,
  `parent_id` int NOT NULL DEFAULT '0',
  `section_title` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `section_controller` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `disp_order` int NOT NULL DEFAULT '0',
  `actual_privilege` varchar(80) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'Privileges a sub-admin can be given here: 1=View,2=Add,3=Edit,4=Activate,5=Deactivate,6=Delete',
  `status` char(1) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '1' COMMENT '0=Inactive, 1=Active, 2=Deleted',
  PRIMARY KEY (`id`),
  KEY `idx_sections_parent` (`parent_id`,`disp_order`),
  KEY `idx_sections_controller` (`section_controller`)
) ENGINE=InnoDB AUTO_INCREMENT=11 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--
-- Dumping data for table `wl_admin_sections`
--

INSERT INTO `wl_admin_sections` (`id`, `parent_id`, `section_title`, `section_controller`, `disp_order`, `actual_privilege`, `status`) VALUES
(1, 0, 'General', NULL, 1, NULL, '1'),
(2, 1, 'Dashboard', 'dashboard', 1, '1', '1'),
(3, 0, 'Members Management', NULL, 2, NULL, '1'),
(4, 3, 'Manage Members', 'members', 1, '1,2,3,4,5,6', '1'),
(5, 0, 'Other Management', NULL, 3, NULL, '1'),
(6, 5, 'Admin Settings', 'settings', 1, '1,3', '1'),
(7, 5, 'Manage Static Pages', 'staticpages', 2, '1,2,3,4,5,6', '1'),
(8, 5, 'Meta Tags Management', 'meta', 3, '1,2,3,4,5,6', '1'),
(9, 3, 'Manage Artists', 'artists', 2, '1,4,5,6', '1'),
(10, 3, 'Manage Organizations', 'organizations', 3, '1,3,4,5,6', '1');

-- --------------------------------------------------------

--
-- Table structure for table `wl_cms_pages`
--

DROP TABLE IF EXISTS `wl_cms_pages`;
CREATE TABLE IF NOT EXISTS `wl_cms_pages` (
  `page_id` int NOT NULL AUTO_INCREMENT,
  `parent_id` int NOT NULL DEFAULT '0',
  `page_name` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '',
  `friendly_url` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `layout` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'Designed view (PagesModel::DESIGNED_VIEWS); NULL = the page text',
  `page_description` longtext COLLATE utf8mb4_unicode_ci NOT NULL,
  `page_short_description` text COLLATE utf8mb4_unicode_ci,
  `image` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '',
  `status` enum('0','1','2') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '1' COMMENT '0=Inactive,1=Active,2=Deleted',
  `page_updated_date` datetime NOT NULL,
  PRIMARY KEY (`page_id`),
  KEY `friendly_url` (`friendly_url`),
  KEY `idx_cms_status` (`status`)
) ENGINE=InnoDB AUTO_INCREMENT=17 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--
-- Dumping data for table `wl_cms_pages`
--

INSERT INTO `wl_cms_pages` (`page_id`, `parent_id`, `page_name`, `friendly_url`, `layout`, `page_description`, `page_short_description`, `image`, `status`, `page_updated_date`) VALUES
(1, 0, 'Terms & Conditions', 'terms-conditions', 'terms', '<p><em>Last updated 1 October 2026</em></p><h3>1. Using ANVAYA</h3><p>ANVAYA connects artists with organizations offering auditions, projects and competitions. You must be 16 or older to create an account.</p><h3>2. Your content</h3><p>You keep ownership of the photos, videos and documents you upload. You give ANVAYA permission to display them to organizations you apply to.</p><h3>3. Payments &amp; refunds</h3><p>Registration, application and subscription fees are shown before payment. Refunds follow each organization&#39;s stated policy.</p><h3>4. Conduct</h3><p>Harassment, fake profiles and misuse of other people&#39;s work lead to suspension. Report anything that breaks these rules.</p>', NULL, '', '1', '2026-12-01 14:00:20'),
(2, 0, 'Privacy Policy', 'privacy-policy', 'privacy', '<h3>1. Information we collect</h3><p>Account details (name, email, mobile number), profile and portfolio information you add, and the applications you submit.</p><h3>2. How we use it</h3><p>To run your account, show your profile to the organizations you apply to, send you updates about your applications, and keep the platform safe.</p><h3>3. Your choices</h3><p>You decide who can see your profile and contact details in your privacy settings, and you can delete your account at any time.</p>', NULL, '', '1', '2026-12-01 14:00:20'),
(3, 0, 'About Anvaya', 'about-us', 'about', '<p>ANVAYA is a cultural opportunity and talent platform that brings together singers, dancers, models, actors, musicians and other cultural talents with the organizations, event organizers and project owners looking for them.</p><p>Artists showcase their work, discover opportunities and apply for auditions and competitions; organizations publish projects, manage applicants and auditions, and publish results.</p>', NULL, '', '1', '2026-12-01 14:00:20'),
(4, 0, 'FAQs', 'faqs', NULL, '<h3>Who can join ANVAYA?</h3><p>Artists and cultural talents, and organizations or project owners who run auditions, projects and competitions.</p><h3>How do I apply for an audition?</h3><p>Open the opportunity, check its eligibility and rules, then complete the application form and upload the documents it asks for.</p><h3>How will I know my result?</h3><p>Application, shortlist and result updates are sent as notifications and shown in your application history.</p>', NULL, '', '1', '2026-12-01 14:00:20');

-- --------------------------------------------------------

--
-- Table structure for table `wl_customers`
--

DROP TABLE IF EXISTS `wl_customers`;
CREATE TABLE IF NOT EXISTS `wl_customers` (
  `customer_id` int UNSIGNED NOT NULL AUTO_INCREMENT,
  `customer_type` enum('artist','organization','audience') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'artist' COMMENT 'artist = talent / artist, organization = organization / project owner, audience = public user',
  `first_name` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'For an organization: the contact person',
  `last_name` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '',
  `organization_name` varchar(150) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'Organizations only',
  `email` varchar(120) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'Lower case; used to sign in',
  `mobile_number` varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `password` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '' COMMENT 'password_hash()',
  `gender` enum('female','male','other') COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `date_of_birth` date DEFAULT NULL,
  `city` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `state` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `country` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `status` enum('0','1') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '1' COMMENT '1=Active,0=Inactive',
  `verification_status` enum('pending','verified','rejected') COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'Organizations: pending / verified / rejected (NULL = pending); NULL for other types',
  `verified_at` datetime DEFAULT NULL COMMENT 'When verified or rejected',
  `verified_by` int UNSIGNED DEFAULT NULL COMMENT 'wl_admin.admin_id who verified or rejected',
  `verification_note` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'Reason for a rejection',
  `account_created_date` datetime NOT NULL,
  `updated_at` datetime DEFAULT NULL,
  `current_login` datetime DEFAULT NULL,
  `last_login_date` datetime DEFAULT NULL,
  `ip_address` varchar(45) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '',
  `number_of_login_try` int NOT NULL DEFAULT '0',
  `block_time` datetime DEFAULT NULL COMMENT 'Sign-in refused until then',
  PRIMARY KEY (`customer_id`),
  UNIQUE KEY `uq_customer_email` (`email`),
  UNIQUE KEY `uq_customer_mobile` (`mobile_number`),
  KEY `idx_customer_status` (`status`),
  KEY `idx_customer_type_status` (`customer_type`,`status`),
  KEY `idx_customer_created` (`account_created_date`),
  KEY `idx_customer_type_verification` (`customer_type`,`verification_status`),
  KEY `fk_customer_verified_by` (`verified_by`)
) ENGINE=InnoDB AUTO_INCREMENT=390 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--
-- Dumping data for table `wl_customers`
--

INSERT INTO `wl_customers` (`customer_id`, `customer_type`, `first_name`, `last_name`, `organization_name`, `email`, `mobile_number`, `password`, `gender`, `date_of_birth`, `city`, `state`, `country`, `status`, `verification_status`, `verified_at`, `verified_by`, `verification_note`, `account_created_date`, `updated_at`, `current_login`, `last_login_date`, `ip_address`, `number_of_login_try`, `block_time`) VALUES
(190, 'organization', 'Ravi', 'Menon', 'Natya Sangam Trust', 'ravi@natyasangam.demo.anvaya.test', NULL, '$2y$12$AE0951OEX0vrFjbwh36SxeNsILRb8.9wPejGjKzqpXhIQbQItAary', NULL, NULL, 'Thrissur', 'Kerala', 'India', '0', 'rejected', '2026-11-23 18:20:09', 1, 'The registration certificate has expired. Please upload the renewed certificate.', '2026-11-16 18:20:09', '2026-11-16 18:20:09', NULL, NULL, '', 0, NULL),
(191, 'audience', 'Rahul', 'Sharma', NULL, 'rahul.sharma@demo.anvaya.test', '+91 98100 11401', '$2y$12$AE0951OEX0vrFjbwh36SxeNsILRb8.9wPejGjKzqpXhIQbQItAary', 'male', NULL, 'New Delhi', 'Delhi', 'India', '1', NULL, NULL, NULL, NULL, '2026-11-01 18:20:09', '2026-11-01 18:20:09', '2026-11-27 18:20:09', NULL, '192.0.2.41', 0, NULL),
(192, 'audience', 'Ananya', 'Gupta', NULL, 'ananya.gupta@demo.anvaya.test', NULL, '$2y$12$AE0951OEX0vrFjbwh36SxeNsILRb8.9wPejGjKzqpXhIQbQItAary', 'female', NULL, 'Pune', 'Maharashtra', 'India', '1', NULL, NULL, NULL, NULL, '2026-11-22 18:20:09', '2026-11-22 18:20:09', NULL, NULL, '', 0, NULL),
(194, 'artist', 'Meera', 'Raghavan', NULL, 'meera.raghavan@demo.anvaya.test', '+91 98400 11201', '$2y$12$p7CDvOKSsgZ.B7lG2xntLObuCMk2s/7jWIGCrm6EwfELzl8UC/Obq', 'female', '1997-03-08', 'Chennai', 'Tamil Nadu', 'India', '1', NULL, NULL, NULL, NULL, '2026-10-22 18:26:28', '2026-10-22 18:26:28', '2026-11-30 18:26:28', '2026-11-25 18:26:28', '203.0.113.21', 0, NULL),
(195, 'artist', 'Arjun', 'Nair', NULL, 'arjun.nair@demo.anvaya.test', '+91 98950 11202', '$2y$12$p7CDvOKSsgZ.B7lG2xntLObuCMk2s/7jWIGCrm6EwfELzl8UC/Obq', 'male', '1994-11-21', 'Kochi', 'Kerala', 'India', '1', NULL, NULL, NULL, NULL, '2026-11-06 18:26:28', '2026-11-06 18:26:28', '2026-11-28 18:26:28', NULL, '203.0.113.22', 0, NULL),
(196, 'artist', 'Kavya', 'Iyer', NULL, 'kavya.iyer@demo.anvaya.test', '+91 99000 11203', '$2y$12$p7CDvOKSsgZ.B7lG2xntLObuCMk2s/7jWIGCrm6EwfELzl8UC/Obq', 'female', '2001-06-15', 'Bengaluru', 'Karnataka', 'India', '0', NULL, NULL, NULL, NULL, '2026-11-19 18:26:28', '2026-11-19 18:26:28', NULL, NULL, '', 0, NULL),
(197, 'artist', 'Rohan', 'Kulkarni', NULL, 'rohan.kulkarni@demo.anvaya.test', '+91 98220 11204', '$2y$12$p7CDvOKSsgZ.B7lG2xntLObuCMk2s/7jWIGCrm6EwfELzl8UC/Obq', 'male', '1999-08-30', 'Pune', 'Maharashtra', 'India', '1', NULL, NULL, NULL, NULL, '2026-11-24 18:26:28', '2026-11-24 18:26:28', '2026-11-30 18:26:28', '2026-11-27 18:26:28', '203.0.113.24', 0, NULL),
(198, 'artist', 'Sneha', 'Pillai', NULL, 'sneha.pillai@demo.anvaya.test', '+91 97400 11205', '$2y$12$p7CDvOKSsgZ.B7lG2xntLObuCMk2s/7jWIGCrm6EwfELzl8UC/Obq', 'female', '2000-01-12', 'Mysuru', 'Karnataka', 'India', '1', NULL, NULL, NULL, NULL, '2026-11-28 18:26:28', '2026-11-28 18:26:28', NULL, NULL, '', 0, NULL),
(199, 'organization', 'Lakshmi', 'Iyer', 'Kalakshetra Arts Foundation', 'contact@kalakshetra.demo.anvaya.test', '+91 44 2452 1301', '$2y$12$p7CDvOKSsgZ.B7lG2xntLObuCMk2s/7jWIGCrm6EwfELzl8UC/Obq', NULL, NULL, 'Chennai', 'Tamil Nadu', 'India', '1', 'verified', '2026-11-11 18:26:28', 1, NULL, '2026-10-27 18:26:28', '2026-10-27 18:26:28', '2026-11-29 18:26:28', NULL, '198.51.100.31', 0, NULL),
(200, 'organization', 'Priya', 'Das', 'Swara Music Academy', 'hello@swara.demo.anvaya.test', '+91 98300 11302', '$2y$12$p7CDvOKSsgZ.B7lG2xntLObuCMk2s/7jWIGCrm6EwfELzl8UC/Obq', NULL, NULL, 'Kolkata', 'West Bengal', 'India', '1', 'pending', NULL, NULL, NULL, '2026-11-26 18:26:28', '2026-11-26 18:26:28', '2026-11-26 18:26:28', NULL, '198.51.100.32', 0, NULL),
(201, 'audience', 'Imran', 'Khan', NULL, 'imran.khan@demo.anvaya.test', '+91 90040 11403', '$2y$12$p7CDvOKSsgZ.B7lG2xntLObuCMk2s/7jWIGCrm6EwfELzl8UC/Obq', NULL, NULL, 'Hyderabad', 'Telangana', 'India', '0', NULL, NULL, NULL, NULL, '2026-11-29 18:26:28', '2026-11-29 18:26:28', NULL, NULL, '', 0, NULL);

-- --------------------------------------------------------

--
-- Table structure for table `wl_customers_address_book`
--

DROP TABLE IF EXISTS `wl_customers_address_book`;
CREATE TABLE IF NOT EXISTS `wl_customers_address_book` (
  `address_id` int UNSIGNED NOT NULL AUTO_INCREMENT,
  `customer_id` int UNSIGNED NOT NULL,
  `first_name` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `last_name` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '',
  `address` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,
  `landmark` varchar(150) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `mobile` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `alt_mobile` varchar(32) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `zipcode` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
  `city` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `state` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `country` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `address_type` enum('Bill','Ship') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'Ship',
  `default_status` enum('Y','N') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'N',
  `reciv_date` datetime NOT NULL COMMENT 'Added on',
  PRIMARY KEY (`address_id`),
  KEY `idx_address_customer` (`customer_id`,`address_type`,`default_status`)
) ENGINE=InnoDB AUTO_INCREMENT=29 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--
-- Dumping data for table `wl_customers_address_book`
--

INSERT INTO `wl_customers_address_book` (`address_id`, `customer_id`, `first_name`, `last_name`, `address`, `landmark`, `mobile`, `alt_mobile`, `zipcode`, `city`, `state`, `country`, `address_type`, `default_status`, `reciv_date`) VALUES
(14, 191, 'Rahul', 'Sharma', 'B-12, Lajpat Nagar II', 'Near Central Market', '+91 98100 11401', NULL, '110024', 'New Delhi', 'Delhi', 'India', 'Ship', 'Y', '2026-11-01 18:20:09'),
(15, 194, 'Meera', 'Raghavan', '14, 2nd Cross Street, Mylapore', 'Near Kapaleeshwarar Temple', '+91 98400 11201', NULL, '600004', 'Chennai', 'Tamil Nadu', 'India', 'Ship', 'Y', '2026-10-22 18:26:28'),
(16, 197, 'Rohan', 'Kulkarni', 'Flat 6, Prabhat Road, Erandwane', 'Near Deccan Gymkhana', '+91 98220 11204', NULL, '411004', 'Pune', 'Maharashtra', 'India', 'Ship', 'Y', '2026-11-24 18:26:28'),
(17, 199, 'Lakshmi', 'Iyer', '1 Kalakshetra Road, Thiruvanmiyur', NULL, '+91 44 2452 1301', NULL, '600041', 'Chennai', 'Tamil Nadu', 'India', 'Bill', 'Y', '2026-10-27 18:26:28'),
(18, 199, 'Lakshmi', 'Iyer', 'Rukmini Arangam, Besant Nagar', 'Opposite Elliot\'s Beach', '+91 44 2452 1301', NULL, '600090', 'Chennai', 'Tamil Nadu', 'India', 'Ship', 'N', '2026-10-27 18:26:28');

-- --------------------------------------------------------

--
-- Table structure for table `wl_meta_tags`
--

DROP TABLE IF EXISTS `wl_meta_tags`;
CREATE TABLE IF NOT EXISTS `wl_meta_tags` (
  `meta_id` int NOT NULL AUTO_INCREMENT,
  `is_fixed` enum('Y','N') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'N',
  `entity_type` varchar(80) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '<module>/<method>[/...]: the page the row belongs to',
  `entity_id` int NOT NULL DEFAULT '0',
  `page_url` varchar(200) COLLATE utf8mb4_unicode_ci NOT NULL,
  `meta_title` varchar(450) COLLATE utf8mb4_unicode_ci NOT NULL,
  `meta_description` varchar(650) COLLATE utf8mb4_unicode_ci NOT NULL,
  `meta_keyword` varchar(450) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `status` enum('0','1') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '1',
  PRIMARY KEY (`meta_id`),
  UNIQUE KEY `uq_meta_page_url` (`page_url`),
  KEY `entity_type` (`entity_type`),
  KEY `entity_id` (`entity_id`),
  KEY `idx_meta_entity` (`entity_type`,`entity_id`)
) ENGINE=InnoDB AUTO_INCREMENT=33 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--
-- Dumping data for table `wl_meta_tags`
--

INSERT INTO `wl_meta_tags` (`meta_id`, `is_fixed`, `entity_type`, `entity_id`, `page_url`, `meta_title`, `meta_description`, `meta_keyword`, `status`) VALUES
(1, 'N', 'pages/index/terms-conditions', 1, 'terms-conditions', 'Terms & Conditions | ANVAYA', 'Last updated 1 October 20261. Using ANVAYAANVAYA connects artists with organizations offering auditions, projects and competitions. You must be 16 or older to c', 'Terms & Conditions', '1'),
(2, 'N', 'pages/index/privacy-policy', 2, 'privacy-policy', 'Privacy Policy | ANVAYA', '1. Information we collectAccount details (name, email, mobile number), profile and portfolio information you add, and the applications you submit.2. How we use ', 'Privacy Policy', '1'),
(3, 'N', 'pages/index/about-us', 3, 'about-us', 'About Anvaya | ANVAYA', 'ANVAYA is a cultural opportunity and talent platform that brings together singers, dancers, models, actors, musicians and other cultural talents with the organi', 'About Anvaya', '1'),
(7, 'N', 'pages/index/faqs', 4, 'faqs', 'FAQs | ANVAYA', 'Who can join ANVAYA? Artists and cultural talents, and organizations or project owners who run auditions, projects and competitions.', 'FAQs', '1'),
(12, 'Y', 'home/index', 0, 'home', 'ANVAYA | Cultural Opportunity & Talent Platform', 'ANVAYA connects artists, performers and cultural organizations through opportunities, auditions, competitions and creative collaborations. Download the ANVAYA app.', 'ANVAYA, cultural opportunities, talent platform, auditions, competitions, artists, performers, organizations', '1');

-- --------------------------------------------------------

--
-- Table structure for table `wl_site_settings`
--

DROP TABLE IF EXISTS `wl_site_settings`;
CREATE TABLE IF NOT EXISTS `wl_site_settings` (
  `setting_key` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  `setting_value` text COLLATE utf8mb4_unicode_ci,
  `updated_at` datetime NOT NULL,
  `updated_by` int UNSIGNED DEFAULT NULL COMMENT 'wl_admin.admin_id of the last change',
  PRIMARY KEY (`setting_key`),
  KEY `idx_settings_updated_by` (`updated_by`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--
-- Dumping data for table `wl_site_settings`
--

INSERT INTO `wl_site_settings` (`setting_key`, `setting_value`, `updated_at`, `updated_by`) VALUES
('app_store_link', '', '2026-12-01 18:29:56', 56),
('company_license', '', '2026-12-01 18:29:56', 56),
('contact_address', 'Chennai, Tamil Nadu', '2026-12-01 18:29:56', 56),
('contact_email', 'hello@anvaya.example', '2026-12-01 18:29:56', 56),
('contact_phone', '+91 44 1234 5678', '2026-12-01 18:29:56', 56),
('facebook_link', '', '2026-12-01 18:29:56', 56),
('footer_copyright', '© {year} {site_name}. All rights reserved.', '2026-12-01 14:00:20', NULL),
('footer_description', 'ANVAYA connects artists with organizations offering auditions, projects and competitions.', '2026-12-01 14:00:20', NULL),
('google_analytics_id', '', '2026-12-01 18:29:56', 56),
('google_web_code', '', '2026-12-01 18:29:56', 56),
('instagram_link', 'https://instagram.com/anvaya', '2026-12-01 18:29:56', 56),
('linkedin_link', '', '2026-12-01 18:29:56', 56),
('maintenance_mode', '0', '2026-12-01 18:29:56', 56),
('map_code', '', '2026-12-01 18:29:56', 56),
('meta_description', 'Discover auditions, projects and competitions for singers, dancers, actors, models, musicians and other cultural talents.', '2026-12-01 14:00:20', NULL),
('meta_keywords', 'ANVAYA, auditions, talent, artists, cultural opportunities', '2026-12-01 14:00:20', NULL),
('meta_title', 'ANVAYA | Cultural Opportunity & Talent Platform', '2026-12-01 14:00:20', NULL),
('office_hours', 'Mon - Fri, 10 AM - 6 PM', '2026-12-01 18:29:56', 56),
('play_store_link', '', '2026-12-01 18:29:56', 56),
('site_name', 'ANVAYA', '2026-12-01 18:29:56', 56),
('site_tagline', 'Cultural Opportunity & Talent Platform', '2026-12-01 18:29:56', 56),
('site_title', 'ANVAYA', '2026-12-01 18:29:56', 56),
('timezone', 'Asia/Kolkata', '2026-12-01 18:29:56', 56),
('twitter_link', '', '2026-12-01 18:29:56', 56),
('whatsapp_no', '+919876543210', '2026-12-01 18:29:56', 56),
('whatsapp_text', 'Hello ANVAYA', '2026-12-01 18:29:56', 56),
('youtube_link', 'https://youtube.com/@anvaya', '2026-12-01 18:29:56', 56);

--
-- Constraints for dumped tables
--

--
-- Constraints for table `wl_admin_allowed_sections`
--
ALTER TABLE `wl_admin_allowed_sections`
  ADD CONSTRAINT `fk_allowed_admin` FOREIGN KEY (`subadmin_id`) REFERENCES `wl_admin` (`admin_id`) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `fk_allowed_section` FOREIGN KEY (`sec_id`) REFERENCES `wl_admin_sections` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;

--
-- Constraints for table `wl_admin_password_resets`
--
ALTER TABLE `wl_admin_password_resets`
  ADD CONSTRAINT `fk_admin_reset_admin` FOREIGN KEY (`admin_id`) REFERENCES `wl_admin` (`admin_id`) ON DELETE CASCADE ON UPDATE CASCADE;

--
-- Constraints for table `wl_customers`
--
ALTER TABLE `wl_customers`
  ADD CONSTRAINT `fk_customer_verified_by` FOREIGN KEY (`verified_by`) REFERENCES `wl_admin` (`admin_id`) ON DELETE SET NULL ON UPDATE CASCADE;

--
-- Constraints for table `wl_customers_address_book`
--
ALTER TABLE `wl_customers_address_book`
  ADD CONSTRAINT `fk_address_customer` FOREIGN KEY (`customer_id`) REFERENCES `wl_customers` (`customer_id`) ON DELETE CASCADE ON UPDATE CASCADE;
COMMIT;

/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
