import type { FreightRecord, Order } from "@/data/types";
import { isOrderFinanciallyReleased } from "@/features/finance/financialTitleHelpers";

/**
 * Regras de "preparação logística" do frete.
 *
 * Quando o Gestor aprova a simulação, um registro de frete é criado como
 * "operação futura" (sem `orderId`), para que o time de Frete/Logística já
 * enxergue a carga e comece a se organizar. Enquanto a proposta não virar
 * pedido e não for liberada financeiramente, esse frete fica BLOQUEADO para
 * execução: nada de contratar oficialmente, gerar link/PIN do motorista,
 * carregar, rodar ou finalizar entrega.
 *
 * Este módulo centraliza (de forma pura e testável) a classificação do frete
 * em "baldes" para a tela e o gate de execução, reutilizado pela UI.
 */

export type FreightBucket = "preparation" | "released" | "in_progress" | "finished";

/**
 * Um frete está em preparação enquanto NÃO estiver vinculado a um pedido
 * (proposta aprovada pelo Gestor, aguardando pagamento e validação comercial).
 */
export function isPreparationFreight(freight: FreightRecord): boolean {
  return !freight.orderId;
}

/**
 * "Operação futura": a proposta ainda não virou pedido. Usado para deixar claro
 * na UI que o frete é apenas para preparação e não pode ser executado.
 */
export function isFutureOperation(freight: FreightRecord): boolean {
  return !freight.orderId;
}

/**
 * A execução do frete (contratar, gerar link/PIN, carregar, rodar, finalizar)
 * só é liberada quando o pedido existe E a NF dele já foi registrada.
 */
export function canExecuteFreight(freight: FreightRecord, order: Order | undefined): boolean {
  if (isPreparationFreight(freight)) return false;
  return isOrderFinanciallyReleased(order);
}

/**
 * O link/PIN do motorista NUNCA pode ser gerado antes da liberação operacional.
 * (Os demais gates de documentos continuam sendo aplicados na própria tela.)
 */
export function canGenerateDriverLink(freight: FreightRecord, order: Order | undefined): boolean {
  return canExecuteFreight(freight, order);
}

export function getFreightBucket(freight: FreightRecord, order: Order | undefined): FreightBucket {
  if (
    freight.status === "delivered" ||
    freight.status === "returned" ||
    freight.status === "cancelled"
  )
    return "finished";
  if (
    freight.status === "loading" ||
    freight.status === "in_route" ||
    freight.status === "at_destination" ||
    freight.status === "delivery_refused" ||
    freight.status === "returning" ||
    freight.status === "unloaded"
  ) {
    return "in_progress";
  }
  if (canExecuteFreight(freight, order)) return "released";
  return "preparation";
}

export const FREIGHT_BUCKET_LABEL: Record<FreightBucket, string> = {
  preparation: "Preparação",
  released: "Liberados",
  in_progress: "Em andamento",
  finished: "Finalizados",
};

/** Mensagem de bloqueio de execução para a preparação. */
export function getPreparationBlockedReason(
  freight: FreightRecord,
  order: Order | undefined,
): string {
  if (!freight.orderId || !order) {
    return "O Gestor aprovou a simulação, mas ela só vira pedido depois que o Financeiro pagar a negociação e o Comercial conferir o comprovante.";
  }
  return "O pedido foi criado e aguarda a NF. O frete é liberado assim que o Faturista registrar a nota.";
}
