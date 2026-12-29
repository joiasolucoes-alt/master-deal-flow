import type { Order, Simulation } from "@/data/types";
import { getProductSaleTotal, getSimulationTotals } from "@/lib/calculations";
import type { RealizedOrderResult, RealizedResultSummary } from "@/features/results/realizedResult";

export type NamedValue = { name: string; value: number };

const round = (value: number) => Math.round(value * 100) / 100;

function toRanking(totals: Map<string, number>, limit: number): NamedValue[] {
  return Array.from(totals, ([name, value]) => ({ name, value: round(value) }))
    .sort((a, b) => b.value - a.value)
    .slice(0, limit);
}

function add(totals: Map<string, number>, name: string, value: number) {
  totals.set(name, (totals.get(name) ?? 0) + value);
}

/** Valor simulado em cada um dos últimos meses, inclusive os que ficaram sem simulação. */
export function getMonthlyRevenue(simulations: Simulation[], now = new Date(), months = 6) {
  const label = new Intl.DateTimeFormat("pt-BR", { month: "short" });
  return Array.from({ length: months }, (_, index) => {
    const start = new Date(now.getFullYear(), now.getMonth() - (months - 1 - index), 1);
    const inMonth = simulations.filter((simulation) => {
      const date = new Date(simulation.createdAt);
      return date.getFullYear() === start.getFullYear() && date.getMonth() === start.getMonth();
    });
    return {
      month: `${label.format(start).replace(".", "")}/${String(start.getFullYear()).slice(2)}`,
      value: round(
        inMonth.reduce((sum, simulation) => sum + getSimulationTotals(simulation).revenue, 0),
      ),
      count: inMonth.length,
    };
  });
}

/** Cada negócio conta uma vez: pelo pedido ou, se ainda não virou pedido, pela simulação. */
export function getTopClients(simulations: Simulation[], orders: Order[], limit = 5) {
  const ordered = new Set(orders.map((order) => order.simulationId).filter(Boolean));
  const totals = new Map<string, number>();
  orders.forEach((order) => add(totals, order.client, order.totalValue));
  simulations
    .filter((simulation) => !ordered.has(simulation.id))
    .forEach((simulation) =>
      add(totals, simulation.client, getSimulationTotals(simulation).revenue),
    );
  return toRanking(totals, limit);
}

/** Participação de cada produto nos pedidos; o desconto é rateado entre os itens. */
export function getProductMix(simulations: Simulation[], orders: Order[], limit = 5) {
  const byId = new Map(simulations.map((simulation) => [simulation.id, simulation]));
  const totals = new Map<string, number>();
  orders.forEach((order) => {
    const products = byId.get(order.simulationId ?? "")?.products ?? [];
    const subtotal = products.reduce((sum, item) => sum + getProductSaleTotal(item), 0);
    if (subtotal <= 0) return;
    products.forEach((item) =>
      add(
        totals,
        item.product || "Produto sem nome",
        (getProductSaleTotal(item) / subtotal) * order.totalValue,
      ),
    );
  });
  return toRanking(totals, limit);
}

export interface OwnerPerformance {
  owner: string;
  simulations: number;
  converted: number;
  conversionPercent: number;
  orderTotal: number;
}

/** Quantas simulações de cada comercial viraram pedido. */
export function getOwnerPerformance(simulations: Simulation[], orders: Order[]) {
  const ordered = new Set(orders.map((order) => order.simulationId).filter(Boolean));
  const names = new Set([...simulations, ...orders].map((item) => item.owner));
  return Array.from(names, (owner): OwnerPerformance => {
    const own = simulations.filter((simulation) => simulation.owner === owner);
    const converted = own.filter((simulation) => ordered.has(simulation.id)).length;
    return {
      owner: owner || "Sem responsável",
      simulations: own.length,
      converted,
      conversionPercent: own.length ? (converted / own.length) * 100 : 0,
      orderTotal: round(
        orders
          .filter((order) => order.owner === owner)
          .reduce((sum, order) => sum + order.totalValue, 0),
      ),
    };
  }).sort((a, b) => b.orderTotal - a.orderTotal || b.simulations - a.simulations);
}

export interface UnitResult {
  unit: string;
  orders: number;
  revenue: number;
  profit: number;
}

export function getUnitResults(results: RealizedOrderResult[]): UnitResult[] {
  const units = new Map<string, UnitResult>();
  results.forEach((result) => {
    const unit = result.unit || "Sem unidade";
    const current = units.get(unit) ?? { unit, orders: 0, revenue: 0, profit: 0 };
    units.set(unit, {
      unit,
      orders: current.orders + 1,
      revenue: round(current.revenue + result.realizedRevenueTotal),
      profit: round(current.profit + result.realizedProfit),
    });
  });
  return Array.from(units.values()).sort((a, b) => b.revenue - a.revenue);
}

export interface BridgeStep {
  label: string;
  amount: number;
  from: number;
  to: number;
  kind: "total" | "deduction" | "result";
}

/** Do valor recebido até o lucro, um desconto de cada vez. */
export function getProfitBridge(
  summary: Pick<
    RealizedResultSummary,
    "realizedRevenueTotal" | "costPaidTotal" | "commissionTotal"
  >,
): BridgeStep[] {
  const received = summary.realizedRevenueTotal;
  const afterCosts = round(received - summary.costPaidTotal);
  const profit = round(afterCosts - summary.commissionTotal);
  return [
    { label: "Recebido", amount: received, from: 0, to: received, kind: "total" },
    {
      label: "Custos pagos",
      amount: -summary.costPaidTotal,
      from: received,
      to: afterCosts,
      kind: "deduction",
    },
    {
      label: "Comissão",
      amount: -summary.commissionTotal,
      from: afterCosts,
      to: profit,
      kind: "deduction",
    },
    { label: "Lucro", amount: profit, from: 0, to: profit, kind: "result" },
  ];
}

/** Planilha do resultado por pedido, no formato que o Excel em português abre direto. */
export function buildResultsCsv(results: RealizedOrderResult[]) {
  const number = (value: number) => value.toFixed(2).replace(".", ",");
  const text = (value: string) => {
    // Evita que um nome iniciado por =, +, - ou @ seja lido como fórmula.
    const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  const header = [
    "Pedido",
    "Cliente",
    "Comercial",
    "Unidade",
    "Status",
    "Valor do pedido",
    "Recebido",
    "Custos pagos",
    "Frete contratado",
    "Comissão",
    "Lucro realizado",
    "Margem realizada (%)",
    "Margem prevista (%)",
  ];
  const rows = results.map((result) => [
    ...[result.orderNumber, result.client, result.owner, result.unit, result.status].map(text),
    ...[
      result.orderTotal,
      result.realizedRevenueTotal,
      result.costPaidTotal,
      result.freightContractedTotal,
      result.commissionTotal,
      result.realizedProfit,
      result.realizedMarginPercent,
      result.predictedMarginPercent,
    ].map(number),
  ]);
  return `\uFEFF${[header.map(text), ...rows].map((row) => row.join(";")).join("\r\n")}`;
}
