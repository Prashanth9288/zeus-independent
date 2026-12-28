// B-5.6 (PRD ADM-2, AP-35): the import preview, approval and apply gate. Routes in src/app/api/imports/, the screen in
// src/components/admin/ImportPreview.tsx (contract C8), the difference format in team/contracts/importers.md (C10).
export { type ApplyPlan, applyPlan, countDiff, type DiffCounts, diffFingerprint, type ImportDiff, readDiff } from './diff'
export {
  type ApplyWriter,
  handleImportApply,
  handleImportApprove,
  handleImportPreview,
  type ImportCaller,
  type ImportRouteDeps,
  type ImportStore,
  isImportPerson,
} from './handle-imports'
export { buildPreview, type ImportPreviewData, type ImportRunRow } from './preview'
export { payloadImportStore } from './store'
