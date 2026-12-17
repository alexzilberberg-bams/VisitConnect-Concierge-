// Minimum necessary: staff without the view-clinical permission see who a request is from and what it
// is for, but not the patient's health history, requested medication or message to the clinician.
type ClinicalFields = { action?: string; questionnaire?: string; medication?: string; details?: string };
export const CLINICAL_PERMISSION = 'view-clinical';
export const canViewClinical = (permissions: readonly string[] | undefined) => !!permissions?.includes(CLINICAL_PERMISSION);

export function redactClinical<T extends ClinicalFields>(record: T, allowed: boolean): T & { clinicalRestricted?: true } {
  if (allowed) return record;
  const hideDetails = record.action === 'doctorQuestion' && !!record.details;
  const hidden = !!record.questionnaire || !!record.medication || hideDetails;
  if (!hidden) return record;
  return { ...record, questionnaire: '', medication: '', ...(hideDetails ? { details: '' } : {}), clinicalRestricted: true };
}
