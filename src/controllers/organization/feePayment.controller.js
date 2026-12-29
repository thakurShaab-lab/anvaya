const crypto = require('crypto')
const logger = require('../../utils/logger')
const { sendValidationError } = require('../../utils/validationError')
const feePaymentModel = require('../../models/organization/feePayment.model')
const registrationFeeModel = require('../../models/organization/registrationFee.model')
const { feeSchema } = require('./registrationFee.controller')
const registerModel = require('../../models/talent/register.model')
const { progressData } = require('../../utils/registrationProgress')

const sendError = (res, status, message, field = null) => {
    return res.status(status).json({ success: false, message, field })
}

const toPaise = (amount) => Math.round(Number(amount) * 100)
const toRupees = (paise) => paise / 100

const payRegistrationFee = async (req, res) => {
    const result = feeSchema.safeParse(req.body ?? {})
    if (!result.success) return sendValidationError(res, result.error)

    const { customer_id: customerId, customer_type: customerType, app_id: appId, device_id: deviceId } = result.data

    try {
        const customer = await feePaymentModel.findCustomerForFeePayment(customerId)
        if (!customer) return sendError(res, 404, 'Account not found', 'customer_id')
        if (customer.customerType !== customerType) {
            return sendError(res, 400, 'Customer type does not match this account', 'customer_type')
        }
        if (customer.status !== '1') return sendError(res, 403, 'Your account is inactive. Please contact support.')

        if (customer.appId !== appId.trim() || customer.deviceId !== deviceId.trim()) {
            return sendError(res, 403, 'This app / device is not registered for this account', 'device_id')
        }

        if (customer.isFeePaid === '1') return sendError(res, 409, 'Registration fee is already paid', 'customer_id')

        const fee = await registrationFeeModel.findFeeByCustomerType(customerType)
        if (!fee || fee.feeAmount === null || fee.gstPercent === null) {
            return sendError(res, 404, 'Registration fee is not available right now. Please try again later.')
        }
        if (fee.status === '0') {
            return sendError(res, 400, 'No registration fee is applicable for this account')
        }

        const feePaise = toPaise(fee.feeAmount)
        const gstPaise = Math.round((feePaise * toPaise(fee.gstPercent)) / 10000)

        const transactionRef = `ANVR${Date.now().toString(36).toUpperCase()}${crypto.randomBytes(4).toString('hex').toUpperCase()}`
        const marked = await feePaymentModel.markFeePaid(customerId, {
            customerType,
            transactionRef,
            feeAmount: toRupees(feePaise).toFixed(2),
            gstPercent: Number(fee.gstPercent).toFixed(2),
            gstAmount: toRupees(gstPaise).toFixed(2),
            totalAmount: toRupees(feePaise + gstPaise).toFixed(2),
            currency: fee.currency,
        })
        if (!marked) return sendError(res, 409, 'Registration fee is already paid', 'customer_id')

        logger.info('Registration fee marked as paid', { customerId, customerType, total: toRupees(feePaise + gstPaise) })

        return res.status(200).json({
            success: true,
            message: 'Registration fee paid successfully',
            data: {
                customer_id: customerId,
                customer_type: Number(customerType),
                is_fee_paid: true,
                transaction_ref: transactionRef,
                currency: fee.currency,
                registration_fee: toRupees(feePaise),
                gst_percent: Number(fee.gstPercent),
                gst_amount: toRupees(gstPaise),
                total_paid: toRupees(feePaise + gstPaise),
                // Talent: where to continue (profile steps); organizations: no keys
                ...(customerType === '1' ? progressData(await registerModel.findRegistrationProgress(customerId)) : {}),
            },
        })
    } catch (error) {
        const dbError = error.cause || error
        logger.error('Registration fee payment failed', { code: dbError.code, message: dbError.message })

        const dbUnavailable = ['ECONNREFUSED', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST', 'ER_CON_COUNT_ERROR'].includes(dbError.code)
        if (dbUnavailable) return sendError(res, 503, 'Service is temporarily unavailable. Please try again shortly.')
        return sendError(res, 500, 'Something went wrong. Please try again later.')
    }
}

module.exports = { payRegistrationFee }
