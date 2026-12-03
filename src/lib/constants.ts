// Single source of truth for toolkit categories, shared by the contributor
// form and the public directory filter so they can never drift apart.
export const CATEGORIES = [
  'Crop Production',
  'Livestock Production',
  'Fisheries and Aquaculture',
  'Remote Sensing and GIS',
  'Agricultural Extension and Advisory Services',
  'Agricultural Economics, Farm Management and Agribusiness',
  'Soil Science and Land Resources Management',
  'Water Resources Management and Irrigation',
  'Food Processing and Analysis Technologies',
  'Food Safety and Traceability',
  'Food and Nutrition',
  'Supply Chain and Logistics',
  'Agricultural Data and Analytics',
  'Agricultural and Food Research',
  'Other / Emerging Technologies',
] as const

// Official websites opened when a logo is clicked
export const RAISSAT_URL = 'https://raissat.org'
export const TECHBASE_URL = 'https://techbasengr.com.ng'

// Certificate wording (editable in Admin -> Settings; these are the defaults)
export const CERT_PROGRAMME_TITLE = 'Preparing the Next Generation for Digital Agriculture and Digital Food Systems'
export const CERT_SECONDARY_TITLE = 'Director for Research Implementation, RAISSAT'
