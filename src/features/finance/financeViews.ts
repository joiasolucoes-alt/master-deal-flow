/** Telas do Financeiro: as mesmas nas abas da página e no submenu lateral. */
export const FINANCE_VIEWS = [
  {
    value: "negotiation-payment",
    title: "Pagamento de negociação",
    description:
      "Pague o fornecedor da mercadoria e anexe o comprovante. É só esse pagamento que libera o Comercial para gerar o pedido.",
  },
  {
    value: "billing",
    title: "Faturamento",
    description: "Registre a NF e as parcelas. Isso gera as contas a receber e libera o frete.",
  },
  {
    value: "receivable",
    title: "Contas a receber",
    description:
      "As parcelas são criadas quando a NF é registrada. Escolha um pedido para ver e baixar os recebimentos dele.",
  },
  {
    value: "payable",
    title: "Contas a pagar",
    description: "Escolha um pedido para ver e baixar somente os pagamentos dele.",
  },
  {
    value: "boletos",
    title: "Boletos",
    description: "Boletos e contas geradas no faturamento. Antecipe ou prorrogue por aqui.",
  },
  {
    value: "antecipacao",
    title: "Antecipação",
    description: "Títulos recebidos antes do vencimento e o custo de cada um.",
  },
  {
    value: "prorrogacao",
    title: "Prorrogação",
    description: "Títulos com vencimento adiado e o custo de cada um.",
  },
  {
    value: "devolucao",
    title: "Devoluções e faltas",
    description: "Diferenças de mercadoria e quem responde pelo custo.",
  },
] as const;

export type FinanceView = (typeof FINANCE_VIEWS)[number]["value"];

export function parseFinanceView(value: unknown) {
  return FINANCE_VIEWS.find((view) => view.value === value)?.value;
}

/** Quem só fatura entra direto no Faturamento; o Financeiro, na fila de pagamentos. */
export function getDefaultFinanceView(canFinance: boolean): FinanceView {
  return canFinance ? "negotiation-payment" : "billing";
}
