/** File organization only: no consent validity, eligibility or clinical completion inference. */
export const FOLDER_CATEGORIES = Object.freeze([
  Object.freeze({ id: 'referral', label: 'Referral', plural: 'Referrals', singular: 'referral', optional: false }),
  Object.freeze({ id: 'consent', label: 'Consent form', plural: 'Consent forms', singular: 'consent form', optional: false }),
  Object.freeze({ id: 'other', label: 'Supporting HMR documents', plural: 'HMR documents', singular: 'HMR document', optional: true }),
  Object.freeze({ id: 'report', label: 'Report', plural: 'Reports', singular: 'report', optional: false }),
])
const KIND_IDS = new Set(FOLDER_CATEGORIES.map(category => category.id))
const timestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? Date.parse(value) : 0
const stableNewest = (a, b) => timestamp(b.finalizedAt || b.createdAt) - timestamp(a.finalizedAt || a.createdAt) || String(a.id).localeCompare(String(b.id))

export function isDocumentReviewed(document) {
  return document?.status === 'ready' && typeof document.reviewedAt === 'string' && document.reviewedAt.length > 0 && Number.isFinite(Date.parse(document.reviewedAt))
}
export function documentReviewVersion(document) {
  return Number.isSafeInteger(document?.reviewVersion) && document.reviewVersion >= 0 ? document.reviewVersion : 0
}
export function canPreviewDocument(document) {
  return document?.status === 'ready' && ['application/pdf', 'image/jpeg', 'image/png'].includes(document.mimeType)
}

/** Filters by folder before deriving any counts or suggested action; never mutates inputs. */
export function folderWorkflow(documents = [], hmrId) {
  const readyDocuments = hmrId ? documents.filter(document => document.hmrId === hmrId && document.status === 'ready' && KIND_IDS.has(document.kind)).sort(stableNewest) : []
  const categories = FOLDER_CATEGORIES.map(category => {
    const files = readyDocuments.filter(document => document.kind === category.id)
    const reviewedCount = files.filter(isDocumentReviewed).length
    const status = !files.length ? 'missing' : reviewedCount === files.length ? 'reviewed' : 'uploaded'
    return { ...category, documents: files, count: files.length, reviewedCount, status, statusLabel: { missing: 'Missing', uploaded: 'Uploaded', reviewed: 'Reviewed' }[status], primaryDocument: files.find(document => !isDocumentReviewed(document)) || files[0] || null }
  })
  const byKind = Object.fromEntries(categories.map(category => [category.id, category]))
  const add = kind => ({ type: 'add', kind, optional: byKind[kind].optional, title: kind === 'other' ? 'Add supporting documents, if needed' : `Add a ${byKind[kind].singular}`, description: kind === 'other' ? 'Supporting HMR files are optional. Add them now, or continue to your report.' : `Upload or scan the ${byKind[kind].singular} file for this folder.` })
  let nextAction
  if (!byKind.referral.count) nextAction = add('referral')
  else if (!byKind.consent.count) nextAction = add('consent')
  else if (!byKind.report.count) nextAction = add('report')
  else {
    const nextCategory = categories.find(category => category.documents.some(document => !isDocumentReviewed(document)))
    nextAction = nextCategory ? {
      type: 'review', kind: nextCategory.id, document: nextCategory.primaryDocument,
      title: `Review your ${nextCategory.singular}`,
      description: 'Open the file, check it, then explicitly mark it as reviewed.',
    } : {
      type: 'reviewed', title: 'All current files reviewed',
      description: 'Every currently saved file has your manual review mark. You can add more files whenever needed.',
    }
  }
  const reviewedCount = readyDocuments.filter(isDocumentReviewed).length
  return { categories, readyDocuments, reviewedCount, unreviewedCount: readyDocuments.length - reviewedCount, nextAction, optionalAction: byKind.other.count ? null : add('other') }
}
