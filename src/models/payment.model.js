const { sql } = require('drizzle-orm')
const db = require('../config/drizzle')

// Text columns of the tables use different collations; UNION needs one
const txt = (expression) => sql.raw(`CONVERT(${expression} USING utf8mb4) COLLATE utf8mb4_unicode_ci`)

// Every payment of one customer as rows of the same shape:
//   subscription = plan purchases (wl_customer_plans)
//   application  = application fee payments (wl_application_payments) + submitted applications still to pay (pending)
//   registration = registration fee payments (wl_registration_payments) + a fee paid before payments were recorded
// payment_id is the record used for the invoice; NULL for rows without a payment record (pending / old fee).
const historyRows = (customerId) => sql`
    SELECT ${txt("'subscription'")} AS payment_type, cp.customer_plan_id AS payment_id, ${txt('cp.plan_name')} AS title,
           ${txt('cp.transaction_ref')} AS transaction_ref, cp.amount, ${txt('cp.currency')} AS currency,
           ${txt("'successful'")} AS status, ${txt('cp.payment_method')} AS payment_method,
           cp.created_at AS paid_at, NULL AS application_id, NULL AS project_id, NULL AS is_paid, NULL AS application_fee
    FROM wl_customer_plans cp
    WHERE cp.customer_id = ${customerId}
    UNION ALL
    SELECT ${txt("'application'")}, ap.payment_id, ${txt("CONCAT('Application · ', p.project_name)")},
           ${txt('ap.transaction_ref')}, ap.amount, ${txt('ap.currency')},
           ${txt("IF(ap.status = 'success', 'successful', 'failed')")}, ${txt('ap.payment_method')},
           ap.paid_at, pa.application_id, pa.project_id, NULL, NULL
    FROM wl_application_payments ap
    JOIN wl_project_applications pa ON pa.application_id = ap.application_id
    JOIN wl_projects p ON p.project_id = pa.project_id
    WHERE ap.customer_id = ${customerId}
    UNION ALL
    SELECT ${txt("'application'")}, NULL, ${txt("CONCAT('Application · ', p.project_name)")},
           NULL, pa.total_amount, ${txt("'INR'")}, ${txt("'pending'")}, NULL,
           pa.applied_at, pa.application_id, pa.project_id, p.is_paid, p.application_fee
    FROM wl_project_applications pa
    JOIN wl_projects p ON p.project_id = pa.project_id
    WHERE pa.customer_id = ${customerId} AND pa.status <> 'draft' AND pa.payment_status = 'pending'
    UNION ALL
    SELECT ${txt("'registration'")}, rp.registration_payment_id, ${txt("'Registration fee'")},
           ${txt('rp.transaction_ref')}, rp.total_amount, ${txt('rp.currency')},
           ${txt("IF(rp.status = 'success', 'successful', 'failed')")}, NULL,
           rp.paid_at, NULL, NULL, NULL, NULL
    FROM wl_registration_payments rp
    WHERE rp.customer_id = ${customerId}
    UNION ALL
    SELECT ${txt("'registration'")}, NULL, ${txt("'Registration fee'")},
           NULL, ROUND(f.fee_amount + ROUND(f.fee_amount * COALESCE(f.gst_percent, 0) / 100, 2), 2), ${txt("COALESCE(f.currency, 'INR')")},
           ${txt("'successful'")}, NULL,
           NULL, NULL, NULL, NULL, NULL
    FROM wl_customers c
    LEFT JOIN wl_registration_fees f ON f.customer_type = c.customer_type
    WHERE c.customer_id = ${customerId} AND c.is_fee_paid = '1'
      AND NOT EXISTS (SELECT 1 FROM wl_registration_payments rp WHERE rp.customer_id = c.customer_id)`

const historyFilter = ({ type, status }) => sql`
    WHERE (${type ?? null} IS NULL OR h.payment_type = ${type ?? null})
      AND (${status ?? null} IS NULL OR h.status = ${status ?? null})`

// Newest first; rows without a date (old registration fee) last
const listPayments = async (customerId, filters, { limit, offset }) => {
    const [[rows], [[{ total }]]] = await Promise.all([
        db.execute(sql`SELECT * FROM (${historyRows(customerId)}) h ${historyFilter(filters)}
            ORDER BY h.paid_at IS NULL, h.paid_at DESC, h.payment_id DESC LIMIT ${limit} OFFSET ${offset}`),
        db.execute(sql`SELECT COUNT(*) AS total FROM (${historyRows(customerId)}) h ${historyFilter(filters)}`),
    ])
    return { rows, total: Number(total) }
}

const first = async (query) => {
    const [rows] = await db.execute(query)
    return rows[0] || null
}

// One payment of the customer (invoice: successful payments only; details: any status)
const findInvoicePayment = async (customerId, type, paymentId, { successfulOnly = true } = {}) => {
    if (type === 'subscription') {
        return first(sql`
            SELECT cp.transaction_ref, cp.amount AS total_amount, cp.currency, cp.payment_method, cp.upi_id, cp.created_at AS paid_at,
                   cp.gateway_payment_id, 'success' AS status,
                   cp.plan_name, cp.duration_value, cp.duration_unit, cp.starts_at, cp.expires_at
            FROM wl_customer_plans cp
            WHERE cp.customer_plan_id = ${paymentId} AND cp.customer_id = ${customerId}`)
    }
    if (type === 'application') {
        return first(sql`
            SELECT ap.transaction_ref, ap.amount AS total_amount, ap.currency, ap.payment_method, ap.upi_id, ap.paid_at,
                   ap.gateway_payment_id, ap.status,
                   pa.application_id, pa.application_fee, pa.platform_fee, pa.gst_percent, pa.gst_amount,
                   p.project_name, COALESCE(NULLIF(o.organization_name, ''), TRIM(CONCAT(o.first_name, ' ', o.last_name))) AS organization_name
            FROM wl_application_payments ap
            JOIN wl_project_applications pa ON pa.application_id = ap.application_id
            JOIN wl_projects p ON p.project_id = pa.project_id
            LEFT JOIN wl_customers o ON o.customer_id = p.customer_id
            WHERE ap.payment_id = ${paymentId} AND ap.customer_id = ${customerId}
              AND (${successfulOnly ? 1 : 0} = 0 OR ap.status = 'success')`)
    }
    return first(sql`
        SELECT rp.transaction_ref, rp.total_amount, rp.currency, NULL AS payment_method, NULL AS upi_id, rp.paid_at,
               rp.gateway_payment_id, rp.status,
               rp.fee_amount, rp.gst_percent, rp.gst_amount
        FROM wl_registration_payments rp
        WHERE rp.registration_payment_id = ${paymentId} AND rp.customer_id = ${customerId}
          AND (${successfulOnly ? 1 : 0} = 0 OR rp.status = 'success')`)
}

// "Bill to" on the invoice
const findBillTo = async (customerId) => first(sql`
    SELECT c.customer_type, c.first_name, c.last_name, c.organization_name, c.email, c.mobile_number,
           a.city, a.state, a.country
    FROM wl_customers c
    LEFT JOIN wl_customers_address_book a ON a.address_id = (
        SELECT MIN(b.address_id) FROM wl_customers_address_book b
        WHERE b.customer_id = c.customer_id AND b.address_type = 'Ship' AND b.default_status = 'Y')
    WHERE c.customer_id = ${customerId}`)

// Company details for the invoice header (wl_site_settings)
const findCompany = async () => {
    const [rows] = await db.execute(sql`
        SELECT setting_key, setting_value FROM wl_site_settings
        WHERE setting_key IN ('site_name', 'site_tagline', 'contact_address', 'contact_email', 'contact_phone', 'company_license')`)
    return Object.fromEntries(rows.map((row) => [row.setting_key, row.setting_value || '']))
}

module.exports = { listPayments, findInvoicePayment, findBillTo, findCompany }
