const { verifyToken } = require('../config/jwtToken')

// Requires "Authorization: Bearer <token>" from POST /login; sets req.tokenCustomerId
const requireLogin = (req, res, next) => {
    const [scheme, token] = (req.headers.authorization || '').split(' ')
    const payload = scheme === 'Bearer' && token ? verifyToken(token) : null

    if (!Number.isInteger(payload?.id)) {
        return res.status(401).json({ success: false, message: 'Please log in to continue', field: null })
    }
    req.tokenCustomerId = payload.id
    return next()
}

module.exports = { requireLogin }
