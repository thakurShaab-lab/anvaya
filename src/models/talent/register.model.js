const { and, asc, eq, inArray, lt, sql } = require('drizzle-orm')
const db = require('../../config/drizzle')
const { wlCustomers } = require('../../schema/wl-customers')
const { wlCustomersAddressBook } = require('../../schema/wl-customers-address-book')
const { wlPortfolio } = require('../../schema/wl-portfolio')
const { wlCustomerDocuments } = require('../../schema/wl-customer-documents')
const { wlTalentCategories } = require('../../schema/wl-talent-categories')
const { wlTalentSkills } = require('../../schema/wl-talent-skills')
const { wlExperienceLevels } = require('../../schema/wl-experience-levels')
const { wlLanguages } = require('../../schema/wl-languages')
const { wlSpecializations } = require('../../schema/wl-specializations')
const { parseSteps, formatSteps } = require('../../utils/registrationProgress')

const OTP_EXPIRY_MINUTES = 10
const OTP_MAX_ATTEMPTS = 5


const findCustomerByEmail = async (email) => {
    const [customer] = await db
        .select({
            customerId: wlCustomers.customerId,
            hasPassword: sql`${wlCustomers.password} <> ''`.mapWith(Boolean),
            googleId: wlCustomers.googleId,
            appleId: wlCustomers.appleId,
        })
        .from(wlCustomers)
        .where(eq(wlCustomers.email, email))
        .limit(1)

    return customer || null
}

const findCustomerByMobile = async (mobileNumber) => {
    const [customer] = await db
        .select({ customerId: wlCustomers.customerId })
        .from(wlCustomers)
        .where(eq(wlCustomers.mobileNumber, mobileNumber))
        .limit(1)

    return customer || null
}

const findCustomerByGoogleId = async (googleId) => {
    const [customer] = await db
        .select({ customerId: wlCustomers.customerId })
        .from(wlCustomers)
        .where(eq(wlCustomers.googleId, googleId))
        .limit(1)

    return customer || null
}

const findCustomerByAppleId = async (appleId) => {
    const [customer] = await db
        .select({ customerId: wlCustomers.customerId })
        .from(wlCustomers)
        .where(eq(wlCustomers.appleId, appleId))
        .limit(1)

    return customer || null
}

const findCustomerByAppId = async (appId) => {
    const [customer] = await db
        .select({ customerId: wlCustomers.customerId })
        .from(wlCustomers)
        .where(eq(wlCustomers.appId, appId))
        .limit(1)

    return customer || null
}

const findCustomerByDeviceId = async (deviceId) => {
    const [customer] = await db
        .select({ customerId: wlCustomers.customerId })
        .from(wlCustomers)
        .where(eq(wlCustomers.deviceId, deviceId))
        .limit(1)

    return customer || null
}

// Saves the customer; for organizations also the address (address book), website (portfolio)
// and uploaded documents (wl_customer_documents), all or nothing
const createCustomer = async (customer) => db.transaction(async (tx) => {
    const [result] = await tx.insert(wlCustomers).values({
        customerType: customer.customerType,
        firstName: customer.firstName,
        lastName: customer.lastName,
        organizationName: customer.organizationName,
        email: customer.email,
        mobileNumber: customer.mobileNumber,
        password: customer.password,
        googleId: customer.googleId,
        appleId: customer.appleId,
        appId: customer.appId,
        deviceId: customer.deviceId,
        isMobileVerified: false,
        mobileOtp: customer.mobileOtp,
        mobileOtpExpiresAt: customer.mobileOtp ? sql`DATE_ADD(NOW(), INTERVAL ${OTP_EXPIRY_MINUTES} MINUTE)` : null,
        mobileOtpAttempts: 0,
        status: customer.status ?? '1',
        verificationStatus: customer.verificationStatus,
        ipAddress: customer.ipAddress,
        biography: customer.biography ?? '',
        profileImage: customer.profileImage ?? null,
        accountCreatedDate: sql`NOW()`,
        updatedAt: sql`NOW()`,
    })
    const customerId = result.insertId

    if (customer.address) {
        await tx.insert(wlCustomersAddressBook).values({
            customerId,
            firstName: customer.firstName,
            lastName: customer.lastName,
            address: customer.address,
            mobile: customer.mobileNumber || '',
            zipcode: '',
            country: '',
            addressType: 'Ship',
            defaultStatus: 'Y',
            recivDate: sql`NOW()`,
        })
    }

    if (customer.website) {
        await tx.insert(wlPortfolio).values({ customerId, websiteLink: customer.website, status: '1' })
    }

    if (customer.documents?.length) {
        // status '0' until the admin approves the document (admin panel sets '1')
        await tx.insert(wlCustomerDocuments).values(customer.documents.map((document) => ({
            ...document,
            customerId,
            status: '0',
            createdAt: sql`NOW()`,
        })))
    }

    return customerId
})

const findCustomerForOtp = async (customerId) => {
    const [customer] = await db
        .select({
            customerId: wlCustomers.customerId,
            customerType: wlCustomers.customerType,
            firstName: wlCustomers.firstName,
            lastName: wlCustomers.lastName,
            organizationName: wlCustomers.organizationName,
            email: wlCustomers.email,
            mobileNumber: wlCustomers.mobileNumber,
            verificationStatus: wlCustomers.verificationStatus,
            appId: wlCustomers.appId,
            deviceId: wlCustomers.deviceId,
            isMobileVerified: wlCustomers.isMobileVerified,
            mobileOtp: wlCustomers.mobileOtp,
            otpActive: sql`${wlCustomers.mobileOtpExpiresAt} > NOW()`.mapWith(Boolean),
        })
        .from(wlCustomers)
        .where(eq(wlCustomers.customerId, customerId))
        .limit(1)

    return customer || null
}

const useOtpAttempt = async (customerId) => {
    const [result] = await db.update(wlCustomers)
        .set({ mobileOtpAttempts: sql`${wlCustomers.mobileOtpAttempts} + 1` })
        .where(and(
            eq(wlCustomers.customerId, customerId),
            lt(wlCustomers.mobileOtpAttempts, OTP_MAX_ATTEMPTS),
        ))

    return result.affectedRows === 1
}

const saveMobileOtp = async (customerId, mobileOtp) => {
    await db.update(wlCustomers)
        .set({
            mobileOtp,
            mobileOtpExpiresAt: sql`DATE_ADD(NOW(), INTERVAL ${OTP_EXPIRY_MINUTES} MINUTE)`,
            mobileOtpAttempts: 0,
            updatedAt: sql`NOW()`,
        })
        .where(eq(wlCustomers.customerId, customerId))
}

const markMobileVerified = async (customerId) => {
    await db.update(wlCustomers)
        .set({
            isMobileVerified: true,
            status: '1', // talent account becomes active once the mobile number is verified
            mobileOtp: null,
            mobileOtpExpiresAt: null,
            mobileOtpAttempts: 0,
            updatedAt: sql`NOW()`,
        })
        .where(eq(wlCustomers.customerId, customerId))
}

const MASTER_TABLES = {
    categories: { table: wlTalentCategories, id: wlTalentCategories.categoryId, name: wlTalentCategories.categoryName },
    experience: { table: wlExperienceLevels, id: wlExperienceLevels.experienceId, name: wlExperienceLevels.experienceLabel },
    languages: { table: wlLanguages, id: wlLanguages.languageId, name: wlLanguages.languageName },
    specializations: { table: wlSpecializations, id: wlSpecializations.specializationId, name: wlSpecializations.specializationName },
}

const profileAddress = (customerId) => and(
    eq(wlCustomersAddressBook.customerId, customerId),
    eq(wlCustomersAddressBook.addressType, 'Ship'),
    eq(wlCustomersAddressBook.defaultStatus, 'Y'),
)

const splitIds = (value) => (value ? value.split(',').map(Number).filter(Boolean) : [])

const findCustomerForProfile = async (customerId) => {
    const [customer] = await db
        .select({
            customerId: wlCustomers.customerId,
            customerType: wlCustomers.customerType,
            firstName: wlCustomers.firstName,
            lastName: wlCustomers.lastName,
            mobileNumber: wlCustomers.mobileNumber,
            profileImage: wlCustomers.profileImage,
            status: wlCustomers.status,
        })
        .from(wlCustomers)
        .where(eq(wlCustomers.customerId, customerId))
        .limit(1)

    return customer || null
}

const findPortfolio = async (customerId, tx = db) => {
    const [portfolio] = await tx
        .select({
            portfolioId: wlPortfolio.portfolioId,
            skillCatId: wlPortfolio.skillCatId,
            skillId: wlPortfolio.skillId,
            experience: wlPortfolio.experience,
            languages: wlPortfolio.languages,
            specialization: wlPortfolio.specialization,
        })
        .from(wlPortfolio)
        .where(eq(wlPortfolio.customerId, customerId))
        .orderBy(asc(wlPortfolio.portfolioId))
        .limit(1)

    return portfolio || null
}

const findActiveIds = async (master, ids) => {
    if (!ids.length) return []
    const { table, id } = MASTER_TABLES[master]
    const rows = await db.select({ id }).from(table).where(and(inArray(id, ids), eq(table.status, '1')))
    return rows.map((row) => row.id)
}

const findActiveSkills = async (skillIds) => {
    if (!skillIds.length) return []
    return db
        .select({ skillId: wlTalentSkills.skillId, categoryId: wlTalentSkills.categoryId })
        .from(wlTalentSkills)
        .where(and(inArray(wlTalentSkills.skillId, skillIds), eq(wlTalentSkills.status, '1')))
}

class PortfolioExistsError extends Error {}

const saveProfile = async (customer, { customerData, addressData, portfolioData }, authenticated) => {
    await db.transaction(async (tx) => {
        await tx.select({ customerId: wlCustomers.customerId })
            .from(wlCustomers)
            .where(eq(wlCustomers.customerId, customer.customerId))
            .for('update')

        const portfolio = await findPortfolio(customer.customerId, tx)
        if (portfolio && !authenticated) throw new PortfolioExistsError()

        if (Object.keys(customerData).length) {
            await tx.update(wlCustomers)
                .set({ ...customerData, updatedAt: sql`NOW()` })
                .where(eq(wlCustomers.customerId, customer.customerId))
        }

        if (Object.keys(addressData).length) {
            const [existing] = await tx
                .select({ addressId: wlCustomersAddressBook.addressId })
                .from(wlCustomersAddressBook)
                .where(profileAddress(customer.customerId))
                .orderBy(asc(wlCustomersAddressBook.addressId))
                .limit(1)

            if (existing) {
                await tx.update(wlCustomersAddressBook)
                    .set(addressData)
                    .where(eq(wlCustomersAddressBook.addressId, existing.addressId))
            } else {
                await tx.insert(wlCustomersAddressBook).values({
                    address: '',
                    zipcode: '',
                    country: '',
                    ...addressData,
                    customerId: customer.customerId,
                    firstName: customer.firstName,
                    lastName: customer.lastName,
                    mobile: customer.mobileNumber || '',
                    addressType: 'Ship',
                    defaultStatus: 'Y',
                    recivDate: sql`NOW()`,
                })
            }
        }

        if (portfolio) {
            if (Object.keys(portfolioData).length) {
                await tx.update(wlPortfolio).set(portfolioData).where(eq(wlPortfolio.portfolioId, portfolio.portfolioId))
            }
        } else {
            await tx.insert(wlPortfolio).values({ ...portfolioData, customerId: customer.customerId, status: '1' })
        }
    })
}

const findNames = async (master, ids) => {
    if (!ids.length) return []
    const { table, id, name } = MASTER_TABLES[master]
    const rows = await db.select({ id, name }).from(table).where(inArray(id, ids))
    const byId = new Map(rows.map((row) => [row.id, row.name]))
    return ids.filter((value) => byId.has(value)).map((value) => ({ id: value, name: byId.get(value) }))
}

const findProfile = async (customerId) => {
    const [customer] = await db
        .select({
            firstName: wlCustomers.firstName,
            lastName: wlCustomers.lastName,
            profileImage: wlCustomers.profileImage,
            dateOfBirth: wlCustomers.dateOfBirth,
            gender: wlCustomers.gender,
            biography: wlCustomers.biography,
        })
        .from(wlCustomers)
        .where(eq(wlCustomers.customerId, customerId))
        .limit(1)

    const [address] = await db
        .select({
            address: wlCustomersAddressBook.address,
            city: wlCustomersAddressBook.city,
            state: wlCustomersAddressBook.state,
            zipcode: wlCustomersAddressBook.zipcode,
            country: wlCustomersAddressBook.country,
        })
        .from(wlCustomersAddressBook)
        .where(profileAddress(customerId))
        .orderBy(asc(wlCustomersAddressBook.addressId))
        .limit(1)

    const portfolio = await findPortfolio(customerId)
    const skillIds = splitIds(portfolio?.skillId)
    const skillRows = skillIds.length
        ? await db
            .select({ id: wlTalentSkills.skillId, name: wlTalentSkills.skillName, categoryId: wlTalentSkills.categoryId })
            .from(wlTalentSkills)
            .where(inArray(wlTalentSkills.skillId, skillIds))
        : []
    const skillsById = new Map(skillRows.map((row) => [row.id, row]))
    const [experience] = await findNames('experience', splitIds(portfolio?.experience))

    return {
        ...customer,
        address: address || null,
        talentCategories: await findNames('categories', splitIds(portfolio?.skillCatId)),
        talentSkills: skillIds.filter((id) => skillsById.has(id)).map((id) => ({
            id, name: skillsById.get(id).name, category_id: skillsById.get(id).categoryId,
        })),
        experienceLevel: experience || null,
        languages: await findNames('languages', splitIds(portfolio?.languages)),
        specializations: await findNames('specializations', splitIds(portfolio?.specialization)),
    }
}

const progressFields = {
    customerType: wlCustomers.customerType,
    completedSteps: wlCustomers.profileCompletedSteps,
    isMobileVerified: wlCustomers.isMobileVerified,
    isFeePaid: wlCustomers.isFeePaid,
}

// Saved registration progress of a customer (for registrationProgress.progressData)
const findRegistrationProgress = async (customerId) => {
    const [progress] = await db.select(progressFields).from(wlCustomers).where(eq(wlCustomers.customerId, customerId)).limit(1)
    return progress || null
}

// Changes the completed profile steps: change([1, 2]) -> new list of steps. Returns the saved progress.
const updateCompletedSteps = async (customerId, change) => db.transaction(async (tx) => {
    const [progress] = await tx.select(progressFields).from(wlCustomers)
        .where(eq(wlCustomers.customerId, customerId)).for('update')
    if (!progress) return null

    const completedSteps = formatSteps(change(parseSteps(progress.completedSteps)))
    if (completedSteps !== progress.completedSteps) {
        await tx.update(wlCustomers).set({ profileCompletedSteps: completedSteps }).where(eq(wlCustomers.customerId, customerId))
    }
    return { ...progress, completedSteps }
})

module.exports = {
    findRegistrationProgress,
    updateCompletedSteps,
    splitIds,
    findCustomerForProfile,
    findPortfolio,
    findActiveIds,
    findActiveSkills,
    PortfolioExistsError,
    saveProfile,
    findProfile,
    OTP_EXPIRY_MINUTES,
    OTP_MAX_ATTEMPTS,
    findCustomerForOtp,
    useOtpAttempt,
    saveMobileOtp,
    markMobileVerified,
    findCustomerByEmail,
    findCustomerByMobile,
    findCustomerByGoogleId,
    findCustomerByAppleId,
    findCustomerByAppId,
    findCustomerByDeviceId,
    createCustomer,
}