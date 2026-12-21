
const fs = require("fs")
const path = require("path")
const env = require("../config/env")
const { remoteFileExists } = require("./remoteFileExists")

async function resolveMediaUrl(req, dir, filename, noImagePath, externalBaseUrl) {
  if (!filename) return noImagePath

  if (/^https?:\/\//i.test(filename)) {
    return (await remoteFileExists(filename))
      ? filename
      : noImagePath
  }

  const cleanFilename = String(filename).replace(/^\/+/, "")
  const baseUrl = externalBaseUrl.replace(/\/+$/, "")

  const remoteUrl = `${baseUrl}/${dir}/${cleanFilename}`

  const localPath = path.join(
    env.uploadDir,
    dir,
    cleanFilename
  )

  if (fs.existsSync(localPath)) {
    return remoteUrl
  }

  const exists = await remoteFileExists(remoteUrl)

  return exists ? remoteUrl : noImagePath
}

// "No image" picture (uploads/no_image.png on the file server)
const NO_IMAGE_FILE = "no_image.png"

const noImageUrl = () => (env.staticFileBaseUrl
  ? `${env.staticFileBaseUrl.replace(/\/+$/, "")}/${NO_IMAGE_FILE}`
  : null)

// For image fields: the image URL, or the "no image" picture when there is no file or it does not exist
const resolveImageUrl = (req, dir, filename) =>
  resolveMediaUrl(req, dir, filename, noImageUrl(), env.staticFileBaseUrl)

module.exports = { resolveMediaUrl, resolveImageUrl, noImageUrl }