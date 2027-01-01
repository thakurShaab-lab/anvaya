const { z } = require('zod')
const { resolveImageUrl } = require('../../utils/mediaUrl')
const { fields, sendBadRequest, handleServerError, findOrganization } = require('./project.controller')
const homeModel = require('../../models/organization/home.model')
const { countUnread } = require('../../models/notification.model')
const messageModel = require('../../models/message.model')

const { baseFields } = fields

const homeSchema = z.strictObject({ ...baseFields })

const RECENT_LIMIT = 5
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// Quick actions row, in screen order
const QUICK_ACTIONS = [
    { key: 'create_project', label: 'Create Project' },
    { key: 'view_applicants', label: 'View Applicants' },
    { key: 'schedule_audition', label: 'Schedule Audition' },
    { key: 'publish_result', label: 'Publish Result' },
]

// "Just now", "2m", "18m", "1h", "3d", then the date ("12 Jan")
const timeAgo = (seconds, appliedAt) => {
    if (seconds < 60) return 'Just now'
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m`
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`
    if (seconds < 7 * 86400) return `${Math.floor(seconds / 86400)}d`
    const [, month, day] = appliedAt.slice(0, 10).split('-').map(Number)
    return `${day} ${MONTHS[month - 1]}`
}

// "1,284"
const countText = (value) => value.toLocaleString('en-IN')

// POST /organization/home: organization home page (header, stat cards, quick actions, recent applications)
const getOrganizationHome = async (req, res) => {
    const result = homeSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (!(await findOrganization(req, res, data))) return

        const [organization, stats, recent, unread, unreadMessages] = await Promise.all([
            homeModel.findOrganizationProfile(data.customer_id),
            homeModel.findHomeStats(data.customer_id),
            homeModel.listRecentApplications(data.customer_id, RECENT_LIMIT),
            countUnread(data.customer_id),
            messageModel.countUnread(data.customer_id),
        ])

        const name = organization.organizationName || `${organization.firstName} ${organization.lastName || ''}`.trim()
        const card = (key, label, value) => ({ key, label, value, value_text: countText(value) })

        return res.status(200).json({
            success: true,
            message: 'Home page data fetched successfully',
            data: {
                organization: {
                    customer_id: data.customer_id,
                    name,
                    welcome_text: 'Welcome back',
                    logo: await resolveImageUrl(req, 'customers', organization.profileImage),
                    is_verified: organization.verificationStatus === 'verified',
                    verification_status: organization.verificationStatus,
                },
                message_count: unreadMessages,
                notification_count: Object.values(unread).reduce((sum, count) => sum + count, 0),
                stats: [
                    card('active_projects', 'Active Projects', stats.activeProjects),
                    card('total_applicants', 'Total Applicants', stats.totalApplicants),
                    card('shortlisted', 'Shortlisted', stats.shortlisted),
                    card('upcoming_auditions', 'Upcoming Auditions', stats.upcomingAuditions),
                ],
                quick_actions: QUICK_ACTIONS,
                recent_applications: await Promise.all(recent.map(async (row) => ({
                    application_id: row.applicationId,
                    project_id: row.projectId,
                    project_name: row.projectName,
                    customer_id: row.customerId,
                    name: `${row.firstName} ${row.lastName || ''}`.trim(),
                    profile_image: await resolveImageUrl(req, 'customers', row.profileImage),
                    status: row.status,
                    applied_at: row.appliedAt,
                    time_ago: timeAgo(row.secondsAgo, row.appliedAt),
                }))),
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Organization home')
    }
}

module.exports = { getOrganizationHome }
