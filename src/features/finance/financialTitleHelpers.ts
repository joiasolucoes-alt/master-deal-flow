import { parseISO } from "date-fns";
import type {
  ExpenseItem,
  FinancialTitle,
  FinancialTitleStatus,
  FreightRecord,
  Order,
  PurchaseItem,
  Simulation,
} from "@/data/types";
import {
  getExpenseBases,
  getExpenseTotal,
  getInvoicePassThrough,
  getSimulationTotals,
} from "@/lib/calculations";

const DEFAULT_DUE_DAYS = 28;

export function parseInstallmentDays(paymentTerms: string) {
  if (/vista/i.test(paymentTerms)) return [0];
  const days = paymentTerms
    .match(/\d+/g)
    ?.map(Number)
    .filter((value) => Number.isFinite(value) && value >= 0);

  return days?.length ? days : [DEFAULT_DUE_DAYS];
}

/** Parcelas iguais; a última absorve os centavos para a soma bater com o total. */
export function splitInstallments(total: number, count: number) {
  const base = Math.floor(Math.round((total / count) * 10_000) / 100) / 100;
  return Array.from({ length: count }, (_, index) =>
    index === count - 1 ? roundCurrency(total - base * (count - 1)) : base,
  );
}

export function getFinancialTitleStatus(
  title: FinancialTitle,
  now = new Date(),
): FinancialTitleStatus {
  if (title.status === "cancelled") return "cancelled";
  if (title.paidAmount >= title.amount && title.amount > 0) return "paid";
  if (title.paidAmount > 0) return "partial";

  // parseISO lê "2026-12-29" no fuso local; new Date leria em UTC, um dia antes no Brasil.
  const dueDate = parseISO(title.dueDate);
  if (!Number.isNaN(dueDate.getTime()) && dueDate < startOfDay(now)) return "overdue";

  return "open";
}

export function getStatusLabel(status: FinancialTitleStatus) {
  const labels: Record<FinancialTitleStatus, string> = {
    open: "A vencer",
    partial: "Parcial",
    paid: "Pago",
    overdue: "Vencido",
    cancelled: "Cancelado",
  };
  return labels[status];
}

export function createFinancialTitlesFromOrder(order: Order, now = new Date()) {
  const installmentDays = parseInstallmentDays(order.paymentTerms);
  const amounts = splitInstallments(order.totalValue, installmentDays.length);

  return installmentDays.map((days, index): FinancialTitle => {
    const amount = amounts[index];
    const dueDate = addDays(order.date, days);
    const status = getFinancialTitleStatus(
      {
        id: "",
        orderId: order.id,
        orderNumber: order.number,
        client: order.client,
        titleNumber: `${order.number}-PARC-${index + 1}`,
        type: "receivable",
        kind: "boleto",
        status: "open",
        dueDate,
        amount,
        paidAmount: 0,
        paymentMethod: order.paymentTerms,
        bankName: "",
        notes: "Título gerado a partir do pedido.",
        owner: order.owner,
        unit: order.unit,
        createdAt: order.date,
      },
      now,
    );

    return {
      id: `fin-${order.id}-${index + 1}`,
      orderId: order.id,
      orderNumber: order.number,
      client: order.client,
      titleNumber: `${order.number}-PARC-${index + 1}`,
      type: "receivable",
      status,
      dueDate,
      amount,
      paidAmount: 0,
      paymentMethod: order.paymentTerms,
      bankName: "",
      notes: "Título gerado a partir do pedido.",
      owner: order.owner,
      unit: order.unit,
      createdAt: order.date,
      paidAt: status === "paid" ? now.toISOString() : undefined,
    };
  });
}

export function createPayableTitlesFromOrder(
  order: Order,
  freights: FreightRecord[] = [],
  now = new Date(),
) {
  const titles: FinancialTitle[] = [];
  const goodsTotal = roundCurrency(
    order.products.reduce((sum, product) => {
      const costTotal = product.costTotal ?? product.quantityTotal * product.costUnit;
      return sum + costTotal;
    }, 0),
  );

  if (goodsTotal > 0) {
    titles.push(
      createPayableTitle({
        id: `pay-${order.id}-goods`,
        order,
        titleNumber: `${order.number}-PAG-MERC`,
        payee: "Fornecedor do pedido",
        amount: goodsTotal,
        dueDate: addDays(order.date, 7),
        notes: "Conta a pagar de mercadoria gerada a partir do pedido.",
        now,
      }),
    );
  }

  freights
    .filter((freight) => freight.orderId === order.id && freight.freightValue > 0)
    .forEach((freight) => {
      titles.push(
        createPayableTitle({
          id: `pay-${order.id}-freight-${freight.id}`,
          order,
          titleNumber: `${order.number}-PAG-FRETE`,
          payee: freight.carrierName || "Transportadora",
          amount: roundCurrency(freight.freightValue),
          dueDate: freight.pickupDate || order.date,
          notes: `Conta a pagar de frete ${freight.code}.`,
          now,
        }),
      );
    });

  return titles;
}

export function createOperationalFinancialTitlesFromSimulationOrder(
  simulation: Simulation,
  order: Order,
  now = new Date(),
) {
  return [
    ...createFinancialTitlesFromOrder(order, now),
    ...createPayableTitlesFromSimulationOrder(simulation, order, now),
  ];
}

/** No modo automático a NF é calculada; linhas digitadas antes não valem mais. */
function getInvoicePurchaseItems(simulation: Simulation) {
  if (simulation.financial.invoiceMode === "auto") return [];
  return simulation.purchaseItems.filter((item) => item.value > 0);
}

/**
 * O "pagamento da negociação" é o pagamento da mercadoria ao fornecedor: é ele, com
 * o comprovante, que permite a simulação virar pedido. Frete, comissão, impostos e
 * demais despesas previstas viram contas a pagar comuns e são quitadas depois.
 */
export function isNegotiationPaymentTitle(title: FinancialTitle) {
  return /^prepay-.*-(goods|purchase-\d+-.*)$/.test(title.id);
}

/** Pagamento ao fornecedor pelas linhas da NF: mercadoria e complemento. */
export function isGoodsPayableTitle(title: FinancialTitle) {
  return /^(prepay|pay)-.*-(goods|purchase-\d+-(MERCADORIA|COMPLEMENTO))$/.test(title.id);
}

export function createPreOrderPayableTitlesFromSimulation(
  simulation: Simulation,
  now = new Date(),
) {
  const titles: FinancialTitle[] = [];
  const purchaseItems = getInvoicePurchaseItems(simulation);
  const baseDueDate = getPreOrderDueDate(simulation, -1, now);

  if (purchaseItems.length > 0) {
    purchaseItems.forEach((item, index) => {
      const suffix = normalizeTitleSuffix(item.type || `NF-${index + 1}`);
      titles.push(
        createSimulationPayableTitle({
          id: `prepay-${simulation.id}-purchase-${index + 1}-${suffix}`,
          simulation,
          titleNumber: `${simulation.number}-PAG-${suffix}`,
          payee: item.supplier || simulation.supplier || "Fornecedor da proposta",
          amount: item.value,
          dueDate: baseDueDate,
          notes: `${item.type} ${item.document ? `(${item.document})` : ""} previsto antes da confirmação do pedido.`,
          now,
        }),
      );
    });
  } else {
    titles.push(
      createSimulationPayableTitle({
        id: `prepay-${simulation.id}-goods`,
        simulation,
        titleNumber: `${simulation.number}-PAG-MERC`,
        payee: simulation.supplier || "Fornecedor da proposta",
        amount: getSimulationTotals(simulation).merchandiseCost,
        dueDate: baseDueDate,
        notes: "Pagamento previsto da mercadoria antes da confirmação do pedido.",
        now,
      }),
    );
  }

  createSimulationExpensePayables(simulation, now).forEach((title) => titles.push(title));

  return dedupeFinancialTitles(titles).filter((title) => title.amount > 0);
}

export function getRequiredPayablesForSimulation(
  titles: FinancialTitle[],
  simulationId: string | undefined,
) {
  if (!simulationId) return [];
  const payables = titles.filter(
    (title) =>
      title.simulationId === simulationId &&
      title.type === "payable" &&
      title.status !== "cancelled" &&
      title.amount > 0,
  );
  const negotiationPayables = payables.filter(isNegotiationPaymentTitle);
  // Títulos antigos, sem o padrão de id, continuam exigindo tudo quitado.
  return negotiationPayables.length > 0 ? negotiationPayables : payables;
}

export function hasPaymentProof(title: FinancialTitle) {
  return Boolean(title.proofFileName || title.proofFilePath || title.proofAttachedAt);
}

export function areSimulationPayablesPaidWithProof(
  simulation: Simulation,
  titles: FinancialTitle[],
) {
  const requiredPayables = getRequiredPayablesForSimulation(titles, simulation.id);
  if (requiredPayables.length === 0) return false;
  return requiredPayables.every(
    (title) => getFinancialTitleStatus(title) === "paid" && hasPaymentProof(title),
  );
}

export function linkSimulationTitlesToOrder(
  simulation: Simulation,
  order: Order,
  titles: FinancialTitle[],
) {
  return titles.map((title) => {
    if (title.simulationId !== simulation.id) return title;
    return {
      ...title,
      orderId: order.id,
      orderNumber: order.number,
      notes: addUniqueText(title.notes, `Vinculado ao pedido confirmado ${order.number}.`),
    };
  });
}

export function createPayableTitlesFromSimulationOrder(
  simulation: Simulation,
  order: Order,
  now = new Date(),
) {
  const titles: FinancialTitle[] = [];
  const purchaseItems = getInvoicePurchaseItems(simulation);

  if (purchaseItems.length > 0) {
    purchaseItems.forEach((item, index) => {
      titles.push(createPurchasePayableTitle(simulation, order, item, index, now));
    });
  } else {
    titles.push(
      createPayableTitle({
        id: `pay-${order.id}-goods`,
        order,
        titleNumber: `${order.number}-PAG-MERC`,
        payee: simulation.supplier || "Fornecedor do pedido",
        amount: getSimulationTotals(simulation).merchandiseCost,
        dueDate: addDays(order.date, 7),
        notes: "Pagamento previsto da mercadoria gerado automaticamente na aprovação do pedido.",
        now,
      }),
    );
  }

  createExpensePayables(simulation, order, now).forEach((title) => titles.push(title));

  return dedupeFinancialTitles(titles).filter((title) => title.amount > 0);
}

/**
 * Despesa de frete prevista na simulação. Quando o frete é contratado, o título com
 * o valor real a substitui, senão o mesmo frete apareceria duas vezes a pagar.
 */
export function isPlannedFreightPayable(title: FinancialTitle, order: Order | undefined) {
  if (!order || title.type !== "payable" || title.status === "cancelled") return false;
  if (title.paidAmount > 0) return false;
  const sameOperation =
    title.orderId === order.id ||
    Boolean(order.simulationId && title.simulationId === order.simulationId);
  return sameOperation && /^(prepay|pay)-.*-expense-\d+-FRETE$/.test(title.id);
}

/** Já existe NF registrada para o pedido (total ou parcial)? */
export function hasRegisteredInvoice(order: Order) {
  return Boolean(order.invoiceNumber) || order.billingProgress > 0;
}

// O frete só é liberado depois da NF: sem nota a mercadoria não pode sair. Os
// status abaixo já passaram da contratação e nunca voltam a bloquear.
const FREIGHT_UNDER_WAY_ORDER_STATUSES: ReadonlyArray<Order["status"]> = [
  "Aguardando carregamento",
  "Em carregamento",
  "Em separação",
  "Em rota",
  "No destino",
  "Entrega recusada",
  "Retorno em andamento",
  "Mercadoria devolvida",
  "Mercadoria descarregada",
  "Entregue",
];
const FREIGHT_WAITING_ORDER_STATUSES: ReadonlyArray<Order["status"]> = [
  "Pedido confirmado",
  "Aguardando faturamento",
  "Em faturamento",
  "Aguardando frete",
  "Frete liberado",
];

export function isOrderFinanciallyReleased(order: Order | undefined) {
  if (!order) return false;
  if (FREIGHT_UNDER_WAY_ORDER_STATUSES.includes(order.status)) return true;
  return FREIGHT_WAITING_ORDER_STATUSES.includes(order.status) && hasRegisteredInvoice(order);
}

export function getFreightReleaseStatusLabel(order: Order | undefined) {
  if (!order) return "Aguardando pagamento";
  if (order.status === "Entregue") return "Finalizado";
  if (FREIGHT_UNDER_WAY_ORDER_STATUSES.includes(order.status)) return "Contratado";
  if (isOrderFinanciallyReleased(order)) return "Liberado para contratação";
  return "Aguardando faturamento";
}

export function releaseOrderForFreightIfReady(order: Order): Order {
  if (!isOrderFinanciallyReleased(order)) return order;
  if (!FREIGHT_WAITING_ORDER_STATUSES.includes(order.status)) return order;
  if (order.status === "Frete liberado") return order;

  return {
    ...order,
    status: "Frete liberado",
    logisticsStatus: "Pedido faturado. Frete liberado para contratação.",
    timeline: order.timeline.some((event) => event.id === "freight-release")
      ? order.timeline
      : [
          ...order.timeline,
          {
            id: "freight-release",
            title: "Frete liberado",
            description: "NF registrada. O Frete já pode contratar.",
            date: new Date().toISOString(),
            completed: true,
          },
        ],
  };
}

export function calculateBillingProgress(titles: FinancialTitle[], expectedTotal?: number) {
  const receivableTitles = titles.filter(
    (title) => title.type === "receivable" && title.status !== "cancelled",
  );
  const total =
    typeof expectedTotal === "number" && expectedTotal > 0
      ? expectedTotal
      : receivableTitles.reduce((sum, title) => sum + title.amount, 0);
  if (total <= 0) return 0;
  const billed = receivableTitles.reduce((sum, title) => sum + title.amount, 0);
  return Math.min(100, Math.round((billed / total) * 100));
}

function createPayableTitle(payload: {
  id: string;
  order: Order;
  titleNumber: string;
  payee: string;
  amount: number;
  dueDate: string;
  notes: string;
  kind?: FinancialTitle["kind"];
  now: Date;
}): FinancialTitle {
  const title: FinancialTitle = {
    id: payload.id,
    orderId: payload.order.id,
    orderNumber: payload.order.number,
    client: payload.payee,
    titleNumber: payload.titleNumber,
    type: "payable",
    kind: payload.kind ?? "standard",
    status: "open",
    dueDate: payload.dueDate,
    amount: payload.amount,
    paidAmount: 0,
    paymentMethod: "Transferência",
    bankName: "",
    notes: payload.notes,
    owner: payload.order.owner,
    unit: payload.order.unit,
    createdAt: payload.now.toISOString(),
  };

  return { ...title, status: getFinancialTitleStatus(title, payload.now) };
}

function createSimulationPayableTitle(payload: {
  id: string;
  simulation: Simulation;
  titleNumber: string;
  payee: string;
  amount: number;
  dueDate: string;
  notes: string;
  kind?: FinancialTitle["kind"];
  now: Date;
}): FinancialTitle {
  const title: FinancialTitle = {
    id: payload.id,
    simulationId: payload.simulation.id,
    simulationNumber: payload.simulation.number,
    client: payload.payee,
    titleNumber: payload.titleNumber,
    type: "payable",
    kind: payload.kind ?? "standard",
    status: "open",
    dueDate: payload.dueDate,
    amount: payload.amount,
    paidAmount: 0,
    paymentMethod: "Transferência",
    bankName: "",
    notes: payload.notes,
    owner: payload.simulation.owner,
    unit: payload.simulation.unit,
    createdAt: payload.now.toISOString(),
  };

  return { ...title, status: getFinancialTitleStatus(title, payload.now) };
}

function createPurchasePayableTitle(
  simulation: Simulation,
  order: Order,
  item: PurchaseItem,
  index: number,
  now: Date,
) {
  const suffix = normalizeTitleSuffix(item.type || `NF-${index + 1}`);
  return createPayableTitle({
    id: `pay-${order.id}-purchase-${index + 1}-${suffix}`,
    order,
    titleNumber: `${order.number}-PAG-${suffix}`,
    payee: item.supplier || simulation.supplier || "Fornecedor do pedido",
    amount: item.value,
    dueDate: addDays(order.date, 7),
    notes: `${item.type} ${item.document ? `(${item.document})` : ""} gerado automaticamente a partir da simulação.`,
    now,
  });
}

function createExpensePayables(simulation: Simulation, order: Order, now: Date) {
  const totals = getSimulationTotals(simulation);
  const bases = getExpenseBases(totals);
  const { commissionIncluded } = getInvoicePassThrough(simulation);

  return simulation.expenseItems
    .map((expense, index) => {
      // Já paga dentro da NF: uma conta própria cobraria a comissão de novo.
      if (commissionIncluded && expense.type === "Comissão") return null;
      const amount = roundCurrency(getExpenseTotal(expense, bases));
      if (amount <= 0) return null;
      const suffix = normalizeExpenseSuffix(expense, index);
      return createPayableTitle({
        id: `pay-${order.id}-expense-${index + 1}-${suffix}`,
        order,
        titleNumber: `${order.number}-PAG-${suffix}`,
        payee: getExpensePayee(expense),
        amount,
        dueDate: addDays(order.date, getExpenseDueDays(expense)),
        notes: `${expense.type} previsto na simulação (${expense.calculationType === "percentage" ? `${expense.value}%` : "valor fixo"}).`,
        kind: expense.type === "Comissão" ? "commission" : "expense",
        now,
      });
    })
    .filter((title): title is FinancialTitle => Boolean(title));
}

function createSimulationExpensePayables(simulation: Simulation, now: Date) {
  const totals = getSimulationTotals(simulation);
  const bases = getExpenseBases(totals);
  const baseDueDate = getPreOrderDueDate(simulation, -1, now);
  const { commissionIncluded } = getInvoicePassThrough(simulation);

  return simulation.expenseItems
    .map((expense, index) => {
      // Já paga dentro da NF: uma conta própria cobraria a comissão de novo.
      if (commissionIncluded && expense.type === "Comissão") return null;
      const amount = roundCurrency(getExpenseTotal(expense, bases));
      if (amount <= 0) return null;
      const suffix = normalizeExpenseSuffix(expense, index);
      return createSimulationPayableTitle({
        id: `prepay-${simulation.id}-expense-${index + 1}-${suffix}`,
        simulation,
        titleNumber: `${simulation.number}-PAG-${suffix}`,
        payee: getExpensePayee(expense),
        amount,
        dueDate:
          expense.type === "Comissão" ? getPreOrderDueDate(simulation, 30, now) : baseDueDate,
        notes: `${expense.type} previsto na proposta antes da confirmação do pedido.`,
        kind: expense.type === "Comissão" ? "commission" : "expense",
        now,
      });
    })
    .filter((title): title is FinancialTitle => Boolean(title));
}

function dedupeFinancialTitles(titles: FinancialTitle[]) {
  const byId = new Map<string, FinancialTitle>();
  titles.forEach((title) => byId.set(title.id, title));
  return Array.from(byId.values());
}

function normalizeExpenseSuffix(expense: ExpenseItem, index: number) {
  return normalizeTitleSuffix(expense.type || `DESP-${index + 1}`);
}

function normalizeTitleSuffix(value: string) {
  return (
    value
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .toUpperCase() || "OPERACIONAL"
  );
}

function getExpensePayee(expense: ExpenseItem) {
  const payees: Partial<Record<ExpenseItem["type"], string>> = {
    Frete: "Transportadora",
    Comissão: "Comissão comercial",
    "Custo NF": "Custo de NF",
    "Custo fiscal": "Custo fiscal",
    Financeiro: "Financeiro",
    "PIS E COFINS": "Tributos",
    STRINT: "STRINT",
    Tributos: "Tributos",
    Pallets: "Pallets",
    "Chapa/Descarga": "Chapa/Descarga",
    Seguro: "Seguro",
    Outros: "Outros custos",
  };
  return payees[expense.type] ?? expense.type;
}

function getExpenseDueDays(expense: ExpenseItem) {
  if (expense.type === "Frete") return 2;
  if (expense.type === "Comissão") return 30;
  if (expense.type === "Financeiro") return 28;
  return 7;
}

/**
 * Vencimento contado da entrega prevista. A conta só nasce quando a proposta é aprovada;
 * se a data contada já passou, vence no próprio dia em vez de nascer vencida.
 */
function getPreOrderDueDate(simulation: Simulation, days: number, now: Date) {
  const today = startOfDay(now);
  const planned = startOfDay(
    new Date(addDays(simulation.deliveryDate || simulation.createdAt, days)),
  );
  return (planned < today ? today : planned).toISOString();
}

function addDays(baseDate: string, days: number) {
  const date = parseISO(baseDate);
  if (Number.isNaN(date.getTime())) date.setTime(Date.now());
  date.setDate(date.getDate() + days);
  return date.toISOString();
}

function addUnique(values: string[], value: string) {
  if (values.includes(value)) return values;
  return [...values, value];
}

function addUniqueText(current: string, value: string) {
  if (current.includes(value)) return current;
  return current ? `${current} ${value}` : value;
}

function startOfDay(date: Date) {
  const clone = new Date(date);
  clone.setHours(0, 0, 0, 0);
  return clone;
}

function roundCurrency(value: number) {
  return Math.round(value * 100) / 100;
}

export function buildFreightPayableTitleId(freight: FreightRecord) {
  return `pay-freight-${freight.id}`;
}

export function buildFreightPayableTitle(
  freight: FreightRecord,
  order: Order | undefined,
  existing?: FinancialTitle,
  now = new Date(),
): FinancialTitle | null {
  if (freight.freightValue <= 0) return null;
  const dueDate = freight.freightPaymentDueDate || freight.pickupDate || now.toISOString();
  const id = existing?.id ?? buildFreightPayableTitleId(freight);
  const title: FinancialTitle = {
    id,
    orderId: order?.id,
    orderNumber: order?.number,
    client: freight.carrierName || "Transportadora do frete",
    titleNumber: `${order?.number ?? freight.code}-PAG-FRETE`,
    type: "payable",
    kind: "expense",
    status: existing?.status ?? "open",
    dueDate,
    amount: roundCurrency(freight.freightValue),
    paidAmount: existing?.paidAmount ?? 0,
    paymentMethod: existing?.paymentMethod ?? "Transferência",
    bankName: existing?.bankName ?? "",
    notes: `Frete ${freight.code} — ${freight.route}. Motorista ${freight.driverName || "a definir"} (${freight.vehiclePlate || "placa a definir"}).`,
    owner: freight.owner,
    unit: freight.unit,
    createdAt: existing?.createdAt ?? now.toISOString(),
    paidAt: existing?.paidAt,
    proofFileName: existing?.proofFileName,
    proofFilePath: existing?.proofFilePath,
    proofAttachedAt: existing?.proofAttachedAt,
    proofAttachedBy: existing?.proofAttachedBy,
  };
  return { ...title, status: getFinancialTitleStatus(title, now) };
}

/** Nome da conta a pagar, tirado do final do número do título (depois de "PAG-"). */
export function getPayableTypeLabel(title: Pick<FinancialTitle, "titleNumber">): string {
  const suffix = title.titleNumber.split("PAG-")[1]?.toUpperCase() ?? "";
  const map: Record<string, string> = {
    MERC: "Mercadoria",
    FRETE: "Frete",
    COMISSAO: "Comissão",
    "CUSTO-NF": "Custo NF",
    "CUSTO-FISCAL": "Custo fiscal",
    FINANCEIRO: "Financeiro",
    SEGURO: "Seguro",
    STRINT: "STRINT",
    "PIS-E-COFINS": "PIS/COFINS",
    IMPOSTOS: "Impostos",
    COMPLEMENTO: "Complemento",
    "CHAPA-DESCARGA": "Chapa/Descarga",
    OUTROS: "Outros",
    PALLETS: "Pallets",
    TRIBUTOS: "Tributos",
  };
  if (map[suffix]) return map[suffix];
  if (suffix.startsWith("MERC")) return "Mercadoria";
  return "Conta a pagar";
}
