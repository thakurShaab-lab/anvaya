require('dotenv').config({ quiet: true })
const { defineConfig } = require('drizzle-kit')

module.exports = defineConfig({
    dialect: 'mysql',
    schema: './src/schema/*.js',
    out: './drizzle',
    dbCredentials: {
        host: process.env.DB_HOST,
        port: Number(process.env.DB_PORT) || 3306,
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        database: process.env.DB_NAME
    },
    verbose: true,
    strict: true
})