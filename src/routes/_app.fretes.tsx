import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  ClipboardList,
  Banknote,
  ArrowRight,
  CheckCircle2,
  Circle,
  Copy,
  ExternalLink,
  FileText,
  Link2,
  MapPin,
  PackageX,
  Plus,
  RotateCw,
  Save,
  Truck,
  Upload,
  XCircle,
} from "lucide-react";
import { PageHeader } from "@/components/app/page-header";
import { StatCard, StatGroup } from "@/components/app/stat-card";
import { StatusBadge } from "@/components/app/status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CurrencyInput } from "@/components/app/currency-input";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useSidebar } from "@/components/ui/sidebar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAppContext } from "@/features/app/app-context";
import type {
  FinancialTitle,
  ExpenseAllocationCostOwner,
  FreightCargoType,
  FreightDriverEmploymentType,
  FreightRecord,
  Order,
  SimulationProduct,
} from "@/data/types";
import {
  FREIGHT_STEPS,
  createFreightFromOrder,
  getFreightSituationLabel,
  getFreightStepsDone,
  getFreightStatusLabel,
  getNextFreightStatus,
  updateOrderFromFreight,
} from "@/features/freights/freightHelpers";
import {
  FREIGHT_DOCUMENT_TYPE_LABEL,
  getFreightDocumentSignedUrl,
  listFreightDocuments,
  saveFreightDocument,
  validateFreightDocumentFile,
  type FreightDocumentRecord,
  type FreightDocumentType,
} from "@/features/freights/freightDocumentStorage";
import {
  FREIGHT_CARGO_TYPE_LABEL,
  FREIGHT_CHECKLIST_CATALOG,
  getBlockItems,
  getChecklistStatus,
  isRequiredForCargo,
  type FreightChecklistBlock,
  type FreightChecklistItem,
  type FreightChecklistStatus,
} from "@/features/freights/freightChecklist";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/format";
import {
  DRIVER_EVENT_FLOW,
  createDriverAccessLink,
  fetchDriverAccessSummary,
  getDeliveryProofSignedUrl,
  resolveDeliveryRefusal,
  revokeDriverAccessLink,
  type DeliveryRefusalDecision,
  type DeliveryRefusalResolution,
  type DriverAccessSummary,
  type GeneratedDriverAccess,
} from "@/lib/driverTracking";
import { filterFreightsForUser, filterOrdersForUser } from "@/lib/visibility";
import { canOperateFreight } from "@/lib/permissions";
import { useAppStore } from "@/store/useAppStore";
import {
  FREIGHT_BUCKET_LABEL,
  getFreightBucket,
  getPreparationBlockedReason,
  isPreparationFreight,
  type FreightBucket,
} from "@/features/freights/freightPreparation";
import { getOrderBillingLabel } from "@/features/orders/orderStatus";
import { toast } from "sonner";
import {
  createFreightWalletEntry,
  reverseEntriesByReference,
  upsertWalletEntry,
} from "@/features/negotiation-wallets";
import {
  buildFreightPayableTitle,
  buildFreightPayableTitleId,
  getStatusLabel,
  isOrderFinanciallyReleased,
  isPlannedFreightPayable,
} from "@/features/finance/financialTitleHelpers";
import {
  isValidCnpj,
  isValidCpf,
  isValidPlate,
  maskCpf,
  maskCpfOrCnpj,
  maskPhone,
  maskPlate,
  onlyDigits,
} from "@/lib/masks";
import { cn } from "@/lib/utils";
import {
  createRegistryEntry,
  REGISTRY_LABEL,
  useFreightRegistry,
  validateRegistryEntry,
  type RegistryEntry,
  type RegistryKind,
} from "@/features/freights/freightRegistry";
import { FreightRegistryPanel } from "@/features/freights/freight-registry-panel";

const FREIGHT_VIEWS = [
  "preparation",
  "released",
  "in_progress",
  "finished",
  "carrier",
  "driver",
  "vehicle",
] as const;
type FreightView = (typeof FREIGHT_VIEWS)[number];

export const Route = createFileRoute("/_app/fretes")({
  validateSearch: (search: Record<string, unknown>): { ver?: FreightView } => {
    const ver = FREIGHT_VIEWS.find((view) => view === search.ver);
    return ver ? { ver } : {};
  },
  component: FreightsPage,
});

type FreightFormState = {
  carrierName: string;
  carrierDocument: string;
  driverName: string;
  driverCpf: string;
  driverPhone: string;
  driverEmploymentType: FreightDriverEmploymentType | "";
  vehicleDescription: string;
  vehiclePlate: string;
  trailerPlate: string;
  anttRegistration: string;
  cargoType: FreightCargoType;
  route: string;
  freightValue: number;
  pickupDate: string;
  expectedDeliveryDate: string;
  freightPaymentDueDate: string;
  notes: string;
};

function FreightsPage() {
  const {
    auth,
    orders,
    simulations,
    financialTitles,
    freights,
    negotiationWallets,
    upsertFreight,
    upsertOrder,
    upsertFinancialTitle,
    upsertNegotiationWallet,
    addNotification,
  } = useAppContext();
  const addAuditEvents = useAppStore((store) => store.addAuditEvents);
  // Só Frete/Logística e Admin operam o frete (contratar, avançar, gerar link/PIN).
  // Financeiro tem apenas visualização.
  const canOperate = canOperateFreight(auth.user);
  const [selectedFreightId, setSelectedFreightId] = useState<string | null>(null);
  const { ver } = Route.useSearch();
  const navigate = useNavigate();
  const { isMobile, state: menuState } = useSidebar();
  const registry = useFreightRegistry();
  const registryKind = canOperate && isRegistryKind(ver) ? ver : null;
  const bucketFilter: FreightBucket | "all" = ver && !isRegistryKind(ver) ? ver : "all";
  const [newFreightOpen, setNewFreightOpen] = useState(false);
  const [cancelFreightOpen, setCancelFreightOpen] = useState(false);
  const visibleOrders = useMemo(() => filterOrdersForUser(orders, auth.user), [auth.user, orders]);
  const visibleFreights = useMemo(
    () => filterFreightsForUser(freights, orders, auth.user),
    [auth.user, freights, orders],
  );
  // Classifica cada frete visível em um "balde" (Preparação / Liberados / Em
  // andamento / Finalizados) para separar visualmente as operações que ainda não
  // podem ser executadas das que já estão liberadas.
  const bucketByFreightId = useMemo(() => {
    const map = new Map<string, FreightBucket>();
    visibleFreights.forEach((freight) => {
      const order = orders.find((item) => item.id === freight.orderId);
      map.set(freight.id, getFreightBucket(freight, order));
    });
    return map;
  }, [visibleFreights, orders]);
  const bucketCounts = useMemo(() => {
    const counts: Record<FreightBucket, number> = {
      preparation: 0,
      released: 0,
      in_progress: 0,
      finished: 0,
    };
    bucketByFreightId.forEach((bucket) => {
      counts[bucket] += 1;
    });
    return counts;
  }, [bucketByFreightId]);
  const filteredFreights = useMemo(
    () =>
      bucketFilter === "all"
        ? visibleFreights
        : visibleFreights.filter((freight) => bucketByFreightId.get(freight.id) === bucketFilter),
    [bucketFilter, visibleFreights, bucketByFreightId],
  );
  const total = visibleFreights.length;
  const activeCount = total - bucketCounts.finished;
  const transit = visibleFreights.filter((f) => f.status === "in_route").length;
  const value = visibleFreights
    .filter((f) => f.status !== "cancelled")
    .reduce((s, f) => s + f.freightValue, 0);
  const selectedFreight = visibleFreights.find((freight) => freight.id === selectedFreightId);
  const selectedOrder = orders.find((order) => order.id === selectedFreight?.orderId);
  // Resumo da carga (§11): produtos/QTD.(CX) vêm do pedido vinculado ou, na
  // preparação, da simulação de origem.
  const selectedFreightSimulation = simulations.find(
    (simulation) => simulation.number === selectedFreight?.orderNumber,
  );
  const cargoProducts = selectedOrder?.products ?? selectedFreightSimulation?.products ?? [];
  const cargoSupplier = selectedFreightSimulation?.supplier;
  const [form, setForm] = useState<FreightFormState>(() => createFreightFormState());
  const [documents, setDocuments] = useState<FreightDocumentRecord[]>([]);
  const [documentsLoading, setDocumentsLoading] = useState(false);
  const [documentsError, setDocumentsError] = useState<string | null>(null);
  const [driverAccess, setDriverAccess] = useState<DriverAccessSummary | null>(null);
  const [driverAccessLoading, setDriverAccessLoading] = useState(false);
  // Guarda de qual frete é o acesso: o PIN de um não pode aparecer na tela de outro.
  const [generatedAccess, setGeneratedAccess] = useState<
    (GeneratedDriverAccess & { freightId: string }) | null
  >(null);
  const generatedDriverAccess =
    generatedAccess && generatedAccess.freightId === selectedFreightId ? generatedAccess : null;
  const selectedFreightRef = useRef<FreightRecord | null>(selectedFreight ?? null);

  useEffect(() => {
    selectedFreightRef.current = selectedFreight ?? null;
  }, [selectedFreight]);

  const refreshDriverAccess = useCallback(async (freight: FreightRecord, silent = false) => {
    if (!silent) setDriverAccessLoading(true);
    try {
      const summary = await fetchDriverAccessSummary(freight);
      if (selectedFreightRef.current?.id === freight.id) setDriverAccess(summary);
    } catch {
      if (!silent && selectedFreightRef.current?.id === freight.id) setDriverAccess(null);
    } finally {
      if (!silent) setDriverAccessLoading(false);
    }
  }, []);

  const refreshFreightDocuments = useCallback(async (freightId: string) => {
    setDocumentsLoading(true);
    setDocumentsError(null);
    try {
      const nextDocuments = await listFreightDocuments(freightId);
      if (selectedFreightRef.current?.id === freightId) setDocuments(nextDocuments);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Não foi possível carregar os documentos.";
      if (selectedFreightRef.current?.id !== freightId) return;
      setDocumentsError(message);
      setDocuments([]);
    } finally {
      setDocumentsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedFreight && visibleFreights.length > 0 && selectedFreightId) {
      setSelectedFreightId(null);
    }
  }, [selectedFreight, selectedFreightId, visibleFreights.length]);

  // Chaveamos pelos ids (não pelo objeto) para o auto-refresh (polling) não resetar
  // o formulário nem re-buscar documentos a cada ciclo enquanto o mesmo frete está aberto.
  useEffect(() => {
    if (!selectedFreight) {
      setForm(createFreightFormState());
      return;
    }
    setForm(createFreightFormState(selectedFreight));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFreightId]);

  useEffect(() => {
    if (!selectedFreight) {
      setDocuments([]);
      setDocumentsError(null);
      setDriverAccess(null);
      setGeneratedAccess(null);
      return;
    }

    setDocuments([]);
    setDriverAccess(null);
    void refreshFreightDocuments(selectedFreight.id);
    void refreshDriverAccess(selectedFreight);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFreightId, refreshDriverAccess, refreshFreightDocuments]);

  useEffect(() => {
    if (!selectedFreightId) return;

    const refreshSelectedDriverAccess = () => {
      const currentFreight = selectedFreightRef.current;
      if (currentFreight) void refreshDriverAccess(currentFreight, true);
    };
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") refreshSelectedDriverAccess();
    }, 12000);
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshSelectedDriverAccess();
    };

    window.addEventListener("focus", refreshSelectedDriverAccess);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("focus", refreshSelectedDriverAccess);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refreshDriverAccess, selectedFreightId]);

  // Pedido já faturado que ainda não tem frete ganha o registro automaticamente.
  useEffect(() => {
    const released = visibleOrders.filter(
      (order) =>
        order.status === "Frete liberado" &&
        isOrderFinanciallyReleased(order) &&
        !freights.some((freight) => freight.orderId === order.id),
    );
    released.forEach((order) => upsertFreight(createFreightFromOrder(order)));
  }, [visibleOrders, freights, upsertFreight]);

  const checklistStatus = useMemo(
    () => (selectedFreight ? getChecklistStatus(selectedFreight, documents) : null),
    [documents, selectedFreight],
  );

  const syncFreightPayableTitle = useCallback(
    (freight: FreightRecord, order?: Order) => {
      if (freight.freightValue <= 0 || !freight.freightPaymentDueDate) return;
      const existing = financialTitles.find(
        (title) =>
          title.id === (freight.freightPaymentTitleId || buildFreightPayableTitleId(freight)),
      );
      const nextTitle = buildFreightPayableTitle(
        freight,
        order,
        existing?.status === "cancelled" ? { ...existing, status: "open" } : existing,
      );
      if (!nextTitle) return;
      upsertFinancialTitle(nextTitle);
      financialTitles
        .filter((title) => isPlannedFreightPayable(title, order))
        .forEach((title) =>
          upsertFinancialTitle({
            ...title,
            status: "cancelled",
            notes: `${title.notes} Substituído pelo frete contratado ${freight.code}.`.trim(),
          }),
        );
      if (freight.freightPaymentTitleId !== nextTitle.id) {
        upsertFreight({ ...freight, freightPaymentTitleId: nextTitle.id });
      }
    },
    [financialTitles, upsertFinancialTitle, upsertFreight],
  );

  const handleAdvanceFreight = (freight: FreightRecord, force = false) => {
    if (!canOperate) {
      toast.error("Seu perfil pode acompanhar o frete, mas não pode contratar/operar.");
      return;
    }
    const order = orders.find((item) => item.id === freight.orderId);
    if (!isOrderFinanciallyReleased(order)) {
      toast.warning(getPreparationBlockedReason(freight, order));
      return;
    }

    const status = getChecklistStatus(freight, documents);

    // Gate para primeira contratação
    if (!force && freight.status === "quoted" && !status.canContract) {
      toast.warning(
        `Faltam documentos obrigatórios para contratar: ${status.missingForContract.slice(0, 3).join(", ")}${status.missingForContract.length > 3 ? "…" : ""}`,
      );
      return;
    }

    // Gate para acionar motorista (loading)
    if (!force && freight.status === "hired" && !status.canReleaseDriver) {
      toast.warning(
        `Faltam documentos para liberar o motorista: ${status.missingForRelease.slice(0, 3).join(", ")}${status.missingForRelease.length > 3 ? "…" : ""}`,
      );
      return;
    }

    // Gate para finalizar entrega
    if (!force && freight.status === "in_route" && !status.canFinalize) {
      toast.warning("Anexe o canhoto/comprovante de entrega antes de finalizar.");
      return;
    }

    const nextStatus = getNextFreightStatus(freight.status);
    if (nextStatus === freight.status) return;

    const nextFreight: FreightRecord = {
      ...freight,
      status: nextStatus,
      deliveredAt: nextStatus === "delivered" ? new Date().toISOString() : freight.deliveredAt,
    };
    upsertFreight(nextFreight);

    if (order) upsertOrder(updateOrderFromFreight(order, nextFreight));
    // Valor preenchido antes de existir o pedido: vincula a conta a pagar agora.
    if (nextStatus === "hired") syncFreightPayableTitle(nextFreight, order);

    // §7/§15/§16 — Contratação do frete (quoted → hired): "Frete contratado",
    // notifica Comercial e Financeiro e registra auditoria.
    if (freight.status === "quoted" && nextStatus === "hired") {
      const now = new Date().toISOString();
      const ref = order?.number ?? freight.orderNumber ?? freight.code;
      addNotification({
        id: `not-${Date.now()}-contract-com`,
        title: "Frete contratado",
        description: `${ref}: frete contratado (${nextFreight.carrierName || "transportadora a definir"}).`,
        type: "success",
        createdAt: now,
        unread: true,
        entityType: "order",
        entityId: order?.id ?? freight.id,
        targetUserName: freight.owner,
        targetRole: "Comercial",
      });
      addNotification({
        id: `not-${Date.now()}-contract-fin`,
        title: "Frete contratado",
        description: `${ref}: frete contratado pelo time de Logística.`,
        type: "info",
        createdAt: now,
        unread: true,
        entityType: "order",
        entityId: order?.id ?? freight.id,
        targetRole: "Financeiro",
      });
      addAuditEvents([
        {
          id: `aud-${now}-freight-hired-${freight.id}`,
          entityType: "order",
          entityId: order?.id ?? freight.id,
          action: "freight_contracted",
          description: `${ref}: frete contratado (${nextFreight.carrierName || "transportadora a definir"}).`,
          userId: auth.user?.id ?? "system",
          createdAt: now,
          metadata: { role: auth.user?.role ?? "Frete", freightCode: freight.code },
        },
      ]);
    }

    toast.success(`Frete atualizado para ${getFreightStatusLabel(nextStatus)}.`);
  };

  const updateForm = (patch: Partial<FreightFormState>) => {
    setForm((current) => ({ ...current, ...patch }));
  };

  // O frete reserva: o original foi cancelado ou a carga vai em mais de um veículo.
  const handleCreateFreight = (order: Order) => {
    const orderFreights = freights.filter((freight) => freight.orderId === order.id);
    const sequence = orderFreights.length + 1;
    const base = createFreightFromOrder(order);
    const freight: FreightRecord = {
      ...base,
      id: `${base.id}-${Date.now()}`,
      code: sequence > 1 ? `${base.code}-${sequence}` : base.code,
      status: "quoted",
      deliveredAt: undefined,
      plannedFreightValue: 0,
      notes: `Frete criado manualmente para o pedido ${order.number}.`,
    };
    upsertFreight(freight);
    setNewFreightOpen(false);
    setSelectedFreightId(freight.id);
    void navigate({ to: "/fretes", search: {} });
    toast.success(`Frete ${freight.code} criado.`);
  };

  const handleCancelFreight = async () => {
    if (!selectedFreight) return;
    if (driverAccess?.status === "active") {
      try {
        await revokeDriverAccessLink(selectedFreight);
        setGeneratedAccess(null);
      } catch {
        toast.error("Não foi possível revogar o link do motorista. O frete não foi cancelado.");
        return;
      }
    }
    upsertFreight({ ...selectedFreight, status: "cancelled" });

    const title = financialTitles.find(
      (item) =>
        item.id ===
        (selectedFreight.freightPaymentTitleId || buildFreightPayableTitleId(selectedFreight)),
    );
    if (title && title.paidAmount === 0) upsertFinancialTitle({ ...title, status: "cancelled" });
    const wallet = negotiationWallets.find((item) => item.orderId === selectedFreight.orderId);
    if (wallet) {
      upsertNegotiationWallet(reverseEntriesByReference(wallet, selectedFreight.id, auth.user));
    }
    if (selectedOrder?.status === "Aguardando carregamento") {
      upsertOrder({
        ...selectedOrder,
        status: "Frete liberado",
        logisticsStatus: "Frete cancelado. Aguardando nova contratação.",
      });
    }
    setCancelFreightOpen(false);
    toast.success(
      title && title.paidAmount > 0
        ? "Frete cancelado. Já existe pagamento ao transportador: trate o valor no Financeiro."
        : "Frete cancelado.",
    );
  };

  const handleReopenFreight = () => {
    if (!selectedFreight) return;
    upsertFreight({ ...selectedFreight, status: "quoted" });
    toast.success("Frete reaberto. Salve os dados para gerar a conta a pagar de novo.");
  };

  const handleSaveToRegistry = async (kind: RegistryKind) => {
    const draft: RegistryEntry =
      kind === "carrier"
        ? { ...createRegistryEntry(kind), name: form.carrierName, document: form.carrierDocument }
        : kind === "driver"
          ? {
              ...createRegistryEntry(kind),
              name: form.driverName,
              document: form.driverCpf,
              phone: form.driverPhone,
              employmentType: form.driverEmploymentType || undefined,
            }
          : {
              ...createRegistryEntry(kind),
              name: form.vehicleDescription,
              plate: form.vehiclePlate,
              trailerPlate: form.trailerPlate,
              antt: form.anttRegistration,
            };
    const message = validateRegistryEntry(draft, registry.entries);
    if (message) {
      toast.error(message);
      return;
    }
    try {
      await registry.save({ ...draft, name: draft.name.trim() });
      toast.success("Cadastro salvo para os próximos fretes.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível salvar.");
    }
  };

  const handleSaveFreightDetails = () => {
    if (!selectedFreight) return;
    const formError = validateFreightForm(form);
    if (formError) {
      toast.error(formError);
      return;
    }

    const nextFreight: FreightRecord = {
      ...selectedFreight,
      carrierName: form.carrierName.trim() || "Transportadora a definir",
      carrierDocument: form.carrierDocument.trim() || undefined,
      driverName: form.driverName.trim(),
      driverCpf: form.driverCpf.trim() || undefined,
      driverPhone: form.driverPhone.trim() || undefined,
      driverEmploymentType: form.driverEmploymentType || undefined,
      vehicleDescription: form.vehicleDescription.trim() || "Veículo a definir",
      vehiclePlate: form.vehiclePlate.trim().toUpperCase(),
      trailerPlate: form.trailerPlate.trim().toUpperCase() || undefined,
      anttRegistration: form.anttRegistration.trim() || undefined,
      cargoType: form.cargoType,
      route: form.route.trim() || selectedFreight.route,
      freightValue: form.freightValue,
      pickupDate: fromDateTimeInput(form.pickupDate, selectedFreight.pickupDate),
      expectedDeliveryDate: fromDateTimeInput(
        form.expectedDeliveryDate,
        selectedFreight.expectedDeliveryDate,
      ),
      freightPaymentDueDate: fromDateInputOptional(form.freightPaymentDueDate),
      notes: form.notes.trim(),
    };

    upsertFreight(nextFreight);
    syncFreightPayableTitle(nextFreight, selectedOrder);

    const wallet = negotiationWallets.find((item) => item.orderId === nextFreight.orderId);
    const order = orders.find((item) => item.id === nextFreight.orderId);
    const simulation = simulations.find((item) => item.id === order?.simulationId);
    if (wallet) {
      const reversedWallet = reverseEntriesByReference(wallet, nextFreight.id, auth.user);
      const entry = createFreightWalletEntry({
        wallet: reversedWallet,
        simulation,
        freight: nextFreight,
        user: auth.user,
      });
      upsertNegotiationWallet(entry ? upsertWalletEntry(reversedWallet, entry) : reversedWallet);
    }

    toast.success("Dados do frete salvos.");
  };

  const handleResolveDeliveryRefusal = async (resolution: DeliveryRefusalResolution) => {
    if (!selectedFreight || !selectedOrder) {
      toast.error("Pedido vinculado ao frete não encontrado.");
      return;
    }
    if (!canOperate) {
      toast.error("Seu perfil pode acompanhar a recusa, mas não pode decidir o fluxo.");
      return;
    }

    const result = await resolveDeliveryRefusal(selectedFreight, resolution);
    const nextFreight: FreightRecord = {
      ...selectedFreight,
      status: result.freightStatus,
      deliveredAt: undefined,
    };
    upsertFreight(nextFreight);
    upsertOrder(updateOrderFromFreight(selectedOrder, nextFreight));

    const additionalCost = Math.max(0, resolution.additionalCost ?? 0);
    if (additionalCost > 0) {
      const now = new Date().toISOString();
      const suffix =
        selectedOrder.number.replace(/\D/g, "").slice(-6) || selectedOrder.id.slice(-6);
      upsertFinancialTitle({
        id: result.financialTitleExternalId ?? `fin-refusal-${selectedFreight.id}-${Date.now()}`,
        orderId: selectedOrder.id,
        orderNumber: selectedOrder.number,
        simulationId: selectedOrder.simulationId,
        client: selectedOrder.client,
        titleNumber: `RECUSA-${suffix}`,
        type: "payable",
        kind: resolution.decision === "reattempt" ? "expense" : "return",
        status: "open",
        dueDate: now,
        amount: additionalCost,
        paidAmount: 0,
        costOwner: resolution.costOwner,
        costReason: resolution.notes,
        paymentMethod: "A definir",
        bankName: "",
        notes: `Custo adicional da recusa de entrega do ${selectedOrder.number}. ${resolution.notes}`,
        owner: selectedOrder.owner,
        unit: selectedOrder.unit,
        createdAt: now,
      });
    }

    await refreshDriverAccess(nextFreight);
    toast.success(
      resolution.decision === "reattempt"
        ? "Nova tentativa de entrega liberada para o motorista."
        : resolution.decision === "return"
          ? "Retorno da mercadoria iniciado."
          : resolution.decision === "returned"
            ? "Devolução da mercadoria confirmada."
            : "Operação cancelada.",
    );
  };

  const handleUploadFreightDocument = async ({
    type,
    file,
    notes,
  }: {
    type: FreightDocumentType;
    file: File;
    notes: string;
  }) => {
    if (!selectedFreight) return;
    const document = await saveFreightDocument({ freight: selectedFreight, type, file, notes });
    if (selectedFreightRef.current?.id === selectedFreight.id) {
      setDocuments((current) => [document, ...current.filter((item) => item.id !== document.id)]);
    }
    toast.success("Documento do frete anexado.");
  };

  const handleOpenFreightDocument = async (document: FreightDocumentRecord) => {
    if (!document.filePath) {
      toast.info("Documento registrado localmente, sem arquivo salvo no Supabase.");
      return;
    }
    try {
      const url = await getFreightDocumentSignedUrl(document.filePath);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Não foi possível abrir o documento.";
      toast.error(message);
    }
  };

  const handleGenerateDriverAccess = async () => {
    if (!selectedFreight) return;
    if (!canOperate) {
      toast.error("Seu perfil não pode gerar o link/PIN do motorista.");
      return;
    }
    const order = orders.find((item) => item.id === selectedFreight.orderId);
    if (!isOrderFinanciallyReleased(order)) {
      toast.warning(getPreparationBlockedReason(selectedFreight, order));
      return;
    }
    if (checklistStatus && !checklistStatus.canReleaseDriver) {
      toast.warning(
        "Complete os documentos obrigatórios (motorista, veículo e operação) antes de gerar o link.",
      );
      return;
    }

    try {
      const access = await createDriverAccessLink(selectedFreight);
      setGeneratedAccess({ ...access, freightId: selectedFreight.id });
      await refreshDriverAccess(selectedFreight);
      toast.success("Acesso do motorista gerado. Copie o link e o PIN.");
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Não foi possível gerar o acesso do motorista.";
      toast.error(message);
    }
  };

  const handleRevokeDriverAccess = async () => {
    if (!selectedFreight) return;
    try {
      await revokeDriverAccessLink(selectedFreight);
      setGeneratedAccess(null);
      await refreshDriverAccess(selectedFreight);
      toast.success("Acesso do motorista revogado.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Não foi possível revogar o acesso.";
      toast.error(message);
    }
  };

  const handleOpenDriverProof = async (filePath: string) => {
    try {
      const url = await getDeliveryProofSignedUrl(filePath);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Não foi possível abrir o comprovante.";
      toast.error(message);
    }
  };

  const ordersForNewFreight = visibleOrders.filter(
    (order) =>
      isOrderFinanciallyReleased(order) &&
      (order.status === "Frete liberado" || order.status === "Aguardando carregamento"),
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Fretes"
        description="Contratação, checklist de documentos e rastreamento de fretes."
        action={
          canOperate && !registryKind ? (
            <Button onClick={() => setNewFreightOpen(true)}>
              <Plus />
              Novo frete
            </Button>
          ) : null
        }
      />
      {registryKind ? (
        <FreightRegistryPanel key={registryKind} kind={registryKind} registry={registry} />
      ) : (
        <>
          <StatGroup>
            <StatCard label="Fretes ativos" value={String(activeCount)} icon={Truck} tone="info" />
            <StatCard
              label={FREIGHT_BUCKET_LABEL.preparation}
              value={String(bucketCounts.preparation)}
              icon={ClipboardList}
              tone="info"
            />
            <StatCard
              label={FREIGHT_BUCKET_LABEL.released}
              value={String(bucketCounts.released)}
              icon={CheckCircle2}
              tone="info"
            />
            <StatCard label="Em rota" value={String(transit)} icon={MapPin} tone="info" />
            <StatCard
              label="Valor contratado"
              value={formatCurrency(value)}
              icon={Banknote}
              tone="info"
            />
          </StatGroup>

          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[300px_minmax(0,1fr)] xl:grid-cols-[360px_minmax(0,1fr)]">
            <Card className="shadow-card">
              <CardHeader className="space-y-3 pb-3">
                <CardTitle>
                  {bucketFilter === "all" ? "Todos os fretes" : FREIGHT_BUCKET_LABEL[bucketFilter]}{" "}
                  <span className="font-normal text-muted-foreground">
                    {filteredFreights.length}
                  </span>
                </CardTitle>
                {/* Com o menu lateral aberto, o submenu de Fretes já faz esse papel. */}
                {isMobile || menuState === "collapsed" ? (
                  <Tabs
                    value={bucketFilter}
                    onValueChange={(value) =>
                      void navigate({
                        to: "/fretes",
                        search: value === "all" ? {} : { ver: value as FreightBucket },
                      })
                    }
                    className="overflow-x-auto pb-1"
                  >
                    <TabsList>
                      <TabsTrigger value="all">Todos</TabsTrigger>
                      {Object.entries(FREIGHT_BUCKET_LABEL).map(([value, label]) => (
                        <TabsTrigger key={value} value={value}>
                          {label}
                        </TabsTrigger>
                      ))}
                    </TabsList>
                  </Tabs>
                ) : null}
              </CardHeader>
              <CardContent className="space-y-1 px-3 pb-3">
                {filteredFreights.length === 0 ? (
                  <div className="px-3 pb-3 text-sm text-muted-foreground">
                    {bucketFilter === "preparation"
                      ? "Nenhuma operação em preparação. Simulações aprovadas pelo Gestor aparecem aqui antes de virar pedido."
                      : "Nenhum frete nesta lista no momento."}
                  </div>
                ) : null}
                {filteredFreights.map((freight) => {
                  const order = orders.find((item) => item.id === freight.orderId);
                  const status = getChecklistStatus(
                    freight,
                    selectedFreightId === freight.id ? documents : [],
                  );
                  const preparation = isPreparationFreight(freight);
                  return (
                    <button
                      key={freight.id}
                      type="button"
                      aria-pressed={selectedFreightId === freight.id}
                      onClick={() => setSelectedFreightId(freight.id)}
                      className={cn(
                        "w-full rounded-2xl p-3 text-left hover:bg-muted/60",
                        selectedFreightId === freight.id && "bg-muted",
                      )}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
                        <p className="text-[15px] font-semibold leading-5">{freight.client}</p>
                        <StatusBadge status={getFreightSituationLabel(freight, order)} />
                      </div>
                      <p className="mt-1 text-[13px] text-muted-foreground">{freight.route}</p>
                      <p className="text-[13px] text-muted-foreground">
                        {[freight.code, freight.orderNumber].filter(Boolean).join(" · ")}
                      </p>
                      {preparation ? (
                        <p className="mt-1 text-[13px] font-medium text-warning">
                          Gestor aprovou. Falta o pagamento para virar pedido.
                        </p>
                      ) : null}
                      <p className="mt-1 flex flex-wrap justify-between gap-2 text-[13px] text-muted-foreground">
                        <span>
                          {freight.freightValue > 0 ? "Contratado" : "Previsto"}{" "}
                          <strong className="font-semibold text-foreground">
                            {formatCurrency(
                              freight.freightValue > 0
                                ? freight.freightValue
                                : (freight.plannedFreightValue ?? 0),
                            )}
                          </strong>
                        </span>
                        {selectedFreightId === freight.id ? (
                          <span>
                            {status.driverCount.done +
                              status.vehicleCount.done +
                              status.operationCount.done}
                            /
                            {status.driverCount.total +
                              status.vehicleCount.total +
                              status.operationCount.total}{" "}
                            documentos
                          </span>
                        ) : null}
                      </p>
                    </button>
                  );
                })}
              </CardContent>
            </Card>

            <div className="space-y-4">
              {!selectedFreight ? (
                <Card className="shadow-card">
                  <CardContent className="flex min-h-[320px] items-center justify-center p-6 text-sm text-muted-foreground">
                    Selecione um frete à esquerda para ver dados, checklist e ações.
                  </CardContent>
                </Card>
              ) : (
                <FreightDetailPanel
                  freight={selectedFreight}
                  order={selectedOrder}
                  financialTitles={financialTitles}
                  canOperate={canOperate}
                  cargoProducts={cargoProducts}
                  cargoSupplier={cargoSupplier}
                  form={form}
                  onChangeForm={updateForm}
                  registry={registry.entries}
                  onSaveToRegistry={(kind) => void handleSaveToRegistry(kind)}
                  onCancelFreight={() => setCancelFreightOpen(true)}
                  onReopenFreight={handleReopenFreight}
                  onSaveForm={handleSaveFreightDetails}
                  documents={documents}
                  documentsLoading={documentsLoading}
                  documentsError={documentsError}
                  checklist={checklistStatus}
                  onUploadDocument={handleUploadFreightDocument}
                  onOpenDocument={handleOpenFreightDocument}
                  onAdvance={handleAdvanceFreight}
                  driverAccess={driverAccess}
                  driverAccessLoading={driverAccessLoading}
                  generatedDriverAccess={generatedDriverAccess}
                  onGenerateDriverAccess={handleGenerateDriverAccess}
                  onRevokeDriverAccess={handleRevokeDriverAccess}
                  onOpenDriverProof={handleOpenDriverProof}
                  onResolveRefusal={handleResolveDeliveryRefusal}
                />
              )}
            </div>
          </div>
        </>
      )}

      <Dialog open={newFreightOpen} onOpenChange={setNewFreightOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Novo frete</DialogTitle>
            <DialogDescription>
              Todo pedido já nasce com um frete. Crie outro se a carga vai em mais de um veículo ou
              se o primeiro foi cancelado.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[50vh] space-y-2 overflow-y-auto">
            {ordersForNewFreight.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Nenhum pedido faturado aguardando transporte.
              </p>
            ) : null}
            {ordersForNewFreight.map((order) => (
              <button
                key={order.id}
                type="button"
                className="w-full rounded-lg border border-border p-3 text-left text-sm hover:bg-muted/50"
                onClick={() => handleCreateFreight(order)}
              >
                <span className="block font-semibold">
                  {order.number} • {order.client}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {order.origin} → {order.destination}
                </span>
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={cancelFreightOpen} onOpenChange={setCancelFreightOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancelar o frete {selectedFreight?.code}?</AlertDialogTitle>
            <AlertDialogDescription>
              O link do motorista é revogado e a conta a pagar em aberto deste frete é cancelada. O
              pedido continua existindo e você pode reabrir o frete depois.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleCancelFreight()}>
              Cancelar frete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function FreightDetailPanel({
  freight,
  order,
  financialTitles,
  canOperate,
  cargoProducts,
  cargoSupplier,
  form,
  onChangeForm,
  registry,
  onSaveToRegistry,
  onCancelFreight,
  onReopenFreight,
  onSaveForm,
  documents,
  documentsLoading,
  documentsError,
  checklist,
  onUploadDocument,
  onOpenDocument,
  onAdvance,
  driverAccess,
  driverAccessLoading,
  generatedDriverAccess,
  onGenerateDriverAccess,
  onRevokeDriverAccess,
  onOpenDriverProof,
  onResolveRefusal,
}: {
  freight: FreightRecord;
  order?: Order;
  financialTitles: FinancialTitle[];
  canOperate: boolean;
  cargoProducts: SimulationProduct[];
  cargoSupplier?: string;
  form: FreightFormState;
  onChangeForm: (patch: Partial<FreightFormState>) => void;
  registry: RegistryEntry[];
  onSaveToRegistry: (kind: RegistryKind) => void;
  onCancelFreight: () => void;
  onReopenFreight: () => void;
  onSaveForm: () => void;
  documents: FreightDocumentRecord[];
  documentsLoading: boolean;
  documentsError: string | null;
  checklist: FreightChecklistStatus | null;
  onUploadDocument: (payload: {
    type: FreightDocumentType;
    file: File;
    notes: string;
  }) => Promise<void>;
  onOpenDocument: (document: FreightDocumentRecord) => void;
  onAdvance: (freight: FreightRecord) => void;
  driverAccess: DriverAccessSummary | null;
  driverAccessLoading: boolean;
  generatedDriverAccess: GeneratedDriverAccess | null;
  onGenerateDriverAccess: () => void;
  onRevokeDriverAccess: () => void;
  onOpenDriverProof: (filePath: string) => void;
  onResolveRefusal: (resolution: DeliveryRefusalResolution) => Promise<void>;
}) {
  const financiallyReleased = isOrderFinanciallyReleased(order);
  const paymentTitle = financialTitles.find(
    (title) => title.id === (freight.freightPaymentTitleId || buildFreightPayableTitleId(freight)),
  );
  const advanceDisabled =
    !canOperate ||
    !financiallyReleased ||
    freight.status === "delivered" ||
    freight.status === "cancelled";
  const preparation = freight.status === "quoted" && !financiallyReleased;
  const stepsDone = getFreightStepsDone(
    freight.status,
    Boolean(freight.orderId) && financiallyReleased,
  );
  // Após a contratação (hired em diante), quem avança a operação é o motorista.
  const contractedInProgress =
    freight.status === "hired" ||
    freight.status === "loading" ||
    freight.status === "in_route" ||
    freight.status === "at_destination" ||
    freight.status === "unloaded";

  return (
    <>
      {preparation ? (
        <div className="rounded-[20px] bg-warning-soft p-4 text-sm text-warning">
          <p className="font-semibold">Frete em preparação</p>
          <p className="mt-1 text-warning/90">{getPreparationBlockedReason(freight, order)}</p>
          <p className="mt-2 text-xs text-warning/80">
            Você já pode preencher transportadora, motorista, veículo e documentos. O botão
            Contratar frete e o link do motorista abrem depois da NF.
          </p>
        </div>
      ) : null}
      <Card className="shadow-card">
        <CardHeader className="flex flex-col gap-3">
          <div>
            <CardTitle className="text-[22px] leading-7 tracking-[-0.018em]">
              {freight.route}
            </CardTitle>
            <p className="mt-1 text-sm text-muted-foreground">
              {[freight.code, freight.orderNumber, freight.client].filter(Boolean).join(" · ")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={getFreightSituationLabel(freight, order)} />
            {order ? (
              <Badge variant="outline" className="rounded-full text-muted-foreground">
                Faturamento: {getOrderBillingLabel(order)}
              </Badge>
            ) : null}
            {/* O Frete só CONTRATA (quoted → hired). Depois de contratado, o avanço
                operacional (carregamento/rota/entrega) é feito pelo MOTORISTA via
                link/PIN — o Frete apenas acompanha. */}
            {freight.status === "quoted" ? (
              <Button size="sm" onClick={() => onAdvance(freight)} disabled={advanceDisabled}>
                <ArrowRight />
                Contratar frete
              </Button>
            ) : null}
            {canOperate && (freight.status === "quoted" || freight.status === "hired") ? (
              <Button size="sm" variant="outline" onClick={onCancelFreight}>
                Cancelar frete
              </Button>
            ) : null}
            {canOperate && freight.status === "cancelled" ? (
              <Button size="sm" variant="outline" onClick={onReopenFreight}>
                <RotateCw />
                Reabrir frete
              </Button>
            ) : null}
          </div>
        </CardHeader>
        <CardContent className="pb-4">
          <ol className="flex gap-2">
            {FREIGHT_STEPS.map((step, index) => (
              <li
                key={step}
                className={cn(
                  "min-w-0 flex-1 text-[13px]",
                  index < stepsDone ? "font-semibold" : "text-muted-foreground",
                )}
              >
                <span
                  className={cn(
                    "mb-2 block h-1 rounded-full",
                    index < stepsDone ? "bg-chart-1" : "bg-accent",
                  )}
                />
                {step}
                {index < stepsDone ? <span className="sr-only"> concluído</span> : null}
              </li>
            ))}
          </ol>
        </CardContent>
        <CardContent className="grid gap-3 md:grid-cols-3">
          <StatusPill
            label="Motorista"
            done={checklist?.driverCount.done ?? 0}
            total={checklist?.driverCount.total ?? 0}
            ready={checklist?.driverReady ?? false}
          />
          <StatusPill
            label="Veículo"
            done={checklist?.vehicleCount.done ?? 0}
            total={checklist?.vehicleCount.total ?? 0}
            ready={checklist?.vehicleReady ?? false}
          />
          <StatusPill
            label="Operação"
            done={checklist?.operationCount.done ?? 0}
            total={checklist?.operationCount.total ?? 0}
            ready={checklist?.operationReady ?? false}
          />
        </CardContent>
        {contractedInProgress ? (
          <div className="mx-5 mb-5 rounded-2xl bg-primary-soft p-3.5 text-sm">
            <p className="font-medium">Frete contratado — operação com o motorista</p>
            <p className="mt-1 text-muted-foreground">
              A partir daqui, o andamento (carregamento, viagem, entrega) é atualizado pelo
              motorista no link/PIN. O Frete acompanha pela aba <strong>Rastreamento</strong>.
            </p>
          </div>
        ) : null}
      </Card>

      <DeliveryRefusalCard
        freight={freight}
        access={driverAccess}
        canOperate={canOperate}
        onResolve={onResolveRefusal}
        onOpenEvidence={onOpenDriverProof}
      />

      {!canOperate ? (
        // Comercial/Financeiro: aba Fretes é SOMENTE ACOMPANHAMENTO — resumo da
        // carga + timeline/checklist do motorista + canhoto. Sem formulários,
        // sem contratar, sem gerar link, sem avançar operação.
        <div className="space-y-4">
          <CargoSummaryCard freight={freight} supplier={cargoSupplier} products={cargoProducts} />
          <DriverAccessCard
            freight={freight}
            order={order}
            canOperate={canOperate}
            checklist={checklist}
            access={driverAccess}
            generatedAccess={generatedDriverAccess}
            loading={driverAccessLoading}
            onGenerate={onGenerateDriverAccess}
            onRevoke={onRevokeDriverAccess}
            onOpenProof={onOpenDriverProof}
          />
        </div>
      ) : (
        <Tabs defaultValue="summary">
          <TabsList className="h-auto w-full flex-wrap justify-start gap-1">
            <TabsTrigger value="summary">Resumo</TabsTrigger>
            <TabsTrigger value="driver">Motorista</TabsTrigger>
            <TabsTrigger value="vehicle">Veículo</TabsTrigger>
            <TabsTrigger value="operation">Operação</TabsTrigger>
            <TabsTrigger value="payment">Pagamento</TabsTrigger>
            <TabsTrigger value="tracking">Rastreamento</TabsTrigger>
          </TabsList>

          <TabsContent value="summary" className="mt-4 space-y-4">
            <CargoSummaryCard freight={freight} supplier={cargoSupplier} products={cargoProducts} />
            <Card className="shadow-card">
              <CardHeader>
                <CardTitle className="text-base">Dados do frete</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <RegistryPicker
                  kind="carrier"
                  entries={registry}
                  onPick={(entry) =>
                    onChangeForm({
                      carrierName: entry.name,
                      carrierDocument: entry.document ?? "",
                    })
                  }
                  onSave={onSaveToRegistry}
                />
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  <Field label="Transportadora">
                    <Input
                      value={form.carrierName}
                      onChange={(event) => onChangeForm({ carrierName: event.target.value })}
                      placeholder="Nome da transportadora"
                    />
                  </Field>
                  <Field label="CNPJ/CPF da transportadora">
                    <Input
                      value={form.carrierDocument}
                      inputMode="numeric"
                      onChange={(event) =>
                        onChangeForm({ carrierDocument: maskCpfOrCnpj(event.target.value) })
                      }
                      placeholder="00.000.000/0000-00"
                    />
                  </Field>
                  <Field label="Tipo de carga">
                    <Select
                      value={form.cargoType}
                      onValueChange={(value) =>
                        onChangeForm({ cargoType: value as FreightCargoType })
                      }
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {Object.entries(FREIGHT_CARGO_TYPE_LABEL).map(([value, label]) => (
                          <SelectItem key={value} value={value}>
                            {label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field label="Trajeto">
                    <Input
                      value={form.route}
                      onChange={(event) => onChangeForm({ route: event.target.value })}
                    />
                  </Field>
                  <Field label="Carregamento">
                    <Input
                      type="datetime-local"
                      value={form.pickupDate}
                      onChange={(event) => onChangeForm({ pickupDate: event.target.value })}
                    />
                  </Field>
                  <Field label="Previsão de entrega">
                    <Input
                      type="datetime-local"
                      value={form.expectedDeliveryDate}
                      onChange={(event) =>
                        onChangeForm({ expectedDeliveryDate: event.target.value })
                      }
                    />
                  </Field>
                </div>
                <Field label="Observações">
                  <Textarea
                    value={form.notes}
                    onChange={(event) => onChangeForm({ notes: event.target.value })}
                    placeholder="Instruções para coleta, contatos, restrições operacionais."
                  />
                </Field>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="driver" className="mt-4 space-y-4">
            <Card className="shadow-card">
              <CardHeader>
                <CardTitle className="text-base">Dados do motorista</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <RegistryPicker
                  kind="driver"
                  entries={registry}
                  onPick={(entry) =>
                    onChangeForm({
                      driverName: entry.name,
                      driverCpf: entry.document ?? "",
                      driverPhone: entry.phone ?? "",
                      driverEmploymentType: entry.employmentType ?? "",
                    })
                  }
                  onSave={onSaveToRegistry}
                />
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  <Field label="Nome">
                    <Input
                      value={form.driverName}
                      onChange={(event) => onChangeForm({ driverName: event.target.value })}
                    />
                  </Field>
                  <Field label="CPF">
                    <Input
                      value={form.driverCpf}
                      inputMode="numeric"
                      onChange={(event) => onChangeForm({ driverCpf: maskCpf(event.target.value) })}
                      placeholder="000.000.000-00"
                    />
                    {onlyDigits(form.driverCpf).length === 11 && !isValidCpf(form.driverCpf) ? (
                      <p className="text-xs text-danger">
                        Este CPF não existe. Confira os números.
                      </p>
                    ) : null}
                  </Field>
                  <Field label="Telefone / WhatsApp">
                    <Input
                      value={form.driverPhone}
                      inputMode="tel"
                      onChange={(event) =>
                        onChangeForm({ driverPhone: maskPhone(event.target.value) })
                      }
                      placeholder="(00) 00000-0000"
                    />
                  </Field>
                  <Field label="Vínculo">
                    <Select
                      value={form.driverEmploymentType || ""}
                      onValueChange={(value) =>
                        onChangeForm({
                          driverEmploymentType: value as FreightDriverEmploymentType,
                        })
                      }
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Selecione" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="autonomo">Autônomo (TAC)</SelectItem>
                        <SelectItem value="transportadora">Transportadora</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                </div>
              </CardContent>
            </Card>
            <ChecklistBlock
              title="Documentos do motorista"
              block="driver"
              freight={freight}
              documents={documents}
              documentsLoading={documentsLoading}
              documentsError={documentsError}
              onUploadDocument={onUploadDocument}
              onOpenDocument={onOpenDocument}
            />
          </TabsContent>

          <TabsContent value="vehicle" className="mt-4 space-y-4">
            <Card className="shadow-card">
              <CardHeader>
                <CardTitle className="text-base">Dados do veículo</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <RegistryPicker
                  kind="vehicle"
                  entries={registry}
                  onPick={(entry) =>
                    onChangeForm({
                      vehicleDescription: entry.name,
                      vehiclePlate: entry.plate ?? "",
                      trailerPlate: entry.trailerPlate ?? "",
                      anttRegistration: entry.antt ?? "",
                    })
                  }
                  onSave={onSaveToRegistry}
                />
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  <Field label="Descrição">
                    <Input
                      value={form.vehicleDescription}
                      onChange={(event) => onChangeForm({ vehicleDescription: event.target.value })}
                      placeholder="Truck, carreta, baú..."
                    />
                  </Field>
                  <Field label="Placa do cavalo/caminhão">
                    <Input
                      value={form.vehiclePlate}
                      onChange={(event) =>
                        onChangeForm({ vehiclePlate: maskPlate(event.target.value) })
                      }
                      placeholder="ABC1D23"
                    />
                  </Field>
                  <Field label="Placa da carreta">
                    <Input
                      value={form.trailerPlate}
                      onChange={(event) =>
                        onChangeForm({ trailerPlate: maskPlate(event.target.value) })
                      }
                      placeholder="Se houver"
                    />
                  </Field>
                  <Field label="RNTRC / ANTT">
                    <Input
                      value={form.anttRegistration}
                      onChange={(event) =>
                        onChangeForm({
                          anttRegistration: onlyDigits(event.target.value).slice(0, 12),
                        })
                      }
                      placeholder="Registro na ANTT"
                    />
                  </Field>
                </div>
              </CardContent>
            </Card>
            <ChecklistBlock
              title="Documentos do veículo"
              block="vehicle"
              freight={freight}
              documents={documents}
              documentsLoading={documentsLoading}
              documentsError={documentsError}
              onUploadDocument={onUploadDocument}
              onOpenDocument={onOpenDocument}
            />
          </TabsContent>

          <TabsContent value="operation" className="mt-4">
            <ChecklistBlock
              title="Documentos da operação"
              block="operation"
              freight={freight}
              documents={documents}
              documentsLoading={documentsLoading}
              documentsError={documentsError}
              onUploadDocument={onUploadDocument}
              onOpenDocument={onOpenDocument}
            />
            {/* "Entrega final/Canhoto" removido da Operação: o comprovante de entrega
              é responsabilidade do motorista, na seção de Rastreamento. */}
          </TabsContent>

          <TabsContent value="payment" className="mt-4">
            <Card className="shadow-card">
              <CardHeader>
                <CardTitle className="text-base">Pagamento ao transportador</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  <Field label="Valor contratado do frete">
                    <CurrencyInput
                      value={form.freightValue}
                      onValueChange={(freightValue) => onChangeForm({ freightValue })}
                    />
                  </Field>
                  <Field label="Data prevista de pagamento">
                    <Input
                      type="date"
                      value={form.freightPaymentDueDate}
                      onChange={(event) =>
                        onChangeForm({ freightPaymentDueDate: event.target.value })
                      }
                    />
                  </Field>
                </div>
                <div className="rounded-xl border bg-muted/30 p-3 text-sm">
                  {paymentTitle ? (
                    <>
                      <p className="font-semibold">
                        Título {paymentTitle.titleNumber} — {formatCurrency(paymentTitle.amount)}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Vencimento {formatDate(paymentTitle.dueDate)} •{" "}
                        {getStatusLabel(paymentTitle.status)}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        A conta a pagar é atualizada automaticamente quando o valor ou a data mudam.
                        Financeiro faz a baixa na tela dele.
                      </p>
                    </>
                  ) : (
                    <p className="text-muted-foreground">
                      Ainda não gerado. Informe valor e data e salve para criar a conta a pagar do
                      frete.
                    </p>
                  )}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="tracking" className="mt-4">
            <DriverAccessCard
              freight={freight}
              order={order}
              canOperate={canOperate}
              checklist={checklist}
              access={driverAccess}
              generatedAccess={generatedDriverAccess}
              loading={driverAccessLoading}
              onGenerate={onGenerateDriverAccess}
              onRevoke={onRevokeDriverAccess}
              onOpenProof={onOpenDriverProof}
            />
          </TabsContent>
          <div className="material sticky bottom-24 z-10 mt-4 flex justify-end rounded-full border border-border p-2 shadow-elevated md:bottom-4">
            <Button onClick={onSaveForm}>
              <Save />
              Salvar todos os dados do frete
            </Button>
          </div>
        </Tabs>
      )}
    </>
  );
}

function CargoSummaryCard({
  freight,
  supplier,
  products,
}: {
  freight: FreightRecord;
  supplier?: string;
  products: SimulationProduct[];
}) {
  const totalBoxes = products.reduce((sum, product) => sum + (product.boxes ?? 0), 0);
  const totalUnits = products.reduce((sum, product) => sum + (product.quantityTotal ?? 0), 0);
  const plannedFreightValue = freight.plannedFreightValue ?? 0;
  const contractedFreightValue = freight.freightValue;
  const availableFreightValue = plannedFreightValue - contractedFreightValue;
  const [origin, destination] = freight.route.split("→").map((part) => part.trim());
  const pairs: Array<[string, string]> = [
    ["Cliente", freight.client || "—"],
    ["Fornecedor", supplier || "—"],
    ["Origem", origin || freight.unit || "—"],
    ["Destino", destination || "—"],
    ["Previsão de coleta", freight.pickupDate ? formatDateTime(freight.pickupDate) : "—"],
    [
      "Previsão de entrega",
      freight.expectedDeliveryDate ? formatDateTime(freight.expectedDeliveryDate) : "—",
    ],
  ];
  return (
    <Card className="shadow-card">
      <CardHeader>
        <CardTitle className="text-base">Resumo da carga</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-2xl bg-primary-soft p-3.5">
            <p className="text-xs text-muted-foreground">Valor previsto liberado</p>
            <p className="mt-1 text-lg font-semibold text-primary">
              {formatCurrency(plannedFreightValue)}
            </p>
          </div>
          <div className="rounded-2xl bg-muted p-3.5">
            <p className="text-xs text-muted-foreground">Valor contratado</p>
            <p className="mt-1 text-lg font-semibold">{formatCurrency(contractedFreightValue)}</p>
          </div>
          <div className="rounded-2xl bg-muted p-3.5">
            <p className="text-xs text-muted-foreground">Saldo previsto</p>
            <p
              className={cn(
                "mt-1 text-lg font-semibold",
                availableFreightValue < 0 ? "text-danger" : "text-success",
              )}
            >
              {formatCurrency(availableFreightValue)}
            </p>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {pairs.map(([label, value]) => (
            <div key={label} className="space-y-0.5">
              <p className="text-xs text-muted-foreground">{label}</p>
              <p className="text-sm font-medium">{value}</p>
            </div>
          ))}
        </div>
        {products.length ? (
          <div className="overflow-hidden rounded-xl border">
            <div className="grid grid-cols-[1fr_auto_auto] gap-3 border-b bg-muted/40 px-3 py-2 text-xs font-medium text-muted-foreground">
              <span>Produto</span>
              <span className="text-right">QTD.(CX)</span>
              <span className="text-right">Qtd. total</span>
            </div>
            {products.map((product) => (
              <div
                key={product.id}
                className="grid grid-cols-[1fr_auto_auto] gap-3 border-b px-3 py-2 text-sm last:border-b-0"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium">{product.product}</p>
                  {product.code ? (
                    <p className="truncate text-xs text-muted-foreground">{product.code}</p>
                  ) : null}
                </div>
                <span className="text-right">{(product.boxes ?? 0).toLocaleString("pt-BR")}</span>
                <span className="text-right">
                  {(product.quantityTotal ?? 0).toLocaleString("pt-BR")}
                </span>
              </div>
            ))}
            <div className="grid grid-cols-[1fr_auto_auto] gap-3 bg-muted/40 px-3 py-2 text-sm font-semibold">
              <span>Total</span>
              <span className="text-right">{totalBoxes.toLocaleString("pt-BR")}</span>
              <span className="text-right">{totalUnits.toLocaleString("pt-BR")}</span>
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Sem itens de carga informados.</p>
        )}
      </CardContent>
    </Card>
  );
}

function StatusPill({
  label,
  done,
  total,
  ready,
}: {
  label: string;
  done: number;
  total: number;
  ready: boolean;
}) {
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <div className="rounded-2xl bg-muted p-3.5">
      <div className="flex items-center justify-between text-sm">
        <span className="font-medium">{label}</span>
        <span className={cn("text-xs", ready ? "text-success" : "text-muted-foreground")}>
          {done}/{total}
        </span>
      </div>
      <Progress value={percent} className="mt-2 h-1.5 bg-card" />
    </div>
  );
}

function ChecklistBlock({
  title,
  block,
  freight,
  documents,
  documentsLoading,
  documentsError,
  onUploadDocument,
  onOpenDocument,
}: {
  title: string;
  block: FreightChecklistBlock;
  freight: FreightRecord;
  documents: FreightDocumentRecord[];
  documentsLoading: boolean;
  documentsError: string | null;
  onUploadDocument: (payload: {
    type: FreightDocumentType;
    file: File;
    notes: string;
  }) => Promise<void>;
  onOpenDocument: (document: FreightDocumentRecord) => void;
}) {
  const items = getBlockItems(block, freight.cargoType);
  return (
    <Card className="shadow-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <FileText className="h-4 w-4 text-primary" />
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {documentsError ? (
          <p className="rounded-lg border border-warning/30 bg-warning-soft p-3 text-xs text-warning">
            {documentsError}
          </p>
        ) : null}
        {documentsLoading ? (
          <p className="text-sm text-muted-foreground">Carregando documentos...</p>
        ) : null}
        {items.map((item) => (
          <ChecklistRow
            key={item.type}
            item={item}
            freight={freight}
            attached={documents.filter((doc) => doc.type === item.type)}
            onUploadDocument={onUploadDocument}
            onOpenDocument={onOpenDocument}
          />
        ))}
      </CardContent>
    </Card>
  );
}

function formatFileSize(size?: number) {
  if (!size || size <= 0) return "";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(0)} KB`;
  return `${(size / (1024 * 1024)).toFixed(2)} MB`;
}

function AttachmentPreview({
  doc,
  onOpen,
}: {
  doc: FreightDocumentRecord;
  onOpen: (doc: FreightDocumentRecord) => void;
}) {
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const isImage = doc.mimeType?.startsWith("image/");
  const isPdf = doc.mimeType === "application/pdf";

  useEffect(() => {
    let cancelled = false;
    if (!isImage || !doc.filePath) return;
    getFreightDocumentSignedUrl(doc.filePath)
      .then((url) => {
        if (!cancelled) setThumbUrl(url);
      })
      .catch(() => {
        /* silencioso: mantém ícone */
      });
    return () => {
      cancelled = true;
    };
  }, [doc.filePath, isImage]);

  return (
    <div className="flex items-center gap-2 rounded-lg border bg-muted/40 p-2">
      <div className="grid h-10 w-10 flex-none place-items-center overflow-hidden rounded-md border bg-background">
        {isImage && thumbUrl ? (
          <img src={thumbUrl} alt={doc.fileName} className="h-full w-full object-cover" />
        ) : (
          <FileText className={cn("h-5 w-5", isPdf ? "text-danger" : "text-muted-foreground")} />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs font-medium">{doc.fileName}</p>
        <p className="text-[10px] text-muted-foreground">
          {[formatFileSize(doc.fileSize), formatDateTime(doc.createdAt)]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      <Button
        size="sm"
        variant="ghost"
        className="h-8 px-2"
        onClick={() => onOpen(doc)}
        disabled={!doc.filePath}
        title={doc.filePath ? "Abrir documento" : "Pré-visualização indisponível"}
      >
        <ExternalLink className="h-3.5 w-3.5" />
      </Button>
    </div>
  );
}

function ChecklistRow({
  item,
  freight,
  attached,
  onUploadDocument,
  onOpenDocument,
}: {
  item: FreightChecklistItem;
  freight: FreightRecord;
  attached: FreightDocumentRecord[];
  onUploadDocument: (payload: {
    type: FreightDocumentType;
    file: File;
    notes: string;
  }) => Promise<void>;
  onOpenDocument: (document: FreightDocumentRecord) => void;
}) {
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [rowError, setRowError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const required = isRequiredForCargo(item, freight.cargoType);
  const done = attached.length > 0;

  const handleFile = async (file?: File) => {
    if (!file) return;
    setRowError(null);
    const validation = validateFreightDocumentFile(file);
    if (validation) {
      setRowError(validation);
      toast.error(validation);
      return;
    }
    setUploading(true);
    try {
      await onUploadDocument({ type: item.type, file, notes: "" });
      toast.success(`${item.label}: documento anexado.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Não foi possível anexar.";
      setRowError(message);
      toast.error(message);
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  return (
    <div
      className={cn(
        "rounded-2xl bg-muted/70 p-3.5 transition-colors",
        done && "bg-success-soft/50",
        dragOver && "bg-primary-soft ring-2 ring-ring",
      )}
      onDragOver={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!uploading) setDragOver(true);
      }}
      onDragLeave={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setDragOver(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setDragOver(false);
        const file = event.dataTransfer.files?.[0];
        if (file) void handleFile(file);
      }}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2">
          {done ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 flex-none text-success" />
          ) : (
            <Circle
              className={cn(
                "mt-0.5 h-4 w-4 flex-none",
                required ? "text-warning" : "text-muted-foreground",
              )}
            />
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
              <span className="min-w-0 truncate">{item.label}</span>
              {required ? (
                <Badge className="rounded-full bg-warning/15 text-[10px] text-warning hover:bg-warning/20">
                  Obrigatório
                </Badge>
              ) : (
                <Badge variant="outline" className="rounded-full text-[10px] text-muted-foreground">
                  Opcional
                </Badge>
              )}
            </div>
            {item.helper ? (
              <p className="mt-0.5 text-xs text-muted-foreground">{item.helper}</p>
            ) : null}
            <p className="mt-0.5 text-[10px] text-muted-foreground">PDF, JPG ou PNG · até 10 MB</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <input
            ref={inputRef}
            type="file"
            accept="application/pdf,image/jpeg,image/png"
            className="sr-only"
            onChange={(event) => handleFile(event.target.files?.[0])}
          />
          <Button
            size="sm"
            variant={done ? "outline" : "soft"}
            disabled={uploading}
            onClick={() => inputRef.current?.click()}
          >
            <Upload />
            {uploading ? "Enviando..." : done ? "Substituir" : "Anexar"}
          </Button>
        </div>
      </div>

      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={uploading}
        className={cn(
          "mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground transition-colors",
          "hover:border-primary/60 hover:bg-primary/5 hover:text-foreground",
          dragOver && "border-primary bg-primary/10 text-foreground",
          uploading && "opacity-60",
        )}
      >
        <Upload className="h-3.5 w-3.5" />
        {dragOver
          ? "Solte o arquivo para anexar"
          : uploading
            ? "Enviando arquivo..."
            : "Arraste um arquivo aqui ou clique para selecionar"}
      </button>

      {rowError ? (
        <p className="mt-2 rounded-md border border-danger/30 bg-danger-soft px-2 py-1 text-[11px] text-danger">
          {rowError}
        </p>
      ) : null}

      {attached.length > 0 ? (
        <div className="mt-2 space-y-1">
          {attached.map((doc) => (
            <AttachmentPreview key={doc.id} doc={doc} onOpen={onOpenDocument} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

const REFUSAL_COST_OWNERS: ExpenseAllocationCostOwner[] = [
  "Master",
  "Comercial",
  "Transportadora",
  "Cliente",
  "Fornecedor",
  "Outro",
];

function DeliveryRefusalCard({
  freight,
  access,
  canOperate,
  onResolve,
  onOpenEvidence,
}: {
  freight: FreightRecord;
  access: DriverAccessSummary | null;
  canOperate: boolean;
  onResolve: (resolution: DeliveryRefusalResolution) => Promise<void>;
  onOpenEvidence: (filePath: string) => void;
}) {
  const [notes, setNotes] = useState("");
  const [additionalCost, setAdditionalCost] = useState(0);
  const [costOwner, setCostOwner] = useState<ExpenseAllocationCostOwner>("Master");
  const [submitting, setSubmitting] = useState<DeliveryRefusalDecision | null>(null);
  const latestRefusal = [...(access?.events ?? [])]
    .reverse()
    .find(
      (event) =>
        event.occurrenceType === "Cliente recusou a entrega" ||
        event.occurrenceType === "Descarga recusada",
    );

  const hasRefusalStatus =
    (access?.freightStatus ?? freight.status) === "delivery_refused" ||
    (access?.freightStatus ?? freight.status) === "returning" ||
    (access?.freightStatus ?? freight.status) === "returned";
  if (!latestRefusal && !hasRefusalStatus) return null;

  const scope = metadataText(latestRefusal?.metadata, "refusal_scope");
  const refusedItems = metadataText(latestRefusal?.metadata, "refused_items");
  const evidencePath = metadataText(latestRefusal?.metadata, "evidence_path");
  const evidenceFileName = metadataText(latestRefusal?.metadata, "evidence_file_name");
  const currentStatus = access?.freightStatus ?? freight.status;

  async function submit(decision: DeliveryRefusalDecision) {
    if (decision !== "returned" && !notes.trim()) {
      toast.error("Informe a orientação ou justificativa da decisão.");
      return;
    }
    setSubmitting(decision);
    try {
      await onResolve({
        decision,
        notes: notes.trim() || "Mercadoria devolvida à origem e conferida.",
        additionalCost,
        costOwner: additionalCost > 0 ? costOwner : undefined,
      });
      setNotes("");
      setAdditionalCost(0);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível resolver a recusa.");
    } finally {
      setSubmitting(null);
    }
  }

  return (
    <Card className="border-danger/40 bg-danger-soft/20 shadow-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base text-danger">
          <PackageX className="h-5 w-5" /> Entrega recusada pelo cliente
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 text-sm md:grid-cols-2 xl:grid-cols-4">
          <div>
            <p className="text-xs text-muted-foreground">Ocorrência</p>
            <p className="font-medium">
              {latestRefusal?.occurredAt ? formatDateTime(latestRefusal.occurredAt) : "Registrada"}
            </p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Recusa</p>
            <p className="font-medium">{scope === "partial" ? "Parcial" : "Total"}</p>
          </div>
          <div className="md:col-span-2">
            <p className="text-xs text-muted-foreground">Motivo</p>
            <p className="font-medium">{latestRefusal?.notes || "Não informado"}</p>
          </div>
        </div>

        {refusedItems ? (
          <div className="rounded-xl border bg-background/80 p-3 text-sm">
            <p className="text-xs text-muted-foreground">Produtos recusados</p>
            <p className="mt-1 whitespace-pre-wrap font-medium">{refusedItems}</p>
          </div>
        ) : null}

        {evidencePath ? (
          <Button variant="outline" size="sm" onClick={() => onOpenEvidence(evidencePath)}>
            <ExternalLink /> {evidenceFileName || "Abrir evidência da recusa"}
          </Button>
        ) : null}

        {currentStatus === "delivery_refused" && canOperate ? (
          <div className="space-y-3 rounded-xl border bg-background/90 p-4">
            <div>
              <Label>Orientação para o motorista</Label>
              <Textarea
                className="mt-1"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="Ex.: retornar amanhã às 08h ou devolver a carga ao CD."
              />
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <Field label="Custo adicional previsto (R$)">
                <CurrencyInput value={additionalCost} onValueChange={setAdditionalCost} />
              </Field>
              <Field label="Responsável pelo custo">
                <Select
                  value={costOwner}
                  disabled={additionalCost <= 0}
                  onValueChange={(value) => setCostOwner(value as ExpenseAllocationCostOwner)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {REFUSAL_COST_OWNERS.map((owner) => (
                      <SelectItem key={owner} value={owner}>
                        {owner}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <p className="text-xs text-muted-foreground">
              Se houver custo, será criada uma conta a pagar ligada ao pedido para o Financeiro.
            </p>
            <div className="grid gap-2 md:grid-cols-3">
              <Button disabled={Boolean(submitting)} onClick={() => void submit("reattempt")}>
                <RotateCw /> Nova tentativa
              </Button>
              <Button
                variant="soft"
                disabled={Boolean(submitting)}
                onClick={() => void submit("return")}
              >
                <ArrowRight /> Iniciar retorno
              </Button>
              <Button
                variant="destructive"
                disabled={Boolean(submitting)}
                onClick={() => void submit("cancel")}
              >
                <XCircle /> Cancelar operação
              </Button>
            </div>
          </div>
        ) : null}

        {currentStatus === "returning" ? (
          <div className="flex flex-col gap-3 rounded-xl border border-warning/30 bg-warning-soft p-4 text-sm md:flex-row md:items-center md:justify-between">
            <div>
              <p className="font-semibold text-warning">Retorno em andamento</p>
              <p className="text-muted-foreground">
                Confirme somente quando a mercadoria chegar e for conferida na origem.
              </p>
            </div>
            {canOperate ? (
              <Button disabled={Boolean(submitting)} onClick={() => void submit("returned")}>
                <CheckCircle2 /> Confirmar devolução
              </Button>
            ) : null}
          </div>
        ) : null}

        {currentStatus === "returned" ? (
          <p className="rounded-xl border border-danger/30 bg-background/80 p-4 text-sm font-medium text-danger">
            Mercadoria devolvida à origem. O pedido não foi marcado como entregue.
          </p>
        ) : null}

        {!canOperate && currentStatus === "delivery_refused" ? (
          <p className="rounded-xl border border-warning/30 bg-warning-soft p-3 text-sm text-warning">
            Aguardando o time de Frete definir nova tentativa, retorno ou cancelamento.
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

function metadataText(metadata: Record<string, unknown> | undefined, key: string) {
  const value = metadata?.[key];
  return typeof value === "string" ? value : "";
}

function DriverAccessCard({
  freight,
  order,
  canOperate,
  checklist,
  access,
  generatedAccess,
  loading,
  onGenerate,
  onRevoke,
  onOpenProof,
}: {
  freight?: FreightRecord;
  order?: Order;
  canOperate: boolean;
  checklist: FreightChecklistStatus | null;
  access: DriverAccessSummary | null;
  generatedAccess: GeneratedDriverAccess | null;
  loading: boolean;
  onGenerate: () => void;
  onRevoke: () => void;
  onOpenProof: (filePath: string) => void;
}) {
  const [copying, setCopying] = useState<string | null>(null);
  const financiallyReleased = isOrderFinanciallyReleased(order);
  const canRelease = canOperate && financiallyReleased && (checklist?.canReleaseDriver ?? false);

  const copyText = async (label: string, value: string) => {
    setCopying(label);
    try {
      await navigator.clipboard?.writeText(value);
      toast.success(`${label} copiado.`);
    } finally {
      setCopying(null);
    }
  };

  return (
    <Card className="shadow-card">
      <CardHeader>
        <CardTitle className="text-base">Acesso temporário do motorista</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
        {canOperate ? (
          <div className="space-y-3 rounded-2xl border p-4">
            {!freight ? null : (
              <>
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold">{freight.code}</p>
                    <p className="text-xs text-muted-foreground">
                      Motorista: {freight.driverName || "não informado"}
                    </p>
                  </div>
                  <Badge variant="outline">
                    {loading ? "Carregando" : accessStatusLabel(access)}
                  </Badge>
                </div>

                {generatedAccess ? (
                  <div className="space-y-3 rounded-xl border border-primary/30 bg-primary-soft p-3">
                    <div>
                      <p className="text-xs font-semibold text-muted-foreground">Link</p>
                      <p className="break-all text-sm">{generatedAccess.url}</p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-muted-foreground">PIN</p>
                      <p className="text-2xl font-bold tracking-widest">{generatedAccess.pin}</p>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={copying === "Link"}
                        onClick={() => copyText("Link", generatedAccess.url)}
                      >
                        <Copy />
                        Copiar link
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={copying === "PIN"}
                        onClick={() => copyText("PIN", generatedAccess.pin)}
                      >
                        <Copy />
                        Copiar PIN
                      </Button>
                    </div>
                  </div>
                ) : (
                  <p className="rounded-xl bg-muted p-3 text-sm text-muted-foreground">
                    Gere um novo acesso para copiar link e senha.
                  </p>
                )}

                {!canRelease ? (
                  <p className="rounded-xl border border-warning/30 bg-warning-soft p-3 text-xs text-warning">
                    {!canOperate
                      ? "Seu perfil pode acompanhar, mas não pode gerar o link/PIN do motorista."
                      : financiallyReleased
                        ? "Complete os documentos obrigatórios (motorista, veículo e operação) antes de gerar o link."
                        : "O link do motorista só pode ser gerado depois que a NF do pedido for registrada."}
                  </p>
                ) : null}

                <div className="grid gap-2 sm:grid-cols-2">
                  <Button variant="soft" disabled={!canRelease} onClick={onGenerate}>
                    <RotateCw />
                    Gerar novo acesso
                  </Button>
                  <Button
                    variant="outline"
                    disabled={!access || access.status !== "active"}
                    onClick={onRevoke}
                  >
                    <XCircle />
                    Revogar
                  </Button>
                </div>

                <div className="grid gap-2 text-xs text-muted-foreground sm:grid-cols-2">
                  <p>Expira: {access?.expiresAt ? formatDateTime(access.expiresAt) : "-"}</p>
                  <p>Tentativas inválidas: {access?.failedAttempts ?? 0}</p>
                  <p>
                    Desbloqueio: {access?.lockedUntil ? formatDateTime(access.lockedUntil) : "-"}
                  </p>
                  <p>Concluído: {access?.completedAt ? formatDateTime(access.completedAt) : "-"}</p>
                </div>
              </>
            )}
          </div>
        ) : null}

        <div className="space-y-3 rounded-2xl border p-4">
          <h3 className="font-semibold">Timeline do motorista</h3>
          {access?.events.length
            ? access.events.map((event) => (
                <div key={event.id} className="flex items-start gap-3 text-sm">
                  <div className="mt-1 h-3 w-3 rounded-full bg-primary" />
                  <div>
                    <p className="font-medium">{event.eventLabel}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatDateTime(event.occurredAt)}
                    </p>
                    {event.occurrenceType ? (
                      <p className="mt-1 text-xs font-medium text-warning">
                        {event.occurrenceType}
                      </p>
                    ) : null}
                    {event.receiverName ? (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Recebido por {event.receiverName}
                        {event.receiverDocument ? ` • ${event.receiverDocument}` : ""}
                      </p>
                    ) : null}
                    {event.notes ? (
                      <p className="mt-1 text-xs text-muted-foreground">{event.notes}</p>
                    ) : null}
                  </div>
                </div>
              ))
            : DRIVER_EVENT_FLOW.map((step) => (
                <div key={step.type} className="flex items-start gap-3 text-sm">
                  <div className="mt-1 h-3 w-3 rounded-full bg-muted" />
                  <div>
                    <p className="font-medium">{step.label}</p>
                    <p className="text-xs text-muted-foreground">Pendente</p>
                  </div>
                </div>
              ))}

          {access?.proofs.length ? (
            <div className="space-y-2 rounded-xl border bg-muted/30 p-3">
              <p className="text-sm font-semibold">Comprovante</p>
              {access.proofs.map((proof) => (
                <Button
                  key={proof.id}
                  variant="outline"
                  size="sm"
                  disabled={!proof.filePath}
                  onClick={() => onOpenProof(proof.filePath)}
                >
                  <Link2 />
                  {proof.fileName || "Abrir comprovante"}
                </Button>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">Comprovante ainda não enviado.</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("space-y-1", className)}>
      <Label className="text-xs text-muted-foreground">{label}</Label>
      {children}
    </div>
  );
}

function accessStatusLabel(access: DriverAccessSummary | null) {
  if (!access) return "Sem acesso";
  return (
    {
      active: "Ativo",
      expired: "Expirado",
      revoked: "Revogado",
      locked: "Bloqueado",
      completed: "Concluído",
    } satisfies Record<DriverAccessSummary["status"], string>
  )[access.status];
}

/** Transforma um cadastro salvo em dados do frete, ou o contrário. */
function RegistryPicker({
  kind,
  entries,
  onPick,
  onSave,
}: {
  kind: RegistryKind;
  entries: RegistryEntry[];
  onPick: (entry: RegistryEntry) => void;
  onSave: (kind: RegistryKind) => void;
}) {
  const options = entries.filter((entry) => entry.kind === kind && entry.active);
  const label = REGISTRY_LABEL[kind].one.toLowerCase();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        value=""
        disabled={options.length === 0}
        onValueChange={(id) => {
          const entry = options.find((item) => item.id === id);
          if (entry) onPick(entry);
        }}
      >
        <SelectTrigger className="w-full sm:w-72" aria-label={`Usar ${label} do cadastro`}>
          <SelectValue
            placeholder={options.length ? `Usar ${label} do cadastro` : `Sem ${label} no cadastro`}
          />
        </SelectTrigger>
        <SelectContent>
          {options.map((entry) => (
            <SelectItem key={entry.id} value={entry.id}>
              {entry.name}
              {entry.plate || entry.document ? ` • ${entry.plate ?? entry.document}` : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button type="button" variant="ghost" size="sm" onClick={() => onSave(kind)}>
        <Save />
        Salvar no cadastro
      </Button>
    </div>
  );
}

function isRegistryKind(view: FreightView | undefined): view is RegistryKind {
  return view === "carrier" || view === "driver" || view === "vehicle";
}

function validateFreightForm(form: FreightFormState) {
  const cpf = onlyDigits(form.driverCpf);
  if (cpf && !isValidCpf(cpf)) return "O CPF do motorista não é válido.";
  const document = onlyDigits(form.carrierDocument);
  if (document && !isValidCpf(document) && !isValidCnpj(document)) {
    return "O CNPJ/CPF da transportadora não é válido.";
  }
  const phone = onlyDigits(form.driverPhone);
  if (phone && phone.length < 10) return "Informe o telefone do motorista com DDD.";
  if (form.vehiclePlate && !isValidPlate(form.vehiclePlate))
    return "A placa do veículo não é válida.";
  if (form.trailerPlate && !isValidPlate(form.trailerPlate))
    return "A placa da carreta não é válida.";
  return null;
}

function createFreightFormState(freight?: FreightRecord): FreightFormState {
  return {
    carrierName: freight?.carrierName ?? "",
    carrierDocument: maskCpfOrCnpj(freight?.carrierDocument ?? ""),
    driverName: freight?.driverName ?? "",
    driverCpf: maskCpf(freight?.driverCpf ?? ""),
    driverPhone: maskPhone(freight?.driverPhone ?? ""),
    driverEmploymentType: freight?.driverEmploymentType ?? "",
    vehicleDescription: freight?.vehicleDescription ?? "",
    vehiclePlate: maskPlate(freight?.vehiclePlate ?? ""),
    trailerPlate: maskPlate(freight?.trailerPlate ?? ""),
    anttRegistration: freight?.anttRegistration ?? "",
    cargoType: freight?.cargoType ?? "comum",
    route: freight?.route ?? "",
    freightValue: freight?.freightValue ?? 0,
    pickupDate: toDateTimeInput(freight?.pickupDate),
    expectedDeliveryDate: toDateTimeInput(freight?.expectedDeliveryDate),
    freightPaymentDueDate: toDateInput(freight?.freightPaymentDueDate),
    notes: freight?.notes ?? "",
  };
}

function toDateTimeInput(value?: string) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromDateTimeInput(value: string, fallback: string) {
  if (!value) return fallback;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
  return date.toISOString();
}

function toDateInput(value?: string) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function fromDateInputOptional(value: string): string | undefined {
  if (!value) return undefined;
  const date = new Date(`${value}T12:00:00`);
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toISOString();
}
