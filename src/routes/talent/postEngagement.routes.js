const express = require('express')
const rateLimit = require('express-rate-limit')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { requireLogin } = require('../../middleware/auth')
const engagement = require('../../controllers/talent/postEngagement.controller')

const router = express.Router()

const limiter = (max, message) => rateLimit({
    windowMs: 15 * 60 * 1000,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message, field: null },
})
// Likes / unlikes (post and comment) and new / edited comments, per IP
const likeLimiter = limiter(300, 'Too many likes. Please try again later.')
const commentLimiter = limiter(60, 'Too many comments. Please try again later.')

const auth = [parseFormData, requireValidDevice, requireLogin]

// Talent and organization after login (Authorization: Bearer <token>). Every request: app_id, device_id, customer_id.
// Lists: limit (default 20, max 50) and cursor (the next_cursor of the previous page).

// Feed: other talents' posts the customer may see (public, or followers_only when following the author); limit, cursor
router.post('/post/feed', ...auth, engagement.getPostFeed)

// Post likes: post_id
router.post('/post/like', likeLimiter, ...auth, engagement.likePost)
router.post('/post/unlike', likeLimiter, ...auth, engagement.unlikePost)
router.post('/post/likes', ...auth, engagement.listPostLikes)
// Live likes / comments counts: post_id
router.post('/post/counts', ...auth, engagement.getPostCounts)

// Comments: add (post_id, comment, parent_comment_id for a reply), edit (comment_id, comment), delete (comment_id)
router.post('/post/comment/add', commentLimiter, ...auth, engagement.addComment)
router.post('/post/comment/edit', commentLimiter, ...auth, engagement.editComment)
router.post('/post/comment/delete', ...auth, engagement.deleteComment)
// Comments of a post: post_id; replies of a comment: post_id + parent_comment_id
router.post('/post/comments', ...auth, engagement.listComments)

// Comment likes: comment_id
router.post('/post/comment/like', likeLimiter, ...auth, engagement.likeComment)
router.post('/post/comment/unlike', likeLimiter, ...auth, engagement.unlikeComment)
router.post('/post/comment/likes', ...auth, engagement.listCommentLikes)

module.exports = router
