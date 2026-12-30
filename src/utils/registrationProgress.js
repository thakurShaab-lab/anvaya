// Talent registration progress: the four profile screens after sign up, OTP and the registration fee.
// Completed steps are saved in wl_customers.profile_completed_steps (e.g. "1,2,4"). The fee is optional (Pay Later).
const PROFILE_STEPS = [
    { step: 1, key: 'about', title: 'Tell Us About You' }, // POST /profile: date of birth, city, state, country
    { step: 2, key: 'talent', title: 'Choose Your Talent' }, // POST /profile: talent categories
    { step: 3, key: 'skills', title: 'Skills & Experience' }, // POST /profile: skills, experience level, languages
    { step: 4, key: 'portfolio', title: 'Build Your Portfolio' }, // POST /portfolio-media: at least one photo or video
]
const ALL_STEPS = PROFILE_STEPS.map((item) => item.step)
// next_step when every step is completed
const ALL_STEPS_DONE = 6

// "1,2,4" -> [1, 2, 4]
const parseSteps = (value) => [...new Set(String(value || '').split(',').map(Number))]
    .filter((step) => ALL_STEPS.includes(step))
    .sort((a, b) => a - b)

const formatSteps = (steps) => parseSteps(steps.join(',')).join(',')

const filled = (value) => typeof value === 'string' ? value.trim() !== '' : Boolean(value)

// Steps 1-3 that the saved profile (registerModel.findProfile) satisfies
const profileStepsDone = (profile) => {
    const done = []
    const address = profile.address || {}
    if (filled(profile.dateOfBirth) && filled(address.city) && filled(address.state) && filled(address.country)) done.push(1)
    if (profile.talentCategories?.length) done.push(2)
    if (profile.talentSkills?.length && profile.experienceLevel && profile.languages?.length) done.push(3)
    return done
}

// Steps not completed yet, e.g. [2, 3]
const pendingSteps = (completedSteps) => {
    const completed = parseSteps(completedSteps)
    return ALL_STEPS.filter((step) => !completed.includes(step))
}

// Response keys. current_step = first step not completed yet (where to resume);
// next_step = the screen to open next: the first pending step after the furthest completed one,
// otherwise the first pending step (a skipped earlier step); 6 (ALL_STEPS_DONE) when all four steps are done.
const progressData = ({ completedSteps }) => {
    const completed = parseSteps(completedSteps)
    const pending = pendingSteps(completedSteps)
    const furthest = completed.length ? completed[completed.length - 1] : 0

    return {
        // current_step: pending[0] ?? null,
        next_step: pending.find((step) => step > furthest) ?? pending[0] ?? ALL_STEPS_DONE,
    }
}

module.exports = { PROFILE_STEPS, parseSteps, formatSteps, profileStepsDone, pendingSteps, progressData }
