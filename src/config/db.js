const mysql = require('mysql2/promise')
const env = require('./env')
const logger = require('../utils/logger')

const pool = mysql.createPool({
    host: env.db.host,
    port: env.db.port,
    user: env.db.user,
    password: env.db.password,
    database: env.db.database,
    connectionLimit: env.db.connectionLimit,
    waitForConnections: true,
    queueLimit: 0,
    charset: 'utf8mb4',
    dateStrings: true,
    connectTimeout: 10000,
    allowPublicKeyRetrieval: true,
});

(async () => {
    let connection

    try {
        connection = await pool.getConnection()

        logger.info('✅ MySQL Database Connected', {
            host: env.db.host,
            port: env.db.port,
            user: env.db.user,
            database: env.db.database,
        })
    } catch (error) {
        logger.error('❌ MySQL Database Connection Error', {
            host: env.db.host,
            port: env.db.port,
            user: env.db.user,
            database: env.db.database,
            message: error.message,
            code: error.code,
            errno: error.errno,
        })

        process.exit(1)
    } finally {
        if (connection) connection.release()
    }
})()

module.exports = pool