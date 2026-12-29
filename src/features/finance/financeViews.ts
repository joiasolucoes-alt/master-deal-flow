/** Telas do Financeiro: as mesmas nas abas da página e no submenu lateral. */
export const FINANCE_VIEWS = [
  { value: "negotiation-payment", title: "Pagamento de negociação" },
  { value: "billing", title: "Faturamento" },
  { value: "receivable", title: "Contas a receber" },
  { value: "payable", title: "Contas a pagar" },
  { value: "boletos", title: "Boletos" },
  { value: "antecipacao", title: "Antecipação" },
  { value: "prorrogacao", title: "Prorrogação" },
  { value: "devolucao", title: "Devoluções e faltas" },
] as const;

export type FinanceView = (typeof FINANCE_VIEWS)[number]["value"];

export function parseFinanceView(value: unknown) {
  return FINANCE_VIEWS.find((view) => view.value === value)?.value;
}

/** Quem só fatura entra direto no Faturamento; o Financeiro, na fila de pagamentos. */
export function getDefaultFinanceView(canFinance: boolean): FinanceView {
  return canFinance ? "negotiation-payment" : "billing";
}
