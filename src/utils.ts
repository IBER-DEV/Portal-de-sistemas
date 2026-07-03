import { Proyecto } from "./types";

/** Progreso de captura de contexto (0-100) sobre las 6 secciones del wizard. */
export function calculateProgress(project: Proyecto): number {
  const data = project.stepsData;
  let filled = 0;

  if (data.requirementName && data.requestingArea && data.responsiblePersonId && data.objective) filled++;
  if (data.currentSituation || data.existingProblem || data.expectedOutcome) filled++;
  if (data.businessFlow && data.businessFlow.nodes && data.businessFlow.nodes.length > 0) filled++;
  if (data.attachments && data.attachments.length > 0) filled++;
  if (data.businessRules && data.businessRules.length > 0) filled++;
  if (data.observations && data.observations.trim().length > 0) filled++;

  return Math.round((filled / 6) * 100);
}
