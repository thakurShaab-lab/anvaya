const { and, asc, desc, eq, sql } = require('drizzle-orm')
const db = require('../../config/drizzle')
const { wlCustomers } = require('../../schema/wl-customers')
const { wlCustomersAddressBook } = require('../../schema/wl-customers-address-book')
const { wlPortfolio } = require('../../schema/wl-portfolio')
const { wlProjects } = require('../../schema/wl-projects')

// An active organization (customer type 2) with its About details: description (biography), website
// (wl_portfolio.website_link, saved at registration), address (address book) and the newest project cover as banner
const findOrganization = async (organizationId) => {
    const [organization] = await db
        .select({
            customerId: wlCustomers.customerId,
            organizationName: wlCustomers.organizationName,
            profileImage: wlCustomers.profileImage,
            verificationStatus: wlCustomers.verificationStatus,
            city: wlCustomers.city,
            state: wlCustomers.state,
            email: wlCustomers.email,
            mobileNumber: wlCustomers.mobileNumber,
            biography: wlCustomers.biography,
        })
        .from(wlCustomers)
        .where(and(
            eq(wlCustomers.customerId, organizationId),
            eq(wlCustomers.customerType, '2'),
            eq(wlCustomers.status, '1'),
        ))
        .limit(1)
    if (!organization) return null

    const [[portfolio], [address], [banner]] = await Promise.all([
        db.select({ websiteLink: wlPortfolio.websiteLink })
            .from(wlPortfolio)
            .where(eq(wlPortfolio.customerId, organizationId))
            .orderBy(desc(wlPortfolio.portfolioId))
            .limit(1),
        db.select({
            address: wlCustomersAddressBook.address,
            city: wlCustomersAddressBook.city,
            state: wlCustomersAddressBook.state,
        })
            .from(wlCustomersAddressBook)
            .where(eq(wlCustomersAddressBook.customerId, organizationId))
            .orderBy(desc(wlCustomersAddressBook.defaultStatus), asc(wlCustomersAddressBook.addressId))
            .limit(1),
        db.select({ coverImage: wlProjects.coverImage })
            .from(wlProjects)
            .where(and(
                eq(wlProjects.customerId, organizationId),
                sql`${wlProjects.status} IN ('published', 'closed')`,
                sql`${wlProjects.coverImage} IS NOT NULL AND ${wlProjects.coverImage} <> ''`,
            ))
            .orderBy(desc(wlProjects.publishedAt), desc(wlProjects.projectId))
            .limit(1),
    ])

    return {
        ...organization,
        website: portfolio?.websiteLink || null,
        address: address || null,
        bannerImage: banner?.coverImage || null,
    }
}

module.exports = { findOrganization }
