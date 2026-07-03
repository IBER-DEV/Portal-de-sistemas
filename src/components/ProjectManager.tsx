import { useState, useEffect } from "react";
import { Proyecto, PriorityType } from "../types";
import { api } from "../api";
import { calculateProgress } from "../utils";
import {
  Search, ChevronRight, ChevronLeft, AlertTriangle, Calendar, User, Briefcase, Plus, Loader2
} from "lucide-react";

const LIMIT = 50;

interface ProjectManagerProps {
  currentUserId: string | null;
  onSelectProject: (projectId: string) => void;
  onNewRequest: () => void;
}

export default function ProjectManager({ currentUserId, onSelectProject, onNewRequest }: ProjectManagerProps) {
  const [searchTerm, setSearchTerm] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [selectedPriority, setSelectedPriority] = useState("Todas");
  const [soloMios, setSoloMios] = useState(false);

  // Listado paginado en el servidor: ya no se trae toda la tabla a memoria.
  const [items, setItems] = useState<Proyecto[]>([]);
  const [count, setCount] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timeout = setTimeout(() => setDebouncedSearch(searchTerm), 450);
    return () => clearTimeout(timeout);
  }, [searchTerm]);

  useEffect(() => {
    setOffset(0);
  }, [debouncedSearch, selectedPriority, soloMios]);

  useEffect(() => {
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const data = await api.proyectos.list({
          search: debouncedSearch || undefined,
          priority: selectedPriority === "Todas" ? undefined : selectedPriority,
          mine: soloMios,
          limit: LIMIT,
          offset,
        });
        setItems(data.results);
        setCount(data.count);
      } catch {
        setError("No se pudieron cargar los requerimientos.");
      } finally {
        setLoading(false);
      }
    })();
  }, [debouncedSearch, selectedPriority, soloMios, offset]);

  const getPriorityColor = (p: PriorityType) => {
    switch (p) {
      case "Crítica": return "bg-red-50 text-red-600 border-red-100";
      case "Alta": return "bg-orange-50 text-orange-600 border-orange-100";
      case "Media": return "bg-blue-50 text-blue-600 border-blue-100";
      case "Baja": return "bg-slate-50 text-slate-600 border-slate-100";
    }
  };

  return (
    <div className="space-y-6" id="projects-module">

      {/* Title & Stats */}
      <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">Requerimientos Activos</h2>
          <p className="text-slate-500 text-xs mt-1">
            Gestione y acceda rápidamente a los requerimientos en proceso de levantamiento.
          </p>
        </div>
        <button
          onClick={onNewRequest}
          className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 transition text-white px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer shadow-xs self-start sm:self-center"
        >
          <Plus className="w-3.5 h-3.5" />
          Nuevo Levantamiento
        </button>
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex flex-col md:flex-row gap-4 justify-between items-stretch md:items-center">
        {/* Search */}
        <div className="relative flex-1">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            id="project-search-input"
            type="text"
            placeholder="Buscar por código, nombre o área del requerimiento..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full bg-slate-50 focus:bg-white text-sm pl-9 pr-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition"
          />
        </div>

        {/* Priority Filter */}
        <div className="flex items-center gap-3">
          <span className="text-xs text-slate-400 font-semibold whitespace-nowrap">Prioridad:</span>
          <select
            id="filter-project-priority"
            value={selectedPriority}
            onChange={(e) => setSelectedPriority(e.target.value)}
            className="bg-slate-50 text-xs p-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500"
          >
            <option value="Todas">Todas</option>
            <option value="Baja">Baja</option>
            <option value="Media">Media</option>
            <option value="Alta">Alta</option>
            <option value="Crítica">Crítica</option>
          </select>
        </div>

        {/* Solo mis requerimientos */}
        {currentUserId && (
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-600 whitespace-nowrap cursor-pointer">
            <input
              id="filter-project-mios"
              type="checkbox"
              checked={soloMios}
              onChange={(e) => setSoloMios(e.target.checked)}
              className="cursor-pointer"
            />
            Solo mis requerimientos
          </label>
        )}
      </div>

      {/* Grid of Requirement Cards */}
      {loading ? (
        <div className="bg-white p-16 rounded-xl border border-slate-200 shadow-xs flex items-center justify-center gap-2 text-slate-400">
          <Loader2 className="w-5 h-5 animate-spin" />
          Cargando requerimientos...
        </div>
      ) : error ? (
        <div className="bg-white p-16 rounded-xl border border-red-200 shadow-xs text-center">
          <AlertTriangle className="w-8 h-8 text-red-400 mx-auto mb-2" />
          <p className="text-red-600 text-sm font-medium">{error}</p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5" id="projects-list-container">
            {items.map((p) => {
              const progress = calculateProgress(p);
              return (
                <div
                  key={p.id}
                  className="bg-white rounded-xl border border-slate-200 hover:border-blue-300 shadow-xs hover:shadow-md transition duration-200 flex flex-col justify-between overflow-hidden group"
                >
                  {/* Card Header */}
                  <div className="p-5 border-b border-slate-100 flex justify-between items-start gap-2">
                    <div>
                      <span className="font-mono text-[9px] text-blue-600 font-bold tracking-wider uppercase">
                        {p.code}
                      </span>
                      <h3 className="text-sm font-bold text-slate-900 group-hover:text-blue-600 transition line-clamp-1 mt-0.5">
                        {p.name}
                      </h3>
                    </div>
                    <span className={`px-2 py-0.5 rounded text-[9px] font-bold border ${getPriorityColor(p.priority)}`}>
                      {p.priority}
                    </span>
                  </div>

                  {/* Card Body */}
                  <div className="p-5 space-y-4 flex-1">
                    <div className="grid grid-cols-2 gap-y-3 gap-x-2 text-[11px] text-slate-500">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Briefcase className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate" title={p.area}>Área: {p.area}</span>
                      </div>
                      <div className="flex items-center gap-1.5 min-w-0">
                        <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate" title={p.stepsData.responsiblePersonName || "No asignado"}>
                          Resp: {p.stepsData.responsiblePersonName || "No asignado"}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 col-span-2 min-w-0">
                        <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>Creado: {p.dateCreated}</span>
                      </div>
                    </div>

                    {/* Progress bar */}
                    <div>
                      <div className="flex justify-between items-center text-[10px] text-slate-400 font-semibold mb-1">
                        <span>Avance de Contexto</span>
                        <span className="text-slate-700 font-bold">{progress}%</span>
                      </div>
                      <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            progress === 100 ? "bg-emerald-500" : "bg-blue-600"
                          }`}
                          style={{ width: `${progress}%` }}
                        ></div>
                      </div>
                    </div>
                  </div>

                  {/* Card Footer */}
                  <div className="bg-slate-50 px-5 py-3 border-t border-slate-100 flex justify-between items-center">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      {progress === 100 ? "Listo para entrega" : "Levantamiento rápido"}
                    </span>
                    <button
                      onClick={() => onSelectProject(p.id)}
                      className="flex items-center gap-1 text-xs font-bold text-blue-600 group-hover:text-blue-700 cursor-pointer"
                    >
                      Abrir editor
                      <ChevronRight className="w-4 h-4 transition group-hover:translate-x-0.5" />
                    </button>
                  </div>
                </div>
              );
            })}

            {items.length === 0 && (
              <div className="col-span-full bg-white p-12 rounded-xl border border-dashed border-slate-200 text-center flex flex-col items-center justify-center">
                <AlertTriangle className="w-8 h-8 text-slate-300 mb-2" />
                <p className="text-sm font-semibold text-slate-700">No se encontraron requerimientos</p>
                <p className="text-xs text-slate-400 mt-1">Pruebe ajustando los filtros de búsqueda.</p>
              </div>
            )}
          </div>

          {count > 0 && (
            <div className="flex items-center justify-between bg-white px-4 py-2.5 rounded-xl border border-slate-200 shadow-xs text-xs text-slate-500">
              <span>
                Mostrando {offset + 1}–{Math.min(offset + LIMIT, count)} de {count}
              </span>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setOffset((o) => Math.max(0, o - LIMIT))}
                  disabled={offset === 0}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer font-semibold"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  Anterior
                </button>
                <button
                  onClick={() => setOffset((o) => o + LIMIT)}
                  disabled={offset + LIMIT >= count}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer font-semibold"
                >
                  Siguiente
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
