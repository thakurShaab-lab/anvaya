const express = require('express')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { requireLogin } = require('../../middleware/auth')
const searchController = require('../../controllers/talent/search.controller')

const router = express.Router()

const auth = [parseFormData, requireValidDevice, requireLogin]

// Talent (customer type 1) after login (Authorization: Bearer <token>). Every request: app_id, device_id, customer_id.

// Before typing: recent searches and trending categories
router.post('/search/recent', ...auth, searchController.getSearchHome)
// Results: keyword, tab (opportunities | artists | organizations | projects), page, limit
router.post('/search', ...auth, searchController.search)
// Recent searches: remove one (search_id), clear all
router.post('/search/recent/delete', ...auth, searchController.deleteRecentSearch)
router.post('/search/recent/clear', ...auth, searchController.clearRecentSearches)

// Add location screen (talent and organization): search (organization name, city or state) and / or the device's
// current location city, state, country (from the phone's geocoder); page, limit
router.post('/organization/location-search', ...auth, searchController.searchOrganizationsByLocation)

module.exports = router
