const { z } = require('zod')
const logger = require('../../utils/logger')
const { sendValidationError } = require('../../utils/validationError')
const registrationFeeModel = require('../../models/organization/registrationFee.model')

const feeSchema = z.strictObject({
    app_id: z.preprocess((value) => (typeof value === 'number' ? String(value) : value), z.string()),
    device_id: z.string(),
    customer_id: z.preprocess(
        (value) => (typeof value === 'number' ? String(value) : value),
        z.string().trim().regex(/^[1-9]\d{0,9}$/, 'Enter a valid customer ID').transform(Number)
    ),
    customer_type: z.preprocess(
        (value) => (typeof value === 'number' ? String(value) : value),
        z.enum(['1', '2'], {
            error: (issue) => (issue.input === undefined || issue.input === ''
                ? 'Customer type is required.'
                : 'Invalid customer type. Use 1 for talent / artist or 2 for organization'),
        })
    ),
})

const sendError = (res, status, message, field = null) => {
    return res.status(status).json({ success: false, message, field })
}

const toPaise = (amount) => Math.round(Number(amount) * 100)
const toRupees = (paise) => paise / 100

const getRegistrationFee = async (req, res) => {
    const result = feeSchema.safeParse(req.body ?? {})
    if (!result.success) return sendValidationError(res, result.error)

    const { customer_id: customerId, customer_type: customerType } = result.data

    try {
        const customer = await registrationFeeModel.findCustomerType(customerId)
        if (!customer) return sendError(res, 404, 'Account not found', 'customer_id')
        if (customer.customerType !== customerType) {
            return sendError(res, 400, 'Customer type does not match this account', 'customer_type')
        }

        const fee = await registrationFeeModel.findFeeByCustomerType(customerType)

        if (fee && fee.status === '0') {
            return res.status(200).json({
                success: true,
                message: 'No registration fee is applicable',
                data: {
                    customer_id: customerId,
                    customer_type: Number(customerType),
                    is_fee_applicable: false,
                    currency: fee.currency,
                    registration_fee: 0,
                    gst_percent: 0,
                    gst_amount: 0,
                    total_payable: 0,
                },
            })
        }

        if (!fee || fee.feeAmount === null || fee.gstPercent === null) {
            return sendError(res, 404, 'Registration fee is not available right now. Please try again later.')
        }

        const feePaise = toPaise(fee.feeAmount)
        const gstPaise = Math.round((feePaise * toPaise(fee.gstPercent)) / 10000)

        return res.status(200).json({
            success: true,
            message: 'Registration fee fetched successfully',
            data: {
                customer_id: customerId,
                customer_type: Number(customerType),
                is_fee_applicable: true,
                currency: fee.currency,
                registration_fee: toRupees(feePaise),
                gst_percent: Number(fee.gstPercent),
                gst_amount: toRupees(gstPaise),
                total_payable: toRupees(feePaise + gstPaise),
            },
        })
    } catch (error) {
        const dbError = error.cause || error
        logger.error('Registration fee fetch failed', { code: dbError.code, message: dbError.message })
        return sendError(res, 500, 'Something went wrong. Please try again later.')
    }
}

module.exports = { feeSchema, getRegistrationFee }