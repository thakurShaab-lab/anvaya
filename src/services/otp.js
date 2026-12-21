const crypto = require('crypto')

const generateOtp = () => crypto.randomInt(0, 1000000).toString().padStart(6, '0')

const hashOtp = (otp) => crypto.createHmac('sha256', process.env.JWT_SECRET).update(otp).digest('hex')

const isOtpMatch = (otp, savedHash) => {
    const expected = Buffer.from(hashOtp(otp), 'hex')
    const saved = Buffer.from(savedHash || '', 'hex')
    return saved.length === expected.length && crypto.timingSafeEqual(saved, expected)
}

module.exports = { generateOtp, hashOtp, isOtpMatch }