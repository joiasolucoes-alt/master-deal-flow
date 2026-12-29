import type { FinancialTitle, FreightRecord, Order, Simulation, User } from "@/data/types";
import {
  createPreOrderPayableTitlesFromSimulation,
  getRequiredPayablesForSimulation,
} from "@/features/finance/financialTitleHelpers";
import { canExecuteFreight } from "@/features/freights/freightPreparation";
import { getSimulationTotals } from "@/lib/calculations";
import {
  canApproveSimulation,
  canEditSimulation,
  canOperateBilling,
  canOperateFinance,
  canOperateFreight,
  hasPermission,
  normalizeRole,
} from "@/lib/permissions";
import { isSimulationAdjustmentRequested } from "@/lib/simulationStatus";
import { belongsToUser } from "@/lib/visibility";

export type WorkItem = {
  id: "approve" | "adjust" | "pay" | "confirm" | "invoice" | "freight";
  title: string;
  action: string;
  count: number;
  value: number;
};

type WorkQueueData = {
  simulations: Simulation[];
  orders: Order[];
  financialTitles: FinancialTitle[];
  freights: FreightRecord[];
};

export function getApprovalsForUser(simulations: Simulation[], user: User | null | undefined) {
  return simulations.filter(
    (simulation) =>
      (simulation.status === "Pendente de aprovação" ||
        simulation.status === "Em análise" ||
        simulation.status === "Aguardando aprovação do Gestor") &&
      canApproveSimulation(user, simulation),
  );
}

function getNegotiationBalance(simulation: Simulation, titles: FinancialTitle[]) {
  const own = getRequiredPayablesForSimulation(
    titles.filter((title) => !title.orderId),
    simulation.id,
  );
  const required = own.length
    ? own
    : getRequiredPayablesForSimulation(
        createPreOrderPayableTitlesFromSimulation(simulation),
        simulation.id,
      );
  return required.reduce((sum, title) => sum + Math.max(title.amount - title.paidAmount, 0), 0);
}

/** O que depende da pessoa agora. Só entra o que o perfil dela pode resolver. */
export function getWorkQueue(data: WorkQueueData, user: User | null | undefined): WorkItem[] {
  const { simulations, orders, financialTitles, freights } = data;
  const isAdmin = normalizeRole(user?.role ?? "") === "Admin";
  const revenue = (list: Simulation[]) =>
    list.reduce((sum, simulation) => sum + getSimulationTotals(simulation).revenue, 0);

  const approvals = getApprovalsForUser(simulations, user);
  const adjustments = simulations.filter(
    (simulation) =>
      isSimulationAdjustmentRequested(simulation) && canEditSimulation(user, simulation),
  );
  const payments = canOperateFinance(user)
    ? simulations
        .filter(
          (simulation) =>
            simulation.status === "Aguardando pagamento" ||
            simulation.status === "Pagamento realizado",
        )
        .map((simulation) => getNegotiationBalance(simulation, financialTitles))
        .filter((balance) => balance > 0)
    : [];
  const confirmations = simulations.filter(
    (simulation) =>
      simulation.status === "Aguardando validação comercial" &&
      !simulation.orderId &&
      hasPermission(user, "simulations:view") &&
      (isAdmin ||
        (normalizeRole(user?.role ?? "") === "Comercial" && belongsToUser(simulation.owner, user))),
  );
  const invoices = canOperateBilling(user)
    ? orders.filter(
        (order) => order.status !== "Mercadoria devolvida" && order.billingProgress < 100,
      )
    : [];
  const releasedFreights = canOperateFreight(user)
    ? freights.filter(
        (freight) =>
          freight.status === "quoted" &&
          canExecuteFreight(
            freight,
            orders.find((order) => order.id === freight.orderId),
          ),
      )
    : [];

  const items: WorkItem[] = [
    {
      id: "approve",
      title: "Aprovar propostas",
      action: "Analisar",
      count: approvals.length,
      value: revenue(approvals),
    },
    {
      id: "adjust",
      title: "Corrigir reajustes",
      action: "Corrigir",
      count: adjustments.length,
      value: revenue(adjustments),
    },
    {
      id: "pay",
      title: "Pagar negociação",
      action: "Pagar",
      count: payments.length,
      value: payments.reduce((sum, balance) => sum + balance, 0),
    },
    {
      id: "confirm",
      title: "Confirmar pedido",
      action: "Conferir",
      count: confirmations.length,
      value: revenue(confirmations),
    },
    {
      id: "invoice",
      title: "Faturar pedidos",
      action: "Faturar",
      count: invoices.length,
      value: invoices.reduce((sum, order) => sum + order.totalValue, 0),
    },
    {
      id: "freight",
      title: "Contratar frete",
      action: "Contratar",
      count: releasedFreights.length,
      value: releasedFreights.reduce((sum, freight) => sum + (freight.plannedFreightValue ?? 0), 0),
    },
  ];
  return items.filter((item) => item.count > 0);
}
