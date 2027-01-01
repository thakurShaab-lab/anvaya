const crypto = require('crypto')
const { z } = require('zod')
const { fields, sendError, sendBadRequest, handleServerError } = require('../organization/project.controller')
const { PAYMENT_METHODS, UPI_PATTERN } = require('./applicationPayment.controller')
const { findCustomer } = require('../../models/talent/experience.model')
const planModel = require('../../models/plan.model')
const registrationFeeModel = require('../../models/organization/registrationFee.model')

const { id, baseFields } = fields

const PLAN_CUSTOMER_TYPES = ['1', '2'] // 1 = talent, 2 = organization
const PLAN_TYPES = { 1: 'free', 2: 'paid' }
const DURATION_UNITS = { 1: 'day', 2: 'month', 3: 'year' }

const plansSchema = z.strictObject({ ...baseFields })
const currentPlanSchema = plansSchema

const compareSchema = z.strictObject({
    ...baseFields,
    // A key from billing_periods of POST /plans, e.g. "1m" or "12m". Empty = first billing period.
    billing_period: z.preprocess(
        (value) => (value === '' || value === null ? undefined : value),
        z.string().trim().max(10, 'Select a valid billing period').optional()
    ),
})

const purchaseSchema = z.strictObject({
    ...baseFields,
    plan_id: id('Plan ID'),
    payment_method: z.enum(PAYMENT_METHODS.map((method) => method.value), {
        error: (issue) => (issue.input === undefined || issue.input === ''
            ? 'Payment method is required'
            : 'Payment method must be upi, card or net_banking'),
    }),
    // UPI only
    upi_id: z.preprocess(
        (value) => (value === '' || value === null ? undefined : value),
        z.string().trim().max(100, 'Enter a valid UPI ID').regex(UPI_PATTERN, 'Enter a valid UPI ID, e.g. name@okhdfc').optional()
    ),
}).superRefine((data, ctx) => {
    if (data.payment_method === 'upi' && !data.upi_id) {
        ctx.addIssue({ code: 'custom', path: ['upi_id'], message: 'UPI ID is required for UPI payments' })
    }
})

const checkoutSchema = z.strictObject({
    ...baseFields,
    plan_id: id('Plan ID'),
    // Optional: the coupon typed in the coupon box, e.g. "ANVAYA20"
    coupon_code: z.preprocess(
        (value) => (value === '' || value === null ? undefined : value),
        z.string().trim().toUpperCase().max(50, 'Enter a valid coupon code').optional()
    ),
})

// Logged-in, active talent or organization from its own app / device. Sends the error and returns null otherwise.
const findPlanCustomer = async (req, res, data) => {
    const fail = (status, message, field = null) => {
        sendError(res, status, message, field)
        return null
    }

    if (req.tokenCustomerId !== data.customer_id) return fail(403, 'You are not logged in to this account', 'customer_id')
    const customer = await findCustomer(data.customer_id)
    if (!customer) return fail(404, 'Account not found', 'customer_id')
    if (!PLAN_CUSTOMER_TYPES.includes(customer.customerType)) {
        return fail(403, 'Plans are available only for talent and organization accounts', 'customer_id')
    }
    if (customer.status !== '1') return fail(403, 'Your account is inactive. Please contact support.')
    if (customer.appId !== data.app_id || customer.deviceId !== data.device_id) {
        return fail(403, 'This app / device is not registered for this account', 'device_id')
    }
    return customer
}

const isPaidPlan = (plan) => plan.planType === '2'

// Billing period of a paid plan from duration_value + duration_unit; years are counted as months so "12 months" = "1 year"
const billingPeriod = (plan) => {
    const value = plan.durationValue
    if (!value || !DURATION_UNITS[plan.durationUnit]) return { key: 'once', label: 'One-time', suffix: '', days: null }
    if (plan.durationUnit === '1') {
        return { key: `${value}d`, label: value === 1 ? 'Daily' : `${value} Days`, suffix: value === 1 ? '/day' : `/${value} days`, days: value }
    }
    const months = plan.durationUnit === '3' ? value * 12 : value
    const labels = { 1: 'Monthly', 3: 'Quarterly', 6: 'Half-yearly', 12: 'Yearly' }
    const suffixes = { 1: '/mo', 12: '/yr' }
    const label = labels[months] || (months % 12 === 0 ? `${months / 12} Years` : `${months} Months`)
    const suffix = suffixes[months] || (months % 12 === 0 ? `/${months / 12} yrs` : `/${months} mo`)
    return { key: `${months}m`, label, suffix, days: months * 30 }
}

const durationText = (plan) => {
    const unit = DURATION_UNITS[plan.durationUnit]
    if (!plan.durationValue || !unit) return null
    return `${plan.durationValue} ${unit}${plan.durationValue === 1 ? '' : 's'}`
}

// Text for one feature of one plan: the admin's display_value, else ✓ / – or the limit / Unlimited
const featureValue = (feature, value) => {
    const isEnabled = value?.isEnabled === '1'
    let text = '–'
    if (value?.displayValue) text = value.displayValue
    else if (isEnabled) text = feature.valueType === '2' ? (value.limitValue == null ? 'Unlimited' : String(value.limitValue)) : '✓'
    return {
        is_enabled: isEnabled ? 1 : 0,
        limit_value: feature.valueType === '2' && isEnabled ? value.limitValue : null,
        value: text,
    }
}

// Plans, features and the customer's current plan, grouped by billing period (the Monthly / Yearly toggle).
// Free plans are shown in every billing period.
const loadPlans = async (customer, customerId) => {
    const [allPlans, features, purchase] = await Promise.all([
        planModel.findActivePlans(customer.customerType),
        planModel.findActiveFeatures(customer.customerType),
        planModel.findCurrentPurchase(customerId),
    ])
    // A paid plan without a price cannot be bought yet, so it is not shown
    const plans = allPlans.filter((plan) => !isPaidPlan(plan) || Number(plan.price) > 0)
    const values = await planModel.findFeatureValues(plans.map((plan) => plan.planId))
    const valueOf = (planId, featureId) => values.find((value) => value.planId === planId && value.featureId === featureId)

    // Without a bought plan the customer is on the first free plan
    const currentPlanId = purchase?.planId ?? plans.find((plan) => !isPaidPlan(plan))?.planId ?? null

    const planData = (plan) => {
        const period = isPaidPlan(plan) ? billingPeriod(plan) : null
        const isCurrent = plan.planId === currentPlanId
        return {
            plan_id: plan.planId,
            plan_name: plan.planName,
            description: plan.planDescription,
            plan_type: PLAN_TYPES[plan.planType],
            price: plan.price == null ? null : Number(plan.price),
            currency: plan.currency,
            duration_value: plan.durationValue,
            duration_unit: DURATION_UNITS[plan.durationUnit] || null,
            duration_text: durationText(plan),
            billing_period: period?.key ?? null,
            price_suffix: period?.suffix ?? '',
            is_popular: plan.isPopular === '1' ? 1 : 0,
            is_current: isCurrent ? 1 : 0,
            // Paid plans that are not the current plan
            can_purchase: isPaidPlan(plan) && !isCurrent ? 1 : 0,
            // Included features, for the bullet list on the plan card
            features: features
                .map((feature) => ({ feature, value: valueOf(plan.planId, feature.featureId) }))
                .filter(({ value }) => value?.isEnabled === '1')
                .map(({ feature, value }) => ({
                    feature_key: feature.featureKey,
                    feature_name: feature.featureName,
                    value: featureValue(feature, value).value,
                })),
        }
    }

    const freePlans = plans.filter((plan) => !isPaidPlan(plan))
    const periods = new Map()
    for (const plan of plans.filter(isPaidPlan)) {
        const period = billingPeriod(plan)
        if (!periods.has(period.key)) periods.set(period.key, { ...period, plans: [] })
        periods.get(period.key).plans.push(plan)
    }

    // Shortest period first; "-20%" = how much cheaper the cheapest plan of a period is per day than in the shortest period
    const sorted = [...periods.values()].sort((a, b) => (a.days ?? Infinity) - (b.days ?? Infinity))
    const perDay = (period) => {
        const prices = period.plans.filter((plan) => Number(plan.price) > 0).map((plan) => Number(plan.price) / period.days)
        return period.days && prices.length ? Math.min(...prices) : null
    }
    const basePerDay = sorted.length ? perDay(sorted[0]) : null

    const billingPeriods = sorted.map((period) => {
        const periodPerDay = perDay(period)
        const save = basePerDay && periodPerDay ? Math.round((1 - periodPerDay / basePerDay) * 100) : 0
        return {
            key: period.key,
            label: period.label,
            save_percent: save > 0 ? save : 0,
            plans: [...freePlans, ...period.plans].map(planData),
        }
    })

    // No paid plans yet: still show the free plans
    if (!billingPeriods.length && freePlans.length) {
        billingPeriods.push({ key: 'free', label: 'Free', save_percent: 0, plans: freePlans.map(planData) })
    }

    const currentPlan = plans.find((plan) => plan.planId === currentPlanId)
    return {
        current_plan: currentPlanId
            ? {
                plan_id: currentPlanId,
                plan_name: purchase?.planName ?? currentPlan?.planName ?? null,
                plan_type: purchase ? 'paid' : 'free',
                starts_at: purchase?.startsAt ?? null,
                expires_at: purchase?.expiresAt ?? null,
            }
            : {},
        billing_periods: billingPeriods,
        features,
        valueOf,
    }
}

// "Choose Your Plan": plans per billing period with the current plan marked
const getPlans = async (req, res) => {
    const result = plansSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    try {
        const customer = await findPlanCustomer(req, res, result.data)
        if (!customer) return undefined

        const { current_plan, billing_periods } = await loadPlans(customer, result.data.customer_id)
        return res.status(200).json({
            success: true,
            message: billing_periods.length ? 'Plans fetched successfully' : 'No plans are available right now',
            data: { current_plan, billing_periods },
        })
    } catch (error) {
        return handleServerError(res, error, 'Plans fetch')
    }
}

// "Compare Plans": one row per feature, one value per plan of the selected billing period
const comparePlans = async (req, res) => {
    const result = compareSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    const data = result.data

    try {
        const customer = await findPlanCustomer(req, res, data)
        if (!customer) return undefined

        const { current_plan, billing_periods, features, valueOf } = await loadPlans(customer, data.customer_id)
        const period = data.billing_period
            ? billing_periods.find((item) => item.key === data.billing_period)
            : billing_periods[0]
        if (data.billing_period && !period) return sendError(res, 400, 'Select a valid billing period', 'billing_period')

        const plans = period?.plans ?? []
        return res.status(200).json({
            success: true,
            message: plans.length ? 'Plan comparison fetched successfully' : 'No plans are available right now',
            data: {
                current_plan,
                billing_period: period ? { key: period.key, label: period.label, save_percent: period.save_percent } : {},
                billing_periods: billing_periods.map((item) => ({ key: item.key, label: item.label, save_percent: item.save_percent })),
                plans: plans.map(({ features: _features, ...plan }) => plan),
                features: features.map((feature) => ({
                    feature_id: feature.featureId,
                    feature_key: feature.featureKey,
                    feature_name: feature.featureName,
                    description: feature.featureDescription,
                    limit_unit: feature.limitUnit,
                    values: plans.map((plan) => ({ plan_id: plan.plan_id, ...featureValue(feature, valueOf(plan.plan_id, feature.featureId)) })),
                })),
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Plan comparison')
    }
}

// "Upgrade Now" / "Choose Plan": records the payment and activates the plan right away.
// No payment gateway yet: the payment is saved as successful (gateway "manual").
const purchasePlan = async (req, res) => {
    const result = purchaseSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    const data = result.data

    try {
        const customer = await findPlanCustomer(req, res, data)
        if (!customer) return undefined

        const plan = await planModel.findActivePlan(data.plan_id, customer.customerType)
        if (!plan) return sendError(res, 404, 'Plan not found', 'plan_id')
        if (!isPaidPlan(plan)) return sendError(res, 409, 'This plan is free. No purchase is needed.', 'plan_id')
        if (!(Number(plan.price) > 0)) return sendError(res, 409, 'This plan is not available for purchase yet', 'plan_id')

        const purchase = await planModel.purchasePlan(data.customer_id, plan, {
            amount: Number(plan.price).toFixed(2),
            currency: plan.currency,
            transactionRef: `ANVP${Date.now().toString(36).toUpperCase()}${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
            paymentMethod: data.payment_method,
            upiId: data.payment_method === 'upi' ? data.upi_id.toLowerCase() : null,
        })
        if (!purchase) return sendError(res, 409, 'You already have this plan', 'plan_id')

        return res.status(200).json({
            success: true,
            message: `Payment successful. Your ${purchase.planName} is now active.`,
            data: {
                customer_plan_id: purchase.customerPlanId,
                plan_id: purchase.planId,
                plan_name: purchase.planName,
                duration_text: durationText(plan),
                amount: Number(purchase.amount),
                currency: purchase.currency,
                transaction_ref: purchase.transactionRef,
                payment_method: purchase.paymentMethod,
                upi_id: purchase.upiId,
                starts_at: purchase.startsAt,
                expires_at: purchase.expiresAt,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Plan purchase')
    }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// "2026-10-06 10:00:00" -> Date (UTC midnight of that day), moved by addDays
const dayOf = (value, addDays = 0) => {
    const [year, month, day] = value.slice(0, 10).split('-').map(Number)
    return new Date(Date.UTC(year, month - 1, day + addDays))
}
const isoDate = (date) => date.toISOString().slice(0, 10)
const displayDate = (date) => `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`

// Plan welcome / "My Plan" screen: the customer's active plan with its validity and renewal date.
// Validity runs from the start day to the day before expiry; the plan renews (expires) on the expiry day.
const getCurrentPlan = async (req, res) => {
    const result = currentPlanSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    try {
        const customer = await findPlanCustomer(req, res, result.data)
        if (!customer) return undefined

        const purchase = await planModel.findCurrentPurchase(result.data.customer_id)
        if (!purchase) {
            const freePlan = (await planModel.findActivePlans(customer.customerType)).find((plan) => !isPaidPlan(plan))
            return res.status(200).json({
                success: true,
                message: 'You are on the free plan',
                data: { has_plan: 0, plan_id: freePlan?.planId ?? null, plan_name: freePlan?.planName ?? null, plan_type: 'free' },
            })
        }

        const period = billingPeriod(purchase)
        const validFrom = dayOf(purchase.startsAt)
        const expiresOn = purchase.expiresAt ? dayOf(purchase.expiresAt) : null
        const validTo = expiresOn ? dayOf(purchase.expiresAt, -1) : null
        const daysLeft = expiresOn ? Math.max(0, Math.ceil((new Date(`${purchase.expiresAt.replace(' ', 'T')}+05:30`) - Date.now()) / 86400000)) : null

        return res.status(200).json({
            success: true,
            message: 'Current plan fetched successfully',
            data: {
                has_plan: 1,
                customer_plan_id: purchase.customerPlanId,
                plan_id: purchase.planId,
                plan_name: purchase.planName,
                billing_period: period.key,
                billing_label: period.label,
                // "Premium Plan · Yearly"
                plan_title: `${purchase.planName} · ${period.label}`,
                welcome_title: `Welcome to ANVAYA ${purchase.planName}`,
                welcome_message: `Your ${customer.customerType === '2' ? 'organization profile' : 'profile'} now carries the ${purchase.planName} badge.`,
                duration_text: durationText(purchase),
                starts_at: purchase.startsAt,
                expires_at: purchase.expiresAt,
                valid_from: isoDate(validFrom),
                valid_to: validTo ? isoDate(validTo) : null,
                // "6 Oct 2026 – 5 Oct 2027"; "Lifetime" for a plan without duration
                validity_text: validTo ? `${displayDate(validFrom)} – ${displayDate(validTo)}` : 'Lifetime',
                renewal_date: expiresOn ? isoDate(expiresOn) : null,
                renewal_date_text: expiresOn ? displayDate(expiresOn) : null,
                days_left: daysLeft,
                amount: Number(purchase.amount),
                currency: purchase.currency,
                transaction_ref: purchase.transactionRef,
                payment_method: purchase.paymentMethod,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Current plan fetch')
    }
}

const todayInIndia = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10)
const toPaise = (amount) => Math.round(Number(amount || 0) * 100)
const rupees = (paise) => paise / 100
// 39980 -> "₹399.80", 188706 -> "₹1,887.06"
const rupeeText = (paise) => `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

// "12 months" (years counted as months, as on the plan cards), "7 days", "Lifetime"
const checkoutDuration = (plan) => {
    if (!plan.durationValue || !DURATION_UNITS[plan.durationUnit]) return 'Lifetime'
    if (plan.durationUnit === '1') return durationText(plan)
    const months = plan.durationUnit === '3' ? plan.durationValue * 12 : plan.durationValue
    return `${months} month${months === 1 ? '' : 's'}`
}

// Renewal day if bought today (India time): today + the plan's duration; end of month when that day does not exist
const renewalDay = (plan) => {
    if (!plan.durationValue || !DURATION_UNITS[plan.durationUnit]) return null
    const [year, month, day] = todayInIndia().split('-').map(Number)
    if (plan.durationUnit === '1') return new Date(Date.UTC(year, month - 1, day + plan.durationValue))
    const months = plan.durationUnit === '3' ? plan.durationValue * 12 : plan.durationValue
    const lastDay = new Date(Date.UTC(year, month - 1 + months + 1, 0)).getUTCDate()
    return new Date(Date.UTC(year, month - 1 + months, Math.min(day, lastDay)))
}

// Coupon discount in paise for this amount, or { error } when the coupon cannot be used
const couponDiscount = (coupon, amountPaise) => {
    const today = todayInIndia()
    if (!coupon) return { error: 'Invalid coupon code' }
    if (coupon.validFrom && coupon.validFrom > today) return { error: 'This coupon is not active yet' }
    if (coupon.validTo && coupon.validTo < today) return { error: 'This coupon has expired' }
    if (coupon.couponFor === 'members' && !coupon.isMember) return { error: 'This coupon is not available for your account' }
    const minPaise = toPaise(coupon.minAmount)
    if (minPaise > 0 && amountPaise < minPaise) return { error: `This coupon needs a minimum amount of ${rupeeText(minPaise)}` }

    let discount
    if (coupon.couponType === 'percent') {
        discount = Math.round((amountPaise * toPaise(coupon.discountValue)) / 10000)
        const maxPaise = toPaise(coupon.maxDiscountAmount)
        if (maxPaise > 0) discount = Math.min(discount, maxPaise)
    } else {
        discount = toPaise(coupon.discountValue)
    }
    return { discount: Math.min(discount, amountPaise) }
}

// Checkout "order summary" before paying: the plan, its renewal date, base price, coupon discount, GST and total.
// GST % = the account type's registration fee setting (as for application fees); 0 when that setting is off.
const getPlanCheckout = async (req, res) => {
    const result = checkoutSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    const data = result.data

    try {
        const customer = await findPlanCustomer(req, res, data)
        if (!customer) return undefined

        const plan = await planModel.findActivePlan(data.plan_id, customer.customerType)
        if (!plan) return sendError(res, 404, 'Plan not found', 'plan_id')
        if (!isPaidPlan(plan)) return sendError(res, 409, 'This plan is free. No purchase is needed.', 'plan_id')
        if (!(Number(plan.price) > 0)) return sendError(res, 409, 'This plan is not available for purchase yet', 'plan_id')

        const [current, fee, coupon] = await Promise.all([
            planModel.findCurrentPurchase(data.customer_id),
            registrationFeeModel.findFeeByCustomerType(customer.customerType),
            data.coupon_code ? planModel.findCoupon(data.coupon_code, data.customer_id) : null,
        ])
        if (current?.planId === plan.planId) return sendError(res, 409, 'You already have this plan', 'plan_id')

        const basePaise = toPaise(plan.price)
        let discountPaise = 0
        if (data.coupon_code) {
            const applied = couponDiscount(coupon, basePaise)
            if (applied.error) return sendError(res, 400, applied.error, 'coupon_code')
            discountPaise = applied.discount
        }

        const gstPercent = fee?.status === '1' ? Number(fee.gstPercent || 0) : 0
        const gstPaise = Math.round(((basePaise - discountPaise) * toPaise(gstPercent)) / 10000)
        const totalPaise = basePaise - discountPaise + gstPaise
        const duration = checkoutDuration(plan)
        const renewsOn = renewalDay(plan)

        return res.status(200).json({
            success: true,
            message: coupon ? `Coupon ${coupon.couponCode} applied` : 'Order summary fetched successfully',
            data: {
                plan: {
                    plan_id: plan.planId,
                    plan_name: plan.planName,
                    plan_title: `ANVAYA ${plan.planName}`,
                    duration_text: duration,
                    renewal_date: renewsOn ? isoDate(renewsOn) : null,
                    renewal_date_text: renewsOn ? displayDate(renewsOn) : null,
                    // "12 months · renews 6 Oct 2027"
                    subtitle: renewsOn ? `${duration} · renews ${displayDate(renewsOn)}` : duration,
                },
                summary: {
                    currency: plan.currency,
                    duration_text: duration,
                    base_price: rupees(basePaise),
                    base_price_text: rupeeText(basePaise),
                    discount: rupees(discountPaise),
                    discount_text: discountPaise ? `-${rupeeText(discountPaise)}` : rupeeText(0),
                    discount_label: coupon ? `Discount (${coupon.couponCode})` : 'Discount',
                    gst_percent: gstPercent,
                    gst_amount: rupees(gstPaise),
                    gst_amount_text: rupeeText(gstPaise),
                    tax_label: `Taxes (GST ${gstPercent}%)`,
                    total: rupees(totalPaise),
                    total_text: rupeeText(totalPaise),
                },
                coupon: coupon
                    ? {
                        coupon_code: coupon.couponCode,
                        title: coupon.couponTitle,
                        is_applied: 1,
                        status_text: 'Applied',
                        saved_text: `You save ${rupeeText(discountPaise)}`,
                    }
                    : {},
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Plan checkout summary')
    }
}

module.exports = { findPlanCustomer, getPlanCheckout, billingPeriod, durationText, getPlans, comparePlans, purchasePlan, getCurrentPlan }
