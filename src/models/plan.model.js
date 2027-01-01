const { and, asc, desc, eq, gt, inArray, isNull, or, sql } = require('drizzle-orm')
const db = require('../config/drizzle')
const { wlPlans } = require('../schema/wl-plans')
const { wlPlanFeatures } = require('../schema/wl-plan-features')
const { wlPlanFeatureValues } = require('../schema/wl-plan-feature-values')
const { wlCustomerPlans } = require('../schema/wl-customer-plans')
const { wlCustomers } = require('../schema/wl-customers')
const { wlCoupons } = require('../schema/wl-coupons')

const planFields = {
    planId: wlPlans.planId,
    planName: wlPlans.planName,
    planDescription: wlPlans.planDescription,
    planType: wlPlans.planType,
    price: wlPlans.price,
    currency: wlPlans.currency,
    durationValue: wlPlans.durationValue,
    durationUnit: wlPlans.durationUnit,
    isPopular: wlPlans.isPopular,
}

// Active plans of one account type (1 = talent, 2 = organization), in admin order
const findActivePlans = async (customerType) => db
    .select(planFields)
    .from(wlPlans)
    .where(and(eq(wlPlans.customerType, customerType), eq(wlPlans.status, '1')))
    .orderBy(asc(wlPlans.sortOrder), asc(wlPlans.planId))

const findActivePlan = async (planId, customerType) => {
    const [plan] = await db
        .select(planFields)
        .from(wlPlans)
        .where(and(eq(wlPlans.planId, planId), eq(wlPlans.customerType, customerType), eq(wlPlans.status, '1')))
        .limit(1)
    return plan || null
}

// Active features of one account type, in admin order
const findActiveFeatures = async (customerType) => db
    .select({
        featureId: wlPlanFeatures.featureId,
        featureKey: wlPlanFeatures.featureKey,
        featureName: wlPlanFeatures.featureName,
        featureDescription: wlPlanFeatures.featureDescription,
        valueType: wlPlanFeatures.valueType,
        limitUnit: wlPlanFeatures.limitUnit,
    })
    .from(wlPlanFeatures)
    .where(and(eq(wlPlanFeatures.customerType, customerType), eq(wlPlanFeatures.status, '1')))
    .orderBy(asc(wlPlanFeatures.sortOrder), asc(wlPlanFeatures.featureId))

const findFeatureValues = async (planIds) => (planIds.length
    ? db
        .select({
            planId: wlPlanFeatureValues.planId,
            featureId: wlPlanFeatureValues.featureId,
            isEnabled: wlPlanFeatureValues.isEnabled,
            limitValue: wlPlanFeatureValues.limitValue,
            displayValue: wlPlanFeatureValues.displayValue,
        })
        .from(wlPlanFeatureValues)
        .where(inArray(wlPlanFeatureValues.planId, planIds))
    : [])

const purchaseFields = {
    customerPlanId: wlCustomerPlans.customerPlanId,
    planId: wlCustomerPlans.planId,
    planName: wlCustomerPlans.planName,
    durationValue: wlCustomerPlans.durationValue,
    durationUnit: wlCustomerPlans.durationUnit,
    amount: wlCustomerPlans.amount,
    currency: wlCustomerPlans.currency,
    transactionRef: wlCustomerPlans.transactionRef,
    paymentMethod: wlCustomerPlans.paymentMethod,
    upiId: wlCustomerPlans.upiId,
    startsAt: wlCustomerPlans.startsAt,
    expiresAt: wlCustomerPlans.expiresAt,
}

const notExpired = or(isNull(wlCustomerPlans.expiresAt), gt(wlCustomerPlans.expiresAt, sql`NOW()`))

// The plan the customer has bought and that has not expired or been replaced; null = on the free plan
const findCurrentPurchase = async (customerId, executor = db) => {
    const [purchase] = await executor
        .select(purchaseFields)
        .from(wlCustomerPlans)
        .where(and(eq(wlCustomerPlans.customerId, customerId), eq(wlCustomerPlans.status, 'active'), notExpired))
        .orderBy(desc(wlCustomerPlans.customerPlanId))
        .limit(1)
    return purchase || null
}

// End date from the plan's duration (1 = days, 2 = months, 3 = years); NULL when the plan has no duration
const expiryDate = (value, unit) => {
    if (!value) return null
    if (unit === '1') return sql`DATE_ADD(NOW(), INTERVAL ${value} DAY)`
    if (unit === '2') return sql`DATE_ADD(NOW(), INTERVAL ${value} MONTH)`
    if (unit === '3') return sql`DATE_ADD(NOW(), INTERVAL ${value} YEAR)`
    return null
}

// Saves the purchase and makes it the active plan (any earlier active plan becomes "replaced").
// Returns null when this plan is already the customer's active plan.
const purchasePlan = async (customerId, plan, payment) => db.transaction(async (tx) => {
    // One purchase at a time per customer
    await tx.select({ id: wlCustomers.customerId }).from(wlCustomers).where(eq(wlCustomers.customerId, customerId)).for('update')

    const current = await findCurrentPurchase(customerId, tx)
    if (current?.planId === plan.planId) return null

    await tx.update(wlCustomerPlans)
        .set({ status: 'replaced' })
        .where(and(eq(wlCustomerPlans.customerId, customerId), eq(wlCustomerPlans.status, 'active')))

    const [result] = await tx.insert(wlCustomerPlans).values({
        customerId,
        planId: plan.planId,
        planName: plan.planName,
        durationValue: plan.durationValue,
        durationUnit: plan.durationUnit,
        ...payment,
        status: 'active',
        startsAt: sql`NOW()`,
        expiresAt: expiryDate(plan.durationValue, plan.durationUnit),
        createdAt: sql`NOW()`,
    })

    const [purchase] = await tx.select(purchaseFields).from(wlCustomerPlans)
        .where(eq(wlCustomerPlans.customerPlanId, result.insertId))
    return purchase
})

// Active coupon by code (any letter case), with whether the customer is one of its members (coupon_for = 'members')
const findCoupon = async (couponCode, customerId) => {
    const [coupon] = await db
        .select({
            couponId: wlCoupons.couponId,
            couponCode: wlCoupons.couponCode,
            couponTitle: wlCoupons.couponTitle,
            couponType: wlCoupons.couponType,
            discountValue: wlCoupons.discountValue,
            minAmount: wlCoupons.minAmount,
            maxDiscountAmount: wlCoupons.maxDiscountAmount,
            couponFor: wlCoupons.couponFor,
            validFrom: wlCoupons.validFrom,
            validTo: wlCoupons.validTo,
            isMember: sql`EXISTS (SELECT 1 FROM wl_coupon_members cm WHERE cm.coupon_id = ${wlCoupons.couponId} AND cm.customer_id = ${customerId})`.mapWith(Number),
        })
        .from(wlCoupons)
        .where(and(eq(wlCoupons.couponCode, couponCode), eq(wlCoupons.status, 1)))
        .limit(1)
    return coupon || null
}

module.exports = { findCoupon, findActivePlans, findActivePlan, findActiveFeatures, findFeatureValues, findCurrentPurchase, purchasePlan }
