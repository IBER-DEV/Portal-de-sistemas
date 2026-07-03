import { useMemo, useState, useEffect } from "react";
import { api } from "../api";
import { Proyecto, CalendarEvento, EventoPayload } from "../types";
import { calculateProgress } from "../utils";
import {
  FileText, Clock, ArrowRight, PlusCircle, CheckCircle, Loader2, AlertTriangle, MapPin, Video, RefreshCw,
  Plus, Pencil, Trash2, X
} from "lucide-react";

const EVENTO_VACIO: EventoPayload = { title: "", start: "", end: "", description: "", location: "" };

interface DashboardProps {
  onSelectProject: (projectId: string) => void;
  onNavigateToTab: (tab: string) => void;
  onNewRequest: () => void;
}

export default function Dashboard({
  onSelectProject,
  onNavigateToTab,
  onNewRequest
}: DashboardProps) {

  // Métricas y "último proyecto trabajado": antes se calculaban recorriendo
  // los arreglos completos de Solicitud/Proyecto ya cargados en memoria; ahora
  // vienen de dos endpoints de resumen que cuentan del lado del servidor, sin
  // traer toda la tabla al navegador.
  const [metrics, setMetrics] = useState({ total: 0, solicitudesPendientes: 0, totalDespachado: 0 });
  const [lastWorkedProject, setLastWorkedProject] = useState<Proyecto | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const [proyectosResumen, solicitudesResumen] = await Promise.all([
          api.proyectos.dashboard(),
          api.solicitudes.dashboard(),
        ]);
        setMetrics({
          total: proyectosResumen.totalProyectos,
          solicitudesPendientes: solicitudesResumen.pendientes,
          totalDespachado: proyectosResumen.totalDespachado,
        });
        setLastWorkedProject(proyectosResumen.lastWorkedProject);
      } catch {
        // Deja las métricas en 0 / sin último proyecto; el resto del Dashboard sigue funcionando.
      }
    })();
  }, []);

  // Dynamic progress calculator based on the 6 simplified sections
  const projectProgress = useMemo(() => {
    if (!lastWorkedProject) return { percentage: 0 };
    return { percentage: calculateProgress(lastWorkedProject) };
  }, [lastWorkedProject]);

  // Próximas Reuniones: se leen del Google Calendar del usuario autenticado
  // (ver accounts/views.py::calendar_eventos). "reauth_required" cubre tanto
  // no haber conectado el calendario nunca como que Google haya revocado el
  // acceso.
  const [eventos, setEventos] = useState<CalendarEvento[]>([]);
  const [eventosLoading, setEventosLoading] = useState(true);
  const [calendarStatus, setCalendarStatus] = useState<"ok" | "reauth_required" | "error">("ok");

  const cargarEventos = async () => {
    try {
      const data = await api.auth.calendarEventos();
      setEventos(data);
      setCalendarStatus("ok");
    } catch (err) {
      const esReauth = err instanceof Error && /409|calendar_reauth_required/.test(err.message);
      setCalendarStatus(esReauth ? "reauth_required" : "error");
    }
  };

  useEffect(() => {
    (async () => {
      await cargarEventos();
      setEventosLoading(false);
    })();
  }, []);

  const formatEventoFecha = (start: string) => {
    const fecha = new Date(start);
    if (Number.isNaN(fecha.getTime())) return start;
    return fecha.toLocaleString("es-CO", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  };

  // Modal de crear/editar reunión
  const [showEventoModal, setShowEventoModal] = useState(false);
  const [editingEventoId, setEditingEventoId] = useState<string | null>(null);
  const [eventoForm, setEventoForm] = useState<EventoPayload>(EVENTO_VACIO);
  const [attendeesText, setAttendeesText] = useState("");
  const [savingEvento, setSavingEvento] = useState(false);
  const [eventoError, setEventoError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // "2026-07-05T16:52:58-05:00" -> "2026-07-05T16:52" (lo que acepta datetime-local)
  const aDatetimeLocal = (iso: string) => (iso ? iso.slice(0, 16) : "");

  const abrirNuevaReunion = () => {
    setEditingEventoId(null);
    setEventoForm(EVENTO_VACIO);
    setAttendeesText("");
    setEventoError(null);
    setShowEventoModal(true);
  };

  const abrirEditarReunion = (evento: CalendarEvento) => {
    setEditingEventoId(evento.id);
    setEventoForm({
      title: evento.title,
      start: aDatetimeLocal(evento.start),
      end: aDatetimeLocal(evento.end),
      location: evento.location,
    });
    setAttendeesText(evento.attendees.join(", "));
    setEventoError(null);
    setShowEventoModal(true);
  };

  const handleGuardarEvento = async () => {
    if (!eventoForm.title || !eventoForm.start || !eventoForm.end) {
      setEventoError("Título, inicio y fin son obligatorios.");
      return;
    }
    setSavingEvento(true);
    setEventoError(null);
    const attendees = attendeesText.split(",").map((a) => a.trim()).filter(Boolean);
    try {
      if (editingEventoId) {
        await api.auth.editarEvento(editingEventoId, { ...eventoForm, attendees });
      } else {
        await api.auth.crearEvento({ ...eventoForm, attendees });
      }
      setShowEventoModal(false);
      await cargarEventos();
    } catch (err) {
      setEventoError(err instanceof Error ? err.message : "No se pudo guardar la reunión.");
    } finally {
      setSavingEvento(false);
    }
  };

  const handleEliminarEvento = async (id: string) => {
    if (!window.confirm("¿Eliminar esta reunión del calendario?")) return;
    setDeletingId(id);
    try {
      await api.auth.eliminarEvento(id);
      setEventos((prev) => prev.filter((e) => e.id !== id));
    } catch (err) {
      alert(err instanceof Error ? err.message : "No se pudo eliminar la reunión.");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-6" id="dashboard-module">
      
      {/* Welcome Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-6 rounded-2xl shadow-xs border border-slate-200">
        <div>
          <h1 className="text-xl font-bold font-sans text-slate-900 tracking-tight">Captura Rápida de Requisitos</h1>
          <p className="text-slate-500 mt-1 text-xs max-w-xl">
            Estandariza y optimiza la captura de contexto mínimo para el equipo de desarrollo de Tecnoglass en reuniones de 30 minutos.
          </p>
        </div>
        <div className="flex gap-2 shrink-0">
          <button 
            id="btn-new-request"
            onClick={onNewRequest}
            className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 transition text-white px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer shadow-xs"
          >
            <PlusCircle className="w-3.5 h-3.5" />
            Nueva Solicitud
          </button>
          <button 
            id="btn-go-projects"
            onClick={() => onNavigateToTab("proyectos")}
            className="flex items-center gap-2 bg-slate-100 hover:bg-slate-200 text-slate-700 transition px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer"
          >
            Ver Requerimientos Activos
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Bento Grid KPI Stats Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4" id="dashboard-metrics">
        
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between shadow-xs h-28">
          <p className="text-xs font-bold text-slate-500 uppercase tracking-tight">Requerimientos Activos</p>
          <div className="flex items-end justify-between">
            <span className="text-3xl font-black text-slate-900">{metrics.total}</span>
            <span className="text-[10px] font-bold text-green-600 bg-green-50 px-2 py-0.5 rounded">En progreso</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between shadow-xs h-28">
          <p className="text-xs font-bold text-slate-500 uppercase tracking-tight">Solicitudes Pendientes</p>
          <div className="flex items-end justify-between">
            <span className="text-3xl font-black text-slate-900">{metrics.solicitudesPendientes}</span>
            <span className="text-[10px] font-bold text-amber-600 bg-amber-50 px-2 py-0.5 rounded">Por procesar</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between shadow-xs h-28">
          <p className="text-xs font-bold text-slate-500 uppercase tracking-tight">Documentados</p>
          <div className="flex items-end justify-between">
            <span className="text-3xl font-black text-slate-900">{metrics.totalDespachado}</span>
            <span className="text-[10px] font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded">Con flujo</span>
          </div>
        </div>

      </div>

      {/* Main Bento Area: Last worked requirement progress vs meetings */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6" id="dashboard-bento-area">
        
        {/* Left Card: Last Worked Project Checklist (8 Columns) */}
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-2xl p-6 shadow-xs flex flex-col justify-between" id="bento-last-project">
          {lastWorkedProject ? (
            <>
              <div>
                <div className="flex justify-between items-start gap-4">
                  <div>
                    <span className="text-[10px] font-black text-blue-600 bg-blue-50 px-2.5 py-0.5 rounded-md font-mono uppercase tracking-wider">
                      ÚLTIMO LEVANTAMIENTO ACTIVO
                    </span>
                    <h2 className="text-lg font-black text-slate-900 mt-2">{lastWorkedProject.name}</h2>
                    <p className="text-slate-500 text-xs mt-0.5 font-medium">
                      Iniciado por: <span className="font-bold text-slate-700">{lastWorkedProject.requesterName || "No asignado"}</span> • Área: {lastWorkedProject.area}
                    </p>
                  </div>
                  
                  <div className="relative w-16 h-16 shrink-0">
                    <svg className="w-full h-full transform -rotate-90" viewBox="0 0 36 36">
                      <path
                        className="text-slate-100"
                        strokeWidth="3"
                        stroke="currentColor"
                        fill="none"
                        d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                      />
                      <path
                        className="text-blue-600 transition-all duration-500"
                        strokeDasharray={`${projectProgress.percentage}, 100`}
                        strokeWidth="3"
                        strokeLinecap="round"
                        stroke="currentColor"
                        fill="none"
                        d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                      />
                    </svg>
                    <div className="absolute inset-0 flex items-center justify-center">
                      <span className="text-xs font-black text-slate-900">{projectProgress.percentage}%</span>
                    </div>
                  </div>
                </div>

                <div className="mt-6 border-t border-slate-100 pt-4 space-y-3">
                  <span className="text-xs font-bold text-slate-400 uppercase tracking-widest block">
                    Secciones de Contexto Completas
                  </span>
                  
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="flex items-center gap-2 text-slate-600">
                      {lastWorkedProject.stepsData.requirementName ? <CheckCircle className="w-4 h-4 text-emerald-500 shrink-0" /> : <Clock className="w-4 h-4 text-slate-300 shrink-0" />}
                      <span>1. Información General</span>
                    </div>
                    <div className="flex items-center gap-2 text-slate-600">
                      {(lastWorkedProject.stepsData.currentSituation || lastWorkedProject.stepsData.existingProblem) ? <CheckCircle className="w-4 h-4 text-emerald-500 shrink-0" /> : <Clock className="w-4 h-4 text-slate-300 shrink-0" />}
                      <span>2. Problema</span>
                    </div>
                    <div className="flex items-center gap-2 text-slate-600">
                      {(lastWorkedProject.stepsData.businessFlow?.nodes?.length > 0) ? <CheckCircle className="w-4 h-4 text-emerald-500 shrink-0" /> : <Clock className="w-4 h-4 text-slate-300 shrink-0" />}
                      <span>3. Flujo del Negocio</span>
                    </div>
                    <div className="flex items-center gap-2 text-slate-600">
                      {(lastWorkedProject.stepsData.attachments?.length > 0) ? <CheckCircle className="w-4 h-4 text-emerald-500 shrink-0" /> : <Clock className="w-4 h-4 text-slate-300 shrink-0" />}
                      <span>4. Referencias</span>
                    </div>
                    <div className="flex items-center gap-2 text-slate-600">
                      {(lastWorkedProject.stepsData.businessRules?.length > 0) ? <CheckCircle className="w-4 h-4 text-emerald-500 shrink-0" /> : <Clock className="w-4 h-4 text-slate-300 shrink-0" />}
                      <span>5. Reglas del Negocio</span>
                    </div>
                    <div className="flex items-center gap-2 text-slate-600">
                      {(lastWorkedProject.stepsData.observations?.trim().length > 0) ? <CheckCircle className="w-4 h-4 text-emerald-500 shrink-0" /> : <Clock className="w-4 h-4 text-slate-300 shrink-0" />}
                      <span>6. Observaciones</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-6 pt-4 border-t border-slate-100 flex justify-between items-center">
                <span className="text-[11px] font-bold text-slate-400">
                  Modificación: {lastWorkedProject.dateModified}
                </span>
                <button 
                  onClick={() => onSelectProject(lastWorkedProject.id)}
                  className="bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs px-4 py-2 rounded-lg transition shadow-xs cursor-pointer flex items-center gap-1.5"
                >
                  Continuar Levantamiento
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </>
          ) : (
            <div className="text-center py-12 flex flex-col items-center justify-center h-full">
              <FileText className="w-12 h-12 text-slate-300 mb-2" />
              <p className="text-sm font-semibold text-slate-700">No hay levantamientos activos</p>
              <p className="text-xs text-slate-400 mt-1">Haga clic en 'Nueva Solicitud' para crear uno.</p>
            </div>
          )}
        </div>

        {/* Right Card: Upcoming Meetings (4 Columns) */}
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl p-6 shadow-xs flex flex-col justify-between" id="bento-meetings">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-black text-slate-400 uppercase tracking-widest block">
                Próximas Reuniones
              </span>
              {calendarStatus === "ok" && !eventosLoading && (
                <button
                  onClick={abrirNuevaReunion}
                  className="flex items-center gap-1 text-[10px] font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 px-2 py-1 rounded-lg cursor-pointer transition"
                >
                  <Plus className="w-3 h-3" />
                  Nueva
                </button>
              )}
            </div>

            {eventosLoading ? (
              <div className="flex items-center gap-2 text-slate-400 text-xs py-6 justify-center">
                <Loader2 className="w-4 h-4 animate-spin" />
                Cargando calendario...
              </div>
            ) : calendarStatus === "reauth_required" ? (
              <div className="text-center py-6 space-y-2">
                <AlertTriangle className="w-6 h-6 text-amber-500 mx-auto" />
                <p className="text-xs text-slate-500">Conecte su Google Calendar para ver sus próximas reuniones.</p>
                <a
                  href={api.auth.loginUrl}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 px-3 py-1.5 rounded-lg transition"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Reconectar Calendario
                </a>
              </div>
            ) : calendarStatus === "error" ? (
              <p className="text-xs text-slate-400 text-center py-6">No se pudo cargar el calendario. Intente más tarde.</p>
            ) : eventos.length === 0 ? (
              <p className="text-xs text-slate-400 text-center py-6">No hay reuniones próximas.</p>
            ) : (
              <div className="space-y-3">
                {eventos.map((e) => (
                  <div key={e.id} className="group p-3 border border-slate-200 rounded-xl bg-slate-50 hover:bg-slate-100/50 transition">
                    <div className="flex items-start gap-2">
                      <div className="w-1.5 h-1.5 rounded-full bg-blue-600 mt-1.5 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <h4 className="text-xs font-bold text-slate-800 line-clamp-1">{e.title}</h4>
                        <div className="flex flex-wrap gap-2 text-[9px] text-slate-400 mt-2 font-semibold">
                          <span>{formatEventoFecha(e.start)}</span>
                          {e.location && (
                            <span className="flex items-center gap-0.5"><MapPin className="w-2.5 h-2.5" />{e.location}</span>
                          )}
                          {e.hangoutLink && (
                            <a href={e.hangoutLink} target="_blank" rel="noreferrer" className="flex items-center gap-0.5 text-blue-600 hover:underline">
                              <Video className="w-2.5 h-2.5" />Meet
                            </a>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition shrink-0">
                        <button
                          onClick={() => abrirEditarReunion(e)}
                          title="Editar reunión"
                          className="p-1 text-slate-400 hover:text-blue-600 hover:bg-white rounded cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          onClick={() => handleEliminarEvento(e.id)}
                          disabled={deletingId === e.id}
                          title="Eliminar reunión"
                          className="p-1 text-slate-400 hover:text-red-600 hover:bg-white rounded cursor-pointer disabled:opacity-50"
                        >
                          {deletingId === e.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="mt-6 pt-4 border-t border-slate-100">
            <p className="text-[10px] text-slate-400 font-medium text-center">
              * El levantamiento rápido asegura agilidad técnica.
            </p>
          </div>
        </div>

      </div>

      {showEventoModal && (
        <div className="fixed inset-0 bg-slate-900/60 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-md w-full p-6 space-y-4">
            <div className="flex justify-between items-start">
              <h3 className="text-base font-bold text-slate-900">
                {editingEventoId ? "Editar Reunión" : "Nueva Reunión"}
              </h3>
              <button onClick={() => setShowEventoModal(false)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">Título *</label>
                <input
                  type="text"
                  value={eventoForm.title}
                  onChange={(ev) => setEventoForm((prev) => ({ ...prev, title: ev.target.value }))}
                  placeholder="Ej. Levantamiento de requerimientos"
                  className="w-full bg-slate-50 border border-slate-200 text-sm p-2.5 rounded-lg focus:ring-1 focus:ring-blue-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">Inicio *</label>
                  <input
                    type="datetime-local"
                    value={eventoForm.start}
                    onChange={(ev) => setEventoForm((prev) => ({ ...prev, start: ev.target.value }))}
                    className="w-full bg-slate-50 border border-slate-200 text-sm p-2.5 rounded-lg focus:ring-1 focus:ring-blue-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">Fin *</label>
                  <input
                    type="datetime-local"
                    value={eventoForm.end}
                    onChange={(ev) => setEventoForm((prev) => ({ ...prev, end: ev.target.value }))}
                    className="w-full bg-slate-50 border border-slate-200 text-sm p-2.5 rounded-lg focus:ring-1 focus:ring-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">Ubicación / Enlace</label>
                <input
                  type="text"
                  value={eventoForm.location}
                  onChange={(ev) => setEventoForm((prev) => ({ ...prev, location: ev.target.value }))}
                  placeholder="Sala de juntas, o se genera Meet automáticamente"
                  className="w-full bg-slate-50 border border-slate-200 text-sm p-2.5 rounded-lg focus:ring-1 focus:ring-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">Invitados</label>
                <input
                  type="text"
                  value={attendeesText}
                  onChange={(ev) => setAttendeesText(ev.target.value)}
                  placeholder="correo1@tecnoglass.com, correo2@tecnoglass.com"
                  className="w-full bg-slate-50 border border-slate-200 text-sm p-2.5 rounded-lg focus:ring-1 focus:ring-blue-500 focus:outline-none"
                />
                <p className="text-[10px] text-slate-400 mt-1">Separados por coma.</p>
              </div>

              {eventoError && (
                <p className="text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                  {eventoError}
                </p>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                onClick={() => setShowEventoModal(false)}
                className="px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-semibold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                onClick={handleGuardarEvento}
                disabled={savingEvento}
                className="flex items-center gap-1.5 px-3.5 py-1.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white rounded-lg text-xs font-semibold cursor-pointer"
              >
                {savingEvento && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {editingEventoId ? "Guardar Cambios" : "Crear Reunión"}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
