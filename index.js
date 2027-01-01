const express = require('express')
const os = require('os')
const cors = require('cors')
const helmet = require('helmet')
const morgan = require('morgan')
const rateLimit = require('express-rate-limit')
require('dotenv').config({ quiet: true })
const env = require('./src/config/env')
const logger = require('./src/utils/logger')
const { convertNulls } = require('./src/utils/convertNulls')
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
// Every API response: HTTP 200 (success / errors are told by "success" in the body) and null values -> empty string.
// Uploaded files (/uploads) keep their real status (e.g. 404 for a missing image).
app.use((req, res, next) => {
    if (req.path.startsWith('/uploads')) return next()

    res.status = () => res
    const json = res.json.bind(res)
    res.json = (body) => json(convertNulls(body))
    next()
})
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
        message: { success: false, message: 'Too many requests. Please try again later.', field: null },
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

app.use(`${env.apiBasePath}/auth`, require('./src/routes/talent/register.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/talent/login.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/talent/category.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/talent/experience.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/talent/achievement.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/talent/password.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/talent/socialLinks.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/talent/portfolioMedia.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/talent/portfolio.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/talent/application.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/talent/home.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/talent/post.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/talent/opportunity.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/talent/organization.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/talent/profile.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/organization/registrationFee.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/organization/feePayment.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/organization/masterData.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/organization/verification.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/organization/project.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/organization/applicant.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/organization/round.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/organization/home.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/talent/plan.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/talent/payment.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/talent/support.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/talent/postReport.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/talent/postEngagement.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/talent/myApplication.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/talent/result.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/talent/notification.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/talent/search.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/talent/message.routes'))
app.use(`${env.apiBasePath}/auth`, require('./src/routes/talent/privacy.routes'))


// Unknown API path (instead of the HTML "Cannot POST" page)
app.use((req, res) => {
    if (req.path.startsWith('/uploads')) return res.status(404).end()
    return res.json({ success: false, message: 'API not found', field: null })
})

// Errors outside the controllers, e.g. an invalid JSON body
// eslint-disable-next-line no-unused-vars
app.use((error, req, res, next) => {
    let message = 'Something went wrong. Please try again later.'
    if (error.type === 'entity.parse.failed') message = 'Invalid JSON in the request body'
    else if (error.type === 'entity.too.large') message = 'The request body is too large'
    else logger.error('Unhandled request error', { message: error.message })

    res.statusCode = 200
    return res.json(convertNulls({ success: false, message, field: null }))
})

const server = app.listen(env.port, '127.0.0.1', () => {
    logger.info(`Anvaya Backend APIs listening on port ${env.port} (${env.nodeEnv})`)
})

// Real-time messages (Socket.IO, path /socket.io on the same port)
require('./src/config/socket').initSocket(server)

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled rejection', { reason })
})

process.on('SIGTERM', () => {
  logger.info('SIGTERM received, shutting down')
  server.close(() => process.exit(0))
})