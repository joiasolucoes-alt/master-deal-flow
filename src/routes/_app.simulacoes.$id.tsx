import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, Link, useNavigate, useParams } from "@tanstack/react-router";
import {
  ArrowLeft,
  CheckCircle2,
  Copy,
  Download,
  MessageSquare,
  Pencil,
  Plus,
  Send,
  Trash2,
  TrendingUp,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { PageHeader } from "@/components/app/page-header";
import { CepInput } from "@/components/app/cep-input";
import { CurrencyInput } from "@/components/app/currency-input";
import { InstallmentDaysInput } from "@/components/app/installment-days-input";
import { NumberInput } from "@/components/app/number-input";
import { PercentageInput } from "@/components/app/percentage-input";
import { ProductCombobox } from "@/components/app/product-combobox";
import { ProgressStepper } from "@/components/app/progress-stepper";
import { StatusBadge } from "@/components/app/status-badge";
import { ViabilityBadge } from "@/components/app/viability-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/app/empty-state";
import { useAppContext } from "@/features/app/app-context";
import { createWalletFromSimulationOrder } from "@/features/negotiation-wallets";
import { businessUnits } from "@/data/users";
import type {
  Client,
  ExpenseAllocation,
  ExpenseItem,
  Product,
  PurchaseItem,
  Simulation,
  SimulationProduct,
  Supplier,
  User,
} from "@/data/types";
import {
  getExpenseBases,
  getExpenseTotal,
  getInvoicePassThrough,
  getInvoicePrice,
  getProductCostTotal,
  getProductSaleTotal,
  getPurchaseShare,
  getSimulationCostImpact,
  getSimulationSensitivity,
  getSimulationTotals,
} from "@/lib/calculations";
import { ATTENTION_MARGIN_TARGET, MINIMUM_MARGIN_TARGET } from "@/lib/constants";
import { formatCurrency, formatDate, formatPercent, formatPrecisePercent } from "@/lib/format";
import { toast } from "sonner";
import { downloadTextFile } from "@/lib/actions";
import { readLocalStorage, writeLocalStorage } from "@/lib/local-storage";
import { createSupabaseApprovalRepository } from "@/features/approvals/repositories/supabaseApprovalRepository";
import { createSupabaseSimulationRepository } from "@/features/simulations/repositories/supabaseSimulationRepository";
import {
  canConfirmSimulationAsOrder,
  convertSimulationToOrder,
} from "@/features/simulations/services/simulationService";
import { initializeApprovalFlow } from "@/features/approvals/approvalFlow";
import {
  canCreateSimulation,
  canEditSimulation,
  canSubmitSimulationForApproval,
  isPendingApprovalStatus,
  normalizeRole,
} from "@/lib/permissions";
import { matchesUserIdentity } from "@/lib/userIdentity";
import { filterSimulationsForUser } from "@/lib/visibility";
import { isRemoteReadStale, markRemoteRead, queueRemoteWrite } from "@/lib/remoteWrites";
import { getSupabaseConfigStatus } from "@/lib/supabaseClient";
import { isSupabaseProvider } from "@/lib/dataProvider";
import {
  getSimulationAdjustmentReason,
  isSimulationAdjustmentRequested,
} from "@/lib/simulationStatus";
import {
  areSimulationPayablesPaidWithProof,
  linkSimulationTitlesToOrder,
  splitInstallments,
} from "@/features/finance/financialTitleHelpers";
import { getPaymentProofSignedUrl } from "@/features/finance/paymentProofStorage";
import { linkFreightToConfirmedOrder } from "@/features/freights/freightHelpers";

export const Route = createFileRoute("/_app/simulacoes/$id")({
  component: SimulationDetailPage,
});

const STEPS = ["Pedido", "Produtos", "NF/Custos", "Despesas", "Pagamento", "Resumo"];
const ORDER_CATALOG_STORAGE_KEY = "master-flow-order-catalogs";
const SIMULATION_FORM_DRAFT_STORAGE_KEY = "master-flow-simulation-form-drafts";
/** A planilha trabalha com preço unitário de até 4 casas. */
const UNIT_PRICE_DIGITS = 4;
type StandardExpenseType = Extract<
  ExpenseItem["type"],
  "Frete" | "Comissão" | "Custo NF" | "STRINT" | "PIS E COFINS" | "Financeiro" | "Outros"
>;

const STANDARD_EXPENSE_TYPES: StandardExpenseType[] = [
  "Frete",
  "Comissão",
  "Custo NF",
  "STRINT",
  "PIS E COFINS",
  "Financeiro",
  "Outros",
];
const LOAD_MODE_OPTIONS: NonNullable<Simulation["loadMode"]>[] = ["Carga fechada", "Compartilhada"];
const PLANNED_VEHICLE_OPTIONS: NonNullable<Simulation["plannedVehicleType"]>[] = [
  "Carreta",
  "Truck",
  "Toco",
  "3/4",
];
const REQUIRED_TEXT_FIELDS: Array<
  [
    keyof Pick<
      Simulation,
      | "client"
      | "supplier"
      | "deliveryCity"
      | "deliveryState"
      | "owner"
      | "unit"
      | "paymentCondition"
    >,
    string,
  ]
> = [
  ["client", "cliente"],
  ["supplier", "fornecedor"],
  ["deliveryCity", "cidade de entrega"],
  ["deliveryState", "UF"],
  ["owner", "responsável"],
  ["unit", "unidade"],
  ["paymentCondition", "condição de pagamento"],
];

interface OrderCatalogItem {
  id: string;
  name: string;
  city?: string;
  state?: string;
  unit?: string;
  role?: string;
  email?: string;
}

type OrderCatalogKey = "clients" | "suppliers";
type OrderCatalogField = keyof Pick<
  OrderCatalogItem,
  "name" | "city" | "state" | "unit" | "role" | "email"
>;

interface OrderCatalogs {
  clients: OrderCatalogItem[];
  suppliers: OrderCatalogItem[];
}

interface SavedSimulationFormDraft {
  draft: Simulation;
  step: number;
  updatedAt: string;
}

type SavedSimulationFormDrafts = Record<string, SavedSimulationFormDraft>;

function createInitialOrderCatalogs(clients: Client[], suppliers: Supplier[]): OrderCatalogs {
  return {
    clients: clients
      .filter((client) => client.active ?? true)
      .map((client) => ({
        id: client.id,
        name: client.name,
        city: client.city,
        state: client.state,
        unit: client.unit,
      })),
    suppliers: suppliers
      .filter((supplier) => supplier.active ?? true)
      .map((supplier) => ({
        id: supplier.id,
        name: supplier.name,
        city: supplier.city,
        state: supplier.state,
      })),
  };
}

function getOptionsWithCurrent(items: OrderCatalogItem[], current: string) {
  if (!current.trim() || items.some((item) => item.name === current)) return items;
  return [{ id: `current-${current}`, name: current }, ...items];
}

function validateSimulation(simulation: Simulation) {
  const missingFields = REQUIRED_TEXT_FIELDS.filter(
    ([key]) => !String(simulation[key] ?? "").trim(),
  ).map(([, label]) => label);

  if (simulation.products.length === 0) missingFields.push("ao menos um produto");
  if (
    simulation.products.some(
      (product) =>
        !product.product.trim() ||
        product.boxes <= 0 ||
        product.unitsPerBox <= 0 ||
        product.saleUnit <= 0 ||
        product.costUnit < 0,
    )
  ) {
    missingFields.push("produtos com quantidades e valores válidos");
  }

  return missingFields;
}

function createEmptySimulation(
  user?: User | null,
  clients: Client[] = [],
  suppliers: Supplier[] = [],
): Simulation {
  const id = `sim-${Date.now()}`;
  const owner = user?.name ?? "";
  const unit = user?.unit ?? businessUnits[0];
  const firstClient = clients.find((client) => client.active ?? true);
  const firstSupplier = suppliers.find((supplier) => supplier.active ?? true);
  return {
    id,
    number: `SIM-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 999)).padStart(4, "0")}`,
    client: firstClient?.name ?? "",
    supplier: firstSupplier?.name ?? "",
    deliveryCity: firstClient?.city ?? "",
    deliveryState: firstClient?.state ?? "",
    owner,
    unit,
    paymentCondition: formatInstallmentDays([14, 28]),
    loadMode: "Carga fechada",
    plannedVehicleType: "Truck",
    deliveryDate: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    validUntil: new Date(Date.now() + 1000 * 60 * 60 * 24 * 15).toISOString(),
    notes: "",
    status: "Rascunho",
    priority: "Média",
    products: [],
    purchaseItems: [],
    expenseItems: normalizeExpenseItems([]),
    financial: {
      installmentDays: [14, 28],
      bank: "",
      paymentMethod: "Boleto bancário",
      account: "",
      discountPercent: 0,
      notes: "",
      invoiceMode: "auto",
      productTaxRates: {},
    },
  };
}

function clampStep(value?: number) {
  if (typeof value !== "number" || Number.isNaN(value)) return 0;
  return Math.max(0, Math.min(STEPS.length - 1, value));
}

function getSimulationFormDraftKey(routeId: string, userId?: string, userEmail?: string) {
  if (routeId !== "nova") return routeId;
  return `nova:${userId ?? userEmail ?? "visitante"}`;
}

function readSavedSimulationFormDraft(key: string) {
  const drafts = readLocalStorage<SavedSimulationFormDrafts>(SIMULATION_FORM_DRAFT_STORAGE_KEY, {});
  return drafts[key];
}

function writeSavedSimulationFormDraft(key: string, draft: Simulation, step: number) {
  const drafts = readLocalStorage<SavedSimulationFormDrafts>(SIMULATION_FORM_DRAFT_STORAGE_KEY, {});
  writeLocalStorage<SavedSimulationFormDrafts>(SIMULATION_FORM_DRAFT_STORAGE_KEY, {
    ...drafts,
    [key]: { draft, step, updatedAt: new Date().toISOString() },
  });
}

function clearSavedSimulationFormDraft(key: string) {
  if (typeof window === "undefined") return;
  const drafts = readLocalStorage<SavedSimulationFormDrafts>(SIMULATION_FORM_DRAFT_STORAGE_KEY, {});
  if (!drafts[key]) return;
  const nextDrafts = { ...drafts };
  delete nextDrafts[key];
  writeLocalStorage<SavedSimulationFormDrafts>(SIMULATION_FORM_DRAFT_STORAGE_KEY, nextDrafts);
}

function mergeWorkflowStateFromServer(draft: Simulation, source: Simulation): Simulation {
  return {
    ...draft,
    status: source.status,
    approvalChecklist: source.approvalChecklist,
    approvalFlow: source.approvalFlow,
    approvalNotes: source.approvalNotes,
    adjustmentReason: source.adjustmentReason,
    adjustmentRequestedAt: source.adjustmentRequestedAt,
    adjustmentRequestedBy: source.adjustmentRequestedBy,
    adjustmentStage: source.adjustmentStage,
    paymentRequestedAt: source.paymentRequestedAt,
    paymentPaidAt: source.paymentPaidAt,
    paymentPaidBy: source.paymentPaidBy,
    paymentReceiptFileName: source.paymentReceiptFileName,
    paymentReceiptFilePath: source.paymentReceiptFilePath,
    paymentReceiptAttachedAt: source.paymentReceiptAttachedAt,
    paymentReceiptAttachedBy: source.paymentReceiptAttachedBy,
    paymentValidationNotes: source.paymentValidationNotes,
    paymentValidatedAt: source.paymentValidatedAt,
    paymentValidatedBy: source.paymentValidatedBy,
    paymentAdjustmentReason: source.paymentAdjustmentReason,
    orderId: source.orderId,
    convertedAt: source.convertedAt,
  };
}

function createDefaultExpenseItem(type: StandardExpenseType): ExpenseItem {
  const defaults: Record<
    StandardExpenseType,
    Pick<ExpenseItem, "calculationType" | "calculationBase" | "value">
  > = {
    Frete: { calculationType: "fixed", value: 0 },
    Comissão: { calculationType: "percentage", calculationBase: "revenue", value: 2 },
    "Custo NF": { calculationType: "percentage", calculationBase: "purchaseTotal", value: 2 },
    STRINT: { calculationType: "percentage", calculationBase: "purchaseTotal", value: 0.4 },
    "PIS E COFINS": { calculationType: "percentage", calculationBase: "taxDifference", value: 0 },
    Financeiro: { calculationType: "percentage", calculationBase: "revenue", value: 1.4 },
    Outros: { calculationType: "fixed", value: 0 },
  };

  return {
    id: `ex-default-${type.toLowerCase().replace(/\s+/g, "-")}`,
    type,
    ...defaults[type],
  };
}

function isStandardExpenseType(type: ExpenseItem["type"]): type is StandardExpenseType {
  return STANDARD_EXPENSE_TYPES.includes(type as StandardExpenseType);
}

function normalizeExpenseItems(items: ExpenseItem[]) {
  const standardByType = new Map<StandardExpenseType, ExpenseItem>();
  const extraItems: ExpenseItem[] = [];

  items.forEach((item) => {
    const normalizedItem = { ...item, value: Number(item.value) || 0 };
    if (!isStandardExpenseType(normalizedItem.type)) {
      if (normalizedItem.value !== 0) extraItems.push(normalizedItem);
      return;
    }

    const current = standardByType.get(normalizedItem.type);
    if (!current || (current.value === 0 && normalizedItem.value !== 0)) {
      standardByType.set(normalizedItem.type, normalizedItem);
    }
  });

  return [
    ...STANDARD_EXPENSE_TYPES.map(
      (type) => standardByType.get(type) ?? createDefaultExpenseItem(type),
    ),
    ...extraItems,
  ];
}

function saveApprovalRecordWhenEnabled(payload: {
  id: string;
  simulationId: string;
  stage?: "financial" | "principal";
  approverId?: string;
  status: "pending" | "approved" | "adjustment_requested" | "rejected";
  checklist?: Record<string, unknown>;
  comment?: string;
}) {
  if (!isSupabaseProvider()) return;
  if (!getSupabaseConfigStatus().configured) {
    toast.error("Supabase não configurado. Aprovação registrada apenas localmente.");
    return;
  }

  const repository = createSupabaseApprovalRepository();
  const decidedAt = new Date().toISOString();
  void queueRemoteWrite(payload.id, () => repository.save({ ...payload, decidedAt })).catch(
    (error) => {
      console.warn("Simulação salva, mas a fila auxiliar de aprovação não foi registrada.", error);
    },
  );
}

function SimulationDetailPage() {
  const { id } = useParams({ from: "/_app/simulacoes/$id" });
  const navigate = useNavigate();
  const {
    auth,
    simulations,
    orders,
    financialTitles,
    freights,
    clients,
    suppliers,
    products,
    upsertSimulation,
    upsertOrder,
    upsertFinancialTitle,
    upsertFreight,
    upsertNegotiationWallet,
    addNotification,
  } = useAppContext();
  const currentUser = auth.user;
  const visibleSimulations = useMemo(
    () => filterSimulationsForUser(simulations, currentUser),
    [currentUser, simulations],
  );
  const [remoteSimulation, setRemoteSimulation] = useState<Simulation | null>(null);
  const localExistingSimulation =
    id === "nova" ? null : visibleSimulations.find((simulation) => simulation.id === id);
  const existingSimulation = remoteSimulation ?? localExistingSimulation;
  const draftStorageKey = useMemo(
    () => getSimulationFormDraftKey(id, currentUser?.id, currentUser?.email),
    [currentUser?.email, currentUser?.id, id],
  );
  const savedFormDraft = useMemo(
    () => readSavedSimulationFormDraft(draftStorageKey),
    [draftStorageKey],
  );
  const canUseSavedFormDraft = Boolean(
    savedFormDraft?.draft && (id === "nova" || savedFormDraft.draft.id === existingSimulation?.id),
  );
  const initial = useMemo(() => {
    const base = canUseSavedFormDraft
      ? savedFormDraft!.draft
      : (existingSimulation ?? createEmptySimulation(currentUser, clients, suppliers));
    return existingSimulation ? mergeWorkflowStateFromServer(base, existingSimulation) : base;
  }, [canUseSavedFormDraft, clients, currentUser, existingSimulation, savedFormDraft, suppliers]);
  const [draft, setDraft] = useState<Simulation>(initial);
  const [step, setStep] = useState(canUseSavedFormDraft ? clampStep(savedFormDraft?.step) : 0);
  const activeDraftStorageKeyRef = useRef(draftStorageKey);
  const canOpenSimulation = id === "nova" || Boolean(existingSimulation);
  const totals = useMemo(() => getSimulationTotals(draft), [draft]);
  const costImpact = useMemo(() => getSimulationCostImpact(draft), [draft]);
  const sensitivity = useMemo(() => getSimulationSensitivity(draft), [draft]);
  const userCanCreate = canCreateSimulation(currentUser);
  const userCanEdit = canEditSimulation(currentUser, draft);
  const userCanSubmit = canSubmitSimulationForApproval(currentUser, draft);
  const userCanValidatePayment = canValidatePaymentProof(currentUser, draft);
  const paymentReadyForCommercialValidation =
    canConfirmSimulationAsOrder(draft) ||
    (draft.status === "Pagamento realizado" &&
      areSimulationPayablesPaidWithProof(draft, financialTitles) &&
      Boolean(draft.paymentPaidAt) &&
      Boolean(draft.paymentReceiptFileName || draft.paymentReceiptFilePath));
  const isAdminUser = currentUser ? normalizeRole(currentUser.role) === "Admin" : false;

  useEffect(() => {
    if (activeDraftStorageKeyRef.current === draftStorageKey) return;
    activeDraftStorageKeyRef.current = draftStorageKey;
    setDraft(initial);
    setStep(canUseSavedFormDraft ? clampStep(savedFormDraft?.step) : 0);
  }, [canUseSavedFormDraft, draftStorageKey, initial, savedFormDraft?.step]);

  useEffect(() => {
    setRemoteSimulation(null);
    if (id === "nova" || !auth.hasAccess || !isSupabaseProvider()) return;
    if (!getSupabaseConfigStatus().configured) return;

    let cancelled = false;
    const repository = createSupabaseSimulationRepository();

    async function loadLatestSimulation() {
      const readMark = markRemoteRead();
      try {
        const latest = await repository.getById(id);
        if (!cancelled && !isRemoteReadStale(readMark)) setRemoteSimulation(latest);
      } catch (error) {
        console.error("Falha ao carregar simulação atualizada no Supabase.", error);
      }
    }

    void loadLatestSimulation();

    return () => {
      cancelled = true;
    };
  }, [auth.hasAccess, id]);

  useEffect(() => {
    if (!existingSimulation) return;
    setDraft((current) => mergeWorkflowStateFromServer(current, existingSimulation));
  }, [existingSimulation]);

  useEffect(() => {
    if (!canOpenSimulation) return;
    writeSavedSimulationFormDraft(draftStorageKey, draft, step);
  }, [canOpenSimulation, draft, draftStorageKey, step]);

  useEffect(() => {
    setDraft((current) => {
      const normalizedExpenseItems = normalizeExpenseItems(current.expenseItems);
      const sameExpenseItems =
        normalizedExpenseItems.length === current.expenseItems.length &&
        normalizedExpenseItems.every(
          (item, index) =>
            item.id === current.expenseItems[index]?.id &&
            item.type === current.expenseItems[index]?.type &&
            item.value === current.expenseItems[index]?.value,
        );
      if (sameExpenseItems) return current;
      return { ...current, expenseItems: normalizedExpenseItems };
    });
  }, [draftStorageKey]);

  useEffect(() => {
    if (!currentUser || isAdminUser) return;
    setDraft((current) => {
      const nextOwner = currentUser.name;
      const nextUnit = current.unit || currentUser.unit || businessUnits[0];
      if (current.owner === nextOwner && current.unit === nextUnit) return current;
      return { ...current, owner: nextOwner, unit: nextUnit };
    });
  }, [currentUser, isAdminUser]);

  if (!canOpenSimulation) {
    return (
      <div className="space-y-6">
        <Button asChild variant="ghost" size="sm" className="w-fit">
          <Link to="/simulacoes">
            <ArrowLeft /> Voltar para simulações
          </Link>
        </Button>
        <Card className="shadow-card">
          <CardContent className="py-8 text-sm text-muted-foreground">
            Simulação não encontrada para sua conta.
          </CardContent>
        </Card>
      </div>
    );
  }

  function update<K extends keyof Simulation>(key: K, value: Simulation[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function saveDraft() {
    if (!canEditSimulation(currentUser, draft)) {
      toast.error("Seu perfil não pode editar esta simulação.");
      return;
    }

    const minimumErrors = REQUIRED_TEXT_FIELDS.filter(
      ([key]) => !String(draft[key] ?? "").trim(),
    ).map(([, label]) => label);
    if (minimumErrors.length > 0) {
      toast.error(`Revise antes de salvar: ${minimumErrors.join(", ")}.`);
      return;
    }

    upsertSimulation(draft);
    clearSavedSimulationFormDraft(draftStorageKey);
    toast.success("Simulação salva como rascunho");
    if (id === "nova") {
      navigate({ to: "/simulacoes/$id", params: { id: draft.id } });
    }
  }

  function duplicateCurrentSimulation() {
    if (!canCreateSimulation(currentUser)) {
      toast.error("Seu perfil não pode criar ou duplicar simulações.");
      return;
    }

    const id = `sim-${Date.now()}`;
    const copy: Simulation = {
      ...draft,
      id,
      number: `SIM-2026-${String(Math.floor(Date.now() % 10000)).padStart(4, "0")}`,
      owner: currentUser?.name ?? draft.owner,
      unit: currentUser?.unit ?? draft.unit,
      status: "Rascunho",
      createdAt: new Date().toISOString(),
      validUntil: new Date(Date.now() + 1000 * 60 * 60 * 24 * 15).toISOString(),
      approvalChecklist: undefined,
      approvalFlow: undefined,
      approvalNotes: undefined,
      paymentRequestedAt: undefined,
      paymentPaidAt: undefined,
      paymentPaidBy: undefined,
      paymentReceiptFileName: undefined,
      paymentReceiptFilePath: undefined,
      paymentReceiptAttachedAt: undefined,
      paymentReceiptAttachedBy: undefined,
      paymentValidationNotes: undefined,
      paymentValidatedAt: undefined,
      paymentValidatedBy: undefined,
      paymentAdjustmentReason: undefined,
      orderId: undefined,
      convertedAt: undefined,
    };
    upsertSimulation(copy);
    clearSavedSimulationFormDraft(draftStorageKey);
    toast.success(`Simulação duplicada: ${copy.number}`);
    navigate({ to: "/simulacoes/$id", params: { id } });
  }

  function convertToOrder() {
    if (!canValidatePaymentProof(currentUser, draft)) {
      toast.error("Seu perfil não pode validar este comprovante.");
      return;
    }
    if (!paymentReadyForCommercialValidation) {
      toast.error("A proposta precisa estar paga, com comprovante, para virar pedido.");
      return;
    }

    if (orders.some((order) => order.simulationId === draft.id) || draft.orderId) {
      toast.error("Esta proposta já foi confirmada como pedido.");
      return;
    }
    const validationNotes = window.prompt(
      "Observação da validação comercial do comprovante:",
      draft.paymentValidationNotes ?? "Comprovante conferido e liberado.",
    );
    // Cancelar a janela é desistir, não confirmar o pedido sem observação.
    if (validationNotes === null) return;
    const simulationForConversion = {
      ...draft,
      status: "Aguardando validação comercial" as const,
      paymentValidationNotes: validationNotes.trim(),
      paymentValidatedAt: new Date().toISOString(),
      paymentValidatedBy: currentUser?.name ?? currentUser?.email ?? "Comercial",
    };
    const conversion = convertSimulationToOrder(
      simulationForConversion,
      orders,
      currentUser?.id ?? "system",
    );
    const linkedTitles = linkSimulationTitlesToOrder(draft, conversion.order, financialTitles);
    // Contas a receber e liberação do frete acontecem quando a NF for registrada.
    const finalOrder = conversion.order;

    upsertSimulation(conversion.simulation);
    linkedTitles.filter((title) => title.simulationId === draft.id).forEach(upsertFinancialTitle);
    upsertOrder(finalOrder);
    // Reaproveita o frete de preparação (gerado na aprovação do Gestor, sem orderId),
    // vinculando-o ao pedido em vez de criar um novo registro duplicado.
    const preparationFreight = freights.find(
      (freight) =>
        freight.id === `freight-${draft.id}` ||
        (!freight.orderId && freight.orderNumber === draft.number),
    );
    if (preparationFreight && !preparationFreight.orderId) {
      upsertFreight(linkFreightToConfirmedOrder(preparationFreight, finalOrder));
    }
    upsertNegotiationWallet(
      createWalletFromSimulationOrder({
        simulation: draft,
        order: finalOrder,
        organizationId: auth.currentOrganization?.id ?? draft.unit,
      }),
    );
    clearSavedSimulationFormDraft(draftStorageKey);
    // Comercial (dono): pedido criado com sucesso.
    addNotification({
      id: `not-${Date.now()}`,
      title: "Pedido criado com sucesso",
      description: `${finalOrder.number} confirmado. Agora o Faturista registra a NF.`,
      type: "success",
      createdAt: new Date().toISOString(),
      unread: true,
      entityType: "order",
      entityId: finalOrder.id,
      targetUserId: currentUser?.id,
      targetUserEmail: currentUser?.email,
      targetUserName: draft.owner,
      targetRole: "Comercial",
    });
    (["Faturista", "Financeiro"] as const).forEach((targetRole) => {
      addNotification({
        id: `not-${Date.now()}-await-billing-${targetRole.toLowerCase()}`,
        title: "Pedido aguardando NF",
        description: `${finalOrder.number}: registre a NF e as parcelas. O frete só é liberado depois disso.`,
        type: "warning",
        createdAt: new Date().toISOString(),
        unread: true,
        entityType: "order",
        entityId: finalOrder.id,
        targetRole,
      });
    });
    addNotification({
      id: `not-${Date.now()}-freight-order`,
      title: "Pedido confirmado, aguardando NF",
      description: `${finalOrder.number}: prepare transportadora, motorista e veículo. A contratação abre quando a NF for registrada.`,
      type: "info",
      createdAt: new Date().toISOString(),
      unread: true,
      entityType: "order",
      entityId: finalOrder.id,
      targetRole: "Frete",
    });
    setDraft(conversion.simulation);
    toast.success(`Pedido ${finalOrder.number} confirmado.`, {
      action: {
        label: "Abrir",
        onClick: () => navigate({ to: "/pedidos/$id", params: { id: finalOrder.id } }),
      },
    });
  }

  async function openPaymentProof() {
    if (!draft.paymentReceiptFilePath) {
      toast.info("Esta proposta tem comprovante registrado, mas sem arquivo para abrir.");
      return;
    }

    try {
      const url = await getPaymentProofSignedUrl(draft.paymentReceiptFilePath);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível abrir o comprovante.");
    }
  }

  function submitForApproval() {
    if (!canSubmitSimulationForApproval(currentUser, draft)) {
      toast.error("Seu perfil não pode enviar esta simulação para aprovação.");
      return;
    }

    const validationErrors = validateSimulation(draft);
    if (validationErrors.length > 0) {
      toast.error(`Revise antes de enviar: ${validationErrors.join(", ")}.`);
      return;
    }

    const next = initializeApprovalFlow({
      ...draft,
      status: "Aguardando aprovação do Gestor" as const,
      approvalChecklist: undefined,
      approvalNotes: undefined,
      adjustmentReason: undefined,
      adjustmentRequestedAt: undefined,
      adjustmentRequestedBy: undefined,
      adjustmentStage: undefined,
    });
    if (!window.confirm("Enviar esta simulação para aprovação?")) return;
    setRemoteSimulation(next);
    upsertSimulation(next);
    saveApprovalRecordWhenEnabled({
      id: `apr-${next.id}-principal`,
      simulationId: next.id,
      stage: "principal",
      approverId: currentUser?.id,
      status: "pending",
      checklist: next.approvalChecklist,
      comment: "Simulação enviada para aprovação.",
    });
    clearSavedSimulationFormDraft(draftStorageKey);
    addNotification({
      id: `not-${Date.now()}`,
      title: "Simulação enviada para aprovação",
      description: `${next.number} está aguardando aprovação do Gestor.`,
      type: "warning",
      createdAt: new Date().toISOString(),
      unread: true,
      entityType: "approval",
      entityId: next.id,
      targetRole: "Gestor",
    });
    setDraft(next);
    toast.success("Simulação enviada para aprovação");
    navigate({ to: "/simulacoes/$id", params: { id: next.id } });
  }

  return (
    <div className="space-y-6">
      <Button asChild variant="ghost" size="sm" className="w-fit">
        <Link to="/simulacoes">
          <ArrowLeft /> Voltar para simulações
        </Link>
      </Button>

      <PageHeader
        title={draft.number}
        description={`${draft.client} • ${draft.supplier} • ${draft.owner}`}
        action={
          <>
            {userCanCreate ? (
              <Button variant="outline" onClick={duplicateCurrentSimulation}>
                <Copy /> Duplicar
              </Button>
            ) : null}
            <Button
              variant="outline"
              onClick={() =>
                downloadTextFile(
                  `${draft.number}.json`,
                  JSON.stringify(draft, null, 2),
                  "application/json",
                )
              }
            >
              <Download /> Exportar
            </Button>
            {userCanEdit ? (
              <Button variant="outline" onClick={saveDraft}>
                <Pencil /> Salvar rascunho
              </Button>
            ) : null}
            {paymentReadyForCommercialValidation && !draft.orderId && userCanValidatePayment ? (
              <Button onClick={convertToOrder}>
                <CheckCircle2 /> Validar pagamento
              </Button>
            ) : null}
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <StatusBadge status={draft.status} />
        <ViabilityBadge viability={totals.viability} />
        <Badge variant="outline" className="rounded-full">
          Prioridade: {draft.priority}
        </Badge>
      </div>

      {isSimulationAdjustmentRequested(draft) ? (
        <Card className="border-warning/40 bg-warning-soft/40 shadow-card">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <MessageSquare className="h-4 w-4" />
              Motivo do reajuste
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
              <div className="space-y-1">
                <p className="text-sm leading-relaxed text-foreground">
                  {getSimulationAdjustmentReason(draft)}
                </p>
                {draft.adjustmentRequestedBy || draft.adjustmentRequestedAt ? (
                  <p className="text-xs text-muted-foreground">
                    Solicitado por {draft.adjustmentRequestedBy ?? "aprovador"}{" "}
                    {draft.adjustmentRequestedAt
                      ? `em ${formatDate(draft.adjustmentRequestedAt)}`
                      : ""}
                  </p>
                ) : null}
              </div>
              {userCanSubmit ? (
                <Button onClick={submitForApproval} className="shrink-0">
                  <Send /> Enviar novamente
                </Button>
              ) : null}
            </div>
          </CardContent>
        </Card>
      ) : null}

      {draft.status === "Aguardando validação comercial" ||
      draft.status === "Pagamento realizado" ? (
        <Card className="border-primary/40 bg-primary-soft/30 shadow-card">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <CheckCircle2 className="h-4 w-4" />
              {paymentReadyForCommercialValidation
                ? "Comprovante aguardando validação comercial"
                : "Pagamento registrado pelo Financeiro"}
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="space-y-1 text-sm">
              <p>
                Comprovante:{" "}
                <strong>{draft.paymentReceiptFileName ?? "Comprovante registrado"}</strong>
              </p>
              <p className="text-muted-foreground">
                Pago por {draft.paymentPaidBy ?? "Financeiro"}{" "}
                {draft.paymentPaidAt ? `em ${formatDate(draft.paymentPaidAt)}` : ""}.
              </p>
              {!paymentReadyForCommercialValidation ? (
                <p className="text-muted-foreground">
                  Ainda falta pagar parte da mercadoria. O pedido só pode ser confirmado depois que
                  o Financeiro quitar o restante, com comprovante.
                </p>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-2">
              {draft.paymentReceiptFilePath ? (
                <Button variant="outline" onClick={openPaymentProof} className="shrink-0">
                  <Download /> Abrir comprovante
                </Button>
              ) : null}
              {paymentReadyForCommercialValidation && userCanValidatePayment ? (
                <Button onClick={convertToOrder} className="shrink-0">
                  <CheckCircle2 /> Validar e confirmar pedido
                </Button>
              ) : null}
            </div>
          </CardContent>
        </Card>
      ) : null}

      <ProgressStepper steps={STEPS} activeStep={step} onStepChange={setStep} />

      {/* min-w-0: em telas menores a tabela larga rola por dentro em vez de
          empurrar a página. A partir de lg vale a rolagem horizontal da área. */}
      <div className="grid min-w-0 gap-6 lg:min-w-[964px] lg:grid-cols-[minmax(640px,1fr)_300px]">
        <Card className="min-w-0 shadow-card">
          <CardContent className="space-y-6 p-4 sm:p-6">
            {step === 0 && (
              <ClientStep
                draft={draft}
                clients={clients}
                suppliers={suppliers}
                currentUser={currentUser}
                isAdminUser={isAdminUser}
                update={update}
              />
            )}
            {step === 1 && <ProductsStep draft={draft} setDraft={setDraft} catalog={products} />}
            {step === 2 && <PurchaseStep draft={draft} setDraft={setDraft} />}
            {step === 3 && <ExpensesStep draft={draft} setDraft={setDraft} />}
            {step === 4 && <FinancialStep draft={draft} setDraft={setDraft} />}
            {step === 5 && (
              <ResultStep
                draft={draft}
                totals={totals}
                costImpact={costImpact}
                sensitivity={sensitivity}
                onSubmitForApproval={submitForApproval}
                onConvertToOrder={convertToOrder}
                canSubmit={userCanSubmit}
                canConvert={userCanValidatePayment}
              />
            )}

            <div className="flex items-center justify-between border-t border-border pt-4">
              <Button
                variant="outline"
                disabled={step === 0}
                onClick={() => setStep((s) => Math.max(0, s - 1))}
              >
                Voltar
              </Button>
              <Button
                onClick={() => setStep((s) => Math.min(STEPS.length - 1, s + 1))}
                disabled={step === STEPS.length - 1}
              >
                Próxima etapa
              </Button>
            </div>
          </CardContent>
        </Card>

        <SummarySidebar totals={totals} draft={draft} />
      </div>
    </div>
  );
}

function ClientStep({
  draft,
  clients,
  suppliers,
  currentUser,
  isAdminUser,
  update,
}: {
  draft: Simulation;
  clients: Client[];
  suppliers: Supplier[];
  currentUser: User | null;
  isAdminUser: boolean;
  update: <K extends keyof Simulation>(key: K, value: Simulation[K]) => void;
}) {
  const { upsertClient, upsertSupplier } = useAppContext();
  const [catalogs, setCatalogs] = useState<OrderCatalogs>(() =>
    readLocalStorage(ORDER_CATALOG_STORAGE_KEY, createInitialOrderCatalogs(clients, suppliers)),
  );
  const clientOptions = useMemo(
    () => getOptionsWithCurrent(catalogs.clients, draft.client),
    [catalogs.clients, draft.client],
  );
  const supplierOptions = useMemo(
    () => getOptionsWithCurrent(catalogs.suppliers, draft.supplier),
    [catalogs.suppliers, draft.supplier],
  );

  useEffect(() => {
    writeLocalStorage(ORDER_CATALOG_STORAGE_KEY, catalogs);
  }, [catalogs]);

  useEffect(() => {
    const officialCatalogs = createInitialOrderCatalogs(clients, suppliers);
    setCatalogs((current) => ({
      ...current,
      clients: officialCatalogs.clients,
      suppliers: officialCatalogs.suppliers,
    }));
  }, [clients, suppliers]);

  function updateCatalog(key: OrderCatalogKey, items: OrderCatalogItem[]) {
    setCatalogs((current) => ({ ...current, [key]: items }));
  }

  function selectClient(name: string) {
    const client = catalogs.clients.find((item) => item.name === name);
    update("client", name);
    if (client?.city) update("deliveryCity", client.city);
    if (client?.state) update("deliveryState", client.state);
    update("unit", client?.unit || currentUser?.unit || draft.unit || businessUnits[0]);
  }

  function handleCatalogUse(key: OrderCatalogKey, item: OrderCatalogItem) {
    if (key === "clients") {
      selectClient(item.name);
      return;
    }
    if (key === "suppliers") {
      update("supplier", item.name);
      return;
    }
  }

  function updateFinancial(patch: Partial<Simulation["financial"]>) {
    update("financial", { ...draft.financial, ...patch });
  }

  // Sem gravar no cadastro oficial, o item sumia na atualização automática seguinte.
  function persistCatalogItem(key: OrderCatalogKey, item: OrderCatalogItem, active = true) {
    const city = item.city?.trim() ?? "";
    const state = item.state?.trim().toUpperCase() ?? "";
    if (key === "clients") {
      const current = clients.find((client) => client.id === item.id);
      upsertClient({
        ...current,
        id: item.id,
        name: item.name,
        city,
        state,
        unit: item.unit || current?.unit || businessUnits[0],
        active,
      });
      return;
    }
    const current = suppliers.find((supplier) => supplier.id === item.id);
    upsertSupplier({ ...current, id: item.id, name: item.name, city, state, active });
  }

  function handleCatalogDelete(key: OrderCatalogKey, item: OrderCatalogItem) {
    persistCatalogItem(key, item, false);
    if (key === "clients" && draft.client === item.name) {
      update("client", "");
      update("deliveryCity", "");
      update("deliveryState", "");
    }
    if (key === "suppliers" && draft.supplier === item.name) update("supplier", "");
  }

  return (
    <div className="space-y-4">
      <SectionTitle
        title="Dados do pedido"
        description="Preencha os campos principais da OP antes de informar produtos e valores."
      />
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Cliente">
          <Select value={draft.client} onValueChange={selectClient}>
            <SelectTrigger>
              <SelectValue placeholder="Selecione ou cadastre um cliente" />
            </SelectTrigger>
            <SelectContent>
              {clientOptions.map((c) => (
                <SelectItem key={c.id} value={c.name}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Fornecedor">
          <Select value={draft.supplier} onValueChange={(v) => update("supplier", v)}>
            <SelectTrigger>
              <SelectValue placeholder="Selecione ou cadastre um fornecedor" />
            </SelectTrigger>
            <SelectContent>
              {supplierOptions.map((c) => (
                <SelectItem key={c.id} value={c.name}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="CEP de entrega">
          <CepInput
            value={draft.financial.deliveryCep ?? ""}
            onValueChange={(deliveryCep) => updateFinancial({ deliveryCep })}
            onAddressFound={(address) => {
              update("deliveryCity", address.city);
              update("deliveryState", address.state);
            }}
          />
        </Field>
        <Field label="Cidade de entrega">
          <Input
            value={draft.deliveryCity}
            onChange={(e) => update("deliveryCity", e.target.value)}
          />
        </Field>
        <Field label="UF">
          <Input
            value={draft.deliveryState}
            maxLength={2}
            onChange={(e) =>
              update("deliveryState", e.target.value.replace(/[^a-zA-Z]/g, "").toUpperCase())
            }
          />
        </Field>
        <Field label="Responsável">
          <Input value={isAdminUser ? draft.owner : currentUser?.name || draft.owner} disabled />
        </Field>
        <Field label="Prazo (dias de cada parcela)">
          <InstallmentDaysInput
            days={draft.financial.installmentDays}
            onDaysChange={(installmentDays) => {
              updateFinancial({ installmentDays });
              update("paymentCondition", formatInstallmentDays(installmentDays));
            }}
          />
        </Field>
        <Field label="Tipo de carga">
          <Select
            value={draft.loadMode ?? "Carga fechada"}
            onValueChange={(v) => update("loadMode", v as NonNullable<Simulation["loadMode"]>)}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LOAD_MODE_OPTIONS.map((option) => (
                <SelectItem key={option} value={option}>
                  {option}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Veículo previsto">
          <Select
            value={draft.plannedVehicleType ?? "Truck"}
            onValueChange={(v) =>
              update("plannedVehicleType", v as NonNullable<Simulation["plannedVehicleType"]>)
            }
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PLANNED_VEHICLE_OPTIONS.map((option) => (
                <SelectItem key={option} value={option}>
                  {option}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Prioridade">
          <Select
            value={draft.priority}
            onValueChange={(v) => update("priority", v as Simulation["priority"])}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {["Baixa", "Média", "Alta", "Crítica"].map((p) => (
                <SelectItem key={p} value={p}>
                  {p}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Data prevista">
          <Input
            type="date"
            value={draft.deliveryDate.slice(0, 10)}
            onChange={(e) => update("deliveryDate", `${e.target.value}T12:00:00-03:00`)}
          />
        </Field>
        <Field label="Validade">
          <Input
            type="date"
            value={draft.validUntil.slice(0, 10)}
            onChange={(e) => update("validUntil", `${e.target.value}T12:00:00-03:00`)}
          />
        </Field>
      </div>
      <Field label="Observações">
        <Textarea
          rows={3}
          value={draft.notes}
          onChange={(e) => update("notes", e.target.value)}
          placeholder="Notas, premissas e detalhes específicos da negociação..."
        />
      </Field>
      <OrderCatalogCrud
        catalogs={catalogs}
        updateCatalog={updateCatalog}
        onSave={persistCatalogItem}
        onUse={handleCatalogUse}
        onDelete={handleCatalogDelete}
        canDelete={isAdminUser}
      />
    </div>
  );
}

function OrderCatalogCrud({
  catalogs,
  updateCatalog,
  onSave,
  onUse,
  onDelete,
  canDelete,
}: {
  catalogs: OrderCatalogs;
  updateCatalog: (key: OrderCatalogKey, items: OrderCatalogItem[]) => void;
  onSave: (key: OrderCatalogKey, item: OrderCatalogItem) => void;
  onUse: (key: OrderCatalogKey, item: OrderCatalogItem) => void;
  onDelete: (key: OrderCatalogKey, item: OrderCatalogItem) => void;
  canDelete: boolean;
}) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <div className="space-y-3 border-t border-border pt-4">
      <Button type="button" variant="outline" onClick={() => setIsOpen((current) => !current)}>
        <Pencil /> {isOpen ? "Fechar cadastros" : "Gerenciar cadastros"}
      </Button>
      {isOpen && (
        <div className="space-y-3 rounded-lg border border-border p-3">
          <SectionTitle
            title="Cadastros do pedido"
            description="Crie, edite ou selecione opções usadas nos campos acima."
          />
          <Tabs defaultValue="clients">
            <TabsList className="flex h-auto w-full flex-wrap justify-start">
              <TabsTrigger value="clients">Clientes</TabsTrigger>
              <TabsTrigger value="suppliers">Fornecedores</TabsTrigger>
            </TabsList>
            <TabsContent value="clients">
              <CatalogEditor
                catalogKey="clients"
                title="Clientes"
                items={catalogs.clients}
                fields={[
                  { key: "name", label: "Cliente" },
                  { key: "city", label: "Cidade" },
                  { key: "state", label: "UF" },
                  { key: "unit", label: "Unidade" },
                ]}
                updateCatalog={updateCatalog}
                onSave={onSave}
                onUse={onUse}
                onDelete={onDelete}
                canDelete={canDelete}
              />
            </TabsContent>
            <TabsContent value="suppliers">
              <CatalogEditor
                catalogKey="suppliers"
                title="Fornecedores"
                items={catalogs.suppliers}
                fields={[
                  { key: "name", label: "Fornecedor" },
                  { key: "city", label: "Cidade" },
                  { key: "state", label: "UF" },
                ]}
                updateCatalog={updateCatalog}
                onSave={onSave}
                onUse={onUse}
                onDelete={onDelete}
                canDelete={canDelete}
              />
            </TabsContent>
          </Tabs>
        </div>
      )}
    </div>
  );
}

function CatalogEditor({
  catalogKey,
  title,
  items,
  fields,
  updateCatalog,
  onSave,
  onUse,
  onDelete,
  canDelete,
}: {
  catalogKey: OrderCatalogKey;
  title: string;
  items: OrderCatalogItem[];
  fields: Array<{ key: OrderCatalogField; label: string }>;
  updateCatalog: (key: OrderCatalogKey, items: OrderCatalogItem[]) => void;
  onSave: (key: OrderCatalogKey, item: OrderCatalogItem) => void;
  onUse: (key: OrderCatalogKey, item: OrderCatalogItem) => void;
  onDelete: (key: OrderCatalogKey, item: OrderCatalogItem) => void;
  canDelete: boolean;
}) {
  const [form, setForm] = useState<OrderCatalogItem>({ id: "", name: "" });
  const [cep, setCep] = useState("");
  const isEditing = Boolean(form.id);

  function setField(key: OrderCatalogField, value: string) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function clearForm() {
    setForm({ id: "", name: "" });
    setCep("");
  }

  function saveItem() {
    const name = form.name.trim();
    if (!name) {
      toast.error("Informe o nome antes de salvar.");
      return;
    }

    const nextItem = {
      ...form,
      id: form.id || `${catalogKey === "clients" ? "cli" : "sup"}-${Date.now()}`,
      name,
    };
    const nextItems = isEditing
      ? items.map((item) => (item.id === nextItem.id ? nextItem : item))
      : [...items, nextItem];

    updateCatalog(catalogKey, nextItems);
    onSave(catalogKey, nextItem);
    onUse(catalogKey, nextItem);
    setForm(nextItem);
    toast.success("Cadastro salvo.");
  }

  function deleteItem(item: OrderCatalogItem) {
    if (!window.confirm(`Excluir "${item.name}" deste cadastro?`)) return;
    updateCatalog(
      catalogKey,
      items.filter((current) => current.id !== item.id),
    );
    onDelete(catalogKey, item);
    if (form.id === item.id) clearForm();
    toast.success("Cadastro excluído.");
  }

  return (
    <div className="space-y-3 rounded-lg border border-border p-3">
      <p className="text-sm font-semibold">{title}</p>
      <div className="grid gap-3 md:grid-cols-4">
        <Field label="CEP">
          <CepInput
            value={cep}
            onValueChange={setCep}
            onAddressFound={(address) =>
              setForm((current) => ({ ...current, city: address.city, state: address.state }))
            }
          />
        </Field>
        {fields.map((field) => (
          <Field key={field.key} label={field.label}>
            <Input
              value={String(form[field.key] ?? "")}
              onChange={(e) => setField(field.key, e.target.value)}
            />
          </Field>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={saveItem}>
          <Pencil /> {isEditing ? "Salvar edição" : "Cadastrar"}
        </Button>
        <Button type="button" variant="outline" onClick={clearForm}>
          <Plus /> Novo
        </Button>
        {isEditing && (
          <Button type="button" variant="outline" onClick={() => onUse(catalogKey, form)}>
            Usar neste pedido
          </Button>
        )}
        {isEditing && canDelete && (
          <Button type="button" variant="ghost" onClick={() => deleteItem(form)}>
            <Trash2 /> Excluir
          </Button>
        )}
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhum cadastro salvo.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                {fields.map((field) => (
                  <TableHead key={field.key}>{field.label}</TableHead>
                ))}
                <TableHead className="text-right">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <TableRow key={item.id}>
                  {fields.map((field) => (
                    <TableCell key={field.key}>{String(item[field.key] ?? "-")}</TableCell>
                  ))}
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setForm(item)}
                      >
                        Editar
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => onUse(catalogKey, item)}
                      >
                        Usar
                      </Button>
                      {canDelete && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => deleteItem(item)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

function ProductsStep({
  draft,
  setDraft,
  catalog,
}: {
  draft: Simulation;
  setDraft: React.Dispatch<React.SetStateAction<Simulation>>;
  catalog: Product[];
}) {
  const totals = getSimulationTotals(draft);
  // PIS/COFINS por produto só existe quando a despesa usa a regra da planilha.
  const usesProductTax = draft.expenseItems.some(
    (item) => item.type === "PIS E COFINS" && item.calculationBase === "taxDifference",
  );
  const sortedCatalog = useMemo(() => {
    const collator = new Intl.Collator("pt-BR", { sensitivity: "base", numeric: true });
    return catalog
      .filter((product) => product.active !== false && product.name.trim())
      .sort((a, b) => collator.compare(a.name.trim(), b.name.trim()));
  }, [catalog]);

  function roundNumber(value: number, digits = 2) {
    if (!Number.isFinite(value)) return 0;
    const factor = 10 ** digits;
    return Math.round(value * factor) / factor;
  }

  function addProduct() {
    const newProduct: SimulationProduct = {
      id: `sp-${Date.now()}`,
      code: "",
      product: "",
      boxes: 0,
      unitsPerBox: 1,
      quantityTotal: 0,
      costUnit: 0,
      saleUnit: 0,
    };
    setDraft((d) => ({ ...d, products: [...d.products, newProduct] }));
  }

  function updateProduct(id: string, patch: Partial<SimulationProduct>) {
    setDraft((d) => ({
      ...d,
      products: d.products.map((p) => {
        if (p.id !== id) return p;
        const merged = { ...p, ...patch };
        const quantitySourceChanged = "boxes" in patch || "unitsPerBox" in patch;
        const quantityChanged = quantitySourceChanged || "quantityTotal" in patch;
        const costUnitChanged = "costUnit" in patch;
        const saleUnitChanged = "saleUnit" in patch;

        if (quantitySourceChanged && !("quantityTotal" in patch)) {
          merged.quantityTotal = roundNumber(merged.boxes * merged.unitsPerBox, 0);
        }
        if (quantityChanged || costUnitChanged) {
          merged.costTotal = roundNumber(merged.quantityTotal * merged.costUnit);
        }
        if (quantityChanged || saleUnitChanged) {
          merged.saleTotal = roundNumber(merged.quantityTotal * merged.saleUnit);
        }
        return merged;
      }),
    }));
  }

  function updateProductCostTotal(id: string, value: number) {
    setDraft((d) => ({
      ...d,
      products: d.products.map((p) => {
        if (p.id !== id) return p;
        return {
          ...p,
          costTotal: value,
          costUnit:
            p.quantityTotal > 0
              ? roundNumber(value / p.quantityTotal, UNIT_PRICE_DIGITS)
              : p.costUnit,
        };
      }),
    }));
  }

  // Zerar o campo devolve o preço NF ao cálculo automático.
  function updateProductInvoicePrice(id: string, value: number) {
    updateProduct(id, { invoicePrice: value > 0 ? value : undefined });
  }

  function updateProductTaxRate(id: string, value: number) {
    setDraft((d) => ({
      ...d,
      financial: {
        ...d.financial,
        productTaxRates: { ...d.financial.productTaxRates, [id]: value },
      },
    }));
  }

  function updateProductSaleTotal(id: string, value: number) {
    setDraft((d) => ({
      ...d,
      products: d.products.map((p) => {
        if (p.id !== id) return p;
        return {
          ...p,
          saleTotal: value,
          saleUnit:
            p.quantityTotal > 0
              ? roundNumber(value / p.quantityTotal, UNIT_PRICE_DIGITS)
              : p.saleUnit,
        };
      }),
    }));
  }

  function updateProductGrossProfit(id: string, value: number) {
    setDraft((d) => ({
      ...d,
      products: d.products.map((p) => {
        if (p.id !== id) return p;
        const costTotal = getProductCostTotal(p);
        const saleTotal = roundNumber(costTotal + value);
        return {
          ...p,
          saleTotal,
          saleUnit:
            p.quantityTotal > 0
              ? roundNumber(saleTotal / p.quantityTotal, UNIT_PRICE_DIGITS)
              : p.saleUnit,
        };
      }),
    }));
  }

  function updateProductMarginPercent(id: string, value: number) {
    setDraft((d) => ({
      ...d,
      products: d.products.map((p) => {
        if (p.id !== id) return p;
        const costTotal = getProductCostTotal(p);
        const saleTotal =
          value < 100 ? roundNumber(costTotal / (1 - value / 100)) : getProductSaleTotal(p);
        return {
          ...p,
          saleTotal,
          saleUnit:
            p.quantityTotal > 0
              ? roundNumber(saleTotal / p.quantityTotal, UNIT_PRICE_DIGITS)
              : p.saleUnit,
        };
      }),
    }));
  }

  function updateProductMarkupPercent(id: string, value: number) {
    setDraft((d) => ({
      ...d,
      products: d.products.map((p) => {
        if (p.id !== id) return p;
        const costTotal = getProductCostTotal(p);
        const saleTotal = roundNumber(costTotal * (1 + value / 100));
        return {
          ...p,
          saleTotal,
          saleUnit:
            p.quantityTotal > 0
              ? roundNumber(saleTotal / p.quantityTotal, UNIT_PRICE_DIGITS)
              : p.saleUnit,
        };
      }),
    }));
  }

  function removeProduct(id: string) {
    setDraft((d) => ({ ...d, products: d.products.filter((p) => p.id !== id) }));
  }

  function selectFromCatalog(id: string, product: Product) {
    updateProduct(id, {
      product: product.name,
      code: product.code,
      ...(product.defaultUnitsPerBox > 0 ? { unitsPerBox: product.defaultUnitsPerBox } : {}),
      ...(product.costUnit > 0 ? { costUnit: product.costUnit } : {}),
      ...(product.saleUnit > 0 ? { saleUnit: product.saleUnit } : {}),
    });
  }

  return (
    <div className="space-y-4">
      <SectionTitle
        title="Produtos"
        description="Inclua os itens usando os mesmos campos da tabela da planilha."
      />
      {draft.products.length === 0 ? (
        <EmptyState
          title="Nenhum produto adicionado"
          description="Adicione produtos para compor a simulação."
        />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>COD.</TableHead>
                <TableHead>PRODUTO</TableHead>
                <TableHead className="text-right">QTD. (CX)</TableHead>
                <TableHead className="text-right">QTD.</TableHead>
                <TableHead className="text-right">QTD. (UNID)</TableHead>
                <TableHead className="text-right">VALOR (R$)</TableHead>
                <TableHead className="text-right">CUSTO TOTAL (R$)</TableHead>
                <TableHead className="text-right">PREÇO NF</TableHead>
                {usesProductTax ? (
                  <TableHead className="text-right">PIS/COFINS (%)</TableHead>
                ) : null}
                <TableHead className="text-right">PREÇO VENDA (R$)</TableHead>
                <TableHead className="text-right">VENDA TOTAL (R$)</TableHead>
                <TableHead className="text-right">LUCRO BRUTO (R$)</TableHead>
                <TableHead className="text-right">MARGEM (%)</TableHead>
                <TableHead className="text-right">MARKP (%)</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {draft.products.map((p) => {
                const costTotal = getProductCostTotal(p);
                const saleTotal = getProductSaleTotal(p);
                const grossProfit = saleTotal - costTotal;
                const marginPercent = saleTotal > 0 ? (grossProfit / saleTotal) * 100 : 0;
                const markupPercent = costTotal > 0 ? (saleTotal / costTotal - 1) * 100 : 0;
                const invoicePrice = getInvoicePrice(p, totals);

                return (
                  <TableRow key={p.id}>
                    <TableCell>
                      <Input
                        value={p.code}
                        onChange={(e) => updateProduct(p.id, { code: e.target.value })}
                        className="w-24"
                        placeholder="COD."
                      />
                    </TableCell>
                    <TableCell>
                      <ProductCombobox
                        value={p.product}
                        code={p.code}
                        products={sortedCatalog}
                        onValueChange={(next) => updateProduct(p.id, { product: next })}
                        onSelect={(product) => selectFromCatalog(p.id, product)}
                        className="min-w-64"
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <NumberInput
                        value={p.boxes}
                        onValueChange={(boxes) => updateProduct(p.id, { boxes })}
                        className="ml-auto w-24"
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <NumberInput
                        value={p.unitsPerBox}
                        onValueChange={(unitsPerBox) => updateProduct(p.id, { unitsPerBox })}
                        className="ml-auto w-20"
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <NumberInput
                        value={p.quantityTotal}
                        onValueChange={(quantityTotal) => updateProduct(p.id, { quantityTotal })}
                        className="ml-auto w-28"
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <NumberInput
                        minDigits={2}
                        maxDigits={UNIT_PRICE_DIGITS}
                        value={p.costUnit}
                        onValueChange={(costUnit) => updateProduct(p.id, { costUnit })}
                        className="ml-auto w-28"
                      />
                    </TableCell>
                    <TableCell className="text-right font-medium">
                      <NumberInput
                        minDigits={2}
                        value={costTotal}
                        onValueChange={(value) => updateProductCostTotal(p.id, value)}
                        className="ml-auto w-32"
                      />
                    </TableCell>
                    <TableCell className="text-right font-medium">
                      <NumberInput
                        minDigits={2}
                        maxDigits={UNIT_PRICE_DIGITS}
                        value={invoicePrice}
                        onValueChange={(value) => updateProductInvoicePrice(p.id, value)}
                        className="ml-auto w-28"
                      />
                    </TableCell>
                    {usesProductTax ? (
                      <TableCell className="text-right">
                        <NumberInput
                          minDigits={2}
                          value={draft.financial.productTaxRates?.[p.id] ?? 0}
                          onValueChange={(value) => updateProductTaxRate(p.id, value)}
                          className="ml-auto w-24"
                        />
                      </TableCell>
                    ) : null}
                    <TableCell className="text-right">
                      <NumberInput
                        minDigits={2}
                        maxDigits={UNIT_PRICE_DIGITS}
                        value={p.saleUnit}
                        onValueChange={(saleUnit) => updateProduct(p.id, { saleUnit })}
                        className="ml-auto w-28"
                      />
                    </TableCell>
                    <TableCell className="text-right font-medium">
                      <NumberInput
                        minDigits={2}
                        value={saleTotal}
                        onValueChange={(value) => updateProductSaleTotal(p.id, value)}
                        className="ml-auto w-32"
                      />
                    </TableCell>
                    <TableCell className="text-right font-medium">
                      <NumberInput
                        minDigits={2}
                        allowNegative
                        value={grossProfit}
                        onValueChange={(value) => updateProductGrossProfit(p.id, value)}
                        className="ml-auto w-32"
                      />
                    </TableCell>
                    <TableCell className="text-right font-medium">
                      <NumberInput
                        minDigits={2}
                        allowNegative
                        value={marginPercent}
                        onValueChange={(value) => updateProductMarginPercent(p.id, value)}
                        className="ml-auto w-24"
                      />
                    </TableCell>
                    <TableCell className="text-right font-medium">
                      <NumberInput
                        minDigits={2}
                        allowNegative
                        value={markupPercent}
                        onValueChange={(value) => updateProductMarkupPercent(p.id, value)}
                        className="ml-auto w-24"
                      />
                    </TableCell>
                    <TableCell>
                      <Button variant="ghost" size="icon" onClick={() => removeProduct(p.id)}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      <Button variant="outline" onClick={addProduct}>
        <Plus /> Adicionar produto
      </Button>
    </div>
  );
}

function PurchaseStep({
  draft,
  setDraft,
}: {
  draft: Simulation;
  setDraft: React.Dispatch<React.SetStateAction<Simulation>>;
}) {
  const totals = getSimulationTotals(draft);
  const isAuto = draft.financial.invoiceMode === "auto";
  const manualTotal = draft.purchaseItems.reduce((sum, item) => sum + item.value, 0);
  const passThrough = getInvoicePassThrough(draft);

  function withComputedAllocation(items: PurchaseItem[]) {
    const total = items.reduce((sum, item) => sum + item.value, 0);
    return items.map((item) => ({ ...item, allocationPercent: getPurchaseShare(item, total) }));
  }

  function setInvoiceMode(invoiceMode: "auto" | "manual") {
    setDraft((d) => ({ ...d, financial: { ...d.financial, invoiceMode } }));
  }

  function updateItems(change: (items: PurchaseItem[]) => PurchaseItem[]) {
    setDraft((d) => ({ ...d, purchaseItems: withComputedAllocation(change(d.purchaseItems)) }));
  }

  function addItem() {
    updateItems((items) => [
      ...items,
      {
        id: `pi-${Date.now()}`,
        type: "Mercadoria",
        document: "",
        supplier: draft.supplier,
        value: 0,
        allocationPercent: 0,
      },
    ]);
  }

  function updateItem(id: string, patch: Partial<PurchaseItem>) {
    updateItems((items) => items.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  function remove(id: string) {
    updateItems((items) => items.filter((item) => item.id !== id));
  }

  const commission = draft.expenseItems
    .filter((item) => item.type === "Comissão")
    .reduce((sum, item) => sum + getExpenseTotal(item, getExpenseBases(totals)), 0);
  const composition = [
    { label: "Custo da mercadoria", value: totals.merchandiseCost },
    { label: "Comissão", value: commission },
    {
      label: "Metade do lucro líquido",
      value: totals.purchaseTotal - totals.merchandiseCost - commission,
    },
  ];

  return (
    <div className="space-y-4">
      <SectionTitle
        title="NF e custos"
        description="Define o valor total da NF, que forma o preço NF dos produtos e a base de Custo NF e STRINT."
      />
      <div className="flex flex-wrap gap-2" role="group" aria-label="Como calcular o valor da NF">
        <Button
          type="button"
          variant={isAuto ? "default" : "outline"}
          aria-pressed={isAuto}
          onClick={() => setInvoiceMode("auto")}
        >
          Automático, como na planilha
        </Button>
        <Button
          type="button"
          variant={isAuto ? "outline" : "default"}
          aria-pressed={!isAuto}
          onClick={() => setInvoiceMode("manual")}
        >
          Informar valores à mão
        </Button>
      </div>
      {isAuto ? (
        <div className="overflow-x-auto rounded-2xl border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Composição da NF</TableHead>
                <TableHead className="text-right">Valor (R$)</TableHead>
                <TableHead className="text-right">Divisão (%)</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {composition.map((row) => (
                <TableRow key={row.label}>
                  <TableCell>{row.label}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCurrency(row.value)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatPercent(
                      totals.purchaseTotal > 0 ? (row.value / totals.purchaseTotal) * 100 : 0,
                      2,
                    )}
                  </TableCell>
                </TableRow>
              ))}
              <TableRow>
                <TableCell className="font-semibold">Valor total da NF</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">
                  {formatCurrency(totals.purchaseTotal)}
                </TableCell>
                <TableCell className="text-right font-semibold tabular-nums">
                  {formatPercent(totals.purchaseTotal > 0 ? 100 : 0, 2)}
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>
      ) : (
        <>
          {draft.purchaseItems.length === 0 ? (
            <EmptyState
              title="Sem NF/custos"
              description="Sem linhas, o valor da NF fica igual ao custo da mercadoria. Adicione NF, custo ou complemento."
            />
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Descrição</TableHead>
                    <TableHead>NF</TableHead>
                    <TableHead>Fornecedor</TableHead>
                    <TableHead className="text-right">VALORES (R$)</TableHead>
                    <TableHead className="text-right">DIVISÃO (%)</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {draft.purchaseItems.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell>
                        <Select
                          value={item.type}
                          onValueChange={(v) =>
                            updateItem(item.id, { type: v as PurchaseItem["type"] })
                          }
                        >
                          <SelectTrigger className="w-40">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {["Mercadoria", "Impostos", "Seguro", "Complemento", "Outros"].map(
                              (t) => (
                                <SelectItem key={t} value={t}>
                                  {t}
                                </SelectItem>
                              ),
                            )}
                          </SelectContent>
                        </Select>
                      </TableCell>
                      <TableCell>
                        <Input
                          value={item.document}
                          onChange={(e) => updateItem(item.id, { document: e.target.value })}
                          className="min-w-24"
                        />
                      </TableCell>
                      <TableCell>
                        <Input
                          value={item.supplier}
                          onChange={(e) => updateItem(item.id, { supplier: e.target.value })}
                          className="min-w-40"
                        />
                      </TableCell>
                      <TableCell className="text-right">
                        <CurrencyInput
                          value={item.value}
                          onValueChange={(value) => updateItem(item.id, { value })}
                          className="ml-auto w-40"
                        />
                      </TableCell>
                      <TableCell className="text-right font-medium">
                        {formatPercent(getPurchaseShare(item, manualTotal), 2)}
                      </TableCell>
                      <TableCell>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="Remover linha"
                          onClick={() => remove(item.id)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button variant="outline" onClick={addItem}>
              <Plus /> Adicionar NF/custo
            </Button>
            <p className="text-sm font-semibold">
              Valor total da NF: {formatCurrency(totals.purchaseTotal)}
            </p>
          </div>
          {passThrough.total > 0 ? (
            <p className="text-sm text-muted-foreground">
              {formatCurrency(passThrough.total)} acima do custo da mercadoria.{" "}
              {passThrough.commissionIncluded
                ? "A comissão sai de dentro desse valor e não gera outra conta a pagar."
                : "Esse valor não cobre a comissão, que terá conta a pagar própria."}{" "}
              Não reduz o lucro da simulação.
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}

function ExpensesStep({
  draft,
  setDraft,
}: {
  draft: Simulation;
  setDraft: React.Dispatch<React.SetStateAction<Simulation>>;
}) {
  const [expandedExpenseId, setExpandedExpenseId] = useState<string | null>(null);
  const totals = getSimulationTotals(draft);
  const bases = getExpenseBases(totals);

  function updateItem(id: string, patch: Partial<ExpenseItem>) {
    setDraft((d) => ({
      ...d,
      expenseItems: normalizeExpenseItems(
        d.expenseItems.map((i) => (i.id === id ? { ...i, ...patch } : i)),
      ),
    }));
  }

  function addAllocation(expense: ExpenseItem) {
    const currentTotal = getExpenseTotal(expense, bases);
    const allocatedTotal = (expense.allocations ?? []).reduce((sum, item) => sum + item.amount, 0);
    const remaining = Math.max(0, roundCurrency(currentTotal - allocatedTotal));
    const allocation: ExpenseAllocation = {
      id: `alloc-${Date.now()}`,
      receiver: "",
      amount: remaining,
      percent: currentTotal > 0 ? roundCurrency((remaining / currentTotal) * 100) : 0,
      costOwner: "Master",
      notes: "",
    };
    updateItem(expense.id, { allocations: [...(expense.allocations ?? []), allocation] });
  }

  function updateAllocation(
    expense: ExpenseItem,
    allocationId: string,
    patch: Partial<ExpenseAllocation>,
  ) {
    const expenseTotal = getExpenseTotal(expense, bases);
    const allocations = (expense.allocations ?? []).map((allocation) => {
      if (allocation.id !== allocationId) return allocation;
      const next = { ...allocation, ...patch };
      if ("amount" in patch) {
        next.percent = expenseTotal > 0 ? roundCurrency((next.amount / expenseTotal) * 100) : 0;
      }
      if ("percent" in patch) {
        next.amount = roundCurrency(expenseTotal * ((next.percent ?? 0) / 100));
      }
      return next;
    });
    updateItem(expense.id, { allocations });
  }

  function removeAllocation(expense: ExpenseItem, allocationId: string) {
    updateItem(expense.id, {
      allocations: (expense.allocations ?? []).filter(
        (allocation) => allocation.id !== allocationId,
      ),
    });
  }

  return (
    <div className="space-y-4">
      <SectionTitle
        title="Despesas"
        description="Informe frete, comissão, custo NF, STRINT, PIS/COFINS, financeiro e outros."
      />
      {draft.expenseItems.length === 0 ? (
        <EmptyState
          title="Sem despesas"
          description="Inclua as despesas da tabela para fechar o lucro líquido."
        />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>DESPESAS</TableHead>
                <TableHead>TIPO</TableHead>
                <TableHead>BASE</TableHead>
                <TableHead className="text-right">VALOR</TableHead>
                <TableHead className="text-right">TOTAL (R$)</TableHead>
                <TableHead className="text-right">DETALHE</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {draft.expenseItems.map((item) => {
                const canDetail = item.type === "Comissão" || item.type === "Outros";
                const expenseTotal = getExpenseTotal(item, bases);
                const allocatedTotal = (item.allocations ?? []).reduce(
                  (sum, allocation) => sum + allocation.amount,
                  0,
                );
                const allocationDiff = roundCurrency(expenseTotal - allocatedTotal);
                return (
                  <Fragment key={item.id}>
                    <TableRow key={item.id}>
                      <TableCell className="font-medium">{item.type}</TableCell>
                      <TableCell>
                        <Select
                          value={item.calculationType}
                          onValueChange={(v) =>
                            updateItem(item.id, {
                              calculationType: v as ExpenseItem["calculationType"],
                              calculationBase:
                                v === "percentage"
                                  ? (item.calculationBase ?? "revenue")
                                  : undefined,
                            })
                          }
                        >
                          <SelectTrigger className="w-36">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="fixed">Valor fixo</SelectItem>
                            <SelectItem value="percentage">%</SelectItem>
                          </SelectContent>
                        </Select>
                      </TableCell>
                      <TableCell>
                        <Select
                          value={item.calculationBase ?? "revenue"}
                          disabled={item.calculationType === "fixed"}
                          onValueChange={(v) =>
                            updateItem(item.id, {
                              calculationBase: v as NonNullable<ExpenseItem["calculationBase"]>,
                            })
                          }
                        >
                          <SelectTrigger className="w-36">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="revenue">VENDA TOTAL (R$)</SelectItem>
                            <SelectItem value="purchaseTotal">NF / VALORES (R$)</SelectItem>
                            <SelectItem value="grossProfit">LUCRO BRUTO (R$)</SelectItem>
                            {item.type === "PIS E COFINS" ? (
                              <SelectItem value="taxDifference">VENDA − NF, por produto</SelectItem>
                            ) : null}
                          </SelectContent>
                        </Select>
                      </TableCell>
                      <TableCell className="text-right">
                        {item.calculationType === "percentage" &&
                        item.calculationBase === "taxDifference" ? (
                          <span className="text-xs text-muted-foreground">
                            Informe a % na etapa Produtos
                          </span>
                        ) : item.calculationType === "percentage" ? (
                          <PercentageInput
                            value={item.value}
                            maxDigits={4}
                            onValueChange={(value) => updateItem(item.id, { value })}
                            className="ml-auto w-36"
                          />
                        ) : (
                          <CurrencyInput
                            value={item.value}
                            onValueChange={(value) => updateItem(item.id, { value })}
                            className="ml-auto w-36"
                          />
                        )}
                      </TableCell>
                      <TableCell className="text-right font-medium tabular-nums">
                        {formatCurrency(expenseTotal)}
                      </TableCell>
                      <TableCell className="text-right">
                        {canDetail ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              setExpandedExpenseId((current) =>
                                current === item.id ? null : item.id,
                              )
                            }
                          >
                            <Pencil />
                            Detalhar
                          </Button>
                        ) : (
                          <span className="text-sm text-muted-foreground">-</span>
                        )}
                      </TableCell>
                    </TableRow>
                    {canDetail && expandedExpenseId === item.id ? (
                      <TableRow key={`${item.id}-details`}>
                        <TableCell colSpan={6} className="bg-muted/20">
                          <div className="space-y-3 rounded-xl border border-border p-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <p className="font-semibold">
                                  Rateio de {item.type} - {formatCurrency(expenseTotal)}
                                </p>
                                <p className="text-xs text-muted-foreground">
                                  Saldo a ratear: {formatCurrency(allocationDiff)}
                                </p>
                              </div>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => addAllocation(item)}
                              >
                                <Plus />
                                Adicionar rateio
                              </Button>
                            </div>
                            {(item.allocations ?? []).length === 0 ? (
                              <p className="text-sm text-muted-foreground">
                                Nenhum rateio informado.
                              </p>
                            ) : (
                              <div className="space-y-2">
                                {(item.allocations ?? []).map((allocation) => (
                                  <div
                                    key={allocation.id}
                                    className="grid gap-2 rounded-lg border border-border p-2 md:grid-cols-[1.3fr_140px_110px_150px_1fr_auto]"
                                  >
                                    <Input
                                      value={allocation.receiver}
                                      placeholder="Quem recebe"
                                      onChange={(event) =>
                                        updateAllocation(item, allocation.id, {
                                          receiver: event.target.value,
                                        })
                                      }
                                    />
                                    <CurrencyInput
                                      value={allocation.amount}
                                      onValueChange={(amount) =>
                                        updateAllocation(item, allocation.id, { amount })
                                      }
                                    />
                                    <PercentageInput
                                      value={allocation.percent ?? 0}
                                      onValueChange={(percent) =>
                                        updateAllocation(item, allocation.id, { percent })
                                      }
                                    />
                                    <Select
                                      value={allocation.costOwner ?? "Master"}
                                      onValueChange={(value) =>
                                        updateAllocation(item, allocation.id, {
                                          costOwner: value as ExpenseAllocation["costOwner"],
                                        })
                                      }
                                    >
                                      <SelectTrigger>
                                        <SelectValue />
                                      </SelectTrigger>
                                      <SelectContent>
                                        {[
                                          "Master",
                                          "Comercial",
                                          "Transportadora",
                                          "Cliente",
                                          "Fornecedor",
                                          "Outro",
                                        ].map((option) => (
                                          <SelectItem key={option} value={option}>
                                            {option}
                                          </SelectItem>
                                        ))}
                                      </SelectContent>
                                    </Select>
                                    <Input
                                      value={allocation.notes ?? ""}
                                      placeholder="Observação"
                                      onChange={(event) =>
                                        updateAllocation(item, allocation.id, {
                                          notes: event.target.value,
                                        })
                                      }
                                    />
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon"
                                      onClick={() => removeAllocation(item, allocation.id)}
                                    >
                                      <Trash2 className="h-4 w-4" />
                                    </Button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ) : null}
                  </Fragment>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

function FinancialStep({
  draft,
  setDraft,
}: {
  draft: Simulation;
  setDraft: React.Dispatch<React.SetStateAction<Simulation>>;
}) {
  const totals = getSimulationTotals(draft);
  const installments = draft.financial.installmentDays.length
    ? draft.financial.installmentDays
    : [0];
  const installmentAmounts = splitInstallments(totals.revenue, installments.length);

  function update<K extends keyof Simulation["financial"]>(
    key: K,
    value: Simulation["financial"][K],
  ) {
    setDraft((d) => ({ ...d, financial: { ...d.financial, [key]: value } }));
  }
  return (
    <div className="space-y-4">
      <SectionTitle
        title="Pagamento"
        description="Informe forma de pagamento, vencimentos e dados bancários."
      />
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="PRAZO">
          <InstallmentDaysInput
            days={draft.financial.installmentDays}
            onDaysChange={(installmentDays) =>
              setDraft((d) => ({
                ...d,
                paymentCondition: formatInstallmentDays(installmentDays),
                financial: { ...d.financial, installmentDays },
              }))
            }
          />
        </Field>
        <Field label="BANCO">
          <Input value={draft.financial.bank} onChange={(e) => update("bank", e.target.value)} />
        </Field>
        <Field label="FORMA DE PAG.">
          <Select
            value={draft.financial.paymentMethod}
            onValueChange={(v) => update("paymentMethod", v)}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {["Boleto bancário", "TED", "PIX corporativo", "Cartão BNDES"].map((m) => (
                <SelectItem key={m} value={m}>
                  {m}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="CONTA">
          <Input
            value={draft.financial.account}
            onChange={(e) => update("account", e.target.value)}
          />
        </Field>
        <Field label="DESCONTO (%)">
          <PercentageInput
            value={draft.financial.discountPercent}
            onValueChange={(value) => update("discountPercent", Math.min(100, value))}
          />
        </Field>
      </div>
      <Field label="OBS. PAGAMENTO">
        <Textarea
          rows={3}
          value={draft.financial.notes}
          onChange={(e) => update("notes", e.target.value)}
        />
      </Field>
      <Card className="shadow-card">
        <CardHeader>
          <CardTitle className="text-base">Resumo das parcelas</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-2 rounded-xl bg-muted/40 p-3 text-sm sm:grid-cols-3">
            <Row label="Venda dos produtos" value={formatCurrency(totals.subtotal)} />
            <Row
              label="Desconto"
              value={formatCurrency(totals.discountAmount ? -totals.discountAmount : 0)}
            />
            <Row label="Total a receber" value={formatCurrency(totals.revenue)} bold />
          </div>
          <div className="overflow-hidden rounded-xl border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Parcela</TableHead>
                  <TableHead className="text-right">Dias</TableHead>
                  <TableHead>Forma</TableHead>
                  <TableHead>Banco</TableHead>
                  <TableHead className="text-right">Valor</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {installments.map((days, index) => {
                  const amount = installmentAmounts[index];
                  return (
                    <TableRow key={`${days}-${index}`}>
                      <TableCell>{index + 1}</TableCell>
                      <TableCell className="text-right">{days}</TableCell>
                      <TableCell>{draft.financial.paymentMethod || "-"}</TableCell>
                      <TableCell>{draft.financial.bank || "-"}</TableCell>
                      <TableCell className="text-right font-semibold">
                        {formatCurrency(amount)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function ResultStep({
  draft,
  totals,
  costImpact,
  sensitivity,
  onSubmitForApproval,
  onConvertToOrder,
  canSubmit,
  canConvert,
}: {
  draft: Simulation;
  totals: ReturnType<typeof getSimulationTotals>;
  costImpact: ReturnType<typeof getSimulationCostImpact>;
  sensitivity: ReturnType<typeof getSimulationSensitivity>;
  onSubmitForApproval: () => void;
  onConvertToOrder: () => void;
  canSubmit: boolean;
  canConvert: boolean;
}) {
  const pendingApproval = isPendingApprovalStatus(draft.status);
  const hasOrder = Boolean(draft.orderId);

  return (
    <div className="space-y-6">
      <SectionTitle
        title="Resumo"
        description="Confira os mesmos indicadores principais da planilha antes de aprovar."
      />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-6">
        <SummaryTile label="VENDA TOTAL (R$)" value={formatCurrency(totals.revenue)} tone="info" />
        <SummaryTile
          label="CUSTO TOTAL (R$)"
          value={formatCurrency(totals.merchandiseCost)}
          tone="warning"
        />
        <SummaryTile label="DESPESAS (R$)" value={formatCurrency(totals.expenses)} tone="warning" />
        <SummaryTile
          label="LUCRO LIQUIDO (R$)"
          value={formatCurrency(totals.netProfit)}
          tone={totals.netProfit > 0 ? "success" : "danger"}
        />
        <SummaryTile
          label="MARGEM (%)"
          value={formatPercent(totals.grossMarginPercent, 2)}
          tone="info"
        />
        <SummaryTile label="MARKP (%)" value={formatPercent(totals.markupPercent, 2)} tone="info" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>DESPESAS</CardTitle>
          </CardHeader>
          <CardContent className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart margin={{ top: 8, right: 16, bottom: 8, left: 16 }}>
                <Pie
                  data={costImpact}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={45}
                  outerRadius={80}
                  paddingAngle={3}
                >
                  {costImpact.map((_, idx) => (
                    <Cell
                      key={idx}
                      fill={
                        [
                          "var(--color-chart-1)",
                          "var(--color-chart-2)",
                          "var(--color-chart-3)",
                          "var(--color-chart-4)",
                          "var(--color-chart-5)",
                        ][idx % 5]
                      }
                    />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(v) => formatCurrency(Number(v))}
                  contentStyle={{
                    background: "var(--color-card)",
                    borderRadius: 12,
                    border: "1px solid var(--color-border)",
                    color: "var(--color-card-foreground)",
                  }}
                  itemStyle={{ color: "var(--color-card-foreground)" }}
                  labelStyle={{ color: "var(--color-card-foreground)" }}
                />
                <Legend
                  wrapperStyle={{ color: "var(--color-card-foreground)" }}
                  formatter={(value) => <span className="text-foreground">{value}</span>}
                />
              </PieChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>MARGEM (%)</CardTitle>
          </CardHeader>
          <CardContent className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={sensitivity} margin={{ top: 12, right: 24, bottom: 8, left: 12 }}>
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="var(--color-border)"
                  vertical={false}
                />
                <XAxis
                  dataKey="name"
                  stroke="var(--color-muted-foreground)"
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis
                  stroke="var(--color-muted-foreground)"
                  tickFormatter={(v) => formatPercent(Number(v), 2)}
                  tickLine={false}
                  axisLine={false}
                />
                <Tooltip
                  formatter={(v) => formatPercent(Number(v), 2)}
                  contentStyle={{
                    background: "var(--color-card)",
                    borderRadius: 12,
                    border: "1px solid var(--color-border)",
                    color: "var(--color-card-foreground)",
                  }}
                />
                <Bar dataKey="margin" radius={[8, 8, 0, 0]} fill="var(--color-primary)" />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Checklist do aprovador</CardTitle>
        </CardHeader>
        <CardContent>
          <Tabs defaultValue="overview">
            <TabsList>
              <TabsTrigger value="overview">Resumo</TabsTrigger>
              <TabsTrigger value="products">Produtos</TabsTrigger>
              <TabsTrigger value="purchase">NF/Custos</TabsTrigger>
            </TabsList>
            <TabsContent value="overview" className="space-y-2 pt-4 text-sm">
              <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
                <p>
                  <strong>Cliente:</strong> {draft.client}
                </p>
                <p>
                  <strong>Fornecedor:</strong> {draft.supplier}
                </p>
                <p>
                  <strong>Unidade:</strong> {draft.unit}
                </p>
                <p>
                  <strong>Entrega:</strong> {draft.deliveryCity} • {draft.deliveryState}
                </p>
                <p>
                  <strong>Prazo de pagamento:</strong> {draft.paymentCondition}
                </p>
                <p>
                  <strong>Tipo de carga:</strong> {draft.loadMode ?? "-"}
                </p>
                <p>
                  <strong>Veículo previsto:</strong> {draft.plannedVehicleType ?? "-"}
                </p>
                <p>
                  <strong>Validade:</strong> {draft.validUntil ? formatDate(draft.validUntil) : "-"}
                </p>
              </div>
              <div className="my-2 h-px bg-border" />
              <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
                <p>
                  <strong>Receita total:</strong> {formatCurrency(totals.revenue)}
                </p>
                <p>
                  <strong>Custo mercadoria:</strong> {formatCurrency(totals.merchandiseCost)}
                </p>
                <p>
                  <strong>Custo de compra/NF:</strong> {formatCurrency(totals.purchaseTotal)}
                </p>
                <p>
                  <strong>Despesas:</strong> {formatCurrency(totals.expenses)}
                </p>
                <p>
                  <strong>Lucro bruto:</strong> {formatCurrency(totals.grossProfit)}
                </p>
                <p>
                  <strong>Lucro líquido:</strong> {formatCurrency(totals.netProfit)}
                </p>
                <p>
                  <strong>Margem bruta (%):</strong> {formatPercent(totals.grossMarginPercent, 2)}
                </p>
                <p>
                  <strong>Margem líquida (%):</strong> {formatPercent(totals.marginPercent, 2)}
                </p>
              </div>
            </TabsContent>
            <TabsContent value="products" className="pt-4">
              <ul className="space-y-1 text-sm">
                {draft.products.map((p) => (
                  <li key={p.id}>
                    {p.product} - QTD. (UNID): {p.quantityTotal} • PREÇO VENDA (R$):{" "}
                    {formatCurrency(p.saleUnit)}
                  </li>
                ))}
              </ul>
            </TabsContent>
            <TabsContent value="purchase" className="pt-4">
              <ul className="space-y-1 text-sm">
                {draft.purchaseItems.map((p) => (
                  <li key={p.id}>
                    {p.type} - NF: {p.document} • VALORES (R$): {formatCurrency(p.value)}
                  </li>
                ))}
              </ul>
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>

      <Card className="border-primary/30 bg-primary-soft/30">
        <CardHeader>
          <CardTitle>Fluxo de aprovação</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="space-y-1 text-sm">
            <p className="font-medium text-foreground">Status atual: {draft.status}</p>
            <p className="text-muted-foreground">
              {hasOrder
                ? "A proposta já foi validada e o pedido foi confirmado."
                : draft.status === "Aguardando pagamento"
                  ? "Gestor aprovou. A proposta aguarda pagamento e comprovante do Financeiro."
                  : draft.status === "Aguardando validação comercial"
                    ? "Financeiro registrou pagamento. O Comercial precisa validar o comprovante."
                    : pendingApproval
                      ? "A proposta está na fila da Central de aprovações do Gestor."
                      : canSubmit
                        ? "Revise o resumo e envie a proposta para aprovação do Gestor."
                        : "Seu perfil pode consultar esta proposta, mas não enviá-la para aprovação."}
            </p>
          </div>
          {canConfirmSimulationAsOrder(draft) && !hasOrder && canConvert ? (
            <Button onClick={onConvertToOrder}>
              <CheckCircle2 /> Validar e confirmar pedido
            </Button>
          ) : pendingApproval || hasOrder || !canSubmit ? null : (
            <Button onClick={onSubmitForApproval}>
              <Send /> Enviar para aprovação
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function SummarySidebar({
  draft,
  totals,
}: {
  draft: Simulation;
  totals: ReturnType<typeof getSimulationTotals>;
}) {
  const expenseBases = getExpenseBases(totals);
  const expenseBreakdown = draft.expenseItems.map((item) => ({
    name: item.type,
    value: getExpenseTotal(item, expenseBases),
    percent: totals.revenue > 0 ? (getExpenseTotal(item, expenseBases) / totals.revenue) * 100 : 0,
  }));
  const expensePercentTotal = expenseBreakdown.reduce((sum, item) => sum + item.percent, 0);
  return (
    <aside className="space-y-4">
      <Card className="shadow-card">
        <CardHeader>
          <CardTitle>Resumo da planilha</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {totals.discountAmount > 0 ? (
            <Row label="DESCONTO (R$)" value={formatCurrency(-totals.discountAmount)} />
          ) : null}
          <Row label="VENDA TOTAL (R$)" value={formatCurrency(totals.revenue)} />
          <Row label="NF TOTAL (R$)" value={formatCurrency(totals.purchaseTotal)} />
          <Row label="CUSTO TOTAL (R$)" value={formatCurrency(totals.merchandiseCost)} />
          <Row label="DESPESAS (R$)" value={formatCurrency(totals.expenses)} />
          <Row label="LUCRO BRUTO (R$)" value={formatCurrency(totals.grossProfit)} />
          <Row label="LUCRO LIQUIDO (R$)" value={formatCurrency(totals.netProfit)} bold />
          <Row label="MARGEM (%)" value={formatPercent(totals.grossMarginPercent, 2)} />
          <Row label="MARKP (%)" value={formatPercent(totals.markupPercent, 2)} />
          <Row
            label="MARGEM LIQUIDA (%)"
            value={formatPercent(totals.marginPercent, 2)}
            tone={
              totals.marginPercent >= MINIMUM_MARGIN_TARGET
                ? "success"
                : totals.marginPercent >= ATTENTION_MARGIN_TARGET
                  ? "warning"
                  : "danger"
            }
            bold
          />
        </CardContent>
      </Card>
      <Card className="shadow-card">
        <CardHeader>
          <CardTitle>Despesas</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {expenseBreakdown.length === 0 ? (
            <p className="text-muted-foreground">Sem despesas registradas.</p>
          ) : (
            expenseBreakdown.map((item) => (
              <div key={item.name} className="grid grid-cols-[1fr_auto_auto] items-center gap-3">
                <span>{item.name}</span>
                <span className="font-medium">{formatPrecisePercent(item.percent)}</span>
                <span className="font-medium">{formatCurrency(item.value)}</span>
              </div>
            ))
          )}
          {expenseBreakdown.length > 0 && (
            <div className="grid grid-cols-[1fr_auto_auto] items-center gap-3 border-t border-border pt-2 font-semibold">
              <span>TOTAL</span>
              <span>{formatPrecisePercent(expensePercentTotal)}</span>
              <span>{formatCurrency(totals.expenses)}</span>
            </div>
          )}
        </CardContent>
      </Card>
      <Card className="border-primary/30 bg-primary-soft/50 shadow-card">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-primary">
            <TrendingUp className="h-4 w-4" /> Recomendação
          </CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-foreground">
          {totals.viability === "Viável" && "Margem dentro do alvo. Pronta para aprovação."}
          {totals.viability === "Atenção" && "Margem em zona de alerta. Avalie redução de custos."}
          {totals.viability === "Inviável" &&
            "Reveja preços ou negocie custos antes de prosseguir."}
          {totals.viability === "Pendente" && "Adicione produtos para calcular a viabilidade."}
        </CardContent>
      </Card>
    </aside>
  );
}

function formatInstallmentDays(days: number[]) {
  if (days.length === 0) return "";
  if (days.length === 1 && days[0] === 0) return "À vista";
  return `${days.join("/")} dias`;
}

function SectionTitle({ title, description }: { title: string; description: string }) {
  return (
    <div className="space-y-1">
      <h2 className="text-xl font-semibold text-foreground">{title}</h2>
      <p className="text-sm text-muted-foreground">{description}</p>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-sm">{label}</Label>
      {children}
    </div>
  );
}

function Row({
  label,
  value,
  bold,
  tone,
}: {
  label: string;
  value: string;
  bold?: boolean;
  tone?: "success" | "warning" | "danger";
}) {
  const toneCls =
    tone === "success"
      ? "text-success"
      : tone === "warning"
        ? "text-warning"
        : tone === "danger"
          ? "text-danger"
          : "text-foreground";
  return (
    <div className="flex items-center justify-between">
      <span className="text-muted-foreground">{label}</span>
      <span className={`${bold ? "font-semibold" : ""} ${toneCls}`}>{value}</span>
    </div>
  );
}

function SummaryTile({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: "success" | "warning" | "danger" | "info";
}) {
  const cls = {
    success: "bg-success-soft text-success",
    warning: "bg-warning-soft text-warning",
    danger: "bg-danger-soft text-danger",
    info: "bg-info-soft text-info",
  }[tone];
  return (
    <div className={`rounded-2xl p-4 ${cls}`}>
      <p className="text-sm opacity-80">{label}</p>
      <p className="mt-1 text-2xl font-semibold">{value}</p>
      <CheckCircle2 className="mt-2 h-4 w-4 opacity-60" />
    </div>
  );
}

function roundCurrency(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function canValidatePaymentProof(user: User | null | undefined, simulation: Simulation) {
  if (!user || user.status !== "Ativo") return false;
  const role = normalizeRole(user.role);
  if (role === "Admin") return true;
  if (role !== "Comercial") return false;
  // Usa o matcher robusto (trata "Junior"->"jr", acentos, prefixo de e-mail e id),
  // em vez de comparação exata de string, que falhava quando o nome de login diferia
  // do texto salvo como dono (ex.: "Djalma Junior" vs "djalma_jr").
  return matchesUserIdentity(simulation.owner, user);
}
