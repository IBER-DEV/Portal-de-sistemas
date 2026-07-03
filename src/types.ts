/**
 * Types and Interfaces for the Simplified Tecnoglass Requirements Gathering Platform
 */

export type PriorityType = "Baja" | "Media" | "Alta" | "Crítica";

export type ProjectStatus = "Borrador" | "Completado";

export interface Attachment {
  id: string;
  name: string;
  size: string;
  type: string;
  uploadedAt: string;
  file?: string;
}

export interface Solicitud {
  id: string;
  code: string;
  name: string;
  area: string;
  businessOwnerId: string | null;
  businessOwnerName: string | null;
  requestLeaderId: string | null;
  requestLeaderName: string | null;
  dateRequested: string;
  priority: PriorityType;
  objective: string;
  problemDescription: string;
  benefitExpected: string;
  requiredDate: string;
  attachments: Attachment[];
  status: "Pendiente" | "Convertido" | "Rechazado";
  convertedProjectId?: string;
}

export interface ProcessNode {
  id: string;
  type: "start" | "activity" | "decision" | "end";
  label: string;
  x: number;
  y: number;
  description?: string;
}

export interface ProcessEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
}

export interface ProcessDiagram {
  nodes: ProcessNode[];
  edges: ProcessEdge[];
}

export interface StepsData {
  // 1. Información General
  requirementName: string;
  requestingArea: string;
  responsiblePersonId: string | null;
  responsiblePersonName: string | null;
  priority: PriorityType;
  objective: string;

  // 2. Problema
  currentSituation: string; // ¿Qué sucede actualmente?
  existingProblem: string; // ¿Qué problema existe?
  expectedOutcome: string; // ¿Qué espera obtener el usuario?

  // 3. Flujo del Negocio
  businessFlow: ProcessDiagram;

  // 4. Referencias
  attachments: Attachment[];

  // 5. Reglas del Negocio
  businessRules: string[]; // Simple list of important rules

  // 6. Criterios de Éxito, en lenguaje de negocio verificable
  // (ej. "el reporte sale en menos de 5 minutos"). Los llena el mismo
  // usuario funcional que pide el requerimiento, no requiere saber de software.
  successCriteria: string[];

  // 7. Fuera de Alcance, también en lenguaje de negocio
  outOfScope: string[];

  // 8. Contexto técnico opcional para el equipo de desarrollo (stack,
  // sistema destino, integraciones). Lo diligencia el analista/líder
  // técnico durante la reunión, no el usuario de negocio.
  technicalContext: string;

  // Convención de nomenclatura de permisos (ej. "[modulo].[accion]"), opcional.
  // Se propaga a AGENTS.md, permissions.md y los prompts de IA del Context Pack.
  permissionConvention: string;

  // 9. Observaciones
  observations: string; // Free text for additional help
}

export interface ProyectoSimilar {
  id: string;
  code: string;
  name: string;
  requestingArea: string;
  objective: string;
  score: number;
}

export interface Proyecto {
  id: string;
  code: string;
  name: string;
  status: ProjectStatus;
  requesterId: string | null;
  requesterName: string | null;
  area: string;
  dateCreated: string;
  dateModified: string;
  priority: PriorityType;
  stepsData: StepsData;
}

// Master Catalogs
export interface CatalogUser {
  id: string;
  name: string;
  email: string;
  role: string;
  area: string;
  active: boolean;
}

export interface CatalogArea {
  id: string;
  name: string;
  code: string;
}

export interface Catalogs {
  users: CatalogUser[];
  areas: CatalogArea[];
}

// Autenticación (login con Google)
export interface MeResponse {
  email: string;
  name: string;
  colaborador: {
    id: string;
    name: string;
    role: string;
    area: string | null;
  } | null;
  hasCalendarAccess: boolean;
}

export interface CalendarEvento {
  id: string;
  title: string;
  start: string;
  end: string;
  location: string;
  hangoutLink: string;
  attendees: string[];
}

// Payload para crear/editar un evento. start/end van en formato de
// datetime-local ("YYYY-MM-DDTHH:mm"); el backend los interpreta en la zona
// horaria de Tecnoglass (America/Bogota).
export interface EventoPayload {
  title: string;
  start: string;
  end: string;
  description?: string;
  location?: string;
  attendees?: string[];
}
