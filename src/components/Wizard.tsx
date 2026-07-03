import { useState, useRef, useEffect, MouseEvent } from "react";
import {
  Proyecto, StepsData, Attachment, ProcessNode, ProcessEdge, PriorityType, CatalogUser
} from "../types";
import { api } from "../api";
import {
  ArrowLeft, Trash2, Plus, FileText,
  Sparkles, Code, AlertTriangle, HelpCircle, Layers, Link2,
  Trash, Move, Clipboard, FileOutput, Upload, CheckCircle, Download, Loader2,
  Target, Ban, Wrench, Archive, FileDown
} from "lucide-react";

interface WizardProps {
  project: Proyecto;
  usersList: CatalogUser[];
  onSave: (updatedStepsData: StepsData) => void;
  onBack: () => void;
}

type AIProfile = "generic" | "cursor" | "claude" | "copilot" | "codex";

const GENERADORES_IA: { tipo: string; label: string }[] = [
  { tipo: "casos_prueba", label: "Casos de Prueba" },
  { tipo: "historias_usuario", label: "Historias de Usuario" },
  { tipo: "plan_tecnico", label: "Plan Técnico" },
  { tipo: "riesgos", label: "Riesgos" },
];

// Secciones de texto/listas que se pueden proponer automáticamente. El Flujo
// Operativo queda fuera a propósito: es un diagrama, no texto.
const ETIQUETAS_CAMPOS_COMPLETAR: Record<string, string> = {
  objective: "Objetivo Principal",
  currentSituation: "Situación Actual",
  existingProblem: "Falla o Problema Identificado",
  expectedOutcome: "Resultado Esperado por el Negocio",
  businessRules: "Reglas de Negocio",
  successCriteria: "Criterios de Éxito",
  outOfScope: "Fuera de Alcance",
  technicalContext: "Contexto Técnico",
};
const CAMPOS_COMPLETAR_LISTA = new Set(["businessRules", "successCriteria", "outOfScope"]);

function extractErrorDetail(err: unknown, fallback: string): string {
  if (err instanceof Error) {
    const match = err.message.match(/^Error \d+: (.*)$/s);
    if (match) {
      try {
        return JSON.parse(match[1]).detail || fallback;
      } catch {
        return match[1];
      }
    }
  }
  return fallback;
}

export default function Wizard({ project, usersList, onSave, onBack }: WizardProps) {
  const [stepsData, setStepsData] = useState<StepsData>({ ...project.stepsData });
  const [activeTab, setActiveTab] = useState<"editor" | "resultado1" | "resultado2" | "resultado3">("editor");
  const [aiProfile, setAiProfile] = useState<AIProfile>("generic");

  // Generación de entregables con IA (Gemini), a demanda por botón
  const [iaTipo, setIaTipo] = useState(GENERADORES_IA[0].tipo);
  const [iaResultados, setIaResultados] = useState<Record<string, string>>({});
  const [iaLoading, setIaLoading] = useState(false);
  const [iaError, setIaError] = useState<string | null>(null);
  const [copiedIa, setCopiedIa] = useState(false);

  // Autocompletar secciones vacías: propuesta + revisión antes de aplicar
  const [completarLoading, setCompletarLoading] = useState(false);
  const [showCompletarModal, setShowCompletarModal] = useState(false);
  const [propuestasSeleccionadas, setPropuestasSeleccionadas] = useState<Record<string, boolean>>({});
  const [propuestasEditadas, setPropuestasEditadas] = useState<Record<string, string>>({});

  // Autocompletar Flujo Operativo: solo cuando está vacío; el layout (x/y) se
  // calcula en el backend, así que el resultado ya llega listo para editar
  // arrastrando nodos, igual que un flujo hecho a mano.
  const [completarFlujoLoading, setCompletarFlujoLoading] = useState(false);
  
  // Simple-list input state (reglas, criterios de éxito, fuera de alcance)
  const [newRuleText, setNewRuleText] = useState("");
  const [newSuccessCriterionText, setNewSuccessCriterionText] = useState("");
  const [newOutOfScopeText, setNewOutOfScopeText] = useState("");

  // Connection state for flow diagram
  const [fromNodeId, setFromNodeId] = useState("");
  const [toNodeId, setToNodeId] = useState("");
  const [edgeLabel, setEdgeLabel] = useState("");
  
  // Editing node state
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  
  // Copy feedback state
  const [copiedDoc, setCopiedDoc] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  
  // Drag and drop for attachments
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Mouse drag tracking for diagram canvas
  const canvasRef = useRef<HTMLDivElement>(null);
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });

  // Auto-save handler: refleja el cambio localmente al instante y persiste
  // en el backend con un pequeño debounce para no saturar la API en cada tecla.
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const doSave = async (dataToSave: StepsData) => {
    setSaveStatus("saving");
    try {
      await api.proyectos.updateStepsData(project.id, dataToSave);
      setSaveStatus("saved");
    } catch {
      setSaveStatus("error");
    }
  };

  const persistToBackend = (updated: StepsData) => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    setSaveStatus("saving");
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      doSave(updated);
    }, 600);
  };

  // Fuerza el guardado pendiente antes de generar el documento/prompt, para
  // que el contenido que se muestra/copia siempre refleje la última edición.
  const flushPendingSave = async (current: StepsData) => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
      await doSave(current);
    }
  };

  useEffect(() => () => { if (saveTimerRef.current) clearTimeout(saveTimerRef.current); }, []);

  const updateData = (newFields: Partial<StepsData>) => {
    const updated = { ...stepsData, ...newFields };
    setStepsData(updated);
    onSave(updated);
    persistToBackend(updated);
  };

  // Section scroll tracker helper
  const [activeSection, setActiveSection] = useState("info-general");

  const sectionsList = [
    { id: "info-general", label: "1. Información General", icon: FileText },
    { id: "problema", label: "2. Problema", icon: AlertTriangle },
    { id: "flujo", label: "3. Flujo del Negocio", icon: Layers },
    { id: "referencias", label: "4. Referencias", icon: Link2 },
    { id: "reglas", label: "5. Reglas del Negocio", icon: Code },
    { id: "criterios-exito", label: "6. Criterios de Éxito", icon: Target },
    { id: "fuera-alcance", label: "7. Fuera de Alcance", icon: Ban },
    { id: "contexto-tecnico", label: "8. Contexto Técnico (Opcional)", icon: Wrench },
    { id: "observaciones", label: "9. Observaciones", icon: HelpCircle }
  ];

  const handleScrollToSection = (id: string) => {
    setActiveSection(id);
    const element = document.getElementById(id);
    if (element) {
      element.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  // ----------------------------------------------------
  // DIAGRAM EDITOR METHODS (Surgical & Highly Responsive)
  // ----------------------------------------------------
  const handleAddNode = (type: "start" | "activity" | "decision" | "end") => {
    const labels = {
      start: "Inicio: ",
      activity: "Paso: Nuevo Paso",
      decision: "¿Decisión?",
      end: "Fin: Completado"
    };
    
    const newNode: ProcessNode = {
      id: `node-${Date.now()}`,
      type,
      label: labels[type],
      x: 150 + Math.random() * 50,
      y: 120 + Math.random() * 50,
      description: ""
    };

    const currentFlow = stepsData.businessFlow || { nodes: [], edges: [] };
    updateData({
      businessFlow: {
        nodes: [...currentFlow.nodes, newNode],
        edges: currentFlow.edges
      }
    });
    setSelectedNodeId(newNode.id);
  };

  const handleUpdateNodeLabel = (id: string, label: string, description?: string) => {
    const currentFlow = stepsData.businessFlow || { nodes: [], edges: [] };
    const updatedNodes = currentFlow.nodes.map(n => 
      n.id === id ? { ...n, label, description: description !== undefined ? description : n.description } : n
    );
    updateData({
      businessFlow: {
        nodes: updatedNodes,
        edges: currentFlow.edges
      }
    });
  };

  const handleRemoveNode = (id: string) => {
    const currentFlow = stepsData.businessFlow || { nodes: [], edges: [] };
    const updatedNodes = currentFlow.nodes.filter(n => n.id !== id);
    const updatedEdges = currentFlow.edges.filter(e => e.from !== id && e.to !== id);
    
    updateData({
      businessFlow: {
        nodes: updatedNodes,
        edges: updatedEdges
      }
    });
    if (selectedNodeId === id) setSelectedNodeId(null);
  };

  const handleAddEdge = () => {
    if (!fromNodeId || !toNodeId || fromNodeId === toNodeId) return;
    
    const currentFlow = stepsData.businessFlow || { nodes: [], edges: [] };
    
    // Check if edge already exists
    const exists = currentFlow.edges.some(e => e.from === fromNodeId && e.to === toNodeId);
    if (exists) return;

    const newEdge: ProcessEdge = {
      id: `edge-${Date.now()}`,
      from: fromNodeId,
      to: toNodeId,
      label: edgeLabel || undefined
    };

    updateData({
      businessFlow: {
        nodes: currentFlow.nodes,
        edges: [...currentFlow.edges, newEdge]
      }
    });

    setFromNodeId("");
    setToNodeId("");
    setEdgeLabel("");
  };

  const handleRemoveEdge = (edgeId: string) => {
    const currentFlow = stepsData.businessFlow || { nodes: [], edges: [] };
    updateData({
      businessFlow: {
        nodes: currentFlow.nodes,
        edges: currentFlow.edges.filter(e => e.id !== edgeId)
      }
    });
  };

  // Mouse dragging of nodes on the SVG canvas
  const handleNodeMouseDown = (e: MouseEvent, nodeId: string) => {
    e.stopPropagation();
    const node = stepsData.businessFlow.nodes.find(n => n.id === nodeId);
    if (!node) return;

    setDraggingNodeId(nodeId);
    setSelectedNodeId(nodeId);

    if (canvasRef.current) {
      const rect = canvasRef.current.getBoundingClientRect();
      setDragOffset({
        x: e.clientX - rect.left - node.x,
        y: e.clientY - rect.top - node.y
      });
    }
  };

  const handleCanvasMouseMove = (e: MouseEvent) => {
    if (!draggingNodeId || !canvasRef.current) return;

    const rect = canvasRef.current.getBoundingClientRect();
    const x = Math.max(20, Math.min(rect.width - 20, e.clientX - rect.left - dragOffset.x));
    const y = Math.max(20, Math.min(rect.height - 20, e.clientY - rect.top - dragOffset.y));

    const currentFlow = stepsData.businessFlow || { nodes: [], edges: [] };
    const updatedNodes = currentFlow.nodes.map(n => 
      n.id === draggingNodeId ? { ...n, x: Math.round(x), y: Math.round(y) } : n
    );

    updateData({
      businessFlow: {
        nodes: updatedNodes,
        edges: currentFlow.edges
      }
    });
  };

  const handleCanvasMouseUp = () => {
    setDraggingNodeId(null);
  };

  // ----------------------------------------------------
  // SIMPLE LIST METHODS (Reglas, Criterios de Éxito, Fuera de Alcance)
  // ----------------------------------------------------
  type ListField = "businessRules" | "successCriteria" | "outOfScope";

  const addListItem = (field: ListField, value: string) => {
    const trimmed = value.trim();
    if (!trimmed) return;
    updateData({ [field]: [...(stepsData[field] || []), trimmed] });
  };

  const removeListItem = (field: ListField, index: number) => {
    updateData({ [field]: (stepsData[field] || []).filter((_, idx) => idx !== index) });
  };

  const handleAddRule = () => { addListItem("businessRules", newRuleText); setNewRuleText(""); };
  const handleAddSuccessCriterion = () => { addListItem("successCriteria", newSuccessCriterionText); setNewSuccessCriterionText(""); };
  const handleAddOutOfScope = () => { addListItem("outOfScope", newOutOfScopeText); setNewOutOfScopeText(""); };

  // ----------------------------------------------------
  // REFERENCE FILE METHODS (subida/eliminación real contra el backend)
  // ----------------------------------------------------
  const [uploadingFiles, setUploadingFiles] = useState(false);

  const handleDragFile = (e: any) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") {
      setDragActive(true);
    } else if (e.type === "dragleave") {
      setDragActive(false);
    }
  };

  const handleDropFile = (e: any) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);

    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      uploadFiles(e.dataTransfer.files);
    }
  };

  const handleFileChange = (e: any) => {
    if (e.target.files && e.target.files[0]) {
      uploadFiles(e.target.files);
      e.target.value = "";
    }
  };

  const uploadFiles = async (files: FileList) => {
    setUploadingFiles(true);
    try {
      for (const file of Array.from(files)) {
        const uploaded = await api.proyectos.uploadAdjunto(project.id, file);
        setStepsData(prev => {
          const updated = { ...prev, attachments: [...(prev.attachments || []), uploaded] };
          onSave(updated);
          return updated;
        });
      }
    } catch {
      alert("No se pudo subir uno de los archivos. Intente nuevamente.");
    } finally {
      setUploadingFiles(false);
    }
  };

  const handleRemoveAttachment = async (id: string) => {
    try {
      await api.adjuntos.remove(id);
      setStepsData(prev => {
        const updated = { ...prev, attachments: (prev.attachments || []).filter(a => a.id !== id) };
        onSave(updated);
        return updated;
      });
    } catch {
      alert("No se pudo eliminar el adjunto.");
    }
  };

  // ----------------------------------------------------
  // RESULTADO 1 (DOCUMENTO) & RESULTADO 2 (PROMPT DE IA)
  // ----------------------------------------------------
  // El texto real de ambos entregables se genera en el backend
  // (requerimientos/services.py), que es la única fuente de verdad: así el
  // documento/prompt copiado siempre coincide con el que se puede descargar
  // vía "Exportar Contexto", sin mantener la misma plantilla duplicada en
  // dos lenguajes. La vista "Resultado 1" de abajo sigue siendo una
  // previsualización local instantánea (lee stepsData directamente) para
  // que la edición se sienta fluida; solo se llama al backend al copiar o
  // al ver el Prompt de IA, que sí necesita el texto final completo.

  const [promptText, setPromptText] = useState("");
  const [loadingPrompt, setLoadingPrompt] = useState(false);
  const [copyingDoc, setCopyingDoc] = useState(false);

  const fetchPrompt = async (perfil: AIProfile) => {
    setLoadingPrompt(true);
    try {
      const text = await api.proyectos.prompt(project.id, perfil);
      setPromptText(text);
    } catch {
      setPromptText("No se pudo generar el prompt. Intente nuevamente.");
    } finally {
      setLoadingPrompt(false);
    }
  };

  useEffect(() => {
    if (activeTab !== "resultado2") return;
    let cancelled = false;
    (async () => {
      await flushPendingSave(stepsData);
      if (!cancelled) await fetchPrompt(aiProfile);
    })();
    return () => { cancelled = true; };
    // Se refresca al entrar a la pestaña o cambiar de perfil; no en cada tecla
    // porque el editor no es visible mientras esta pestaña está activa.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, aiProfile]);

  const handleCopyDoc = async () => {
    setCopyingDoc(true);
    try {
      await flushPendingSave(stepsData);
      const markdown = await api.proyectos.documento(project.id);
      await navigator.clipboard.writeText(markdown);
      setCopiedDoc(true);
      setTimeout(() => setCopiedDoc(false), 2000);
    } catch {
      alert("No se pudo generar el documento para copiar. Intente nuevamente.");
    } finally {
      setCopyingDoc(false);
    }
  };

  const handleCopyPrompt = () => {
    navigator.clipboard.writeText(promptText);
    setCopiedPrompt(true);
    setTimeout(() => setCopiedPrompt(false), 2000);
  };

  const handleGenerarIA = async () => {
    setIaLoading(true);
    setIaError(null);
    try {
      await flushPendingSave(stepsData);
      const markdown = await api.proyectos.generarIA(project.id, iaTipo);
      setIaResultados((prev) => ({ ...prev, [iaTipo]: markdown }));
    } catch (err) {
      setIaError(extractErrorDetail(err, "No se pudo generar el entregable. Intente nuevamente."));
    } finally {
      setIaLoading(false);
    }
  };

  const handleAutocompletar = async () => {
    setCompletarLoading(true);
    try {
      await flushPendingSave(stepsData);
      const resultado = await api.proyectos.completarSecciones(project.id);
      if (Object.keys(resultado).length === 0) {
        alert("El documento ya está completo: no hay secciones de texto vacías para autocompletar.");
        return;
      }
      const seleccion: Record<string, boolean> = {};
      const editable: Record<string, string> = {};
      Object.entries(resultado).forEach(([clave, valor]) => {
        seleccion[clave] = true;
        editable[clave] = Array.isArray(valor) ? valor.join("\n") : valor;
      });
      setPropuestasSeleccionadas(seleccion);
      setPropuestasEditadas(editable);
      setShowCompletarModal(true);
    } catch (err) {
      alert(extractErrorDetail(err, "No se pudieron generar las propuestas. Intente nuevamente."));
    } finally {
      setCompletarLoading(false);
    }
  };

  const handleAplicarPropuestas = () => {
    const actualizacion: Record<string, string | string[]> = {};
    Object.entries(propuestasSeleccionadas).forEach(([clave, activo]) => {
      if (!activo) return;
      const texto = propuestasEditadas[clave] ?? "";
      actualizacion[clave] = CAMPOS_COMPLETAR_LISTA.has(clave)
        ? texto.split("\n").map((l) => l.trim()).filter(Boolean)
        : texto;
    });
    updateData(actualizacion as Partial<StepsData>);
    setShowCompletarModal(false);
  };

  const handleAutocompletarFlujo = async () => {
    setCompletarFlujoLoading(true);
    try {
      await flushPendingSave(stepsData);
      const propuesta = await api.proyectos.completarFlujo(project.id);
      if (!propuesta.nodes || propuesta.nodes.length === 0) {
        alert("No se pudo proponer un flujo (el proyecto ya tiene uno, o falta contexto suficiente).");
        return;
      }
      updateData({ businessFlow: { nodes: propuesta.nodes, edges: propuesta.edges } });
    } catch (err) {
      alert(extractErrorDetail(err, "No se pudo generar el flujo. Intente nuevamente."));
    } finally {
      setCompletarFlujoLoading(false);
    }
  };

  const handleCopyIa = () => {
    navigator.clipboard.writeText(iaResultados[iaTipo] || "");
    setCopiedIa(true);
    setTimeout(() => setCopiedIa(false), 2000);
  };

  return (
    <div className="space-y-6" id="wizard-full-screen-gatherer">
      
      {/* Top Banner Context Info */}
      <div className="bg-slate-900 text-white p-6 rounded-2xl border border-slate-800 shadow-md flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="text-[10px] bg-blue-600 font-bold px-2 py-0.5 rounded tracking-widest uppercase">
              REUNIÓN DE LEVANTAMIENTO (30 MIN)
            </span>
            <span className="text-xs text-slate-400">Contexto mínimo indispensable para desarrollo</span>
          </div>
          <h2 className="text-xl font-black mt-1 text-white">
            {stepsData.requirementName || "Nuevo Requerimiento Rápido"}
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Área: <span className="font-bold text-slate-200">{stepsData.requestingArea || "Logística"}</span> • Código: <span className="font-bold text-slate-200">{project.code}</span>
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {saveStatus !== "idle" && (
            <span className="text-[10px] text-slate-400 font-semibold flex items-center gap-1">
              {saveStatus === "saving" ? (
                <><Loader2 className="w-3 h-3 animate-spin" /> Guardando...</>
              ) : saveStatus === "error" ? (
                <span className="text-red-400 flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3" /> No se pudo guardar, reintente
                </span>
              ) : (
                <><CheckCircle className="w-3 h-3 text-emerald-400" /> Guardado</>
              )}
            </span>
          )}
          <button
            onClick={onBack}
            className="px-3.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-semibold cursor-pointer border border-slate-700 flex items-center gap-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Salir
          </button>
          <a
            href={api.proyectos.exportarContextoUrl(project.id)}
            className="px-3.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-semibold cursor-pointer border border-slate-700 flex items-center gap-1.5"
            title="Descarga un único context.md con todo el requerimiento y el prompt de IA"
          >
            <Download className="w-3.5 h-3.5" />
            Exportar Contexto
          </a>
          <a
            href={api.proyectos.documentoPdfUrl(project.id)}
            className="px-3.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-semibold cursor-pointer border border-slate-700 flex items-center gap-1.5"
            title="Descarga el documento de requerimientos en PDF"
          >
            <FileDown className="w-3.5 h-3.5" />
            Descargar PDF
          </a>
          <a
            href={api.proyectos.contextPackUrl(project.id)}
            className="px-3.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-semibold cursor-pointer border border-slate-700 flex items-center gap-1.5"
            title="Descarga un .zip con requirements.md, un prompt de IA por cada perfil, y AGENTS.md/permissions.md/project-memory.md para memoria viva entre sesiones de agentes"
          >
            <Archive className="w-3.5 h-3.5" />
            Context Pack (.zip)
          </a>
          <button
            onClick={handleAutocompletar}
            disabled={completarLoading}
            className="px-3.5 py-1.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 rounded-lg text-xs font-semibold cursor-pointer flex items-center gap-1.5"
            title="La IA revisa qué secciones de texto están vacías y propone contenido; usted aprueba antes de guardar"
          >
            {completarLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            {completarLoading ? "Analizando..." : "Autocompletar con IA"}
          </button>
        </div>
      </div>

      {/* Main Layout Grid split into:
          - Left Panel: Navigation + Editor Form
          - Right Panel: Autogenerated Live Preview (Document & Prompt) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        
        {/* Left column TOC Navigation (3 Columns) */}
        <div className="lg:col-span-3 space-y-4">
          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs sticky top-6">
            <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-3 px-1">
              Secciones del Requerimiento
            </h3>
            
            <nav className="space-y-1">
              {sectionsList.map((sect) => {
                const Icon = sect.icon;
                const isSelected = activeSection === sect.id;
                return (
                  <button
                    key={sect.id}
                    onClick={() => handleScrollToSection(sect.id)}
                    className={`w-full text-left px-3 py-2 rounded-lg text-xs font-semibold flex items-center gap-2.5 transition cursor-pointer ${
                      isSelected 
                        ? "bg-blue-50 text-blue-700 font-bold border-l-2 border-blue-600" 
                        : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                    }`}
                  >
                    <Icon className="w-4 h-4 text-slate-400 shrink-0" />
                    <span>{sect.label}</span>
                  </button>
                );
              })}
            </nav>

            <div className="mt-6 pt-4 border-t border-slate-100 space-y-2">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block px-1">
                Modo de Visualización
              </span>
              <div className="grid grid-cols-4 gap-1 bg-slate-50 p-1 rounded-lg border border-slate-200">
                <button
                  onClick={() => setActiveTab("editor")}
                  className={`text-[10px] font-bold py-1.5 rounded text-center transition cursor-pointer ${
                    activeTab === "editor" ? "bg-white text-blue-700 shadow-xs" : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  Editor
                </button>
                <button
                  onClick={() => setActiveTab("resultado1")}
                  className={`text-[10px] font-bold py-1.5 rounded text-center transition cursor-pointer ${
                    activeTab === "resultado1" ? "bg-white text-blue-700 shadow-xs" : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  Doc
                </button>
                <button
                  onClick={() => setActiveTab("resultado2")}
                  className={`text-[10px] font-bold py-1.5 rounded text-center transition cursor-pointer ${
                    activeTab === "resultado2" ? "bg-white text-blue-700 shadow-xs" : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  Prompt
                </button>
                <button
                  onClick={() => setActiveTab("resultado3")}
                  className={`text-[10px] font-bold py-1.5 rounded text-center transition cursor-pointer ${
                    activeTab === "resultado3" ? "bg-white text-blue-700 shadow-xs" : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  IA
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Center/Right Dynamic Panels (9 Columns total) */}
        <div className="lg:col-span-9 space-y-6">
          
          {/* Editor view (6 Sections Scrollable Form) */}
          {activeTab === "editor" && (
            <div className="space-y-6">
              
              {/* Section 1: Información General */}
              <div id="info-general" className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs scroll-mt-6">
                <div className="flex items-center gap-2 mb-4 pb-2 border-b border-slate-100">
                  <FileText className="w-5 h-5 text-blue-600" />
                  <h3 className="text-base font-bold text-slate-900">1. Información General</h3>
                </div>
                
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="md:col-span-2">
                    <label className="block text-xs font-bold text-slate-700 mb-1 uppercase tracking-wider">
                      Nombre del Requerimiento / Iniciativa *
                    </label>
                    <input 
                      type="text" 
                      value={stepsData.requirementName}
                      onChange={(e) => updateData({ requirementName: e.target.value })}
                      placeholder="Ej. Control de Merma en Hornos"
                      className="w-full bg-slate-50 border border-slate-200 focus:bg-white text-sm px-3 py-2 rounded-lg focus:ring-1 focus:ring-blue-500 focus:outline-none transition"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1 uppercase tracking-wider">
                      Área Solicitante *
                    </label>
                    <input 
                      type="text" 
                      value={stepsData.requestingArea}
                      onChange={(e) => updateData({ requestingArea: e.target.value })}
                      placeholder="Ej. Producción / Logística"
                      className="w-full bg-slate-50 border border-slate-200 focus:bg-white text-sm px-3 py-2 rounded-lg focus:ring-1 focus:ring-blue-500 focus:outline-none transition"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1 uppercase tracking-wider">
                      Líder / Responsable del Negocio *
                    </label>
                    <select
                      value={stepsData.responsiblePersonId ?? ""}
                      onChange={(e) => updateData({ responsiblePersonId: e.target.value || null })}
                      className="w-full bg-slate-50 border border-slate-200 focus:bg-white text-sm px-3 py-2 rounded-lg focus:ring-1 focus:ring-blue-500 focus:outline-none transition"
                    >
                      <option value="">Seleccione un colaborador...</option>
                      {usersList.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1 uppercase tracking-wider">
                      Prioridad Técnica *
                    </label>
                    <select 
                      value={stepsData.priority}
                      onChange={(e) => updateData({ priority: e.target.value as PriorityType })}
                      className="w-full bg-slate-50 border border-slate-200 text-sm px-3 py-2 rounded-lg focus:ring-1 focus:ring-blue-500 focus:outline-none transition"
                    >
                      <option value="Baja">Baja</option>
                      <option value="Media">Media</option>
                      <option value="Alta">Alta</option>
                      <option value="Crítica">Crítica</option>
                    </select>
                  </div>

                  <div className="md:col-span-2">
                    <label className="block text-xs font-bold text-slate-700 mb-1 uppercase tracking-wider">
                      Objetivo de la Solución (¿Qué se espera que haga el software?) *
                    </label>
                    <textarea 
                      rows={3}
                      value={stepsData.objective}
                      onChange={(e) => updateData({ objective: e.target.value })}
                      placeholder="Escriba de forma concisa el alcance operativo que cubrirá la solución técnica."
                      className="w-full bg-slate-50 border border-slate-200 focus:bg-white text-sm p-3 rounded-lg focus:ring-1 focus:ring-blue-500 focus:outline-none transition resize-none"
                    />
                  </div>
                </div>
              </div>

              {/* Section 2: El Problema */}
              <div id="problema" className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs scroll-mt-6">
                <div className="flex items-center gap-2 mb-4 pb-2 border-b border-slate-100">
                  <AlertTriangle className="w-5 h-5 text-amber-500" />
                  <h3 className="text-base font-bold text-slate-900">2. Diagnóstico del Problema</h3>
                </div>

                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1 uppercase tracking-wider">
                      ¿Qué sucede actualmente? (Situación Operativa Hoy)
                    </label>
                    <textarea 
                      rows={2}
                      value={stepsData.currentSituation}
                      onChange={(e) => updateData({ currentSituation: e.target.value })}
                      placeholder="Describe la forma manual o el proceso actual (Ej: hojas excel, correos físicos, etc.)"
                      className="w-full bg-slate-50 border border-slate-200 focus:bg-white text-sm p-3 rounded-lg focus:ring-1 focus:ring-blue-500 focus:outline-none transition resize-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1 uppercase tracking-wider">
                      ¿Qué problema o falla crítica existe? (El cuello de botella)
                    </label>
                    <textarea 
                      rows={2}
                      value={stepsData.existingProblem}
                      onChange={(e) => updateData({ existingProblem: e.target.value })}
                      placeholder="Describe el error, la lentitud o el riesgo operacional (Ej: demoras de 4 horas, pérdidas de material, etc.)"
                      className="w-full bg-slate-50 border border-slate-200 focus:bg-white text-sm p-3 rounded-lg focus:ring-1 focus:ring-blue-500 focus:outline-none transition resize-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1 uppercase tracking-wider">
                      ¿Qué espera obtener concretamente el usuario? (Resultado Directo)
                    </label>
                    <textarea 
                      rows={2}
                      value={stepsData.expectedOutcome}
                      onChange={(e) => updateData({ expectedOutcome: e.target.value })}
                      placeholder="Indique el indicador de éxito (Ej: bajar despacho a 45 minutos, alertas automáticas, etc.)"
                      className="w-full bg-slate-50 border border-slate-200 focus:bg-white text-sm p-3 rounded-lg focus:ring-1 focus:ring-blue-500 focus:outline-none transition resize-none"
                    />
                  </div>
                </div>
              </div>

              {/* Section 3: Flujo del Negocio Visual Editor */}
              <div id="flujo" className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs scroll-mt-6">
                <div className="flex items-center justify-between gap-4 mb-4 pb-2 border-b border-slate-100">
                  <div className="flex items-center gap-2">
                    <Layers className="w-5 h-5 text-indigo-600" />
                    <div>
                      <h3 className="text-base font-bold text-slate-900">3. Flujo del Negocio</h3>
                      <p className="text-[11px] text-slate-400 font-medium">Arrastra o dibuja pasos del flujo para guiar al desarrollador.</p>
                    </div>
                  </div>
                  
                  {/* Quick Add node bar */}
                  <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-lg border border-slate-200">
                    <button 
                      onClick={() => handleAddNode("start")}
                      className="px-2.5 py-1 bg-white hover:bg-slate-50 border border-slate-200 text-[10px] font-bold rounded cursor-pointer shadow-xs"
                      title="Agregar Inicio"
                    >
                      + Inicio
                    </button>
                    <button 
                      onClick={() => handleAddNode("activity")}
                      className="px-2.5 py-1 bg-white hover:bg-slate-50 border border-slate-200 text-[10px] font-bold rounded cursor-pointer shadow-xs"
                      title="Agregar Actividad"
                    >
                      + Paso
                    </button>
                    <button 
                      onClick={() => handleAddNode("decision")}
                      className="px-2.5 py-1 bg-white hover:bg-slate-50 border border-slate-200 text-[10px] font-bold rounded cursor-pointer shadow-xs"
                      title="Agregar Decisión"
                    >
                      + Decisión
                    </button>
                    <button
                      onClick={() => handleAddNode("end")}
                      className="px-2.5 py-1 bg-white hover:bg-slate-50 border border-slate-200 text-[10px] font-bold rounded cursor-pointer shadow-xs"
                      title="Agregar Fin"
                    >
                      + Fin
                    </button>
                    {(stepsData.businessFlow?.nodes || []).length === 0 && (
                      <button
                        onClick={handleAutocompletarFlujo}
                        disabled={completarFlujoLoading}
                        className="px-2.5 py-1 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 text-[10px] font-bold rounded cursor-pointer shadow-xs flex items-center gap-1"
                        title="La IA propone los pasos y transiciones; usted los ajusta arrastrando los nodos"
                      >
                        {completarFlujoLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                        Autocompletar con IA
                      </button>
                    )}
                  </div>
                </div>

                {/* SVG Canvas Visualizer */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-stretch">
                  
                  {/* Canvas (8 Columns) */}
                  <div className="md:col-span-8 space-y-2">
                    <div 
                      ref={canvasRef}
                      onMouseMove={handleCanvasMouseMove}
                      onMouseUp={handleCanvasMouseUp}
                      onMouseLeave={handleCanvasMouseUp}
                      className="w-full h-[320px] bg-slate-50 border border-slate-200 rounded-xl relative overflow-hidden select-none cursor-default"
                      style={{ backgroundImage: "radial-gradient(#e2e8f0 1.5px, transparent 1.5px)", backgroundSize: "20px 20px" }}
                    >
                      <svg className="absolute inset-0 w-full h-full pointer-events-none">
                        <defs>
                          <marker id="arrow" viewBox="0 0 10 10" refX="28" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                            <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b" />
                          </marker>
                        </defs>
                        
                        {/* Render Edges / Transitions */}
                        {(stepsData.businessFlow?.edges || []).map((edge) => {
                          const from = stepsData.businessFlow.nodes.find(n => n.id === edge.from);
                          const to = stepsData.businessFlow.nodes.find(n => n.id === edge.to);
                          if (!from || !to) return null;
                          
                          // Calculate mid point for label
                          const mx = (from.x + to.x) / 2;
                          const my = (from.y + to.y) / 2;

                          return (
                            <g key={edge.id}>
                              <line 
                                x1={from.x} 
                                y1={from.y} 
                                x2={to.x} 
                                y2={to.y} 
                                stroke="#94a3b8" 
                                strokeWidth="2" 
                                markerEnd="url(#arrow)" 
                              />
                              {edge.label && (
                                <g transform={`translate(${mx}, ${my})`}>
                                  <rect 
                                    x="-30" 
                                    y="-10" 
                                    width="60" 
                                    height="20" 
                                    rx="4" 
                                    fill="white" 
                                    stroke="#cbd5e1" 
                                    strokeWidth="1" 
                                  />
                                  <text 
                                    textAnchor="middle" 
                                    alignmentBaseline="central" 
                                    fontSize="9" 
                                    fontWeight="bold" 
                                    fill="#475569"
                                    y="1"
                                  >
                                    {edge.label}
                                  </text>
                                </g>
                              )}
                            </g>
                          );
                        })}
                      </svg>

                      {/* Render Nodes as Dragable HTML Divs inside the Relative Box */}
                      {(stepsData.businessFlow?.nodes || []).map((node) => {
                        const isSelected = selectedNodeId === node.id;
                        
                        // Style depending on type
                        let shapeStyle = "rounded-lg";
                        let borderStyle = "border-slate-300 bg-white text-slate-800";
                        if (node.type === "start") {
                          shapeStyle = "rounded-full";
                          borderStyle = "border-emerald-200 bg-emerald-50 text-emerald-800";
                        } else if (node.type === "end") {
                          shapeStyle = "rounded-full";
                          borderStyle = "border-rose-200 bg-rose-50 text-rose-800";
                        } else if (node.type === "decision") {
                          shapeStyle = "rotate-45";
                          borderStyle = "border-amber-200 bg-amber-50 text-amber-800";
                        }

                        return (
                          <div
                            key={node.id}
                            onMouseDown={(e) => handleNodeMouseDown(e, node.id)}
                            style={{ 
                              left: node.x, 
                              top: node.y, 
                              transform: "translate(-50%, -50%)" 
                            }}
                            className={`absolute select-none cursor-grab active:cursor-grabbing px-3 py-1.5 text-[11px] font-bold border-2 flex flex-col items-center shadow-xs transition-shadow hover:shadow-md ${shapeStyle} ${borderStyle} ${
                              isSelected ? "ring-2 ring-blue-500 border-blue-500 z-10" : ""
                            }`}
                          >
                            {/* Inside Diamond text hack to prevent rotated texts */}
                            <div className={node.type === "decision" ? "-rotate-45 text-center text-[10px]" : "text-center"}>
                              {node.label}
                            </div>
                          </div>
                        );
                      })}

                      {/* Canvas Empty state indicator */}
                      {(!stepsData.businessFlow || stepsData.businessFlow.nodes.length === 0) && (
                        <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-400 p-6 pointer-events-none text-center">
                          <Move className="w-8 h-8 text-slate-300 mb-1" />
                          <p className="text-xs font-semibold">Lienzo Vacío</p>
                          <p className="text-[10px] text-slate-400 max-w-xs">Haga clic en los botones de arriba para insertar pasos de Inicio, Actividades, Decisiones o Fin.</p>
                        </div>
                      )}
                    </div>
                    <span className="text-[10px] text-slate-400 block px-1">
                      * Arrastre los nodos para reordenarlos visualmente. Haga clic en un nodo para seleccionarlo y editarlo.
                    </span>
                  </div>

                  {/* Inspector / Tool Box (4 Columns) */}
                  <div className="md:col-span-4 bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-col justify-between">
                    <div className="space-y-4">
                      <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider block border-b border-slate-200 pb-1.5">
                        Propiedades y Conectores
                      </span>

                      {/* Connection builder tool */}
                      <div className="space-y-2 bg-white p-2.5 border border-slate-200 rounded-lg">
                        <span className="text-[9px] font-bold text-slate-500 uppercase tracking-widest block flex items-center gap-1">
                          <Link2 className="w-3 h-3 text-blue-500" />
                          Crear Conexión (Línea)
                        </span>
                        
                        <div className="space-y-1.5">
                          <select 
                            value={fromNodeId}
                            onChange={(e) => setFromNodeId(e.target.value)}
                            className="w-full bg-slate-50 border border-slate-200 text-[10px] p-1.5 rounded focus:outline-none focus:ring-1 focus:ring-blue-500"
                          >
                            <option value="">De (Origen)...</option>
                            {(stepsData.businessFlow?.nodes || []).map(n => (
                              <option key={n.id} value={n.id}>{n.label}</option>
                            ))}
                          </select>

                          <select 
                            value={toNodeId}
                            onChange={(e) => setToNodeId(e.target.value)}
                            className="w-full bg-slate-50 border border-slate-200 text-[10px] p-1.5 rounded focus:outline-none focus:ring-1 focus:ring-blue-500"
                          >
                            <option value="">Hacia (Destino)...</option>
                            {(stepsData.businessFlow?.nodes || []).map(n => (
                              <option key={n.id} value={n.id}>{n.label}</option>
                            ))}
                          </select>

                          <input 
                            type="text"
                            placeholder="Etiqueta de decisión (Ej: Sí, No)"
                            value={edgeLabel}
                            onChange={(e) => setEdgeLabel(e.target.value)}
                            className="w-full bg-slate-50 border border-slate-200 text-[10px] px-2 py-1 rounded focus:outline-none focus:ring-1 focus:ring-blue-500"
                          />
                        </div>

                        <button
                          onClick={handleAddEdge}
                          disabled={!fromNodeId || !toNodeId}
                          className="w-full py-1 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded text-[10px] cursor-pointer disabled:opacity-40 transition shadow-xs"
                        >
                          Conectar Pasos
                        </button>
                      </div>

                      {/* Selected Node Inspector */}
                      {selectedNodeId ? (
                        (() => {
                          const node = stepsData.businessFlow.nodes.find(n => n.id === selectedNodeId);
                          if (!node) return null;
                          return (
                            <div className="space-y-2 bg-white p-2.5 border border-slate-200 rounded-lg">
                              <div className="flex justify-between items-center">
                                <span className="text-[9px] font-bold text-slate-500 uppercase tracking-widest">
                                  Editar Nodo Seleccionado
                                </span>
                                <button 
                                  onClick={() => handleRemoveNode(node.id)}
                                  className="text-red-500 hover:text-red-700 p-0.5"
                                  title="Borrar nodo"
                                >
                                  <Trash className="w-3.5 h-3.5" />
                                </button>
                              </div>
                              
                              <div className="space-y-1.5">
                                <input 
                                  type="text"
                                  value={node.label}
                                  onChange={(e) => handleUpdateNodeLabel(node.id, e.target.value)}
                                  className="w-full bg-slate-50 border border-slate-200 text-[11px] font-bold px-2 py-1 rounded focus:outline-none focus:ring-1 focus:ring-blue-500"
                                />
                                <input 
                                  type="text"
                                  placeholder="Pequeña descripción"
                                  value={node.description || ""}
                                  onChange={(e) => handleUpdateNodeLabel(node.id, node.label, e.target.value)}
                                  className="w-full bg-slate-50 border border-slate-200 text-[10px] px-2 py-1 rounded focus:outline-none focus:ring-1 focus:ring-blue-500"
                                />
                              </div>
                            </div>
                          );
                        })()
                      ) : (
                        <div className="bg-blue-50 p-3 rounded-lg border border-blue-100/60 text-center text-[10px] text-blue-800">
                          Haga clic en cualquier nodo para modificar su nombre o eliminarlo.
                        </div>
                      )}
                    </div>

                    {/* Quick edge list deletion */}
                    {stepsData.businessFlow?.edges && stepsData.businessFlow.edges.length > 0 && (
                      <div className="mt-4 pt-3 border-t border-slate-200 max-h-[100px] overflow-y-auto space-y-1.5">
                        <span className="text-[9px] font-bold text-slate-400 uppercase tracking-widest block">
                          Lista de Conexiones
                        </span>
                        {stepsData.businessFlow.edges.map((e) => {
                          const from = stepsData.businessFlow.nodes.find(n => n.id === e.from);
                          const to = stepsData.businessFlow.nodes.find(n => n.id === e.to);
                          return (
                            <div key={e.id} className="flex justify-between items-center text-[9px] bg-white p-1 px-1.5 border border-slate-100 rounded text-slate-600">
                              <span className="truncate max-w-[110px]">
                                {from?.label || "?"} → {to?.label || "?"} {e.label ? `(${e.label})` : ""}
                              </span>
                              <button 
                                onClick={() => handleRemoveEdge(e.id)}
                                className="text-slate-400 hover:text-red-500"
                              >
                                <Trash className="w-3 h-3" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                </div>
              </div>

              {/* Section 4: Referencias */}
              <div id="referencias" className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs scroll-mt-6">
                <div className="flex items-center gap-2 mb-4 pb-2 border-b border-slate-100">
                  <Link2 className="w-5 h-5 text-teal-600" />
                  <h3 className="text-base font-bold text-slate-900">4. Referencias y Adjuntos Centralizados</h3>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
                  
                  {/* File Upload drag-and-drop zone */}
                  <div 
                    onDragEnter={handleDragFile}
                    onDragOver={handleDragFile}
                    onDragLeave={handleDragFile}
                    onDrop={handleDropFile}
                    className={`border-2 border-dashed rounded-xl p-6 text-center transition flex flex-col items-center justify-center cursor-pointer ${
                      dragActive ? "border-blue-500 bg-blue-50/45" : "border-slate-200 hover:border-slate-300 bg-slate-50/50"
                    }`}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {uploadingFiles ? <Loader2 className="w-8 h-8 text-blue-500 mb-2 animate-spin" /> : <Upload className="w-8 h-8 text-slate-400 mb-2" />}
                    <p className="text-xs font-bold text-slate-700">{uploadingFiles ? "Subiendo archivo..." : "Arrastre archivos aquí o haga clic para subir"}</p>
                    <p className="text-[10px] text-slate-400 mt-1">Soporte para mockups, imágenes, PDFs, Excel, Videos.</p>
                    <input 
                      ref={fileInputRef}
                      type="file" 
                      multiple 
                      className="hidden" 
                      onChange={handleFileChange}
                    />
                  </div>

                  {/* Uploaded File List */}
                  <div className="space-y-2">
                    <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider block">
                      Archivos de Referencia ({stepsData.attachments?.length || 0})
                    </span>
                    
                    <div className="space-y-2 max-h-[140px] overflow-y-auto pr-1">
                      {(stepsData.attachments || []).map((att) => (
                        <div 
                          key={att.id}
                          className="flex justify-between items-center bg-slate-50 border border-slate-200 p-2.5 rounded-lg text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-bold text-slate-800 truncate" title={att.name}>{att.name}</p>
                            <p className="text-[9px] text-slate-400 mt-0.5">{att.type} • {att.size} • Subido: {att.uploadedAt}</p>
                          </div>
                          <button 
                            onClick={(e) => { e.stopPropagation(); handleRemoveAttachment(att.id); }}
                            className="text-slate-400 hover:text-red-500 p-1"
                            title="Remover adjunto"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ))}

                      {(!stepsData.attachments || stepsData.attachments.length === 0) && (
                        <p className="text-xs text-slate-400 italic text-center py-6 bg-slate-50 border border-dashed border-slate-100 rounded-lg">
                          No hay referencias ni archivos adjuntos de diseño.
                        </p>
                      )}
                    </div>
                  </div>

                </div>
              </div>

              {/* Section 5: Reglas de Negocio (Simplified List) */}
              <div id="reglas" className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs scroll-mt-6">
                <div className="flex items-center gap-2 mb-4 pb-2 border-b border-slate-100">
                  <Code className="w-5 h-5 text-slate-800" />
                  <h3 className="text-base font-bold text-slate-900">5. Reglas de Negocio Relevantes</h3>
                </div>

                <div className="space-y-4">
                  {/* Inline rule adder */}
                  <div className="flex gap-2">
                    <input 
                      type="text" 
                      value={newRuleText}
                      onChange={(e) => setNewRuleText(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") { handleAddRule(); } }}
                      placeholder="Ej. Solo el supervisor de logística puede reasignar un muelle ya reservado."
                      className="flex-1 bg-slate-50 border border-slate-200 focus:bg-white text-xs px-3 py-2 rounded-lg focus:ring-1 focus:ring-blue-500 focus:outline-none transition"
                    />
                    <button 
                      onClick={handleAddRule}
                      className="px-3 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-lg flex items-center gap-1 cursor-pointer transition shadow-xs"
                    >
                      <Plus className="w-4 h-4" />
                      Agregar
                    </button>
                  </div>

                  {/* List of active rules */}
                  <div className="space-y-2">
                    {(stepsData.businessRules || []).map((rule, index) => (
                      <div 
                        key={index}
                        className="flex justify-between items-start gap-4 p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs"
                      >
                        <div className="flex gap-2 min-w-0">
                          <span className="font-mono font-bold text-blue-600 shrink-0">#{index+1}</span>
                          <p className="text-slate-800 leading-normal">{rule}</p>
                        </div>
                        <button
                          onClick={() => removeListItem("businessRules", index)}
                          className="text-slate-400 hover:text-red-500 p-0.5 shrink-0"
                        >
                          <Trash className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}

                    {(!stepsData.businessRules || stepsData.businessRules.length === 0) && (
                      <p className="text-xs text-slate-400 italic text-center py-6 bg-slate-50 border border-dashed border-slate-100 rounded-lg">
                        Registre reglas de validación indispensables para el desarrollo de software.
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Section 6: Criterios de Éxito */}
              <div id="criterios-exito" className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs scroll-mt-6">
                <div className="flex items-center gap-2 mb-4 pb-2 border-b border-slate-100">
                  <Target className="w-5 h-5 text-emerald-600" />
                  <div>
                    <h3 className="text-base font-bold text-slate-900">6. Criterios de Éxito</h3>
                    <p className="text-[11px] text-slate-400 font-medium">¿Cómo va a saber, sin ayuda de un técnico, que esto quedó resuelto? Piense en resultados que usted mismo pueda verificar.</p>
                  </div>
                </div>

                <div className="space-y-4">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newSuccessCriterionText}
                      onChange={(e) => setNewSuccessCriterionText(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") { handleAddSuccessCriterion(); } }}
                      placeholder="Ej. El reporte de despachos sale en menos de 5 minutos."
                      className="flex-1 bg-slate-50 border border-slate-200 focus:bg-white text-xs px-3 py-2 rounded-lg focus:ring-1 focus:ring-emerald-500 focus:outline-none transition"
                    />
                    <button
                      onClick={handleAddSuccessCriterion}
                      className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-lg flex items-center gap-1 cursor-pointer transition shadow-xs"
                    >
                      <Plus className="w-4 h-4" />
                      Agregar
                    </button>
                  </div>

                  <div className="space-y-2">
                    {(stepsData.successCriteria || []).map((criterion, index) => (
                      <div
                        key={index}
                        className="flex justify-between items-start gap-4 p-3 bg-emerald-50/50 border border-emerald-100 rounded-lg text-xs"
                      >
                        <div className="flex gap-2 min-w-0">
                          <Target className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                          <p className="text-slate-800 leading-normal">{criterion}</p>
                        </div>
                        <button
                          onClick={() => removeListItem("successCriteria", index)}
                          className="text-slate-400 hover:text-red-500 p-0.5 shrink-0"
                        >
                          <Trash className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}

                    {(!stepsData.successCriteria || stepsData.successCriteria.length === 0) && (
                      <p className="text-xs text-slate-400 italic text-center py-6 bg-slate-50 border border-dashed border-slate-100 rounded-lg">
                        Sin criterios de éxito todavía. Sin al menos uno, será difícil saber cuándo el desarrollo está realmente terminado.
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Section 7: Fuera de Alcance */}
              <div id="fuera-alcance" className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs scroll-mt-6">
                <div className="flex items-center gap-2 mb-4 pb-2 border-b border-slate-100">
                  <Ban className="w-5 h-5 text-rose-600" />
                  <div>
                    <h3 className="text-base font-bold text-slate-900">7. Fuera de Alcance</h3>
                    <p className="text-[11px] text-slate-400 font-medium">¿Qué NO debe hacer esta solución, aunque esté relacionado? Esto evita que el equipo de desarrollo construya de más.</p>
                  </div>
                </div>

                <div className="space-y-4">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newOutOfScopeText}
                      onChange={(e) => setNewOutOfScopeText(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") { handleAddOutOfScope(); } }}
                      placeholder="Ej. No incluye la facturación ni el cobro al transportista."
                      className="flex-1 bg-slate-50 border border-slate-200 focus:bg-white text-xs px-3 py-2 rounded-lg focus:ring-1 focus:ring-rose-500 focus:outline-none transition"
                    />
                    <button
                      onClick={handleAddOutOfScope}
                      className="px-3 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-lg flex items-center gap-1 cursor-pointer transition shadow-xs"
                    >
                      <Plus className="w-4 h-4" />
                      Agregar
                    </button>
                  </div>

                  <div className="space-y-2">
                    {(stepsData.outOfScope || []).map((item, index) => (
                      <div
                        key={index}
                        className="flex justify-between items-start gap-4 p-3 bg-rose-50/50 border border-rose-100 rounded-lg text-xs"
                      >
                        <div className="flex gap-2 min-w-0">
                          <Ban className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                          <p className="text-slate-800 leading-normal">{item}</p>
                        </div>
                        <button
                          onClick={() => removeListItem("outOfScope", index)}
                          className="text-slate-400 hover:text-red-500 p-0.5 shrink-0"
                        >
                          <Trash className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}

                    {(!stepsData.outOfScope || stepsData.outOfScope.length === 0) && (
                      <p className="text-xs text-slate-400 italic text-center py-6 bg-slate-50 border border-dashed border-slate-100 rounded-lg">
                        Sin exclusiones registradas todavía. Es opcional, pero ayuda a que el desarrollo no se desvíe del pedido original.
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Section 8: Contexto Técnico (Opcional, para el equipo técnico) */}
              <div id="contexto-tecnico" className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs scroll-mt-6">
                <div className="flex items-center gap-2 mb-4 pb-2 border-b border-slate-100">
                  <Wrench className="w-5 h-5 text-slate-500" />
                  <div>
                    <h3 className="text-base font-bold text-slate-900">8. Contexto Técnico <span className="text-slate-400 font-semibold">(Opcional)</span></h3>
                    <p className="text-[11px] text-slate-400 font-medium">Espacio para el analista o líder técnico de la reunión, no para el usuario de negocio. Sistema/repositorio destino, integraciones existentes, restricciones conocidas.</p>
                  </div>
                </div>

                <textarea
                  rows={3}
                  value={stepsData.technicalContext}
                  onChange={(e) => updateData({ technicalContext: e.target.value })}
                  placeholder="Ej. Se integra con el ERP SAP vía API REST existente. Usar el mismo stack del Portal de Sistemas (Django + React)."
                  className="w-full bg-slate-50 border border-slate-200 focus:bg-white text-sm p-3 rounded-lg focus:ring-1 focus:ring-blue-500 focus:outline-none transition resize-none"
                />

                <div className="mt-4 pt-4 border-t border-slate-100">
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1">
                    Convención de Permisos <span className="text-slate-400 font-semibold normal-case">(opcional)</span>
                  </label>
                  <p className="text-[11px] text-slate-400 font-medium mb-2">
                    Se define una sola vez y se incluye en AGENTS.md, permissions.md y los prompts de IA, para que
                    cualquier agente de código nombre los permisos de forma consistente.
                  </p>
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {["[modulo].[accion]", "PERM_[MODULO]_[ACCION]", "ROLE_[MODULO]_[ACCION]"].map((preset) => (
                      <button
                        key={preset}
                        onClick={() => updateData({ permissionConvention: preset })}
                        className={`px-2.5 py-1 text-[10px] font-bold rounded border cursor-pointer transition ${
                          stepsData.permissionConvention === preset
                            ? "bg-blue-600 text-white border-blue-600"
                            : "bg-white hover:bg-slate-50 border-slate-200 text-slate-600"
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    value={stepsData.permissionConvention}
                    onChange={(e) => updateData({ permissionConvention: e.target.value })}
                    placeholder="Ej. [modulo].[accion]"
                    className="w-full bg-slate-50 border border-slate-200 focus:bg-white text-sm p-2.5 rounded-lg focus:ring-1 focus:ring-blue-500 focus:outline-none transition"
                  />
                </div>
              </div>

              {/* Section 9: Observaciones */}
              <div id="observaciones" className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs scroll-mt-6">
                <div className="flex items-center gap-2 mb-4 pb-2 border-b border-slate-100">
                  <HelpCircle className="w-5 h-5 text-slate-500" />
                  <h3 className="text-base font-bold text-slate-900">9. Observaciones Adicionales</h3>
                </div>

                <textarea 
                  rows={4}
                  value={stepsData.observations}
                  onChange={(e) => updateData({ observations: e.target.value })}
                  placeholder="Espacio libre para comentarios técnicos del analista o detalles adicionales relevantes para el equipo de desarrollo..."
                  className="w-full bg-slate-50 border border-slate-200 focus:bg-white text-sm p-3 rounded-lg focus:ring-1 focus:ring-blue-500 focus:outline-none transition resize-none"
                />
              </div>

            </div>
          )}

          {/* Resultado 1: Beautiful organized SRS Document */}
          {activeTab === "resultado1" && (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-4">
              <div className="flex justify-between items-center pb-3 border-b border-slate-100">
                <div>
                  <h3 className="text-base font-bold text-slate-900 flex items-center gap-1.5">
                    <FileOutput className="w-5 h-5 text-blue-600" />
                    Resultado 1: Documento de Requisitos
                  </h3>
                  <p className="text-xs text-slate-400">Layout claro y organizado para cualquier desarrollador.</p>
                </div>
                <button
                  onClick={handleCopyDoc}
                  disabled={copyingDoc}
                  className="flex items-center gap-1 bg-slate-100 hover:bg-slate-200 disabled:opacity-60 text-slate-700 font-bold text-xs px-3 py-1.5 rounded-lg cursor-pointer transition border border-slate-200"
                >
                  {copyingDoc ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Clipboard className="w-3.5 h-3.5" />}
                  {copiedDoc ? "¡Copiado!" : "Copiar Markdown"}
                </button>
              </div>

              {/* Render Styled Document Preview */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-6 overflow-y-auto max-h-[600px] text-slate-800 prose prose-slate max-w-none text-xs leading-relaxed space-y-4">
                <div className="text-center border-b border-slate-200 pb-4">
                  <span className="font-mono text-[9px] bg-blue-100 text-blue-800 px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider">
                    REQUERIMIENTO OFICIAL TECNOGLASS
                  </span>
                  <h2 className="text-base font-black text-slate-900 mt-1.5 uppercase">
                    {stepsData.requirementName || "Iniciativa de Software Sin Nombre"}
                  </h2>
                  <p className="text-[10px] text-slate-400 font-medium">
                    Área: {stepsData.requestingArea || "No definida"} • Responsable: {stepsData.responsiblePersonName || "No definido"}
                  </p>
                </div>

                <div className="space-y-3">
                  <h4 className="font-bold text-slate-900 uppercase tracking-wide text-xs border-l-2 border-blue-500 pl-2">
                    1. Información General
                  </h4>
                  <p><strong>Objetivo Principal:</strong> {stepsData.objective || <span className="text-slate-300 italic">No redactado</span>}</p>
                </div>

                <div className="space-y-3">
                  <h4 className="font-bold text-slate-900 uppercase tracking-wide text-xs border-l-2 border-blue-500 pl-2">
                    2. Diagnóstico del Problema
                  </h4>
                  <p><strong>Situación Actual:</strong> {stepsData.currentSituation || <span className="text-slate-300 italic">No especificado</span>}</p>
                  <p><strong>Falla o Cuello de Botella:</strong> {stepsData.existingProblem || <span className="text-slate-300 italic">No especificado</span>}</p>
                  <p><strong>Resultado Esperado:</strong> {stepsData.expectedOutcome || <span className="text-slate-300 italic">No especificado</span>}</p>
                </div>

                <div className="space-y-3">
                  <h4 className="font-bold text-slate-900 uppercase tracking-wide text-xs border-l-2 border-blue-500 pl-2">
                    3. Flujo del Negocio
                  </h4>
                  <ul className="list-disc pl-5 space-y-1">
                    {(stepsData.businessFlow?.nodes || []).map((n) => (
                      <li key={n.id}>
                        <span className="font-mono text-[10px] bg-slate-100 text-slate-600 px-1 py-0.5 rounded font-bold uppercase mr-1">
                          {n.type}
                        </span>
                        <strong>{n.label}</strong> {n.description ? ` - ${n.description}` : ""}
                      </li>
                    ))}
                    {(!stepsData.businessFlow || stepsData.businessFlow.nodes.length === 0) && (
                      <li className="text-slate-300 italic">No se ha dibujado el flujo operativo todavía.</li>
                    )}
                  </ul>
                </div>

                <div className="space-y-3">
                  <h4 className="font-bold text-slate-900 uppercase tracking-wide text-xs border-l-2 border-blue-500 pl-2">
                    4. Referencias y Mockups
                  </h4>
                  <ul className="list-disc pl-5 space-y-1">
                    {(stepsData.attachments || []).map((att) => (
                      <li key={att.id}>{att.name} ({att.type} - {att.size})</li>
                    ))}
                    {(!stepsData.attachments || stepsData.attachments.length === 0) && (
                      <li className="text-slate-300 italic">Sin archivos de referencia adjuntos.</li>
                    )}
                  </ul>
                </div>

                <div className="space-y-3">
                  <h4 className="font-bold text-slate-900 uppercase tracking-wide text-xs border-l-2 border-blue-500 pl-2">
                    5. Reglas de Negocio
                  </h4>
                  <ol className="list-decimal pl-5 space-y-1.5">
                    {(stepsData.businessRules || []).map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                    {(!stepsData.businessRules || stepsData.businessRules.length === 0) && (
                      <li className="text-slate-300 italic">Ninguna regla registrada todavía.</li>
                    )}
                  </ol>
                </div>

                <div className="space-y-3">
                  <h4 className="font-bold text-slate-900 uppercase tracking-wide text-xs border-l-2 border-emerald-500 pl-2">
                    6. Criterios de Éxito
                  </h4>
                  <ol className="list-decimal pl-5 space-y-1.5">
                    {(stepsData.successCriteria || []).map((c, i) => (
                      <li key={i}>{c}</li>
                    ))}
                    {(!stepsData.successCriteria || stepsData.successCriteria.length === 0) && (
                      <li className="text-slate-300 italic">Sin criterios de éxito registrados todavía.</li>
                    )}
                  </ol>
                </div>

                <div className="space-y-3">
                  <h4 className="font-bold text-slate-900 uppercase tracking-wide text-xs border-l-2 border-rose-500 pl-2">
                    7. Fuera de Alcance
                  </h4>
                  <ul className="list-disc pl-5 space-y-1">
                    {(stepsData.outOfScope || []).map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                    {(!stepsData.outOfScope || stepsData.outOfScope.length === 0) && (
                      <li className="text-slate-300 italic">Sin exclusiones registradas.</li>
                    )}
                  </ul>
                </div>

                {stepsData.technicalContext?.trim() && (
                  <div className="space-y-3">
                    <h4 className="font-bold text-slate-900 uppercase tracking-wide text-xs border-l-2 border-slate-400 pl-2">
                      8. Contexto Técnico
                    </h4>
                    <p className="whitespace-pre-line">{stepsData.technicalContext}</p>
                  </div>
                )}

                <div className="space-y-3">
                  <h4 className="font-bold text-slate-900 uppercase tracking-wide text-xs border-l-2 border-blue-500 pl-2">
                    9. Observaciones
                  </h4>
                  <p className="whitespace-pre-line">{stepsData.observations || <span className="text-slate-300 italic">Sin observaciones</span>}</p>
                </div>
              </div>
            </div>
          )}

          {/* Resultado 2: Highly optimized AI Programming Prompt */}
          {activeTab === "resultado2" && (
            <div className="bg-slate-950 text-slate-200 border border-slate-800 rounded-2xl p-6 shadow-md space-y-4">
              <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-3 pb-3 border-b border-slate-800">
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-1.5">
                    <Sparkles className="w-5 h-5 text-amber-400" />
                    Resultado 2: AI Development Prompt
                  </h3>
                  <p className="text-[11px] text-slate-400">Prompt adaptado y optimizado para asistentes de programación por IA.</p>
                </div>
                <button 
                  onClick={handleCopyPrompt}
                  className="flex items-center gap-1 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs px-3.5 py-1.5 rounded-lg cursor-pointer transition shadow-xs self-start"
                >
                  <Clipboard className="w-3.5 h-3.5" />
                  {copiedPrompt ? "¡Copiado!" : "Copiar Prompt"}
                </button>
              </div>

              {/* Profiles selectors */}
              <div className="flex items-center gap-1 bg-slate-900 p-1 rounded-lg border border-slate-800">
                <button 
                  onClick={() => setAiProfile("generic")}
                  className={`flex-1 text-[10px] font-bold py-1 rounded text-center transition cursor-pointer ${
                    aiProfile === "generic" ? "bg-slate-800 text-white" : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  Genérico
                </button>
                <button 
                  onClick={() => setAiProfile("cursor")}
                  className={`flex-1 text-[10px] font-bold py-1 rounded text-center transition cursor-pointer ${
                    aiProfile === "cursor" ? "bg-slate-800 text-white" : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  Cursor / Windsurf
                </button>
                <button 
                  onClick={() => setAiProfile("claude")}
                  className={`flex-1 text-[10px] font-bold py-1 rounded text-center transition cursor-pointer ${
                    aiProfile === "claude" ? "bg-slate-800 text-white" : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  Claude Code
                </button>
                <button
                  onClick={() => setAiProfile("copilot")}
                  className={`flex-1 text-[10px] font-bold py-1 rounded text-center transition cursor-pointer ${
                    aiProfile === "copilot" ? "bg-slate-800 text-white" : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  GitHub Copilot
                </button>
                <button
                  onClick={() => setAiProfile("codex")}
                  className={`flex-1 text-[10px] font-bold py-1 rounded text-center transition cursor-pointer ${
                    aiProfile === "codex" ? "bg-slate-800 text-white" : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  Codex
                </button>
              </div>

              <div className="bg-slate-900 text-slate-300 font-mono text-[10px] p-5 rounded-xl overflow-y-auto max-h-[480px] border border-slate-850 select-text leading-relaxed whitespace-pre-wrap min-h-[120px]">
                {loadingPrompt ? (
                  <span className="flex items-center gap-2 text-slate-400">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Generando prompt...
                  </span>
                ) : (
                  promptText
                )}
              </div>
            </div>
          )}

          {activeTab === "resultado3" && (
            <div className="bg-slate-950 text-slate-200 border border-slate-800 rounded-2xl p-6 shadow-md space-y-4">
              <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-3 pb-3 border-b border-slate-800">
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-1.5">
                    <Sparkles className="w-5 h-5 text-amber-400" />
                    Generación con IA
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Entregables generados con IA (Gemini) a partir del contexto ya levantado. Cada botón llama al modelo bajo demanda.
                  </p>
                </div>
                <button
                  onClick={handleCopyIa}
                  disabled={!iaResultados[iaTipo]}
                  className="flex items-center gap-1 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold text-xs px-3.5 py-1.5 rounded-lg cursor-pointer transition shadow-xs self-start"
                >
                  <Clipboard className="w-3.5 h-3.5" />
                  {copiedIa ? "¡Copiado!" : "Copiar Resultado"}
                </button>
              </div>

              <div className="grid grid-cols-3 sm:grid-cols-5 gap-1 bg-slate-900 p-1 rounded-lg border border-slate-800">
                {GENERADORES_IA.map((g) => (
                  <button
                    key={g.tipo}
                    onClick={() => setIaTipo(g.tipo)}
                    className={`text-[10px] font-bold py-1 rounded text-center transition cursor-pointer ${
                      iaTipo === g.tipo ? "bg-slate-800 text-white" : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {g.label}
                  </button>
                ))}
              </div>

              <button
                onClick={handleGenerarIA}
                disabled={iaLoading}
                className="flex items-center gap-1.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 font-bold text-xs px-3.5 py-2 rounded-lg cursor-pointer transition shadow-xs"
              >
                {iaLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                {iaLoading ? "Generando..." : `Generar ${GENERADORES_IA.find((g) => g.tipo === iaTipo)?.label}`}
              </button>

              {iaError && (
                <div className="bg-red-950/40 border border-red-800 text-red-300 text-xs rounded-lg p-3 flex items-start gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  {iaError}
                </div>
              )}

              <div className="bg-slate-900 text-slate-300 font-mono text-[10px] p-5 rounded-xl overflow-y-auto max-h-[480px] border border-slate-850 select-text leading-relaxed whitespace-pre-wrap min-h-[120px]">
                {iaResultados[iaTipo] || "Seleccione un tipo de entregable y presione Generar."}
              </div>
            </div>
          )}

        </div>

      </div>

      {showCompletarModal && (
        <div className="fixed inset-0 bg-slate-900/60 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-2xl w-full max-h-[85vh] overflow-y-auto p-6 space-y-4">
            <div className="flex justify-between items-start gap-4">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Sparkles className="w-5 h-5 text-amber-500" />
                  Propuestas para completar el documento
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Revise y edite cada propuesta antes de aplicarla. Solo se guardan las secciones que deje marcadas.
                </p>
              </div>
              <button
                onClick={() => setShowCompletarModal(false)}
                className="text-slate-400 hover:text-slate-600 text-sm cursor-pointer shrink-0"
              >
                Cerrar
              </button>
            </div>

            <div className="space-y-4">
              {Object.keys(propuestasSeleccionadas).map((clave) => (
                <div key={clave} className="border border-slate-200 rounded-lg p-3">
                  <label className="flex items-center gap-2 text-xs font-bold text-slate-700 uppercase tracking-wide mb-2">
                    <input
                      type="checkbox"
                      checked={propuestasSeleccionadas[clave] ?? true}
                      onChange={(e) =>
                        setPropuestasSeleccionadas((prev) => ({ ...prev, [clave]: e.target.checked }))
                      }
                    />
                    {ETIQUETAS_CAMPOS_COMPLETAR[clave] || clave}
                    {CAMPOS_COMPLETAR_LISTA.has(clave) && (
                      <span className="text-slate-400 font-normal normal-case">(una por línea)</span>
                    )}
                  </label>
                  <textarea
                    rows={CAMPOS_COMPLETAR_LISTA.has(clave) ? 4 : 3}
                    value={propuestasEditadas[clave] ?? ""}
                    onChange={(e) => setPropuestasEditadas((prev) => ({ ...prev, [clave]: e.target.value }))}
                    className="w-full bg-slate-50 p-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition resize-none"
                  />
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                onClick={() => setShowCompletarModal(false)}
                className="px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-semibold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                onClick={handleAplicarPropuestas}
                className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-semibold cursor-pointer"
              >
                Aplicar seleccionadas
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
