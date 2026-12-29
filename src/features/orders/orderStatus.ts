import type { Order } from "@/data/types";
import {
  getFreightReleaseStatusLabel,
  isOrderFinanciallyReleased,
} from "@/features/finance/financialTitleHelpers";

/**
 * Status separados por área.
 *
 * Um mesmo Pedido tem, ao mesmo tempo, dimensões independentes:
 * - GERAL/operacional  -> order.status ("Pedido confirmado" → "Em rota" → "Entregue").
 * - FRETE              -> liberado quando a NF do pedido é registrada.
 * - FATURAMENTO        -> derivado do billingProgress e do número da NF.
 */

export type OrderBillingStatus = "pending" | "partial" | "invoiced";

/** Rótulo do status GERAL do pedido (operacional). */
export function getOrderGeneralLabel(order: Order): string {
  // Enquanto o frete não progride, o pedido é apresentado como "Pedido confirmado".
  if (order.status === "Frete liberado") return "Pedido confirmado";
  return order.status;
}

/** Status de FATURAMENTO derivado (não altera o status operacional). */
export function getOrderBillingStatus(order: Order): OrderBillingStatus {
  if (order.billingProgress >= 100) return "invoiced";
  if (order.billingProgress > 0 || order.invoiceNumber) return "partial";
  return "pending";
}

export function getOrderBillingLabel(order: Order): string {
  switch (getOrderBillingStatus(order)) {
    case "invoiced":
      return "Faturado";
    case "partial":
      return "Faturamento parcial";
    default:
      return "Aguardando faturamento";
  }
}

/**
 * Rótulo do status de FRETE (liberação para contratação).
 */
export function getOrderFreightLabel(order: Order | undefined): string {
  return getFreightReleaseStatusLabel(order);
}

/** O frete já pode ser contratado? Depende da NF registrada. */
export function isFreightReleasedForOrder(order: Order | undefined): boolean {
  return isOrderFinanciallyReleased(order);
}
