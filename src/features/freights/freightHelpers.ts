import { parseISO } from "date-fns";
import type { FreightRecord, FreightStatus, Order, Simulation } from "@/data/types";
import { getFreightReleaseStatusLabel } from "@/features/finance/financialTitleHelpers";
import { getSimulationTotals } from "@/lib/calculations";

const FREIGHT_PROGRESS_BY_STATUS: Record<FreightStatus, number> = {
  quoted: 0,
  hired: 15,
  loading: 35,
  in_route: 70,
  at_destination: 85,
  delivery_refused: 85,
  returning: 90,
  returned: 100,
  unloaded: 95,
  delivered: 100,
  cancelled: 0,
};

export function createFreightFromOrder(order: Order): FreightRecord {
  const units = order.products.reduce((sum, product) => sum + product.quantityTotal, 0);
  const status = getInitialFreightStatus(order);

  return {
    id: `freight-${order.id}`,
    code: `FR-${order.number.replace(/\D/g, "").slice(-6) || order.id.slice(-6)}`,
    orderId: order.id,
    orderNumber: order.number,
    client: order.client,
    carrierName: "Transportadora a definir",
    driverName: "",
    vehicleDescription: "Veículo a definir",
    vehiclePlate: "",
    route: `${order.origin} → ${order.destination}`,
    plannedFreightValue: 0,
    freightValue: 0,
    weight: units > 0 ? `${units.toLocaleString("pt-BR")} un` : "A definir",
    status,
    pickupDate: new Date().toISOString(),
    expectedDeliveryDate: toTimestamp(order.expectedDelivery),
    owner: order.owner,
    unit: order.unit,
    notes: "Frete gerado a partir do pedido.",
    createdAt: new Date().toISOString(),
    deliveredAt: status === "delivered" ? new Date().toISOString() : undefined,
  };
}

export function createFreightFromSimulation(simulation: Simulation): FreightRecord {
  const units = simulation.products.reduce((sum, product) => sum + product.quantityTotal, 0);

  return {
    id: `freight-${simulation.id}`,
    code: `FR-${simulation.number.replace(/\D/g, "").slice(-6) || simulation.id.slice(-6)}`,
    orderId: undefined,
    orderNumber: simulation.number,
    client: simulation.client,
    carrierName: "Transportadora a definir",
    driverName: "",
    vehicleDescription: simulation.plannedVehicleType ?? "Veículo a definir",
    vehiclePlate: "",
    route: `${simulation.unit} → ${simulation.deliveryCity} • ${simulation.deliveryState}`,
    plannedFreightValue: getPlannedFreightValue(simulation),
    freightValue: 0,
    weight: units > 0 ? `${units.toLocaleString("pt-BR")} un` : "A definir",
    status: "quoted",
    pickupDate: new Date().toISOString(),
    expectedDeliveryDate: toTimestamp(simulation.deliveryDate),
    owner: simulation.owner,
    unit: simulation.unit,
    notes: `Operação futura gerada a partir da proposta aprovada. Tipo de carga: ${simulation.loadMode ?? "não informado"}. Aguardando pagamento e validação comercial.`,
    createdAt: new Date().toISOString(),
  };
}

export function linkFreightToConfirmedOrder(freight: FreightRecord, order: Order): FreightRecord {
  return {
    ...freight,
    orderId: order.id,
    orderNumber: order.number,
    route: `${order.origin} → ${order.destination}`,
    expectedDeliveryDate: toTimestamp(order.expectedDelivery),
    notes: freight.notes.includes(order.number)
      ? freight.notes
      : `${freight.notes} Vinculado ao pedido confirmado ${order.number}.`,
  };
}

export function getFreightStatusLabel(status: FreightStatus) {
  const labels: Record<FreightStatus, string> = {
    quoted: "A contratar",
    hired: "Aguardando carregamento",
    loading: "Em carregamento",
    in_route: "Em rota",
    at_destination: "No destino",
    delivery_refused: "Entrega recusada",
    returning: "Retorno em andamento",
    returned: "Mercadoria devolvida",
    unloaded: "Mercadoria descarregada",
    delivered: "Entregue",
    cancelled: "Cancelado",
  };
  return labels[status];
}

export function getNextFreightStatus(status: FreightStatus): FreightStatus {
  const next: Record<FreightStatus, FreightStatus> = {
    quoted: "hired",
    hired: "loading",
    loading: "in_route",
    in_route: "at_destination",
    at_destination: "unloaded",
    delivery_refused: "delivery_refused",
    returning: "returning",
    returned: "returned",
    unloaded: "delivered",
    delivered: "delivered",
    cancelled: "cancelled",
  };
  return next[status];
}

/**
 * Situação do frete numa única frase. "Liberado" só aparece quando o pedido existe
 * e já foi faturado; antes disso mostra o que falta acontecer.
 */
export function getFreightSituationLabel(freight: FreightRecord, order: Order | undefined) {
  if (freight.status !== "quoted") return getFreightStatusLabel(freight.status);
  if (!freight.orderId || !order) return "Aguardando pagamento";
  return getFreightReleaseStatusLabel(order);
}

export const FREIGHT_STEPS = ["Liberado", "Contratado", "Em rota", "Entregue"] as const;

/** Quantas das quatro etapas o frete já cumpriu, para a barra de andamento. */
export function getFreightStepsDone(status: FreightStatus, released: boolean) {
  if (status === "cancelled") return 0;
  if (status === "delivered") return 4;
  if (status === "quoted") return released ? 1 : 0;
  if (status === "hired" || status === "loading") return 2;
  return 3;
}

export function updateOrderFromFreight(order: Order, freight: FreightRecord): Order {
  const deliveryProgress = Math.max(
    order.deliveryProgress,
    FREIGHT_PROGRESS_BY_STATUS[freight.status],
  );
  const status = getOrderStatusFromFreight(order, freight);

  return {
    ...order,
    status,
    deliveryProgress,
    logisticsStatus: getOrderLogisticsStatus(freight),
    timeline: upsertTimeline(order, freight),
  };
}

function getInitialFreightStatus(order: Order): FreightStatus {
  if (order.status === "Entregue") return "delivered";
  if (order.status === "Mercadoria descarregada") return "unloaded";
  if (order.status === "Mercadoria devolvida") return "returned";
  if (order.status === "Retorno em andamento") return "returning";
  if (order.status === "Entrega recusada") return "delivery_refused";
  if (order.status === "No destino") return "at_destination";
  if (order.status === "Em rota") return "in_route";
  if (order.status === "Em carregamento") return "loading";
  if (order.status === "Aguardando carregamento") return "hired";
  return "quoted";
}

function getPlannedFreightValue(simulation: Simulation) {
  const freightExpense = simulation.expenseItems.find((expense) => expense.type === "Frete");
  if (!freightExpense) return 0;
  if (freightExpense.calculationType === "fixed") return freightExpense.value;
  const { revenue } = getSimulationTotals(simulation);
  return Math.round(((revenue * freightExpense.value) / 100) * 100) / 100;
}

function getOrderLogisticsStatus(freight: FreightRecord) {
  if (freight.status === "delivered") return "Entrega concluída pelo fluxo de frete.";
  if (freight.status === "unloaded") {
    return "Mercadoria descarregada. Aguardando envio do canhoto para finalizar o pedido.";
  }
  if (freight.status === "returned") {
    return "Mercadoria devolvida à origem. Operação de entrega não concluída.";
  }
  if (freight.status === "returning") {
    return "Retorno da mercadoria à origem em andamento.";
  }
  if (freight.status === "delivery_refused") {
    return "Cliente recusou a entrega. Aguardando decisão do time de Frete.";
  }
  if (freight.status === "at_destination") return "Motorista chegou ao destino da entrega.";
  if (freight.status === "in_route") return "Frete em rota para entrega.";
  if (freight.status === "loading") return "Frete em carregamento.";
  if (freight.status === "hired") return "Frete contratado. Aguardando carregamento.";
  if (freight.status === "cancelled") return "Frete cancelado.";
  return "Frete em contratação.";
}

function getOrderStatusFromFreight(order: Order, freight: FreightRecord): Order["status"] {
  if (freight.status === "delivered") return "Entregue";
  if (freight.status === "unloaded") return "Mercadoria descarregada";
  if (freight.status === "returned") return "Mercadoria devolvida";
  if (freight.status === "returning") return "Retorno em andamento";
  if (freight.status === "delivery_refused") return "Entrega recusada";
  if (freight.status === "at_destination") return "No destino";
  if (freight.status === "in_route") return "Em rota";
  if (freight.status === "loading") return "Em carregamento";
  if (freight.status === "hired") return "Aguardando carregamento";
  // Salvar dados de um frete ainda não contratado não muda a etapa do pedido.
  return order.status;
}

function upsertTimeline(order: Order, freight: FreightRecord) {
  const eventId = `freight-${freight.status}`;
  const exists = order.timeline.some((event) => event.id === eventId);
  if (exists) return order.timeline;

  return [
    ...order.timeline,
    {
      id: eventId,
      title: getFreightStatusLabel(freight.status),
      description: getOrderLogisticsStatus(freight),
      date: new Date().toISOString(),
      completed: freight.status !== "quoted" && freight.status !== "cancelled",
    },
  ];
}

/** A coluna guarda data e hora: só a data viraria meia-noite UTC, 21h do dia anterior no Brasil. */
function toTimestamp(value: string) {
  const date = parseISO(value);
  return Number.isNaN(date.getTime()) ? value : date.toISOString();
}
