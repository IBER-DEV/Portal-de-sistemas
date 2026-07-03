/**
 * Cliente HTTP hacia el backend Django (DRF).
 * En desarrollo, Vite hace proxy de /api y /media hacia http://localhost:8000.
 */
import {
  Attachment, CalendarEvento, CatalogArea, CatalogUser, EventoPayload, MeResponse, ProcessEdge, ProcessNode,
  Proyecto, ProyectoSimilar, Solicitud, StepsData
} from "./types";

const API_BASE = "/api";

export interface Paginated<T> {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
}

export interface ListParams {
  search?: string;
  area?: string;
  priority?: string;
  status?: string;
  mine?: boolean;
  limit?: number;
  offset?: number;
}

function buildQuery(params: ListParams = {}): string {
  const usp = new URLSearchParams();
  if (params.search) usp.set("search", params.search);
  if (params.area) usp.set("area", params.area);
  if (params.priority) usp.set("priority", params.priority);
  if (params.status) usp.set("status", params.status);
  if (params.mine) usp.set("mine", "true");
  if (params.limit != null) usp.set("limit", String(params.limit));
  if (params.offset != null) usp.set("offset", String(params.offset));
  const qs = usp.toString();
  return qs ? `?${qs}` : "";
}

function getCookie(name: string): string | null {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

const METODOS_SEGUROS = new Set(["GET", "HEAD", "OPTIONS", "TRACE"]);

async function request<T>(pathOrUrl: string, options: RequestInit = {}): Promise<T> {
  const isFormData = options.body instanceof FormData;
  const url = /^https?:\/\//.test(pathOrUrl) ? pathOrUrl : `${API_BASE}${pathOrUrl}`;
  const method = (options.method || "GET").toUpperCase();
  const res = await fetch(url, {
    ...options,
    credentials: "include",
    headers: {
      ...(isFormData ? {} : { "Content-Type": "application/json" }),
      ...(METODOS_SEGUROS.has(method) ? {} : { "X-CSRFToken": getCookie("csrftoken") ?? "" }),
      ...(options.headers || {}),
    },
  });

  if (!res.ok) {
    let detail = res.statusText;
    try {
      const data = await res.json();
      detail = typeof data === "string" ? data : JSON.stringify(data);
    } catch {
      // response had no JSON body
    }
    throw new Error(`Error ${res.status}: ${detail}`);
  }

  if (res.status === 204) return undefined as T;
  return res.json();
}

async function listAll<T>(path: string): Promise<T[]> {
  const all: T[] = [];
  let next: string | null = path;
  while (next) {
    const data: Paginated<T> = await request<Paginated<T>>(next);
    all.push(...data.results);
    next = data.next;
  }
  return all;
}

function uploadFile<T>(path: string, file: File): Promise<T> {
  const form = new FormData();
  form.append("file", file);
  return request<T>(path, { method: "POST", body: form });
}

export interface NuevaSolicitudPayload {
  name: string;
  area: string;
  businessOwnerId: string | null;
  requestLeaderId: string | null;
  priority: Solicitud["priority"];
  objective: string;
  problemDescription: string;
  benefitExpected: string;
  requiredDate: string;
}

export const api = {
  catalogs: {
    areas: () => listAll<CatalogArea>("/areas/"),
    colaboradores: () => listAll<CatalogUser>("/colaboradores/"),
  },
  solicitudes: {
    list: (params: ListParams = {}) => request<Paginated<Solicitud>>(`/solicitudes/${buildQuery(params)}`),
    dashboard: () => request<{ pendientes: number }>("/solicitudes/dashboard/"),
    create: (payload: NuevaSolicitudPayload) =>
      request<Solicitud>("/solicitudes/", { method: "POST", body: JSON.stringify(payload) }),
    convertir: (id: string) => request<Proyecto>(`/solicitudes/${id}/convertir/`, { method: "POST" }),
    uploadAdjunto: (id: string, file: File) => uploadFile<Attachment>(`/solicitudes/${id}/adjuntos/`, file),
    similares: (borrador: { name: string; objective: string; problemDescription: string }) =>
      request<ProyectoSimilar[]>("/solicitudes/similares/", { method: "POST", body: JSON.stringify(borrador) }),
  },
  proyectos: {
    list: (params: ListParams = {}) => request<Paginated<Proyecto>>(`/proyectos/${buildQuery(params)}`),
    dashboard: () =>
      request<{ totalProyectos: number; totalDespachado: number; lastWorkedProject: Proyecto | null }>(
        "/proyectos/dashboard/"
      ),
    get: (id: string) => request<Proyecto>(`/proyectos/${id}/`),
    updateStepsData: (id: string, stepsData: StepsData) =>
      request<Proyecto>(`/proyectos/${id}/`, { method: "PATCH", body: JSON.stringify({ stepsData }) }),
    uploadAdjunto: (id: string, file: File) => uploadFile<Attachment>(`/proyectos/${id}/adjuntos/`, file),
    documento: (id: string) => request<{ markdown: string }>(`/proyectos/${id}/documento/`).then((r) => r.markdown),
    prompt: (id: string, perfil: string) =>
      request<{ prompt: string }>(`/proyectos/${id}/prompt/?perfil=${encodeURIComponent(perfil)}`).then((r) => r.prompt),
    exportarContextoUrl: (id: string) => `${API_BASE}/proyectos/${id}/exportar-contexto/`,
    contextPackUrl: (id: string) => `${API_BASE}/proyectos/${id}/context-pack/`,
    documentoPdfUrl: (id: string) => `${API_BASE}/proyectos/${id}/documento-pdf/`,
    generarIA: (id: string, tipo: string) =>
      request<{ markdown: string }>(`/proyectos/${id}/generar-ia/`, {
        method: "POST",
        body: JSON.stringify({ tipo }),
      }).then((r) => r.markdown),
    completarSecciones: (id: string) =>
      request<{ propuestas: Record<string, string | string[]> }>(`/proyectos/${id}/completar-secciones/`, {
        method: "POST",
      }).then((r) => r.propuestas),
    completarFlujo: (id: string) =>
      request<{ propuesta: { nodes: ProcessNode[]; edges: ProcessEdge[] } | Record<string, never> }>(
        `/proyectos/${id}/completar-flujo/`,
        { method: "POST" }
      ).then((r) => r.propuesta),
  },
  adjuntos: {
    remove: (id: string) => request<void>(`/adjuntos/${id}/`, { method: "DELETE" }),
  },
  auth: {
    me: () => request<MeResponse>("/auth/me/"),
    logout: () => request<void>("/auth/logout/", { method: "POST" }),
    calendarEventos: () => request<CalendarEvento[]>("/auth/calendar/eventos/"),
    crearEvento: (payload: EventoPayload) =>
      request<CalendarEvento>("/auth/calendar/eventos/", { method: "POST", body: JSON.stringify(payload) }),
    editarEvento: (id: string, payload: Partial<EventoPayload>) =>
      request<CalendarEvento>(`/auth/calendar/eventos/${id}/`, { method: "PATCH", body: JSON.stringify(payload) }),
    eliminarEvento: (id: string) => request<void>(`/auth/calendar/eventos/${id}/`, { method: "DELETE" }),
    loginUrl: `${API_BASE}/auth/google/login/`,
  },
};
