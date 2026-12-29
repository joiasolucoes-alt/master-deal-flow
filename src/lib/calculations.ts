import { ATTENTION_MARGIN_TARGET, MINIMUM_MARGIN_TARGET } from "@/lib/constants";
import type {
  ExpenseItem,
  PurchaseItem,
  Simulation,
  SimulationProduct,
  Viability,
} from "@/data/types";

type SimulationCalculationInput = Pick<Simulation, "products" | "expenseItems"> &
  Partial<Pick<Simulation, "purchaseItems" | "financial">>;

interface ExpenseCalculationBases {
  revenue: number;
  purchaseTotal: number;
  grossProfit: number;
  /** PIS/COFINS já somado produto a produto sobre (venda − preço NF). */
  productTax?: number;
}

export interface SimulationTotals {
  /** Venda dos produtos antes do desconto. */
  subtotal: number;
  discountAmount: number;
  /** Venda já com o desconto da tela de pagamento. */
  revenue: number;
  productTax: number;
  merchandiseCost: number;
  purchaseTotal: number;
  expenses: number;
  grossProfit: number;
  netProfit: number;
  grossMarginPercent: number;
  markupPercent: number;
  marginPercent: number;
  viability: Viability;
  differenceToTarget: number;
}

export function getProductSaleTotal(product: SimulationProduct) {
  return product.saleTotal ?? product.quantityTotal * product.saleUnit;
}

export function getProductCostTotal(product: SimulationProduct) {
  return product.costTotal ?? product.quantityTotal * product.costUnit;
}

function getExpenseBaseValue(expense: ExpenseItem, bases: ExpenseCalculationBases) {
  if (expense.type === "STRINT") return bases.purchaseTotal;
  const base = expense.calculationBase ?? "revenue";
  if (base === "taxDifference") return bases.productTax ?? 0;
  return bases[base];
}

/** Bases usadas pelas despesas percentuais, a partir dos totais da simulação. */
export function getExpenseBases(totals: SimulationTotals): ExpenseCalculationBases {
  return {
    revenue: totals.revenue,
    purchaseTotal: totals.purchaseTotal,
    grossProfit: totals.grossProfit,
    productTax: totals.productTax,
  };
}

export function getExpenseTotal(
  expense: ExpenseItem,
  basesOrRevenue: ExpenseCalculationBases | number,
) {
  if (expense.calculationType === "fixed") return expense.value;
  // A alíquota já foi aplicada por produto; o "valor" da despesa não entra na conta.
  if (expense.calculationBase === "taxDifference") {
    return typeof basesOrRevenue === "number" ? 0 : (basesOrRevenue.productTax ?? 0);
  }

  const baseValue =
    typeof basesOrRevenue === "number"
      ? basesOrRevenue
      : getExpenseBaseValue(expense, basesOrRevenue);

  return baseValue * (expense.value / 100);
}

export function getPurchaseShare(item: PurchaseItem, total: number) {
  if (total <= 0) return 0;
  return (item.value / total) * 100;
}

/** Fator do preço NF da planilha: O = M × (NF total ÷ custo total). */
export function getInvoicePrice(
  product: SimulationProduct,
  totals: Pick<SimulationTotals, "purchaseTotal" | "merchandiseCost">,
) {
  if (product.invoicePrice) return product.invoicePrice;
  const factor = totals.merchandiseCost > 0 ? totals.purchaseTotal / totals.merchandiseCost : 1;
  return product.costUnit * factor;
}

function getProductTax(
  simulation: SimulationCalculationInput,
  discountFactor: number,
  merchandiseCost: number,
  purchaseTotal: number,
) {
  const rates = simulation.financial?.productTaxRates;
  if (!rates) return 0;
  return simulation.products.reduce((sum, item) => {
    const rate = rates[item.id] ?? 0;
    if (!rate) return sum;
    const invoiceTotal =
      item.quantityTotal * getInvoicePrice(item, { merchandiseCost, purchaseTotal });
    return sum + (getProductSaleTotal(item) * discountFactor - invoiceTotal) * (rate / 100);
  }, 0);
}

/**
 * NF total da planilha de pedidos (bloco DIVISÃO): custo da mercadoria + comissão
 * + metade do lucro líquido. Como o próprio custo da NF depende do valor da NF, a
 * conta é circular; ela é linear, então dois pontos bastam para achar o valor exato.
 */
function solveInvoiceTotal(
  merchandiseCost: number,
  evaluate: (invoiceTotal: number) => { commission: number; netProfit: number },
) {
  if (merchandiseCost <= 0) return 0;
  const solve = (withProfit: boolean) => {
    const gap = (invoiceTotal: number) => {
      const { commission, netProfit } = evaluate(invoiceTotal);
      return merchandiseCost + commission + (withProfit ? netProfit / 2 : 0) - invoiceTotal;
    };
    const atZero = gap(0);
    const slope = atZero - gap(merchandiseCost);
    return slope > 0 ? (merchandiseCost * atZero) / slope : merchandiseCost;
  };
  const withProfit = solve(true);
  // Operação no prejuízo: não há lucro a dividir, a NF cobre custo e comissão.
  const total = evaluate(withProfit).netProfit >= 0 ? withProfit : solve(false);
  return Math.round(total * 100) / 100;
}

export function getSimulationTotals(simulation: SimulationCalculationInput): SimulationTotals {
  const subtotal = simulation.products.reduce((sum, item) => sum + getProductSaleTotal(item), 0);
  const discountPercent = Math.min(100, Math.max(0, simulation.financial?.discountPercent ?? 0));
  const revenue = subtotal * (1 - discountPercent / 100);
  const discountFactor = 1 - discountPercent / 100;
  const merchandiseCost = simulation.products.reduce(
    (sum, item) => sum + getProductCostTotal(item),
    0,
  );
  const grossProfit = revenue - merchandiseCost;
  const evaluate = (invoiceTotal: number) => {
    const bases: ExpenseCalculationBases = {
      revenue,
      purchaseTotal: invoiceTotal,
      grossProfit,
      productTax: getProductTax(simulation, discountFactor, merchandiseCost, invoiceTotal),
    };
    const sumExpenses = (items: ExpenseItem[]) =>
      items.reduce((sum, item) => sum + getExpenseTotal(item, bases), 0);
    const expenses = sumExpenses(simulation.expenseItems);
    return {
      expenses,
      productTax: bases.productTax ?? 0,
      commission: sumExpenses(simulation.expenseItems.filter((item) => item.type === "Comissão")),
      netProfit: grossProfit - expenses,
    };
  };
  const manualTotal =
    simulation.purchaseItems && simulation.purchaseItems.length > 0
      ? simulation.purchaseItems.reduce((sum, item) => sum + item.value, 0)
      : merchandiseCost;
  const purchaseTotal =
    simulation.financial?.invoiceMode === "auto"
      ? solveInvoiceTotal(merchandiseCost, evaluate)
      : manualTotal;
  const { expenses, productTax } = evaluate(purchaseTotal);
  const netProfit = grossProfit - expenses;
  const grossMarginPercent = revenue > 0 ? (grossProfit / revenue) * 100 : 0;
  const markupPercent = merchandiseCost > 0 ? (revenue / merchandiseCost - 1) * 100 : 0;
  const marginPercent = revenue > 0 ? (netProfit / revenue) * 100 : 0;
  const differenceToTarget = marginPercent - MINIMUM_MARGIN_TARGET;

  let viability: Viability = "Pendente";
  if (simulation.products.length > 0 && revenue > 0) {
    if (marginPercent >= MINIMUM_MARGIN_TARGET) viability = "Viável";
    else if (marginPercent >= ATTENTION_MARGIN_TARGET) viability = "Atenção";
    else viability = "Inviável";
  }

  return {
    subtotal,
    discountAmount: subtotal - revenue,
    revenue,
    productTax,
    merchandiseCost,
    purchaseTotal,
    expenses,
    grossProfit,
    netProfit,
    grossMarginPercent,
    markupPercent,
    marginPercent,
    viability,
    differenceToTarget,
  };
}

export interface InvoicePassThrough {
  /** Valor da NF acima do custo da mercadoria. */
  total: number;
  /** A comissão já é paga dentro desse valor, sem conta a pagar própria. */
  commissionIncluded: boolean;
}

/**
 * Repasse da NF (bloco DIVISÃO da planilha): o que as linhas digitadas de mercadoria
 * somam acima do custo dos produtos é comissão + parte do lucro, não é custo. No modo
 * automático só a mercadoria vira conta a pagar, então não há repasse.
 */
export function getInvoicePassThrough(simulation: SimulationCalculationInput): InvoicePassThrough {
  if (simulation.financial?.invoiceMode === "auto") return { total: 0, commissionIncluded: false };
  const totals = getSimulationTotals(simulation);
  const goodsTotal = (simulation.purchaseItems ?? [])
    .filter((item) => item.type === "Mercadoria" || item.type === "Complemento")
    .reduce((sum, item) => sum + item.value, 0);
  const total = Math.max(0, Math.round((goodsTotal - totals.merchandiseCost) * 100) / 100);
  const bases = getExpenseBases(totals);
  const commission = simulation.expenseItems
    .filter((item) => item.type === "Comissão")
    .reduce((sum, item) => sum + getExpenseTotal(item, bases), 0);
  return { total, commissionIncluded: commission > 0 && total + 0.01 >= commission };
}

export function getSimulationCostImpact(simulation: SimulationCalculationInput) {
  const totals = getSimulationTotals(simulation);
  const totalExpenses = totals.expenses || 1;
  const bases = getExpenseBases(totals);
  return simulation.expenseItems.map((item) => ({
    name: item.type,
    value: getExpenseTotal(item, bases),
    percent: (getExpenseTotal(item, bases) / totalExpenses) * 100,
  }));
}

export function getSimulationSensitivity(simulation: SimulationCalculationInput) {
  const base = getSimulationTotals(simulation);
  const freightAdjusted = getSimulationTotals({
    ...simulation,
    expenseItems: simulation.expenseItems.map((item) =>
      item.type === "Frete" ? { ...item, value: item.value * 1.1 } : item,
    ),
  });
  const reducedPrice = getSimulationTotals({
    ...simulation,
    // `saleTotal` vence `saleUnit` no cálculo; reduzir só o unitário não mudava nada.
    products: simulation.products.map((item) => ({
      ...item,
      saleUnit: item.saleUnit * 0.97,
      saleTotal: getProductSaleTotal(item) * 0.97,
    })),
  });

  return [
    { name: "Cenário base", margin: base.marginPercent },
    { name: "Frete +10%", margin: freightAdjusted.marginPercent },
    { name: "Preço -3%", margin: reducedPrice.marginPercent },
  ];
}
