const { and, asc, eq, sql } = require('drizzle-orm')
const db = require('../config/drizzle')
const { wlPrivacyOptions } = require('../schema/wl-privacy-options')
const { wlPrivacySettings } = require('../schema/wl-privacy-settings')
const { wlCustomerPrivacyOptions } = require('../schema/wl-customer-privacy-options')

// Active toggles in screen order, with the customer's saved value (null = not saved, the default applies)
const listOptions = async (customerId) => db
    .select({
        optionId: wlPrivacyOptions.optionId,
        optionKey: wlPrivacyOptions.optionKey,
        title: wlPrivacyOptions.title,
        subtitle: wlPrivacyOptions.subtitle,
        defaultValue: wlPrivacyOptions.defaultValue,
        savedValue: wlCustomerPrivacyOptions.isEnabled,
    })
    .from(wlPrivacyOptions)
    .leftJoin(wlCustomerPrivacyOptions, and(
        eq(wlCustomerPrivacyOptions.optionId, wlPrivacyOptions.optionId),
        eq(wlCustomerPrivacyOptions.customerId, customerId),
    ))
    .where(eq(wlPrivacyOptions.status, '1'))
    .orderBy(asc(wlPrivacyOptions.sortOrder), asc(wlPrivacyOptions.optionId))

// The customer's profile visibility row, or null (the default applies)
const findSettings = async (customerId) => {
    const [row] = await db
        .select({ profileVisibility: wlPrivacySettings.profileVisibility, updatedAt: wlPrivacySettings.updatedAt })
        .from(wlPrivacySettings)
        .where(eq(wlPrivacySettings.customerId, customerId))
        .limit(1)
    return row || null
}

// visibility: new profile visibility or undefined; options: [{ optionId, isEnabled: '1' | '0' }]
const saveSettings = async (customerId, { visibility, options }) => db.transaction(async (tx) => {
    // The visibility row also records when the settings last changed
    await tx.insert(wlPrivacySettings)
        .values({ customerId, ...(visibility ? { profileVisibility: visibility } : {}), createdAt: sql`NOW()`, updatedAt: sql`NOW()` })
        .onDuplicateKeyUpdate({ set: { ...(visibility ? { profileVisibility: visibility } : {}), updatedAt: sql`NOW()` } })
    for (const option of options) {
        await tx.insert(wlCustomerPrivacyOptions)
            .values({ customerId, optionId: option.optionId, isEnabled: option.isEnabled, updatedAt: sql`NOW()` })
            .onDuplicateKeyUpdate({ set: { isEnabled: option.isEnabled, updatedAt: sql`NOW()` } })
    }
})

module.exports = { listOptions, findSettings, saveSettings }
