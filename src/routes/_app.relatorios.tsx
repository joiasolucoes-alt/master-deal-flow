import { useCallback, useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  BadgeDollarSign,
  CheckCircle2,
  ChevronRight,
  Download,
  Eye,
  RotateCcw,
} from "lucide-react";
import { toast } from "sonner";
import { BarList } from "@/components/app/bar-list";
import { DataTable, type DataColumn } from "@/components/app/data-table";
import { PageHeader } from "@/components/app/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatCompactCurrency, formatCurrency, formatDateTime, formatPercent } from "@/lib/format";
import { downloadTextFile } from "@/lib/actions";
import { cn } from "@/lib/utils";
import { useAppContext } from "@/features/app/app-context";
import {
  COMMISSION_STAGES,
  getCommissionStage,
  getCommissionStageConfig,
  getCommissionStageDetail,
  getCommissionStageEmptyDescription,
  type CommissionQueueRow,
  type CommissionStage,
} from "@/features/reports/commissionStage";
import {
  buildResultsCsv,
  getMonthlyRevenue,
  getOwnerPerformance,
  getProductMix,
  getProfitBridge,
  getTopClients,
  getUnitResults,
  type BridgeStep,
  type OwnerPerformance,
  type UnitResult,
} from "@/features/reports/reportMetrics";
import { ResultDetailDialog } from "@/features/reports/result-detail-dialog";
import {
  approveCommissionForRealizedResult,
  buildRealizedResults,
  createClosedRealizedResultRecord,
  getOperationClosureState,
  isCommissionPayable,
  payCommissionForRealizedResult,
  reopenRealizedResultRecord,
  summarizeRealizedResults,
  type RealizedOrderResult,
} from "@/features/results/realizedResult";
import { useAppStore } from "@/store/useAppStore";
import {
  filterNegotiationsForUser,
  filterOrdersForUser,
  filterSimulationsForUser,
} from "@/lib/visibility";
import type { RealizedResultRecord } from "@/data/types";

export const Route = createFileRoute("/_app/relatorios")({
  component: ReportsPage,
});

function ReportsPage() {
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [commissionStageFilter, setCommissionStageFilter] = useState<CommissionStage | null>(null);
  const {
    auth,
    simulations,
    orders,
    financialTitles,
    realizedResults: closedRealizedResults,
    freights,
    deliveries,
    upsertFinancialTitle,
    upsertRealizedResult,
  } = useAppContext();
  const negotiations = useAppStore((store) => store.negotiations);
  const visibleSimulations = useMemo(
    () => filterSimulationsForUser(simulations, auth.user),
    [auth.user, simulations],
  );
  const visibleOrders = useMemo(() => filterOrdersForUser(orders, auth.user), [auth.user, orders]);
  const visibleNegotiations = useMemo(
    () => filterNegotiationsForUser(negotiations, auth.user),
    [auth.user, negotiations],
  );
  const monthlyRevenue = useMemo(() => getMonthlyRevenue(visibleSimulations), [visibleSimulations]);
  const negotiationStatus = Object.entries(
    visibleNegotiations.reduce<Record<string, number>>((acc, negotiation) => {
      acc[negotiation.status] = (acc[negotiation.status] ?? 0) + 1;
      return acc;
    }, {}),
  )
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);
  const visibleOrderIds = useMemo(
    () => new Set(visibleOrders.map((order) => order.id)),
    [visibleOrders],
  );
  const realizedResults = useMemo(
    () =>
      buildRealizedResults({
        orders: visibleOrders,
        simulations: visibleSimulations,
        financialTitles: financialTitles.filter((title) =>
          title.orderId ? visibleOrderIds.has(title.orderId) : false,
        ),
        freights: freights.filter((freight) =>
          freight.orderId ? visibleOrderIds.has(freight.orderId) : false,
        ),
        deliveries: deliveries.filter((delivery) =>
          delivery.orderId ? visibleOrderIds.has(delivery.orderId) : false,
        ),
      }),
    [deliveries, financialTitles, freights, visibleOrderIds, visibleOrders, visibleSimulations],
  );
  const realizedSummary = useMemo(
    () => summarizeRealizedResults(realizedResults),
    [realizedResults],
  );
  const closedResultByOrderId = useMemo(
    () => new Map(closedRealizedResults.map((result) => [result.orderId, result])),
    [closedRealizedResults],
  );
  const operationClosureSummary = useMemo(() => {
    const closed = realizedResults.filter(
      (result) =>
        getOperationClosureState(result, closedResultByOrderId.get(result.orderId)).isClosed,
    ).length;
    return { closed, pending: realizedResults.length - closed };
  }, [closedResultByOrderId, realizedResults]);
  const canCloseResults = auth.user?.role === "Admin" || auth.user?.role === "Financeiro";
  const commissionRows = useMemo<CommissionQueueRow[]>(
    () =>
      realizedResults
        .filter((result) => result.commissionTotal > 0)
        .map((result) => ({
          ...result,
          closedResult: closedResultByOrderId.get(result.orderId),
        })),
    [closedResultByOrderId, realizedResults],
  );
  const commissionRowsByStage = useMemo(() => {
    const byStage: Record<CommissionStage, CommissionQueueRow[]> = {
      awaiting_closing: [],
      awaiting_approval: [],
      ready_for_payment: [],
      paid: [],
    };
    commissionRows.forEach((row) => byStage[getCommissionStage(row)].push(row));
    return byStage;
  }, [commissionRows]);
  // Sem escolha do usuário, abre na primeira etapa que tem alguma comissão.
  const commissionStage =
    commissionStageFilter ??
    COMMISSION_STAGES.find((stage) => commissionRowsByStage[stage.value].length > 0)?.value ??
    "awaiting_closing";
  const pendingCommissions = commissionRows.length - commissionRowsByStage.paid.length;
  const handleCloseResult = useCallback(
    (result: RealizedOrderResult) => {
      if (!canCloseResults) {
        toast.error("Somente Admin ou Financeiro pode fechar resultado.");
        return;
      }

      if (!result.deliveryCompleted || !result.financialCompleted) {
        toast.error("Para fechar, o pedido precisa estar entregue e financeiro quitado.");
        return;
      }

      upsertRealizedResult(createClosedRealizedResultRecord(result, auth.user?.name));
      if (result.commissionIncludedInInvoice) {
        // Contas de comissão criadas antes desta regra cobrariam o mesmo valor de novo.
        financialTitles
          .filter(
            (title) =>
              title.orderId === result.orderId &&
              isCommissionPayable(title) &&
              title.paidAmount <= 0 &&
              title.status !== "cancelled",
          )
          .forEach((title) =>
            upsertFinancialTitle({
              ...title,
              status: "cancelled",
              notes: `${title.notes} Cancelada: comissão paga dentro da NF.`.trim(),
            }),
          );
        setCommissionStageFilter("paid");
        toast.success(
          `Resultado do pedido ${result.orderNumber} fechado. A comissão já foi paga dentro da NF.`,
        );
        return;
      }
      setCommissionStageFilter("awaiting_approval");
      toast.success(
        `Resultado do pedido ${result.orderNumber} fechado. Comissão enviada para aprovação.`,
      );
    },
    [auth.user?.name, canCloseResults, financialTitles, upsertFinancialTitle, upsertRealizedResult],
  );
  const handleApproveCommission = useCallback(
    (result: RealizedOrderResult) => {
      if (!canCloseResults) {
        toast.error("Somente Admin ou Financeiro pode aprovar comissão.");
        return;
      }

      const closedResult = closedResultByOrderId.get(result.orderId);
      if (!closedResult || closedResult.status !== "closed") {
        toast.error("Feche o resultado antes de aprovar a comissão.");
        return;
      }

      if (closedResult.commissionApprovalStatus === "approved") return;

      upsertRealizedResult(approveCommissionForRealizedResult(closedResult, auth.user?.name));
      setCommissionStageFilter("ready_for_payment");
      toast.success(`Comissão do pedido ${result.orderNumber} liberada para pagamento.`);
    },
    [auth.user?.name, canCloseResults, closedResultByOrderId, upsertRealizedResult],
  );
  const handlePayCommission = useCallback(
    (row: CommissionQueueRow) => {
      if (!canCloseResults) {
        toast.error("Somente Admin ou Financeiro pode pagar comissão.");
        return;
      }

      const closedResult = row.closedResult;
      if (!closedResult || closedResult.status !== "closed") {
        toast.error("Feche o resultado antes de pagar a comissão.");
        return;
      }
      if (closedResult.commissionApprovalStatus !== "approved") {
        toast.error("A comissão precisa ser aprovada antes do pagamento.");
        return;
      }
      if (!closedResult.financialCompleted) {
        toast.error(
          "Pagamento de comissão bloqueado: financeiro do pedido ainda não foi concluído.",
        );
        return;
      }
      if (closedResult.commissionPaymentStatus === "paid") return;

      const notes = window.prompt("Observação do pagamento da comissão", "");
      if (notes === null) return;
      upsertRealizedResult(
        payCommissionForRealizedResult(closedResult, auth.user?.name, notes.trim()),
      );
      // Quita a conta a pagar da comissão pelo valor apurado no fechamento.
      financialTitles
        .filter(
          (title) =>
            title.orderId === row.orderId &&
            isCommissionPayable(title) &&
            title.status !== "paid" &&
            title.status !== "cancelled",
        )
        .forEach((title) =>
          upsertFinancialTitle({
            ...title,
            amount: closedResult.commissionTotal,
            paidAmount: closedResult.commissionTotal,
            status: "paid",
            paidAt: new Date().toISOString(),
          }),
        );
      setCommissionStageFilter("paid");
      toast.success(`Comissão do pedido ${row.orderNumber} marcada como paga.`);
    },
    [auth.user?.name, canCloseResults, financialTitles, upsertFinancialTitle, upsertRealizedResult],
  );
  const handleReopenResult = useCallback(
    (closedResult: RealizedResultRecord | undefined) => {
      if (!canCloseResults) {
        toast.error("Somente Admin ou Financeiro pode reabrir resultado.");
        return;
      }
      if (!closedResult || closedResult.status !== "closed") {
        toast.error("Resultado ainda não está fechado.");
        return;
      }
      // Paga dentro da NF não teve pagamento próprio, então reabrir não perde nada.
      const paidInInvoice = realizedResults.some(
        (result) => result.orderId === closedResult.orderId && result.commissionIncludedInInvoice,
      );
      if (closedResult.commissionPaymentStatus === "paid" && !paidInInvoice) {
        toast.error("Resultado com comissão já paga não pode ser reaberto nesta etapa.");
        return;
      }

      const reason = window.prompt("Motivo da reabertura do resultado", "");
      if (!reason?.trim()) {
        toast.error("Informe o motivo da reabertura.");
        return;
      }

      upsertRealizedResult(
        reopenRealizedResultRecord(closedResult, auth.user?.name, reason.trim()),
      );
      toast.success(`Resultado do pedido ${closedResult.orderNumber} reaberto.`);
    },
    [auth.user?.name, canCloseResults, realizedResults, upsertRealizedResult],
  );
  const realizedColumns = useMemo<DataColumn<RealizedOrderResult>[]>(
    () => [
      {
        key: "order",
        header: "Pedido",
        cell: (result) => (
          <div>
            <p className="font-semibold text-foreground">{result.orderNumber}</p>
            <p className="text-xs text-muted-foreground">{result.client}</p>
          </div>
        ),
      },
      {
        key: "realizedRevenueTotal",
        header: "Recebido",
        className: "text-right",
        cell: (result) => formatCurrency(result.realizedRevenueTotal),
      },
      {
        key: "costPaidTotal",
        header: "Custos",
        className: "text-right",
        cell: (result) => formatCurrency(result.costPaidTotal),
      },
      {
        key: "commissionTotal",
        header: "Comissão",
        className: "text-right",
        cell: (result) => formatCurrency(result.commissionTotal),
      },
      {
        key: "realizedProfit",
        header: "Lucro realizado",
        className: "text-right",
        cell: (result) => <ProfitValue value={result.realizedProfit} />,
      },
      {
        key: "margin",
        header: "Margem real",
        className: "text-right",
        cell: (result) => (
          <div>
            <p className="font-semibold text-foreground">
              {result.realizedRevenueTotal > 0
                ? formatPercent(result.realizedMarginPercent, 2)
                : "Sem recebimento"}
            </p>
            <p className="text-xs text-muted-foreground">
              Prevista {formatPercent(result.predictedMarginPercent, 2)}
            </p>
          </div>
        ),
      },
      {
        key: "status",
        header: "Status",
        cell: (result) => {
          const closedResult = closedResultByOrderId.get(result.orderId);
          const closure = getOperationClosureState(result, closedResult);
          if (closure.isClosed) {
            return (
              <div className="space-y-1">
                <p className="whitespace-nowrap font-semibold text-success">Operação encerrada</p>
                {closedResult?.commissionPaidAt ? (
                  <p className="text-xs text-muted-foreground">
                    {formatDateTime(closedResult.commissionPaidAt)}
                  </p>
                ) : null}
              </div>
            );
          }

          return (
            <div className="space-y-1">
              <p className="whitespace-nowrap font-semibold text-warning">Em encerramento</p>
              <p className="text-xs text-muted-foreground">
                Falta: {closure.missingSteps.join(", ")}
              </p>
            </div>
          );
        },
      },
      {
        key: "actions",
        header: "",
        className: "text-right",
        cell: (result) => {
          const closedResult = closedResultByOrderId.get(result.orderId);
          const alreadyClosed = closedResult?.status === "closed";
          const readyToClose = result.deliveryCompleted && result.financialCompleted;

          return (
            <div
              className="flex items-center justify-end gap-1.5"
              onClick={(event) => event.stopPropagation()}
            >
              {alreadyClosed ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={
                    !canCloseResults ||
                    (closedResult?.commissionPaymentStatus === "paid" &&
                      !result.commissionIncludedInInvoice)
                  }
                  onClick={() => handleReopenResult(closedResult)}
                >
                  <RotateCcw />
                  Reabrir
                </Button>
              ) : (
                <Button
                  size="sm"
                  disabled={!canCloseResults || !readyToClose}
                  onClick={() => handleCloseResult(result)}
                >
                  <CheckCircle2 />
                  Fechar
                </Button>
              )}
              <Button
                size="icon"
                variant="ghost"
                className="h-8 w-8"
                aria-label={`Conferir ${result.orderNumber}`}
                onClick={() => setSelectedOrderId(result.orderId)}
              >
                <ChevronRight />
              </Button>
            </div>
          );
        },
      },
    ],
    [canCloseResults, closedResultByOrderId, handleCloseResult, handleReopenResult],
  );
  const commissionColumns = useMemo<DataColumn<CommissionQueueRow>[]>(
    () => [
      {
        key: "order",
        header: "Pedido",
        cell: (row) => (
          <div>
            <p className="font-semibold text-foreground">{row.orderNumber}</p>
            <p className="text-xs text-muted-foreground">{row.client}</p>
          </div>
        ),
      },
      { key: "owner", header: "Comercial", cell: (row) => row.owner },
      {
        key: "commission",
        header: "Comissão",
        className: "text-right",
        cell: (row) => (
          <div>
            <p className="font-semibold text-foreground">{formatCurrency(row.commissionTotal)}</p>
            <p className="text-xs text-muted-foreground">
              {formatPercent(row.commissionPercent, 2)}
            </p>
          </div>
        ),
      },
      {
        key: "stage",
        header: "Status atual",
        cell: (row) => <CommissionStageStatus row={row} />,
      },
      {
        key: "actions",
        header: "Próxima ação",
        className: "text-right",
        cell: (row) => {
          const stage = getCommissionStage(row);
          const closed = row.closedResult;
          const readyToClose = row.deliveryCompleted && row.financialCompleted;

          return (
            <div className="flex justify-end gap-2" onClick={(event) => event.stopPropagation()}>
              <Button variant="outline" size="sm" onClick={() => setSelectedOrderId(row.orderId)}>
                <Eye />
                Conferir
              </Button>
              {stage === "awaiting_closing" ? (
                <Button
                  size="sm"
                  disabled={!canCloseResults || !readyToClose}
                  onClick={() => handleCloseResult(row)}
                >
                  <CheckCircle2 />
                  Fechar resultado
                </Button>
              ) : null}
              {stage === "awaiting_approval" ? (
                <Button
                  size="sm"
                  disabled={!canCloseResults || !closed || closed.status !== "closed"}
                  onClick={() => handleApproveCommission(row)}
                >
                  <CheckCircle2 />
                  Aprovar comissão
                </Button>
              ) : null}
              {stage === "ready_for_payment" ? (
                <Button
                  size="sm"
                  disabled={!canCloseResults}
                  onClick={() => handlePayCommission(row)}
                >
                  <BadgeDollarSign />
                  Pagar comissão
                </Button>
              ) : null}
              {stage === "paid" ? (
                <Button size="sm" variant="outline" disabled>
                  <CheckCircle2 />
                  Comissão paga
                </Button>
              ) : null}
            </div>
          );
        },
      },
    ],
    [canCloseResults, handleApproveCommission, handleCloseResult, handlePayCommission],
  );

  function exportResults() {
    if (!realizedResults.length) {
      toast.error("Não há pedidos com resultado para exportar.");
      return;
    }
    downloadTextFile(
      "resultado-por-pedido.csv",
      buildResultsCsv(realizedResults),
      "text/csv;charset=utf-8",
    );
  }

  const profitIsPositive = realizedSummary.realizedProfit >= 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Relatórios"
        description="Resultado dos pedidos, desempenho comercial e comissões."
        action={
          <Button variant="outline" onClick={exportResults}>
            <Download /> Exportar para Excel
          </Button>
        }
      />

      <Tabs defaultValue="resultado" className="space-y-5">
        <TabsList>
          <TabsTrigger value="resultado">Resultado</TabsTrigger>
          <TabsTrigger value="comercial">Comercial</TabsTrigger>
          <TabsTrigger value="comissoes">
            Comissões
            {pendingCommissions > 0 ? (
              <span className="ml-1.5 tabular-nums text-muted-foreground">
                {pendingCommissions}
              </span>
            ) : null}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="resultado" className="space-y-5">
          <Card>
            <CardContent className="grid gap-8 p-5 sm:p-6 lg:grid-cols-[17rem_minmax(0,1fr)] lg:gap-12">
              <div>
                <p className="text-[13px] text-muted-foreground">Lucro realizado</p>
                <p
                  data-metric
                  className={cn(
                    "text-[28px] font-bold leading-9 tracking-[-0.024em] md:text-[34px] md:leading-10",
                    !profitIsPositive && "text-danger",
                  )}
                >
                  {formatCurrency(realizedSummary.realizedProfit)}
                </p>
                <dl className="mt-5 space-y-2.5 text-sm">
                  <SummaryLine
                    label="Margem realizada"
                    value={
                      realizedSummary.realizedRevenueTotal > 0
                        ? formatPercent(realizedSummary.averageRealizedMarginPercent, 2)
                        : "Sem recebimento"
                    }
                  />
                  <SummaryLine
                    label="Margem prevista"
                    value={formatPercent(realizedSummary.averagePredictedMarginPercent, 2)}
                  />
                  <SummaryLine
                    label="Falta receber"
                    value={formatCurrency(realizedSummary.receivableOpenTotal)}
                  />
                  <SummaryLine
                    label="Operações encerradas"
                    value={`${operationClosureSummary.closed} de ${realizedResults.length}`}
                  />
                </dl>
              </div>
              <div className="min-w-0">
                <h2 className="text-base font-semibold">Do recebido ao lucro</h2>
                <ProfitBridge steps={getProfitBridge(realizedSummary)} />
                {operationClosureSummary.pending > 0 ? (
                  <p className="mt-4 text-[13px] text-muted-foreground">
                    {operationClosureSummary.pending === 1
                      ? "1 pedido ainda não encerrou: os custos dele já contam aqui, mesmo sem ter recebido tudo."
                      : `${operationClosureSummary.pending} pedidos ainda não encerraram: os custos deles já contam aqui, mesmo sem terem recebido tudo.`}
                  </p>
                ) : null}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Resultado por pedido</CardTitle>
              <p className="text-[13px] text-muted-foreground">
                Abra um pedido para conferir a conta completa.
              </p>
            </CardHeader>
            <CardContent>
              <DataTable
                columns={realizedColumns}
                data={realizedResults}
                onRowClick={(result) => setSelectedOrderId(result.orderId)}
                emptyTitle="Nenhum resultado ainda"
                emptyDescription="Os pedidos aparecem aqui para comparar o previsto com o realizado."
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Resultado por unidade</CardTitle>
            </CardHeader>
            <CardContent>
              <DataTable
                columns={UNIT_COLUMNS}
                data={getUnitResults(realizedResults)}
                emptyTitle="Nenhuma unidade com pedido"
                emptyDescription="Quando houver pedidos, o resultado de cada unidade aparece aqui."
              />
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="comercial" className="space-y-5">
          <div className="grid gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <Card>
              <CardHeader>
                <CardTitle>Valor simulado por mês</CardTitle>
                <p className="text-[13px] text-muted-foreground">Últimos seis meses</p>
              </CardHeader>
              <CardContent>
                {monthlyRevenue.some((item) => item.value > 0) ? (
                  <MonthlyChart data={monthlyRevenue} />
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Nenhuma simulação nos últimos seis meses.
                  </p>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Negociações por etapa</CardTitle>
                <p className="text-[13px] text-muted-foreground">
                  {visibleNegotiations.length}{" "}
                  {visibleNegotiations.length === 1 ? "negociação" : "negociações"} no total
                </p>
              </CardHeader>
              <CardContent>
                <BarList
                  items={negotiationStatus}
                  format={(value) => String(value)}
                  empty="Nenhuma negociação no seu fluxo."
                />
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-5 xl:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Principais clientes</CardTitle>
                <p className="text-[13px] text-muted-foreground">
                  Pedidos e simulações que ainda não viraram pedido
                </p>
              </CardHeader>
              <CardContent>
                <BarList
                  items={getTopClients(visibleSimulations, visibleOrders)}
                  format={formatCurrency}
                  empty="Nenhum cliente no seu fluxo."
                />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Produtos mais vendidos</CardTitle>
                <p className="text-[13px] text-muted-foreground">Valor vendido em pedidos</p>
              </CardHeader>
              <CardContent>
                <BarList
                  items={getProductMix(visibleSimulations, visibleOrders)}
                  format={formatCurrency}
                  empty="Nenhum produto vendido em pedido ainda."
                />
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Desempenho por comercial</CardTitle>
              <p className="text-[13px] text-muted-foreground">
                Quantas simulações de cada pessoa viraram pedido
              </p>
            </CardHeader>
            <CardContent>
              <DataTable
                columns={OWNER_COLUMNS}
                data={getOwnerPerformance(visibleSimulations, visibleOrders)}
                emptyTitle="Nenhuma simulação ainda"
                emptyDescription="O desempenho aparece quando houver simulações ou pedidos."
              />
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="comissoes">
          <Card>
            <CardHeader>
              <CardTitle>Fila de comissões</CardTitle>
              <p className="text-[13px] text-muted-foreground">
                {getCommissionStageConfig(commissionStage).description}
              </p>
            </CardHeader>
            <CardContent className="space-y-4">
              <div
                role="group"
                aria-label="Etapa da comissão"
                className="grid grid-cols-2 gap-2.5 xl:grid-cols-4"
              >
                {COMMISSION_STAGES.map((stage) => {
                  const rows = commissionRowsByStage[stage.value];
                  const active = stage.value === commissionStage;
                  return (
                    <button
                      key={stage.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setCommissionStageFilter(stage.value)}
                      className={cn(
                        "rounded-[16px] p-4 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                        active ? "bg-primary-soft" : "bg-muted hover:bg-accent",
                      )}
                    >
                      <span className="block text-[13px] text-muted-foreground">{stage.label}</span>
                      <span className="mt-1 block text-xl font-bold tabular-nums">
                        {rows.length}
                      </span>
                      <span className="block text-[13px] tabular-nums text-muted-foreground">
                        {formatCurrency(rows.reduce((sum, row) => sum + row.commissionTotal, 0))}
                      </span>
                    </button>
                  );
                })}
              </div>
              <DataTable
                columns={commissionColumns}
                data={commissionRowsByStage[commissionStage]}
                onRowClick={(row) => setSelectedOrderId(row.orderId)}
                emptyTitle="Nenhuma comissão nesta etapa"
                emptyDescription={getCommissionStageEmptyDescription(commissionStage)}
              />
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <ResultDetailDialog
        result={realizedResults.find((result) => result.orderId === selectedOrderId) ?? null}
        closedResult={closedResultByOrderId.get(selectedOrderId ?? "")}
        onOpenChange={(open) => {
          if (!open) setSelectedOrderId(null);
        }}
      />
    </div>
  );
}

const UNIT_COLUMNS: DataColumn<UnitResult>[] = [
  {
    key: "unit",
    header: "Unidade",
    cell: (row) => <span className="font-semibold">{row.unit}</span>,
  },
  { key: "orders", header: "Pedidos", className: "text-right", cell: (row) => row.orders },
  {
    key: "revenue",
    header: "Recebido",
    className: "text-right",
    cell: (row) => formatCurrency(row.revenue),
  },
  {
    key: "profit",
    header: "Lucro realizado",
    className: "text-right",
    cell: (row) => <ProfitValue value={row.profit} />,
  },
];

const OWNER_COLUMNS: DataColumn<OwnerPerformance>[] = [
  {
    key: "owner",
    header: "Comercial",
    cell: (row) => <span className="font-semibold">{row.owner}</span>,
  },
  {
    key: "simulations",
    header: "Simulações",
    className: "text-right",
    cell: (row) => row.simulations,
  },
  {
    key: "converted",
    header: "Viraram pedido",
    className: "text-right",
    cell: (row) => row.converted,
  },
  {
    key: "conversion",
    header: "Conversão",
    className: "text-right",
    cell: (row) => (row.simulations ? formatPercent(row.conversionPercent, 0) : "—"),
  },
  {
    key: "total",
    header: "Valor em pedidos",
    className: "text-right",
    cell: (row) => <span className="font-semibold">{formatCurrency(row.orderTotal)}</span>,
  },
];

function ProfitValue({ value }: { value: number }) {
  return (
    <span className={cn("font-semibold", value >= 0 ? "text-success" : "text-danger")}>
      {formatCurrency(value)}
    </span>
  );
}

function SummaryLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

/** Cada barra começa onde a anterior terminou, então dá para ver o que sobra. */
function ProfitBridge({ steps }: { steps: BridgeStep[] }) {
  const edges = steps.flatMap((step) => [step.from, step.to]);
  const min = Math.min(0, ...edges);
  const range = Math.max(0, ...edges) - min || 1;
  const position = (value: number) => ((value - min) / range) * 100;

  return (
    <dl className="mt-4 space-y-4">
      {steps.map((step) => {
        const width =
          position(Math.max(step.from, step.to)) - position(Math.min(step.from, step.to));
        return (
          <div
            key={step.label}
            className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[7rem_minmax(0,1fr)_9rem]"
          >
            <dt className={cn(step.kind === "result" && "font-semibold")}>{step.label}</dt>
            <dd
              className={cn(
                "text-right font-semibold tabular-nums sm:order-last",
                step.kind === "result" && (step.amount >= 0 ? "text-success" : "text-danger"),
              )}
            >
              {formatCurrency(step.amount || 0)}
            </dd>
            <dd className="relative col-span-2 h-5 sm:col-span-1" aria-hidden="true">
              <span
                className="absolute inset-y-[-4px] w-px bg-border"
                style={{ left: `${position(0)}%` }}
              />
              <span
                className={cn(
                  "absolute inset-y-0 rounded-[4px]",
                  step.kind === "deduction"
                    ? "bg-muted-foreground/45"
                    : step.amount < 0
                      ? "bg-danger"
                      : "bg-chart-1",
                )}
                style={{
                  left: `${position(Math.min(step.from, step.to))}%`,
                  width: step.amount ? `max(${width}%, 3px)` : 0,
                }}
              />
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function MonthlyChart({ data }: { data: ReturnType<typeof getMonthlyRevenue> }) {
  return (
    <div
      className="h-64"
      role="img"
      aria-label={data.map((item) => `${item.month}: ${formatCurrency(item.value)}`).join("; ")}
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ left: 0, right: 8, top: 24, bottom: 0 }}>
          <CartesianGrid stroke="var(--color-border)" vertical={false} />
          <XAxis
            dataKey="month"
            stroke="var(--color-muted-foreground)"
            tickLine={false}
            axisLine={false}
            tick={{ fontSize: 12 }}
          />
          <YAxis
            stroke="var(--color-muted-foreground)"
            tickFormatter={(value) => (value ? formatCompactCurrency(Number(value)) : "0")}
            tickLine={false}
            axisLine={false}
            tick={{ fontSize: 12 }}
            tickCount={5}
            width={76}
          />
          <Tooltip
            cursor={{ fill: "var(--color-muted)", opacity: 0.6 }}
            formatter={(value, _name, item) => {
              const count = Number(item.payload?.count ?? 0);
              return [
                formatCurrency(Number(value)),
                `${count} ${count === 1 ? "simulação" : "simulações"}`,
              ];
            }}
            contentStyle={{
              background: "var(--color-popover)",
              borderRadius: 14,
              border: "1px solid var(--color-border)",
              boxShadow: "var(--shadow-elevated)",
            }}
            labelStyle={{ color: "var(--color-popover-foreground)" }}
            itemStyle={{ color: "var(--color-popover-foreground)" }}
          />
          <Bar
            dataKey="value"
            fill="var(--color-chart-1)"
            maxBarSize={40}
            radius={[4, 4, 0, 0]}
            animationDuration={500}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function CommissionStageStatus({ row }: { row: CommissionQueueRow }) {
  const stage = getCommissionStage(row);
  const config = getCommissionStageConfig(stage);
  const closed = row.closedResult;
  const toneClass =
    stage === "paid"
      ? "text-success"
      : stage === "ready_for_payment"
        ? "text-info"
        : stage === "awaiting_approval"
          ? "text-warning"
          : "text-foreground";

  return (
    <div className="max-w-xs space-y-1">
      <p className={`font-semibold ${toneClass}`}>{config.label}</p>
      <p className="text-xs text-muted-foreground">{getCommissionStageDetail(row)}</p>
      {stage === "paid" && closed?.commissionPaidAt ? (
        <p className="text-xs text-muted-foreground">
          {formatDateTime(closed.commissionPaidAt)}
          {closed.commissionPaidBy ? ` • ${closed.commissionPaidBy}` : ""}
        </p>
      ) : null}
    </div>
  );
}
