import type { FinancialTitle, Order, Simulation, User } from "@/data/types";
import {
  calculateBillingProgress,
  getFinancialTitleStatus,
  isOrderFinanciallyReleased,
  parseInstallmentDays,
  releaseOrderForFreightIfReady,
  splitInstallments,
} from "@/features/finance/financialTitleHelpers";
import { formatCurrency, formatDate } from "@/lib/format";

export interface BillingInstallment {
  /** Data no formato do input (`yyyy-mm-dd`). */
  dueDate: string;
  amount: number;
}

export interface BillingInput {
  invoiceNumber: string;
  invoiceAmount: number;
  issuedAt: string;
  notes: string;
  installments: BillingInstallment[];
}

export function roundCurrency(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function toDateInput(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function dateInputToIso(value: string) {
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

/** Prazo negociado na simulação; o texto do pedido só serve para pedidos antigos. */
export function getOrderInstallmentDays(order: Order, simulation?: Simulation) {
  const days = simulation?.financial.installmentDays ?? [];
  return days.length > 0 ? days : parseInstallmentDays(order.paymentTerms);
}

/** Divide a NF nas parcelas do prazo, contando os dias a partir da emissão. */
export function buildBillingInstallments(
  amount: number,
  issuedAt: string,
  days: number[],
): BillingInstallment[] {
  return splitInstallments(amount, days.length || 1).map((value, index) => {
    const due = new Date(`${issuedAt}T12:00:00`);
    if (Number.isNaN(due.getTime())) return { dueDate: "", amount: value };
    due.setDate(due.getDate() + (days[index] ?? 0));
    return { dueDate: toDateInput(due), amount: value };
  });
}

function getOrderReceivables(order: Order, titles: FinancialTitle[]) {
  return titles.filter(
    (title) =>
      title.orderId === order.id && title.type === "receivable" && title.status !== "cancelled",
  );
}

export function getBilledAmount(order: Order, titles: FinancialTitle[]) {
  return roundCurrency(
    getOrderReceivables(order, titles).reduce((sum, title) => sum + title.amount, 0),
  );
}

export function getRemainingBillingAmount(order: Order, titles: FinancialTitle[]) {
  return Math.max(0, roundCurrency(order.totalValue - getBilledAmount(order, titles)));
}

function slugify(value: string) {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/** Mensagem para a tela quando o faturamento não pode ser registrado. */
export function validateBilling(order: Order, titles: FinancialTitle[], input: BillingInput) {
  const number = input.invoiceNumber.trim();
  if (!slugify(number)) return "Informe o número da NF.";
  if (input.invoiceAmount <= 0) return "Informe um valor faturado maior que zero.";
  if (!input.issuedAt) return "Informe a emissão da NF.";
  if (
    getOrderReceivables(order, titles).some(
      (title) => title.invoiceNumber && slugify(title.invoiceNumber) === slugify(number),
    )
  ) {
    return `A nota ${number} já foi registrada neste pedido.`;
  }
  const remaining = getRemainingBillingAmount(order, titles);
  if (input.invoiceAmount > remaining + 0.01) {
    return `Valor acima do restante a faturar (${formatCurrency(remaining)}).`;
  }
  if (input.installments.some((item) => !item.dueDate || item.amount <= 0)) {
    return "Preencha vencimento e valor de todas as parcelas.";
  }
  const total = roundCurrency(input.installments.reduce((sum, item) => sum + item.amount, 0));
  if (total !== roundCurrency(input.invoiceAmount)) {
    return `As parcelas somam ${formatCurrency(total)}, diferente do valor da NF.`;
  }
  return null;
}

/**
 * Registra a NF: um título a receber por parcela e, por ser a NF que autoriza o
 * transporte, a liberação do pedido para o Frete contratar.
 */
export function registerOrderBilling(
  order: Order,
  titles: FinancialTitle[],
  input: BillingInput,
  user: User | null | undefined,
  now = new Date(),
) {
  const invoiceNumber = input.invoiceNumber.trim();
  const createdAt = now.toISOString();
  const issuedAt = dateInputToIso(input.issuedAt);
  const count = input.installments.length;
  const newTitles = input.installments.map((item, index): FinancialTitle => {
    const title: FinancialTitle = {
      id: `fin-${order.id}-${slugify(invoiceNumber)}${count > 1 ? `-${index + 1}` : ""}`,
      orderId: order.id,
      orderNumber: order.number,
      client: order.client,
      titleNumber: count > 1 ? `${invoiceNumber} - ${index + 1}/${count}` : invoiceNumber,
      type: "receivable",
      kind: "boleto",
      status: "open",
      dueDate: dateInputToIso(item.dueDate),
      amount: roundCurrency(item.amount),
      paidAmount: 0,
      paymentMethod: order.paymentTerms,
      bankName: "",
      invoiceNumber,
      invoiceIssuedAt: issuedAt,
      notes: input.notes.trim() || `Faturamento registrado para o pedido ${order.number}.`,
      owner: order.owner,
      unit: order.unit,
      createdAt,
    };
    return { ...title, status: getFinancialTitleStatus(title, now) };
  });

  const receivables = [...getOrderReceivables(order, titles), ...newTitles];
  const billedOrder: Order = {
    ...order,
    invoiceNumber,
    invoiceAmount: roundCurrency(receivables.reduce((sum, title) => sum + title.amount, 0)),
    invoiceIssuedAt: issuedAt,
    billingDueDate: newTitles[0]?.dueDate,
    billingNotes: input.notes.trim(),
    billedAt: createdAt,
    billedBy: user?.name ?? user?.email ?? "Faturamento",
    billingProgress: calculateBillingProgress(receivables, order.totalValue),
    documents: [
      ...new Set([...order.documents, `${invoiceNumber} - ${formatCurrency(input.invoiceAmount)}`]),
    ],
    notes: [...order.notes, `Faturamento ${invoiceNumber} registrado em ${formatDate(createdAt)}.`],
    timeline: [
      ...order.timeline,
      {
        id: `evt-${order.id}-billing-${now.getTime()}`,
        title: "Nota fiscal registrada",
        description: `${invoiceNumber}, ${formatCurrency(input.invoiceAmount)}, em ${count} parcela${count === 1 ? "" : "s"}.`,
        date: createdAt,
        completed: true,
      },
    ],
  };

  return {
    titles: newTitles,
    order: releaseOrderForFreightIfReady(billedOrder),
    releasedNow: !isOrderFinanciallyReleased(order) && isOrderFinanciallyReleased(billedOrder),
  };
}
