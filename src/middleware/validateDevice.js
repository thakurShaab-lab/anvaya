const logger = require('../utils/logger')
const { validateRequestDevice } = require('../controllers/deviceid&appid.controller')

const requireValidDevice = async (req, res, next) => {
    try {
        if (await validateRequestDevice(req, res)) return next()
    } catch (error) {
        const dbError = error.cause || error
        logger.error('Device validation failed', { code: dbError.code, message: dbError.message })
        return res.status(500).json({ success: false, message: 'Something went wrong. Please try again later.' })
    }
}

module.exports = { requireValidDevice }
