const crypto = require('crypto')
const jwt = require('jsonwebtoken')
const env = require('../config/env')

const PROVIDERS = {
    google: {
        keysUrl: 'https://www.googleapis.com/oauth2/v3/certs',
        issuer: ['https://accounts.google.com', 'accounts.google.com'],
        clientIds: env.googleClientIds,
    },
    apple: {
        keysUrl: 'https://appleid.apple.com/auth/keys',
        issuer: 'https://appleid.apple.com',
        clientIds: env.appleClientIds,
    },
}

const keyCache = {}

const getPublicKey = async (provider, keyId) => {
    const cache = keyCache[provider]
    const isFresh = cache && Date.now() - cache.fetchedAt < 60 * 60 * 1000
    if (isFresh && cache.keys[keyId]) return cache.keys[keyId]

    const recentlyFetched = cache && Date.now() - cache.fetchedAt < 60 * 1000
    if (recentlyFetched) return null

    const response = await fetch(PROVIDERS[provider].keysUrl, { signal: AbortSignal.timeout(5000) })
    if (!response.ok) throw new Error(`Could not fetch ${provider} signing keys (HTTP ${response.status})`)

    const { keys } = await response.json()
    const publicKeys = {}
    for (const key of keys) {
        publicKeys[key.kid] = crypto.createPublicKey({ key, format: 'jwk' })
    }
    keyCache[provider] = { keys: publicKeys, fetchedAt: Date.now() }

    return publicKeys[keyId] || null
}

const verifySocialToken = async (provider, idToken) => {
    const { issuer, clientIds } = PROVIDERS[provider]
    if (!clientIds.length) throw new Error(`${provider.toUpperCase()}_CLIENT_IDS is not set`)

    const decoded = jwt.decode(idToken, { complete: true })
    if (!decoded || !decoded.header.kid) return null

    const publicKey = await getPublicKey(provider, decoded.header.kid)
    if (!publicKey) return null

    let payload
    try {
        payload = jwt.verify(idToken, publicKey, { algorithms: ['RS256'], issuer, audience: clientIds })
    } catch (error) {
        return null
    }

    if (!payload.sub || !payload.email) return null

    return {
        socialId: String(payload.sub),
        email: String(payload.email).trim().toLowerCase(),
        emailVerified: payload.email_verified === true || payload.email_verified === 'true',
        name: typeof payload.name === 'string' ? payload.name : '',
    }
}

module.exports = { verifySocialToken }