const { z } = require('zod')
const { fields, sendError, sendBadRequest, handleServerError, projectStage, STAGE_LABELS } = require('../organization/project.controller')
const { IMAGE_DIRS, resolveImages } = require('./home.controller')
const applicationModel = require('../../models/talent/application.model')
const projectModel = require('../../models/organization/project.model')
const organizationModel = require('../../models/talent/organization.model')

const { id, integer, choice, withDefault, baseFields } = fields

// Tabs of the screen; the header (name, stats, Follow) comes with every tab
const TABS = ['about', 'opportunities', 'past_projects']
// Project tab -> the organization's project list tab (drafts are never shown to talents)
const PROJECT_TABS = { opportunities: 'active', past_projects: 'completed' }

const detailsSchema = z.strictObject({
    ...baseFields,
    organization_id: id('Organization ID'),
    tab: withDefault('about', choice('Tab', TABS)),
    page: withDefault('1', integer('Page', 1, 100000)),
    limit: withDefault('20', integer('Limit', 1, 50)),
})

// Not available yet: no followers table
const FOLLOWERS_COUNT = 0

// "Kalakshetra Arts Foundation" -> "KA" (shown when there is no logo)
const initials = (name) => String(name || '').split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0].toUpperCase()).join('')

// POST /organization/details: Organization Profile for the logged-in talent (About / Opportunities / Past Projects)
const getOrganizationDetails = async (req, res) => {
    const result = detailsSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (req.tokenCustomerId !== data.customer_id) return sendError(res, 403, 'You are not logged in to this account', 'customer_id')

        const talent = await applicationModel.findTalent(data.customer_id)
        if (!talent) return sendError(res, 404, 'Account not found', 'customer_id')
        if (talent.customerType !== '1') return sendError(res, 403, 'This screen is only for talent / artist accounts', 'customer_id')
        if (talent.status !== '1') return sendError(res, 403, 'Your account is inactive. Please contact support.', 'customer_id')
        if (talent.appId !== data.app_id || talent.deviceId !== data.device_id) {
            return sendError(res, 403, 'This app / device is not registered for this account', 'device_id')
        }

        const organization = await organizationModel.findOrganization(data.organization_id)
        if (!organization) return sendError(res, 404, 'Organization not found', 'organization_id')

        const projectTab = PROJECT_TABS[data.tab]
        const [counts, projects] = await Promise.all([
            projectModel.countProjectsByTab(organization.customerId),
            projectTab
                ? projectModel.listProjects(organization.customerId, {
                    tab: projectTab,
                    limit: data.limit,
                    offset: (data.page - 1) * data.limit,
                })
                : [],
        ])

        const image = await resolveImages(req, [
            [IMAGE_DIRS.customer, organization.profileImage],
            [IMAGE_DIRS.project, organization.bannerImage],
            ...projects.map((project) => [IMAGE_DIRS.project, project.coverImage]),
        ])

        let tabData
        if (projectTab) {
            const total = counts[projectTab]
            tabData = {
                total,
                page: data.page,
                limit: data.limit,
                total_pages: Math.ceil(total / data.limit),
                projects: projects.map((project) => {
                    const stage = projectStage(project, projectTab)
                    return {
                        project_id: project.projectId,
                        project_name: project.projectName,
                        cover_image: image(IMAGE_DIRS.project, project.coverImage),
                        audition_date: project.firstAuditionDate,
                        application_deadline: project.applicationDeadline,
                        start_date: project.startDate,
                        end_date: project.endDate,
                        // Accepting (deadline ahead), Reviewing (deadline passed) or Completed
                        stage,
                        stage_label: STAGE_LABELS[stage],
                        applicants_count: project.applicantsCount,
                    }
                }),
            }
        } else {
            tabData = {
                about: organization.biography,
                email: organization.email,
                mobile_number: organization.mobileNumber,
                website: organization.website,
                address: organization.address?.address || null,
            }
        }

        return res.status(200).json({
            success: true,
            message: 'Organization details fetched successfully',
            data: {
                organization: {
                    customer_id: organization.customerId,
                    name: organization.organizationName,
                    initials: initials(organization.organizationName),
                    logo: image(IMAGE_DIRS.customer, organization.profileImage),
                    // No banner image is stored for organizations: the newest project cover is shown
                    banner_image: image(IMAGE_DIRS.project, organization.bannerImage),
                    is_verified: organization.verificationStatus === 'verified',
                    city: organization.city || organization.address?.city || null,
                    state: organization.state || organization.address?.state || null,
                    followers_count: FOLLOWERS_COUNT,
                    is_following: false,
                },
                stats: {
                    projects: counts.active + counts.completed,
                    active: counts.active,
                    completed: counts.completed,
                },
                tab: data.tab,
                tab_data: tabData,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Organization details')
    }
}

module.exports = { getOrganizationDetails }
