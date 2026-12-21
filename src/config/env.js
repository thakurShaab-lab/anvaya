require('dotenv').config({ quiet: true })

module.exports = {
    nodeEnv: process.env.NODE_ENV || 'development',
    port: parseInt(process.env.PORT, 10) || 3000,
    apiBasePath: process.env.API_BASE_PATH || '/api',
    shareBaseUrl: process.env.SHARE_BASE_URL || '',
    db: {
        host: process.env.DB_HOST || 'localhost',
        port: parseInt(process.env.DB_PORT, 10) || 3306,
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        database: process.env.DB_NAME,
        connectionLimit: parseInt(process.env.DB_CONNECTION_LIMIT, 10) || 10,
    },
    
    uploadDir: process.env.UPLOAD_DIR || 'uploads',
    staticFileBaseUrl: process.env.STATIC_FILE_BASE_URL || '',

    logLevel: process.env.LOG_LEVEL || 'info',

    // Comma-separated client IDs the Google / Apple identity tokens must be issued for
    googleClientIds: (process.env.GOOGLE_CLIENT_IDS || '').split(',').map((id) => id.trim()).filter(Boolean),
    appleClientIds: (process.env.APPLE_CLIENT_IDS || '').split(',').map((id) => id.trim()).filter(Boolean),
}