import type { ReactNode } from "react";
import { CheckCircle2, CircleDashed, Paperclip } from "lucide-react";
import { DetailDialog } from "@/components/app/detail-dialog";
import { StatusBadge } from "@/components/app/status-badge";
import type { RealizedResultRecord } from "@/data/types";
import {
  getCommissionApprovalText,
  getCommissionPaymentText,
  getCommissionStageDetail,
} from "@/features/reports/commissionStage";
import {
  getOperationClosureState,
  type RealizedFinancialEntry,
  type RealizedOrderResult,
} from "@/features/results/realizedResult";
import { getPayableTypeLabel } from "@/features/finance/financialTitleHelpers";
import { formatCurrency, formatDate, formatDateTime, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Conferência de um pedido: o que falta encerrar, a conta do lucro e o que a compõe. */
export function ResultDetailDialog({
  result,
  closedResult,
  onOpenChange,
}: {
  result: RealizedOrderResult | null;
  closedResult?: RealizedResultRecord;
  onOpenChange: (open: boolean) => void;
}) {
  if (!result) return null;

  const closure = getOperationClosureState(result, closedResult);
  const hasRevenue = result.realizedRevenueTotal > 0;

  return (
    <DetailDialog
      open
      onOpenChange={onOpenChange}
      title={`Conferência ${result.orderNumber}`}
      description={[result.client, result.owner, result.unit].filter(Boolean).join(" · ")}
      className="max-w-5xl"
    >
      <div className="space-y-8">
        <ClosureSteps result={result} closedResult={closedResult} closure={closure} />

        <section aria-labelledby="conta-lucro-title" className="space-y-3">
          <SectionTitle id="conta-lucro-title" title="Conta do lucro" />
          <div className="grid grid-cols-2 gap-x-5 gap-y-5 rounded-[18px] bg-muted p-5 lg:grid-cols-4">
            <Metric label="Recebido" value={formatCurrency(result.realizedRevenueTotal)} />
            <Metric label="− Custos pagos" value={formatCurrency(result.costPaidTotal)} />
            <Metric label="− Comissão" value={formatCurrency(result.commissionTotal)} />
            <Metric
              label="= Lucro realizado"
              value={formatCurrency(result.realizedProfit)}
              tone={result.realizedProfit >= 0 ? "success" : "danger"}
            />
          </div>
          <p className="text-sm text-muted-foreground">
            {hasRevenue ? (
              <>
                Margem realizada de{" "}
                <strong className="text-foreground">
                  {formatPercent(result.realizedMarginPercent, 2)}
                </strong>
                , contra {formatPercent(result.predictedMarginPercent, 2)} previstos. O frete pago
                já está dentro dos custos.
              </>
            ) : (
              <>
                Ainda não houve recebimento. Margem prevista:{" "}
                {formatPercent(result.predictedMarginPercent, 2)}.
              </>
            )}
          </p>
          {result.invoicePassThroughPaid > 0 ? (
            <p className="text-sm text-muted-foreground">
              Outros {formatCurrency(result.invoicePassThroughPaid)} foram pagos na NF acima do
              custo da mercadoria (
              {result.commissionIncludedInInvoice ? "comissão e parte do lucro" : "parte do lucro"}
              ). Não são custo, por isso não entram nesta conta.
            </p>
          ) : null}
        </section>

        <EntriesTable
          id="recebimentos-title"
          title="Recebimentos"
          description={`${formatCurrency(result.realizedRevenueTotal)} recebido · ${formatCurrency(result.receivableOpenTotal)} em aberto`}
          entries={result.receivables}
          emptyText="Nenhuma conta a receber vinculada a este pedido."
        />

        <EntriesTable
          id="pagamentos-title"
          title="Contas a pagar"
          description={`${formatCurrency(result.costPaidTotal)} pago · ${formatCurrency(Math.max(0, result.costBookedTotal - result.costPaidTotal))} em aberto`}
          entries={result.payables}
          isPayable
          emptyText="Nenhuma conta a pagar vinculada a este pedido."
        />

        <div className="grid gap-8 md:grid-cols-2">
          <section aria-labelledby="despesas-title" className="space-y-2">
            <SectionTitle id="despesas-title" title="Despesas previstas na simulação" />
            {result.expenses.length ? (
              <dl className="divide-y divide-border">
                {result.expenses.map((expense) => (
                  <Row
                    key={expense.id}
                    label={expense.name}
                    note={expense.calculation}
                    value={formatCurrency(expense.plannedAmount)}
                  />
                ))}
              </dl>
            ) : (
              <p className="text-sm text-muted-foreground">Sem despesas na simulação.</p>
            )}
          </section>

          <div className="space-y-8">
            <section aria-labelledby="frete-title" className="space-y-2">
              <SectionTitle
                id="frete-title"
                title="Frete"
                description={`${formatCurrency(result.freightContractedTotal)} contratado · ${formatCurrency(result.freightPaidTotal)} pago`}
              />
              {result.freightDetails.length ? (
                <dl className="divide-y divide-border">
                  {result.freightDetails.map((freight) => (
                    <Row
                      key={freight.id}
                      label={`${freight.code} · ${freight.carrier}`}
                      note={`${freight.route} · ${getFreightStatusLabel(freight.status)}`}
                      value={formatCurrency(freight.contractedAmount)}
                    />
                  ))}
                </dl>
              ) : (
                <p className="text-sm text-muted-foreground">Nenhum frete vinculado ao pedido.</p>
              )}
            </section>

            <section aria-labelledby="comissao-title" className="space-y-2">
              <SectionTitle id="comissao-title" title="Comissão" />
              <dl className="divide-y divide-border">
                <Row
                  label="Valor calculado"
                  note={`${formatPercent(result.commissionPercent, 2)} do recebido${result.commissionIncludedInInvoice ? " · paga dentro da NF" : ""}`}
                  value={formatCurrency(result.commissionTotal)}
                />
                <Row label="Aprovação" value={getCommissionApprovalText(closedResult)} />
                <Row label="Pagamento" value={getCommissionPaymentText(closedResult)} />
              </dl>
            </section>
          </div>
        </div>
      </div>
    </DetailDialog>
  );
}

function ClosureSteps({
  result,
  closedResult,
  closure,
}: {
  result: RealizedOrderResult;
  closedResult?: RealizedResultRecord;
  closure: ReturnType<typeof getOperationClosureState>;
}) {
  const commissionPaid = closedResult?.commissionPaymentStatus === "paid";
  const steps = [
    {
      label: "Entrega",
      description: result.deliveryCompleted
        ? "Mercadoria entregue e comprovada."
        : "Aguardando a conclusão da entrega.",
      completed: result.deliveryCompleted,
    },
    {
      label: "Financeiro",
      description: result.financialCompleted
        ? "Recebimentos e pagamentos quitados."
        : "Ainda há contas em aberto.",
      completed: result.financialCompleted,
    },
    {
      label: "Comissão",
      description:
        result.commissionTotal <= 0
          ? "Este pedido não tem comissão."
          : commissionPaid
            ? `Paga${closedResult?.commissionPaidAt ? ` em ${formatDateTime(closedResult.commissionPaidAt)}` : ""}.`
            : getCommissionStageDetail({ ...result, closedResult }),
      completed: result.commissionTotal <= 0 || commissionPaid,
    },
  ];

  return (
    <section aria-labelledby="encerramento-title" className="space-y-3">
      <SectionTitle
        id="encerramento-title"
        title={closure.isClosed ? "Operação encerrada" : "Encerramento da operação"}
        description={
          closure.isClosed ? undefined : `Falta concluir: ${closure.missingSteps.join(", ")}.`
        }
      />
      <ol className="grid gap-4 sm:grid-cols-3">
        {steps.map((step) => {
          const Icon = step.completed ? CheckCircle2 : CircleDashed;
          return (
            <li key={step.label}>
              <div
                className={cn("h-1 rounded-full", step.completed ? "bg-chart-1" : "bg-muted")}
                aria-hidden="true"
              />
              <p className="mt-2.5 flex items-center gap-1.5 text-sm font-semibold">
                <Icon
                  className={cn("h-4 w-4", step.completed ? "text-success" : "text-warning")}
                  aria-label={step.completed ? "Concluída" : "Pendente"}
                />
                {step.label}
              </p>
              <p className="mt-0.5 text-[13px] text-muted-foreground">{step.description}</p>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function EntriesTable({
  id,
  title,
  description,
  entries,
  emptyText,
  isPayable = false,
}: {
  id: string;
  title: string;
  description: string;
  entries: RealizedFinancialEntry[];
  emptyText: string;
  isPayable?: boolean;
}) {
  return (
    <section aria-labelledby={id} className="space-y-2">
      <SectionTitle id={id} title={title} description={description} />
      {entries.length ? (
        <ul className="divide-y divide-border">
          {entries.map((entry) => (
            <li
              key={entry.id}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-1.5 py-3 sm:grid-cols-[minmax(0,1fr)_9rem_7rem]"
            >
              <div className="min-w-0">
                <p className="break-words text-sm font-medium">
                  {isPayable ? getPayableTypeLabel(entry) : entry.titleNumber}
                </p>
                <p className="text-[13px] text-muted-foreground">
                  {entry.description} · vence em {formatDate(entry.dueDate)}
                  {entry.bankName ? ` · ${entry.bankName}` : ""}
                </p>
                {isPayable ? (
                  <p className="break-words text-xs text-muted-foreground">{entry.titleNumber}</p>
                ) : null}
                {entry.proofFileName ? (
                  <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[13px] text-muted-foreground">
                    <Paperclip className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate" title={entry.proofFileName}>
                      {entry.proofFileName}
                    </span>
                  </p>
                ) : null}
              </div>
              <div className="text-right">
                <p className="text-sm font-semibold tabular-nums">{formatCurrency(entry.amount)}</p>
                {entry.paidAmount > 0 && entry.openAmount > 0 ? (
                  <p className="text-[13px] tabular-nums text-muted-foreground">
                    Falta {formatCurrency(entry.openAmount)}
                  </p>
                ) : null}
              </div>
              <div className="col-span-2 sm:col-span-1 sm:text-right">
                <StatusBadge status={getFinancialStatusLabel(entry.status)} />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{emptyText}</p>
      )}
    </section>
  );
}

function SectionTitle({
  id,
  title,
  description,
}: {
  id: string;
  title: string;
  description?: string;
}) {
  return (
    <div>
      <h3 id={id} className="text-base font-semibold">
        {title}
      </h3>
      {description ? <p className="text-[13px] text-muted-foreground">{description}</p> : null}
    </div>
  );
}

function Metric({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "success" | "danger";
}) {
  return (
    <div className="min-w-0">
      <p className="text-[13px] text-muted-foreground">{label}</p>
      <p
        className={cn(
          "mt-0.5 text-lg font-bold tabular-nums tracking-[-0.015em] sm:text-xl",
          tone === "success" && "text-success",
          tone === "danger" && "text-danger",
        )}
      >
        {value}
      </p>
    </div>
  );
}

function Row({ label, note, value }: { label: string; note?: string; value: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5">
      <dt className="min-w-0 text-sm">
        {label}
        {note ? <span className="block text-[13px] text-muted-foreground">{note}</span> : null}
      </dt>
      <dd className="shrink-0 text-sm font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function getFinancialStatusLabel(status: RealizedFinancialEntry["status"]) {
  const labels: Record<RealizedFinancialEntry["status"], string> = {
    open: "Em aberto",
    partial: "Parcial",
    paid: "Pago",
    overdue: "Vencido",
    cancelled: "Cancelado",
  };
  return labels[status];
}

function getFreightStatusLabel(status: RealizedOrderResult["freightDetails"][number]["status"]) {
  const labels = {
    quoted: "Em contratação",
    hired: "Contratado",
    loading: "Em carregamento",
    in_route: "Em rota",
    at_destination: "No destino",
    delivery_refused: "Entrega recusada",
    returning: "Retorno em andamento",
    returned: "Mercadoria devolvida",
    unloaded: "Descarregado",
    delivered: "Entregue",
    cancelled: "Cancelado",
  } as const;
  return labels[status];
}
