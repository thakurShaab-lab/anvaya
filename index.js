const express = require('express')
const os = require('os')
const cors = require('cors')
const helmet = require('helmet')
const morgan = require('morgan')
const rateLimit = require('express-rate-limit')
require('dotenv').config({ quiet: true })
const env = require('./src/config/env')
const logger = require('./src/utils/logger')
require('./src/config/db')
require('./src/config/drizzle')
require('./src/config/zod')

const app = express()

app.disable('x-powered-by')
app.set('trust proxy', 1)
app.use(helmet())
app.use(cors())
app.use(express.json())
app.use(express.urlencoded({ extended: true }))
app.use(
    morgan('combined', {
        stream: { write: (message) => logger.info(message.trim()) },
    })
)
app.use(
    rateLimit({
        windowMs: 15 * 60 * 1000,
        max: 300,
        standardHeaders: true,
        legacyHeaders: false,
    })
)

app.use('/uploads', express.static(env.uploadDir))

app.get('/', (req, res) => {
    res.json({
        status: 'Server running',
        server: {
            hostname: os.hostname(),
            platform: os.platform(),
            architecture: os.arch(),
            osType: os.type(),
            osRelease: os.release(),
            uptime: `${Math.floor(os.uptime() / 3600)} hours ${Math.floor((os.uptime() % 3600) / 60)} minutes`
        },
        runtime: {
            nodeVersion: process.version,
            npmEnvironment: process.env.NODE_ENV || 'development',
            processId: process.pid,
            execPath: process.execPath
        },
        cpu: {
            model: os.cpus()[0]?.model || 'Unknown',
            cores: os.cpus().length,
            loadAverage: os.loadavg()
        },
        memory: {
            total: `${(os.totalmem() / 1024 ** 3).toFixed(2)} GB`,
            free: `${(os.freemem() / 1024 ** 3).toFixed(2)} GB`,
            used: `${((os.totalmem() - os.freemem()) / 1024 ** 3).toFixed(2)} GB`
        }
    })
})

app.get('/api', (req, res) => {
    res.json({
        name: 'My Backend API',
        description: 'Backend service built with Node.js and Express',
        version: '1.0.0',
        status: 'API is working',
        timestamp: new Date().toISOString(),
        endpoints: {
            '/': {
                method: 'GET',
                description: 'Server status and system information'
            },
            '/api': {
                method: 'GET',
                description: 'API information and available endpoints'
            }
        },
    })
})





const server = app.listen(env.port, '127.0.0.1', () => {
    logger.info(`Anvaya Backend APIs listening on port ${env.port} (${env.nodeEnv})`)
})

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled rejection', { reason })
})

process.on('SIGTERM', () => {
  logger.info('SIGTERM received, shutting down')
  server.close(() => process.exit(0))
})