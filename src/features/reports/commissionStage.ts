import type { RealizedResultRecord } from "@/data/types";
import type { RealizedOrderResult } from "@/features/results/realizedResult";
import { formatDateTime } from "@/lib/format";

export type CommissionQueueRow = RealizedOrderResult & {
  closedResult?: RealizedResultRecord;
};

export type CommissionStage =
  | "awaiting_closing"
  | "awaiting_approval"
  | "ready_for_payment"
  | "paid";

export const COMMISSION_STAGES: Array<{
  value: CommissionStage;
  label: string;
  description: string;
}> = [
  {
    value: "awaiting_closing",
    label: "Aguardando fechamento",
    description: "Entrega e financeiro precisam estar concluídos.",
  },
  {
    value: "awaiting_approval",
    label: "Aguardando aprovação",
    description: "Resultado fechado, comissão pendente de análise.",
  },
  {
    value: "ready_for_payment",
    label: "Liberada para pagamento",
    description: "Comissão aprovada e pronta para pagar.",
  },
  {
    value: "paid",
    label: "Paga",
    description: "Comissões com pagamento concluído.",
  },
];

export function getCommissionStage(row: CommissionQueueRow): CommissionStage {
  const closed = row.closedResult;
  if (closed?.commissionPaymentStatus === "paid") return "paid";
  if (!closed || closed.status !== "closed") return "awaiting_closing";
  if (closed.commissionApprovalStatus !== "approved") return "awaiting_approval";
  return "ready_for_payment";
}

export function getCommissionStageConfig(stage: CommissionStage) {
  return COMMISSION_STAGES.find((item) => item.value === stage) ?? COMMISSION_STAGES[0];
}

export function getCommissionStageEmptyDescription(stage: CommissionStage) {
  const descriptions: Record<CommissionStage, string> = {
    awaiting_closing: "Nenhum pedido com comissão aguarda o fechamento do resultado.",
    awaiting_approval: "Nenhuma comissão aguarda aprovação neste momento.",
    ready_for_payment: "Nenhuma comissão está liberada para pagamento.",
    paid: "Nenhuma comissão foi marcada como paga.",
  };
  return descriptions[stage];
}

export function getCommissionStageDetail(row: CommissionQueueRow) {
  const stage = getCommissionStage(row);
  const closed = row.closedResult;

  if (stage === "paid") return "Pagamento da comissão concluído.";
  if (stage === "ready_for_payment") {
    return closed?.commissionApprovedBy
      ? `Aprovada por ${closed.commissionApprovedBy}.`
      : "Aprovação concluída.";
  }
  if (stage === "awaiting_approval") {
    if (closed?.commissionApprovalStatus === "rejected") {
      return "Comissão reprovada e aguardando nova análise.";
    }
    return closed?.closedAt
      ? `Resultado fechado em ${formatDateTime(closed.closedAt)}.`
      : "Resultado fechado e pronto para análise.";
  }
  if (closed?.status === "in_progress") {
    return closed.reopenReason
      ? `Resultado reaberto: ${closed.reopenReason}`
      : "Resultado reaberto para revisão.";
  }
  if (!row.deliveryCompleted && !row.financialCompleted) {
    return "Aguardando entrega e quitação financeira.";
  }
  if (!row.deliveryCompleted) return "Aguardando a entrega do pedido.";
  if (!row.financialCompleted) return "Aguardando a quitação financeira.";
  return "Pronto para fechar o resultado.";
}

export function getCommissionApprovalText(result?: RealizedResultRecord) {
  if (!result || result.status !== "closed") return "Aguardando fechamento";
  if (result.commissionApprovalStatus === "approved") return "Aprovada";
  if (result.commissionApprovalStatus === "rejected") return "Reprovada";
  return "Pendente";
}

export function getCommissionPaymentText(result?: RealizedResultRecord) {
  if (!result || result.status !== "closed") return "Bloqueado";
  if (result.commissionPaymentStatus === "paid") return "Paga";
  if (result.commissionPaymentStatus === "blocked") return "Bloqueado";
  return "Pendente";
}
