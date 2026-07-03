import { useState, useMemo, useEffect } from "react";
import { api, NuevaSolicitudPayload } from "./api";
import {
  Proyecto,
  Solicitud,
  Catalogs,
  StepsData,
  MeResponse
} from "./types";

// Import modules
import Dashboard from "./components/Dashboard";
import RequestManager from "./components/RequestManager";
import ProjectManager from "./components/ProjectManager";
import Wizard from "./components/Wizard";

// Lucide icons
import {
  LayoutDashboard,
  FileText,
  Layers,
  LogOut,
  LogIn,
  Building2,
  Loader2
} from "lucide-react";

export default function App() {
  // Autenticación: se resuelve antes que cualquier otro dato, para no
  // disparar llamadas que solo darían 401 mientras no haya sesión.
  const [authState, setAuthState] = useState<"loading" | "authenticated" | "anonymous">("loading");
  const [me, setMe] = useState<MeResponse | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  // Global state, hidratado desde el backend Django al montar
  const [catalogs, setCatalogs] = useState<Catalogs>({ areas: [], users: [] });
  const [solicitudes, setSolicitudes] = useState<Solicitud[]>([]);
  const [projects, setProjects] = useState<Proyecto[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // General navigation routing state
  const [activeMainTab, setActiveMainTab] = useState<"dashboard" | "solicitudes" | "proyectos">("dashboard");
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const errorCode = params.get("auth_error");
    if (errorCode) {
      setAuthError(
        errorCode === "not_authorized"
          ? "Su cuenta de Google no está registrada como colaborador activo. Contacte al administrador para que lo agregue al catálogo."
          : "No se pudo completar el inicio de sesión con Google. Intente nuevamente."
      );
      window.history.replaceState({}, "", window.location.pathname);
    }
    (async () => {
      try {
        const meData = await api.auth.me();
        setMe(meData);
        setAuthState("authenticated");
      } catch {
        setAuthState("anonymous");
      }
    })();
  }, []);

  const handleLogout = async () => {
    try {
      await api.auth.logout();
    } finally {
      window.location.reload();
    }
  };

  useEffect(() => {
    if (authState !== "authenticated") return;
    (async () => {
      try {
        const [areas, users, solicitudesData, projectsData] = await Promise.all([
          api.catalogs.areas(),
          api.catalogs.colaboradores(),
          api.solicitudes.list(),
          api.proyectos.list(),
        ]);
        setCatalogs({ areas, users });
        setSolicitudes(solicitudesData);
        setProjects(projectsData);
      } catch (err) {
        setLoadError("No se pudo conectar con el backend. Verifique que el servidor Django esté corriendo en el puerto 8000.");
      } finally {
        setLoading(false);
      }
    })();
  }, [authState]);

  // Find active project
  const activeProject = useMemo(() => {
    return projects.find(p => p.id === selectedProjectId) || null;
  }, [projects, selectedProjectId]);

  // Handle conversion of request to project
  const handleConvertToProject = async (solicitudId: string) => {
    const proyecto = await api.solicitudes.convertir(solicitudId);
    setSolicitudes(prev => prev.map(s => (
      s.id === solicitudId ? { ...s, status: "Convertido", convertedProjectId: proyecto.id } : s
    )));
    setProjects(prev => [proyecto, ...prev]);
    setSelectedProjectId(proyecto.id);
  };

  // Add new request callback
  const handleAddSolicitud = async (draft: NuevaSolicitudPayload & { files: File[] }) => {
    const { files, ...fields } = draft;
    const created = await api.solicitudes.create(fields);
    const attachments = [];
    for (const file of files) {
      attachments.push(await api.solicitudes.uploadAdjunto(created.id, file));
    }
    setSolicitudes(prev => [{ ...created, attachments }, ...prev]);
  };

  const handleSaveProjectStepsData = (projectId: string, stepsData: StepsData) => {
    setProjects(prev => prev.map(p => {
      if (p.id === projectId) {
        return {
          ...p,
          stepsData,
          dateModified: new Date().toISOString().split("T")[0]
        };
      }
      return p;
    }));
  };

  const handleCloseProjectContext = () => {
    setSelectedProjectId(null);
    setActiveMainTab("proyectos");
  };

  if (authState === "loading") {
    return (
      <div className="flex h-screen w-full items-center justify-center bg-slate-50 gap-2 text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin" />
        <span className="text-sm font-semibold">Verificando sesión...</span>
      </div>
    );
  }

  if (authState === "anonymous") {
    return (
      <div className="flex h-screen w-full items-center justify-center bg-slate-50">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 max-w-sm w-full text-center shadow-xs space-y-4">
          <div className="w-10 h-10 rounded-lg bg-blue-600 flex items-center justify-center font-bold text-white shadow-xs mx-auto">
            TG
          </div>
          <div>
            <h1 className="font-black text-slate-900 text-base">Tecnoglass — Portal de Sistemas</h1>
            <p className="text-slate-500 text-xs mt-1">Inicie sesión con su cuenta de Google para continuar.</p>
          </div>
          {authError && (
            <p className="text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
              {authError}
            </p>
          )}
          <button
            onClick={() => { window.location.href = api.auth.loginUrl; }}
            className="w-full flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 transition text-white px-4 py-2.5 rounded-lg text-sm font-semibold cursor-pointer shadow-xs"
          >
            <LogIn className="w-4 h-4" />
            Iniciar sesión con Google
          </button>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex h-screen w-full items-center justify-center bg-slate-50 gap-2 text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin" />
        <span className="text-sm font-semibold">Cargando Portal de Sistemas...</span>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="flex h-screen w-full items-center justify-center bg-slate-50">
        <div className="bg-white border border-red-200 rounded-2xl p-8 max-w-md text-center shadow-xs">
          <p className="text-sm font-bold text-red-700">{loadError}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen w-full bg-slate-50 font-sans overflow-hidden" id="main-frame-root">

      {/* SIDEBAR NAVIGATION PANEL */}
      <aside className="w-64 bg-white border-r border-slate-200/80 flex flex-col justify-between shrink-0 h-full" id="sidebar-panel">

        <div className="flex flex-col overflow-y-auto">
          {/* Logo Brand Header */}
          <div className="h-16 px-6 border-b border-slate-100 flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center font-bold text-white shadow-xs">
              TG
            </div>
            <div>
              <h1 className="font-black text-slate-900 text-sm tracking-tight">Tecnoglass</h1>
              <p className="text-[10px] text-slate-400 font-bold tracking-widest uppercase">Portal de Sistemas</p>
            </div>
          </div>

          {/* Active Navigation Sections */}
          <div className="p-4 space-y-6">
            <div className="space-y-1">
              <span className="text-[10px] text-slate-400 font-black uppercase tracking-wider px-3 block mb-2">
                Menú Principal
              </span>

              <button
                id="sidebar-nav-dashboard"
                onClick={() => { setSelectedProjectId(null); setActiveMainTab("dashboard"); }}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl text-xs font-semibold cursor-pointer transition ${
                  activeMainTab === "dashboard" && !selectedProjectId
                    ? "bg-blue-50 text-blue-700"
                    : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                }`}
              >
                <LayoutDashboard className="w-4 h-4 text-slate-400 shrink-0" />
                <span>Dashboard</span>
              </button>

              <button
                id="sidebar-nav-solicitudes"
                onClick={() => { setSelectedProjectId(null); setActiveMainTab("solicitudes"); }}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl text-xs font-semibold cursor-pointer transition ${
                  activeMainTab === "solicitudes" && !selectedProjectId
                    ? "bg-blue-50 text-blue-700"
                    : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                }`}
              >
                <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                <span>Solicitudes Recibidas</span>
                {solicitudes.filter(s => s.status === "Pendiente").length > 0 && (
                  <span className="ml-auto bg-amber-500 text-white font-black px-1.5 py-0.5 rounded-full text-[9px]">
                    {solicitudes.filter(s => s.status === "Pendiente").length}
                  </span>
                )}
              </button>

              <button
                id="sidebar-nav-proyectos"
                onClick={() => { setSelectedProjectId(null); setActiveMainTab("proyectos"); }}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl text-xs font-semibold cursor-pointer transition ${
                  activeMainTab === "proyectos" && !selectedProjectId
                    ? "bg-blue-50 text-blue-700"
                    : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                }`}
              >
                <Layers className="w-4 h-4 text-slate-400 shrink-0" />
                <span>Requerimientos Activos</span>
              </button>
            </div>
          </div>
        </div>

        {/* Usuario autenticado + cerrar sesión */}
        <div className="p-4 border-t border-slate-100 bg-slate-50/50">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-700 truncate">{me?.name}</p>
              <p className="text-[10px] text-slate-400 truncate">{me?.email}</p>
            </div>
            <button
              id="btn-logout"
              onClick={handleLogout}
              title="Cerrar sesión"
              className="shrink-0 text-slate-400 hover:text-slate-700 cursor-pointer p-1.5 rounded-lg hover:bg-slate-100 transition"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* MAIN CONTENT DISPLAY AREA */}
      <main className="flex-1 flex flex-col min-w-0 bg-slate-50 text-slate-900 h-full overflow-hidden">

        {/* TOP STATUS BAR */}
        <header className="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between shrink-0" id="header-status-bar">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-slate-400" />
            <h2 className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">
              Sistemas e Infraestructura Industrial • Tecnoglass Barranquilla
            </h2>
          </div>

          <div className="flex items-center gap-3">
            <span className="bg-emerald-50 text-emerald-800 text-[10px] font-black uppercase tracking-wider px-2 py-0.5 border border-emerald-100 rounded-md">
              Servidor Activo
            </span>
          </div>
        </header>

        {/* SCROLLABLE INNER MODULE HOLDER */}
        <div className="flex-1 overflow-y-auto p-6 bg-slate-50">

          {/* 1. If NO project is active, render General tabs */}
          {!selectedProjectId ? (
            <>
              {activeMainTab === "dashboard" && (
                <Dashboard
                  projects={projects}
                  solicitudes={solicitudes}
                  onSelectProject={(id) => { setSelectedProjectId(id); }}
                  onNavigateToTab={(tab) => { setActiveMainTab(tab as any); setSelectedProjectId(null); }}
                  onNewRequest={() => { setActiveMainTab("solicitudes"); setSelectedProjectId(null); }}
                />
              )}

              {activeMainTab === "solicitudes" && (
                <RequestManager
                  solicitudes={solicitudes}
                  areasList={catalogs.areas.map(a => a.name)}
                  usersList={catalogs.users.map(u => u.name)}
                  onAddSolicitud={handleAddSolicitud}
                  onConvertToProject={handleConvertToProject}
                />
              )}

              {activeMainTab === "proyectos" && (
                <ProjectManager
                  projects={projects}
                  onSelectProject={(id) => { setSelectedProjectId(id); }}
                  onNewRequest={() => { setActiveMainTab("solicitudes"); setSelectedProjectId(null); }}
                />
              )}
            </>
          ) : (
            // 2. Render requirements specific views for the active project
            activeProject && (
              <div className="space-y-6">

                {/* Visual Header of Selected project */}
                <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs flex justify-between items-center gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono bg-slate-100 border border-slate-200 text-slate-700 px-2 py-0.5 rounded text-[10px] font-bold">
                        {activeProject.code}
                      </span>
                      <span className="bg-blue-50 text-blue-850 text-[9px] font-bold px-2 py-0.5 rounded border border-blue-100 uppercase font-mono">
                        Área: {activeProject.area}
                      </span>
                    </div>
                    <h2 className="text-lg font-black text-slate-900 mt-1">{activeProject.name}</h2>
                    <p className="text-slate-400 text-[10px] mt-0.5 font-semibold">
                      Líder Técnico: <span className="text-slate-700 font-bold">Iber Masco</span> • Último cambio: {activeProject.dateModified}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="bg-slate-50 text-slate-600 px-3 py-1 border border-slate-200 rounded-lg text-xs font-semibold">
                      Prioridad {activeProject.priority}
                    </span>
                    <button
                      id="btn-return-projects-board"
                      onClick={handleCloseProjectContext}
                      className="bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs px-4 py-2 rounded-lg cursor-pointer transition flex items-center gap-1.5 shadow-xs"
                    >
                      <LogOut className="w-3.5 h-3.5 rotate-180" />
                      Regresar al Tablero
                    </button>
                  </div>
                </div>

                <Wizard
                  project={activeProject}
                  onSave={(updatedSteps) => handleSaveProjectStepsData(activeProject.id, updatedSteps)}
                  onBack={handleCloseProjectContext}
                />

              </div>
            )
          )}

        </div>

      </main>

    </div>
  );
}
