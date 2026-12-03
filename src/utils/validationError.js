const fieldLabel = (path = []) => {
    const key = [...path].reverse().find((part) => typeof part ==='string')
    if(!key) return 'Request'

    const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .map((word) => ({id: 'ID', ids: 'IDs', pin: 'PIN', otp: 'OTP'}[word] || word))

    words[0] = words[0].charAt(0).toUpperCase() + words[0].slice(1)
    return words.join(' ')
}

const withFieldName = (lable, message) => {
    if(/^Must /.test(message)) return `${lable} ${message.charAt(0).toLowerCase()}${message.slice(1)}`
    if(/^Invalid characters/.test(message)) return `${lable} contains invalid characters`
    if(/^Required/.test(message)) return `${lable} is r${message.slice(1)}`

    const minimum = message.match(/^(?:Minimum|Must be at least) (\d+) characters?$/)
    if(minimum) return `${lable} must be at least ${minimum[1]} characters`

    return message
}

const sendValidationError = (res, error) => {
    const issue = error.issues[0]
    const field = issue.path.length ? issue.path.join('.') : null

    return res.status(200).json({
        success: false,
        message: field ? withFieldName(fieldLabel(issue.path), issue.message) : issue.message,
        field
    })
}

module.exports = {
    fieldLabel,
    withFieldName,
    sendValidationError,
}
