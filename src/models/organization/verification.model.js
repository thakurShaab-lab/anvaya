const { and, asc, eq, sql } = require('drizzle-orm')
const db = require('../../config/drizzle')
const { wlCustomers } = require('../../schema/wl-customers')
const { wlCustomerDocuments } = require('../../schema/wl-customer-documents')

const REVIEW_ETA_DAYS = 2

// Submitted = latest document upload (a re-upload starts a new review), else the registration date
// (table names written out: Drizzle leaves columns unqualified, which would compare the documents table with itself)
const submittedAt = sql`COALESCE((
    SELECT MAX(customer_document.created_at) FROM wl_customer_documents AS customer_document
    WHERE customer_document.customer_id = wl_customers.customer_id
), ${wlCustomers.accountCreatedDate})`

const findCustomerVerification = async (customerId) => {
    const [customer] = await db
        .select({
            customerType: wlCustomers.customerType,
            status: wlCustomers.status,
            appId: wlCustomers.appId,
            deviceId: wlCustomers.deviceId,
            verificationStatus: wlCustomers.verificationStatus,
            verificationNote: wlCustomers.verificationNote,
            reviewedAt: wlCustomers.verifiedAt,
            submittedAt: sql`${submittedAt}`.mapWith(String),
            expectedBy: sql`DATE_ADD(${submittedAt}, INTERVAL ${REVIEW_ETA_DAYS} DAY)`.mapWith(String),
            minutesSinceSubmitted: sql`GREATEST(0, TIMESTAMPDIFF(MINUTE, ${submittedAt}, NOW()))`.mapWith(Number),
        })
        .from(wlCustomers)
        .where(eq(wlCustomers.customerId, customerId))
        .limit(1)

    return customer || null
}

// Latest uploaded document of each type (older uploads stay in the table as history).
// status: '0' = waiting for admin approval, '1' = approved (set in the admin panel)
const findDocuments = async (customerId) => db
    .select({
        id: wlCustomerDocuments.documentId,
        documentType: wlCustomerDocuments.documentType,
        fileName: wlCustomerDocuments.fileName,
        originalName: wlCustomerDocuments.originalName,
        fileSize: wlCustomerDocuments.fileSize,
        status: wlCustomerDocuments.status,
        uploadedAt: wlCustomerDocuments.createdAt,
    })
    .from(wlCustomerDocuments)
    .where(and(
        eq(wlCustomerDocuments.customerId, customerId),
        sql`${wlCustomerDocuments.documentId} IN (
            SELECT MAX(latest.document_id) FROM wl_customer_documents AS latest
            WHERE latest.customer_id = ${customerId} GROUP BY latest.document_type
        )`,
    ))
    .orderBy(asc(wlCustomerDocuments.documentType))

// Re-upload after rejection: the new documents are added (status '0', waiting for admin approval) and become the
// latest of their type; the account goes back to review (pending, remarks and review date cleared).
// False when the account is no longer rejected.
const replaceDocuments = async (customerId, documents) => db.transaction(async (tx) => {
    const [customer] = await tx.select({ verificationStatus: wlCustomers.verificationStatus })
        .from(wlCustomers).where(eq(wlCustomers.customerId, customerId)).for('update')
    if (customer?.verificationStatus !== 'rejected') return false

    await tx.insert(wlCustomerDocuments).values(documents.map((document) => ({
        ...document,
        customerId,
        status: '0',
        createdAt: sql`NOW()`,
    })))

    await tx.update(wlCustomers)
        .set({
            verificationStatus: 'pending',
            verificationNote: null,
            verifiedAt: null,
            verifiedBy: null,
            updatedAt: sql`NOW()`,
        })
        .where(eq(wlCustomers.customerId, customerId))

    return true
})

module.exports = { REVIEW_ETA_DAYS, findCustomerVerification, findDocuments, replaceDocuments }
