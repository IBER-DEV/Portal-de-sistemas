import { useState, useRef, useEffect, DragEvent, ChangeEvent, FormEvent } from "react";
import { Solicitud, PriorityType, ProyectoSimilar, CatalogUser } from "../types";
import { api } from "../api";
import {
  Plus, Search, Calendar, User, FileText, Trash2, ArrowUpRight, Upload, AlertCircle, Sparkles, Check, CheckCircle2,
  ChevronRight, ChevronLeft, Loader2, Copy
} from "lucide-react";

const LIMIT = 50;

interface RequestManagerProps {
  areasList: string[];
  usersList: CatalogUser[];
  currentUserId: string | null;
  onProjectCreated: (projectId: string) => void;
}

export default function RequestManager({
  areasList,
  usersList,
  currentUserId,
  onProjectCreated
}: RequestManagerProps) {

  const [showForm, setShowForm] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [selectedArea, setSelectedArea] = useState("Todas");
  const [selectedPriority, setSelectedPriority] = useState("Todas");
  const [selectedStatus, setSelectedStatus] = useState("Todos");
  const [soloMias, setSoloMias] = useState(false);
  const [selectedSolicitud, setSelectedSolicitud] = useState<Solicitud | null>(null);

  // Listado paginado en el servidor: ya no se trae toda la tabla a memoria.
  const [items, setItems] = useState<Solicitud[]>([]);
  const [count, setCount] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loadingList, setLoadingList] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  // Form State
  const [name, setName] = useState("");
  const [area, setArea] = useState(areasList[0] || "");
  const [businessOwner, setBusinessOwner] = useState(usersList[0]?.id || "");
  const [requestLeader, setRequestLeader] = useState(usersList[0]?.id || "");
  const [priority, setPriority] = useState<PriorityType>("Media");
  const [objective, setObjective] = useState("");
  const [problemDescription, setProblemDescription] = useState("");
  const [benefitExpected, setBenefitExpected] = useState("");
  const [requiredDate, setRequiredDate] = useState("");
  const [attachments, setAttachments] = useState<{ id: string; file: File; name: string; size: string; type: string }[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [converting, setConverting] = useState<string | null>(null);
  const [similares, setSimilares] = useState<ProyectoSimilar[]>([]);
  const [loadingSimilares, setLoadingSimilares] = useState(false);

  // Búsqueda con debounce (mismo patrón que "proyectos similares" más abajo),
  // para no disparar un request por cada tecla.
  useEffect(() => {
    const timeout = setTimeout(() => setDebouncedSearch(searchTerm), 450);
    return () => clearTimeout(timeout);
  }, [searchTerm]);

  // Cualquier cambio de filtro vuelve a la primera página.
  useEffect(() => {
    setOffset(0);
  }, [debouncedSearch, selectedArea, selectedPriority, selectedStatus, soloMias]);

  const cargarSolicitudes = async () => {
    setLoadingList(true);
    setListError(null);
    try {
      const data = await api.solicitudes.list({
        search: debouncedSearch || undefined,
        area: selectedArea === "Todas" ? undefined : selectedArea,
        priority: selectedPriority === "Todas" ? undefined : selectedPriority,
        status: selectedStatus === "Todos" ? undefined : (selectedStatus === "Pendientes" ? "Pendiente" : "Convertido"),
        mine: soloMias,
        limit: LIMIT,
        offset,
      });
      setItems(data.results);
      setCount(data.count);
    } catch {
      setListError("No se pudieron cargar las solicitudes.");
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    cargarSolicitudes();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch, selectedArea, selectedPriority, selectedStatus, soloMias, offset]);

  // Drag and Drop Ref
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragActive, setDragActive] = useState(false);

  const handleDrag = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") {
      setDragActive(true);
    } else if (e.type === "dragleave") {
      setDragActive(false);
    }
  };

  const handleDrop = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      addMockFiles(e.dataTransfer.files);
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      addMockFiles(e.target.files);
    }
  };

  const addMockFiles = (files: FileList) => {
    const newAttachments = Array.from(files).map((file) => {
      const extension = file.name.split('.').pop()?.toUpperCase() || "Otro";
      const sizeMB = (file.size / (1024 * 1024)).toFixed(2);
      const sizeStr = parseFloat(sizeMB) > 0.1 ? `${sizeMB} MB` : `${(file.size / 1024).toFixed(0)} KB`;
      return {
        id: `att-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
        file,
        name: file.name,
        size: sizeStr,
        type: extension
      };
    });
    setAttachments((prev) => [...prev, ...newAttachments]);
  };

  const handleRemoveAttachment = (id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  };

  // Reutilización: mientras se redacta la solicitud, buscamos proyectos ya
  // levantados con vocabulario de negocio parecido (sin IA, por similitud de
  // texto) para evitar volver a levantar algo que ya existe.
  useEffect(() => {
    if (!showForm || (name.trim().length < 4 && objective.trim().length < 8 && problemDescription.trim().length < 8)) {
      setSimilares([]);
      return;
    }
    let cancelled = false;
    setLoadingSimilares(true);
    const timeout = setTimeout(async () => {
      try {
        const resultado = await api.solicitudes.similares({ name, objective, problemDescription });
        if (!cancelled) setSimilares(resultado);
      } catch {
        if (!cancelled) setSimilares([]);
      } finally {
        if (!cancelled) setLoadingSimilares(false);
      }
    }, 500);
    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [showForm, name, objective, problemDescription]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name || !objective || !problemDescription || !requiredDate) {
      alert("Por favor complete todos los campos obligatorios.");
      return;
    }

    setSubmitting(true);
    try {
      const creada = await api.solicitudes.create({
        name,
        area,
        businessOwnerId: businessOwner || null,
        requestLeaderId: requestLeader || null,
        priority,
        objective,
        problemDescription,
        benefitExpected,
        requiredDate,
      });
      for (const a of attachments) {
        await api.solicitudes.uploadAdjunto(creada.id, a.file);
      }

      // Reset Form
      setName("");
      setArea(areasList[0] || "");
      setBusinessOwner(usersList[0]?.id || "");
      setRequestLeader(usersList[0]?.id || "");
      setPriority("Media");
      setObjective("");
      setProblemDescription("");
      setBenefitExpected("");
      setRequiredDate("");
      setAttachments([]);
      setSimilares([]);
      setShowForm(false);
      await cargarSolicitudes();
    } catch (err) {
      alert("No se pudo registrar la solicitud. Intente nuevamente.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleConvert = async (solicitudId: string) => {
    setConverting(solicitudId);
    try {
      const proyecto = await api.solicitudes.convertir(solicitudId);
      await cargarSolicitudes();
      onProjectCreated(proyecto.id);
    } catch (err) {
      alert("No se pudo convertir la solicitud a proyecto.");
    } finally {
      setConverting(null);
    }
  };

  const getPriorityBadgeClass = (p: PriorityType) => {
    switch (p) {
      case "Crítica": return "bg-red-50 text-red-700 border-red-200";
      case "Alta": return "bg-orange-50 text-orange-700 border-orange-200";
      case "Media": return "bg-blue-50 text-blue-700 border-blue-200";
      case "Baja": return "bg-slate-50 text-slate-700 border-slate-200";
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6" id="requests-module">
      
      {/* Left panel: List and filters */}
      <div className="lg:col-span-2 space-y-4">
        
        {/* Actions bar */}
        <div className="flex flex-col sm:flex-row gap-3 justify-between items-stretch sm:items-center bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input 
              id="request-search"
              type="text" 
              placeholder="Buscar solicitudes por nombre, código o alcance..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full bg-slate-50 hover:bg-slate-100/50 focus:bg-white text-sm pl-9 pr-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition"
            />
          </div>
          <button 
            id="btn-trigger-new-request"
            onClick={() => setShowForm(true)}
            className="flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold px-4 py-2 rounded-lg cursor-pointer transition shadow-xs whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Nueva Solicitud
          </button>
        </div>

        {/* Filters Grid */}
        <div className="grid grid-cols-4 gap-3 bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1">Área Solicitante</label>
            <select 
              id="filter-request-area"
              value={selectedArea}
              onChange={(e) => setSelectedArea(e.target.value)}
              className="w-full bg-slate-50 text-xs p-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500"
            >
              <option value="Todas">Todas las áreas</option>
              {areasList.map(a => <option key={a} value={a}>{a}</option>)}
            </select>
          </div>
          
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1">Prioridad</label>
            <select 
              id="filter-request-priority"
              value={selectedPriority}
              onChange={(e) => setSelectedPriority(e.target.value)}
              className="w-full bg-slate-50 text-xs p-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500"
            >
              <option value="Todas">Todas</option>
              <option value="Baja">Baja</option>
              <option value="Media">Media</option>
              <option value="Alta">Alta</option>
              <option value="Crítica">Crítica</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1">Estado</label>
            <select 
              id="filter-request-status"
              value={selectedStatus}
              onChange={(e) => setSelectedStatus(e.target.value)}
              className="w-full bg-slate-50 text-xs p-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500"
            >
              <option value="Todos">Todos</option>
              <option value="Pendientes">Pendientes</option>
              <option value="Convertidas">Convertidos a Proyecto</option>
            </select>
          </div>

          {currentUserId && (
            <div className="flex items-end pb-2">
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-600 whitespace-nowrap cursor-pointer">
                <input
                  id="filter-request-mias"
                  type="checkbox"
                  checked={soloMias}
                  onChange={(e) => setSoloMias(e.target.checked)}
                  className="cursor-pointer"
                />
                Solo mías
              </label>
            </div>
          )}
        </div>

        {/* Requests List */}
        <div className="space-y-3">
          {loadingList ? (
            <div className="bg-white p-12 text-center rounded-xl border border-slate-200 shadow-xs flex items-center justify-center gap-2 text-slate-400">
              <Loader2 className="w-5 h-5 animate-spin" />
              Cargando solicitudes...
            </div>
          ) : listError ? (
            <div className="bg-white p-12 text-center rounded-xl border border-red-200 shadow-xs">
              <AlertCircle className="w-10 h-10 text-red-400 mx-auto mb-2" />
              <p className="text-red-600 text-sm font-medium">{listError}</p>
            </div>
          ) : items.length === 0 ? (
            <div className="bg-white p-12 text-center rounded-xl border border-slate-200 shadow-xs">
              <FileText className="w-12 h-12 text-slate-300 mx-auto mb-3" />
              <p className="text-slate-500 text-sm font-medium">No se encontraron solicitudes con los filtros aplicados.</p>
            </div>
          ) : (
            items.map((sol) => (
              <div 
                key={sol.id} 
                onClick={() => setSelectedSolicitud(sol)}
                className={`bg-white p-5 rounded-xl border transition cursor-pointer flex flex-col md:flex-row justify-between md:items-center gap-4 ${
                  selectedSolicitud?.id === sol.id 
                    ? "border-blue-500 ring-2 ring-blue-500/10 shadow-md" 
                    : "border-slate-200 hover:border-slate-300 shadow-xs"
                }`}
              >
                <div className="space-y-1.5 flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-xs font-semibold text-slate-400 bg-slate-50 border border-slate-200/60 px-2 py-0.5 rounded">
                      {sol.code}
                    </span>
                    <span className="text-xs text-slate-400 font-medium">• {sol.area}</span>
                    <span className={`text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 border rounded-full ${getPriorityBadgeClass(sol.priority)}`}>
                      {sol.priority}
                    </span>
                    {sol.status === "Convertido" && (
                      <span className="inline-flex items-center gap-1 bg-emerald-50 text-emerald-700 text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 border border-emerald-200 rounded-full">
                        <Check className="w-3 h-3" /> Convertido
                      </span>
                    )}
                  </div>
                  <h3 className="text-base font-bold text-slate-900 font-sans truncate">{sol.name}</h3>
                  <p className="text-slate-500 text-xs line-clamp-2 max-w-2xl">{sol.objective}</p>
                </div>
                
                <div className="flex items-center gap-3 shrink-0 justify-end">
                  <div className="text-right hidden sm:block">
                    <p className="text-xs text-slate-400">Solicitado el:</p>
                    <p className="text-xs font-semibold text-slate-700">{sol.dateRequested}</p>
                  </div>
                  <ChevronRight className="w-5 h-5 text-slate-400" />
                </div>
              </div>
            ))
          )}
        </div>

        {/* Paginación */}
        {!loadingList && !listError && count > 0 && (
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

      </div>

      {/* Right panel: Details or Add Form */}
      <div className="lg:col-span-1">
        
        {showForm ? (
          /* Form Panel */
          <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-5 sticky top-6">
            <div className="flex justify-between items-center pb-4 border-b border-slate-100">
              <h3 className="text-base font-bold text-slate-900 font-sans flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-blue-500" />
                Nueva Solicitud
              </h3>
              <button 
                onClick={() => setShowForm(false)}
                className="text-slate-400 hover:text-slate-600 text-sm cursor-pointer"
              >
                Cancelar
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">Nombre del Proyecto *</label>
                <input 
                  id="form-req-name"
                  type="text" 
                  required
                  placeholder="Ej. Sistema de Inventario de Vidrio"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full bg-slate-50 p-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">Área Solicitante</label>
                  <select 
                    id="form-req-area"
                    value={area}
                    onChange={(e) => setArea(e.target.value)}
                    className="w-full bg-slate-50 p-2.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  >
                    {areasList.map(a => <option key={a} value={a}>{a}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">Prioridad</label>
                  <select 
                    id="form-req-priority"
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as PriorityType)}
                    className="w-full bg-slate-50 p-2.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  >
                    <option value="Baja">Baja</option>
                    <option value="Media">Media</option>
                    <option value="Alta">Alta</option>
                    <option value="Crítica">Crítica</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">Responsable Negocio</label>
                  <select 
                    id="form-req-owner"
                    value={businessOwner}
                    onChange={(e) => setBusinessOwner(e.target.value)}
                    className="w-full bg-slate-50 p-2.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  >
                    {usersList.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">Líder Solicitante</label>
                  <select 
                    id="form-req-leader"
                    value={requestLeader}
                    onChange={(e) => setRequestLeader(e.target.value)}
                    className="w-full bg-slate-50 p-2.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  >
                    {usersList.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">Fecha Requerida *</label>
                <input 
                  id="form-req-date"
                  type="date" 
                  required
                  value={requiredDate}
                  onChange={(e) => setRequiredDate(e.target.value)}
                  className="w-full bg-slate-50 p-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">Objetivo del Proyecto *</label>
                <textarea 
                  id="form-req-objective"
                  required
                  rows={2}
                  placeholder="¿Qué problema resuelve y para qué?"
                  value={objective}
                  onChange={(e) => setObjective(e.target.value)}
                  className="w-full bg-slate-50 p-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition resize-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">Descripción del Problema Actual *</label>
                <textarea 
                  id="form-req-problem"
                  required
                  rows={2}
                  placeholder="¿Cómo se hace hoy en día y qué dolores causa?"
                  value={problemDescription}
                  onChange={(e) => setProblemDescription(e.target.value)}
                  className="w-full bg-slate-50 p-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition resize-none"
                />
              </div>

              {(loadingSimilares || similares.length > 0) && (
                <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-amber-800">
                    <Copy className="w-3.5 h-3.5" />
                    {loadingSimilares ? "Buscando proyectos parecidos..." : `Encontramos ${similares.length} proyecto${similares.length > 1 ? "s" : ""} similar${similares.length > 1 ? "es" : ""}`}
                  </div>
                  {!loadingSimilares && (
                    <ul className="space-y-1.5">
                      {similares.map((p) => (
                        <li key={p.id} className="text-xs text-amber-900 bg-white/70 rounded p-2 border border-amber-100">
                          <span className="font-semibold">{p.name}</span>{" "}
                          <span className="text-amber-600">({p.code} · {p.requestingArea || "Sin área"})</span>
                          <div className="text-amber-700 mt-0.5 line-clamp-2">{p.objective}</div>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="text-[10px] text-amber-700">
                    Revise si puede reutilizar o partir de alguno de estos antes de levantar el requerimiento desde cero.
                  </p>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">Beneficio Esperado</label>
                <textarea 
                  id="form-req-benefit"
                  rows={2}
                  placeholder="Ej. Ahorrar 15 horas de digitación manual, etc."
                  value={benefitExpected}
                  onChange={(e) => setBenefitExpected(e.target.value)}
                  className="w-full bg-slate-50 p-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition resize-none"
                />
              </div>

              {/* Drag and Drop Upload Component */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">Anexar Documentos / Diagramas</label>
                <div 
                  onDragEnter={handleDrag}
                  onDragOver={handleDrag}
                  onDragLeave={handleDrag}
                  onDrop={handleDrop}
                  onClick={() => fileInputRef.current?.click()}
                  className={`border-2 border-dashed p-4 rounded-lg text-center cursor-pointer transition ${
                    dragActive 
                      ? "border-blue-500 bg-blue-50/50" 
                      : "border-slate-300 bg-slate-50 hover:bg-slate-100/50"
                  }`}
                >
                  <input 
                    id="form-req-file"
                    ref={fileInputRef}
                    type="file" 
                    multiple 
                    onChange={handleFileChange} 
                    className="hidden" 
                  />
                  <Upload className="w-8 h-8 text-slate-400 mx-auto mb-2" />
                  <p className="text-xs font-medium text-slate-700">Arrastra archivos aquí o haz clic para subir</p>
                  <p className="text-[10px] text-slate-400 mt-1">PDF, Excel, Word, PNG, JPG, MP4</p>
                </div>

                {/* File list */}
                {attachments.length > 0 && (
                  <div className="mt-3 space-y-1 max-h-[140px] overflow-y-auto" id="attachments-preview-list">
                    {attachments.map((file) => (
                      <div key={file.id} className="flex justify-between items-center p-2 rounded bg-slate-50 border border-slate-100 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                          <span className="text-slate-700 font-medium truncate max-w-[140px]">{file.name}</span>
                          <span className="text-slate-400 text-[10px]">({file.size})</span>
                        </div>
                        <button 
                          type="button" 
                          onClick={() => handleRemoveAttachment(file.id)}
                          className="text-red-500 hover:text-red-700 transition"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <button
                id="btn-submit-request"
                type="submit"
                disabled={submitting}
                className="w-full flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-semibold py-2.5 rounded-lg text-sm transition shadow-sm cursor-pointer"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                {submitting ? "Guardando..." : "Registrar Solicitud"}
              </button>
            </form>
          </div>
        ) : selectedSolicitud ? (
          /* Detail Panel */
          <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-6 sticky top-6">
            <div className="space-y-1 pb-4 border-b border-slate-100">
              <div className="flex justify-between items-center">
                <span className="font-mono text-xs font-bold text-slate-400 uppercase">
                  {selectedSolicitud.code}
                </span>
                <span className={`text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 border rounded-full ${getPriorityBadgeClass(selectedSolicitud.priority)}`}>
                  {selectedSolicitud.priority}
                </span>
              </div>
              <h2 className="text-lg font-bold text-slate-950 font-sans mt-1">{selectedSolicitud.name}</h2>
            </div>

            <div className="space-y-4 text-sm text-slate-700">
              
              <div className="grid grid-cols-2 gap-4 bg-slate-50 p-3.5 rounded-lg border border-slate-100">
                <div>
                  <span className="block text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Área Solicitante</span>
                  <span className="font-semibold text-slate-800 text-xs">{selectedSolicitud.area}</span>
                </div>
                <div>
                  <span className="block text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Fecha Requerida</span>
                  <span className="font-semibold text-slate-800 text-xs flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-slate-400" />
                    {selectedSolicitud.requiredDate}
                  </span>
                </div>
                <div className="mt-2">
                  <span className="block text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Responsable</span>
                  <span className="font-semibold text-slate-800 text-xs flex items-center gap-1">
                    <User className="w-3.5 h-3.5 text-slate-400" />
                    {selectedSolicitud.businessOwnerName || "No asignado"}
                  </span>
                </div>
                <div className="mt-2">
                  <span className="block text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Líder Técnico</span>
                  <span className="font-semibold text-slate-800 text-xs flex items-center gap-1">
                    <User className="w-3.5 h-3.5 text-slate-400" />
                    {selectedSolicitud.requestLeaderName || "No asignado"}
                  </span>
                </div>
              </div>

              <div>
                <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider mb-1">Objetivo del Proyecto</h4>
                <p className="text-xs text-slate-600 bg-slate-50/50 p-2 rounded-lg border border-slate-100">{selectedSolicitud.objective}</p>
              </div>

              <div>
                <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider mb-1">Descripción del Problema</h4>
                <p className="text-xs text-slate-600 bg-slate-50/50 p-2 rounded-lg border border-slate-100">{selectedSolicitud.problemDescription}</p>
              </div>

              {selectedSolicitud.benefitExpected && (
                <div>
                  <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider mb-1">Beneficios Esperados</h4>
                  <p className="text-xs text-slate-600 bg-slate-50/50 p-2 rounded-lg border border-slate-100">{selectedSolicitud.benefitExpected}</p>
                </div>
              )}

              {/* Attachments Section */}
              {selectedSolicitud.attachments.length > 0 && (
                <div id="solicitud-detail-attachments">
                  <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider mb-2">Archivos Adjuntos</h4>
                  <div className="space-y-1.5">
                    {selectedSolicitud.attachments.map((file) => (
                      <div key={file.id} className="flex items-center justify-between p-2 rounded bg-slate-50 border border-slate-100 text-xs hover:bg-slate-100/50 transition">
                        <div className="flex items-center gap-2 truncate">
                          <FileText className="w-4 h-4 text-blue-500 shrink-0" />
                          <span className="font-medium text-slate-700 truncate max-w-[150px]">{file.name}</span>
                          <span className="text-slate-400 text-[10px]">({file.size})</span>
                        </div>
                        <span className="text-[10px] font-mono font-semibold bg-slate-200 text-slate-600 px-1.5 py-0.5 rounded">
                          {file.type}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {selectedSolicitud.status === "Pendiente" ? (
                <button
                  id={`btn-convert-${selectedSolicitud.id}`}
                  onClick={() => handleConvert(selectedSolicitud.id)}
                  disabled={converting === selectedSolicitud.id}
                  className="w-full flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-semibold py-2.5 rounded-lg text-sm transition shadow-sm cursor-pointer mt-4"
                >
                  {converting === selectedSolicitud.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowUpRight className="w-4 h-4" />}
                  {converting === selectedSolicitud.id ? "Convirtiendo..." : "Crear Proyecto de Levantamiento"}
                </button>
              ) : (
                <div className="flex items-center gap-2 p-3 bg-emerald-50 border border-emerald-100 text-emerald-800 rounded-lg text-xs font-semibold">
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                  Esta solicitud ya fue convertida a Proyecto de Levantamiento funcional.
                </div>
              )}

            </div>
          </div>
        ) : (
          /* Placeholder */
          <div className="bg-slate-50 p-12 text-center rounded-xl border border-slate-200 border-dashed space-y-2 sticky top-6">
            <FileText className="w-10 h-10 text-slate-300 mx-auto" />
            <h3 className="text-sm font-semibold text-slate-700">Visualizador de Detalles</h3>
            <p className="text-xs text-slate-500 max-w-[200px] mx-auto">Selecciona una solicitud de la lista para ver su alcance, justificación y archivos.</p>
          </div>
        )}

      </div>

    </div>
  );
}
