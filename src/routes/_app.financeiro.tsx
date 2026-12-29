import { useMemo, useState } from "react";
import { parseISO } from "date-fns";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ArrowDownCircle,
  Banknote,
  CheckCircle2,
  ChevronRight,
  CreditCard,
  FileCheck2,
  Paperclip,
  Plus,
  ReceiptText,
  Wallet,
} from "lucide-react";
import { PageHeader } from "@/components/app/page-header";
import { StatCard, StatGroup } from "@/components/app/stat-card";
import { DataTable, type DataColumn } from "@/components/app/data-table";
import { EmptyState } from "@/components/app/empty-state";
import { StatusBadge } from "@/components/app/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { CurrencyInput } from "@/components/app/currency-input";
import { Input } from "@/components/ui/input";
import { useSidebar } from "@/components/ui/sidebar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAppContext } from "@/features/app/app-context";
import type { FinancialTitle, Order, Simulation } from "@/data/types";
import {
  calculateBillingProgress,
  areSimulationPayablesPaidWithProof,
  createPreOrderPayableTitlesFromSimulation,
  createPayableTitlesFromOrder,
  getFinancialTitleStatus,
  getRequiredPayablesForSimulation,
  getStatusLabel,
  hasPaymentProof,
} from "@/features/finance/financialTitleHelpers";
import { BillingDialog } from "@/features/finance/billing-dialog";
import {
  getPaymentProofSignedUrl,
  uploadPaymentProofFile,
  validatePaymentProofFile,
} from "@/features/finance/paymentProofStorage";
import { formatCompactCurrency, formatCurrency, formatDate } from "@/lib/format";
import {
  belongsToUser,
  canViewAllFlows,
  filterOrdersForUser,
  filterSimulationsForUser,
} from "@/lib/visibility";
import { isCommissionPayable } from "@/features/results/realizedResult";
import { canOperateBilling, canOperateFinance } from "@/lib/permissions";
import { toast } from "sonner";
import {
  FINANCE_VIEWS,
  getDefaultFinanceView,
  parseFinanceView,
  type FinanceView,
} from "@/features/finance/financeViews";
import { createWalletEntry, upsertWalletEntry } from "@/features/negotiation-wallets";

export const Route = createFileRoute("/_app/financeiro")({
  validateSearch: (search: Record<string, unknown>): { ver?: FinanceView } => {
    const ver = parseFinanceView(search.ver);
    return ver ? { ver } : {};
  },
  component: FinancialPage,
});

function FinancialPage() {
  const {
    auth,
    simulations,
    orders,
    financialTitles,
    freights,
    negotiationWallets,
    upsertFinancialTitle,
    upsertSimulation,
    upsertOrder,
    upsertNegotiationWallet,
    addNotification,
  } = useAppContext();
  const [billingOrderId, setBillingOrderId] = useState<string | null>(null);
  const [selectedReceivableOrderId, setSelectedReceivableOrderId] = useState<string | null>(null);
  const [selectedPayableOrderId, setSelectedPayableOrderId] = useState<string | null>(null);
  const [selectedPaymentTitle, setSelectedPaymentTitle] = useState<FinancialTitle | null>(null);
  const [paymentListSimulationId, setPaymentListSimulationId] = useState<string | null>(null);
  const [paymentForm, setPaymentForm] = useState<PaymentForm>(() => createEmptyPaymentForm());
  const [paymentSubmitting, setPaymentSubmitting] = useState(false);
  const canBilling = canOperateBilling(auth.user);
  const canFinance = canOperateFinance(auth.user);
  const { ver } = Route.useSearch();
  const navigate = useNavigate();
  const view = ver ?? getDefaultFinanceView(canFinance);
  const currentView = FINANCE_VIEWS.find((item) => item.value === view) ?? FINANCE_VIEWS[0];
  const { isMobile, state: menuState } = useSidebar();
  const visibleOrders = useMemo(() => filterOrdersForUser(orders, auth.user), [auth.user, orders]);
  const visibleSimulations = useMemo(
    () => filterSimulationsForUser(simulations, auth.user),
    [auth.user, simulations],
  );
  const visibleOrderIds = useMemo(
    () => new Set(visibleOrders.map((order) => order.id)),
    [visibleOrders],
  );
  const visibleSimulationIds = useMemo(
    () => new Set(visibleSimulations.map((simulation) => simulation.id)),
    [visibleSimulations],
  );
  const visibleTitles = useMemo(() => {
    return financialTitles
      .map((title) => ({ ...title, status: getFinancialTitleStatus(title) }))
      .filter((title) => {
        if (canViewAllFlows(auth.user)) return true;
        return (
          visibleOrderIds.has(title.orderId ?? "") ||
          visibleSimulationIds.has(title.simulationId ?? "") ||
          belongsToUser(title.owner, auth.user)
        );
      });
  }, [auth.user, financialTitles, visibleOrderIds, visibleSimulationIds]);
  const visibleReceivables = useMemo(
    () => visibleTitles.filter((title) => title.type === "receivable"),
    [visibleTitles],
  );
  const visiblePayables = useMemo(
    () => visibleTitles.filter((title) => title.type === "payable"),
    [visibleTitles],
  );
  const boletoTitles = useMemo(
    () =>
      visibleReceivables.filter((title) => title.kind === "boleto" || Boolean(title.invoiceNumber)),
    [visibleReceivables],
  );
  const anticipationTitles = useMemo(
    () => visibleTitles.filter((title) => title.kind === "anticipation"),
    [visibleTitles],
  );
  const extensionTitles = useMemo(
    () => visibleTitles.filter((title) => title.kind === "extension"),
    [visibleTitles],
  );
  const adjustmentTitles = useMemo(
    () => visibleTitles.filter((title) => title.kind === "return" || title.kind === "shortage"),
    [visibleTitles],
  );
  const totalReceive = visibleReceivables
    .filter((r) => r.status !== "paid" && r.status !== "cancelled")
    .reduce((sum, r) => sum + Math.max(r.amount - r.paidAmount, 0), 0);
  const totalPayable = visiblePayables
    .filter((r) => r.status !== "paid" && r.status !== "cancelled")
    .reduce((sum, r) => sum + Math.max(r.amount - r.paidAmount, 0), 0);
  const overdue =
    visibleReceivables
      .filter((r) => r.status === "overdue")
      .reduce((sum, r) => sum + Math.max(r.amount - r.paidAmount, 0), 0) +
    visiblePayables
      .filter((r) => r.status === "overdue")
      .reduce((sum, r) => sum + Math.max(r.amount - r.paidAmount, 0), 0);
  const projectedBalance = totalReceive - totalPayable;
  const cashflow = useMemo(() => buildCashflow(visibleTitles), [visibleTitles]);
  const billableOrders = useMemo(
    () =>
      visibleOrders.filter(
        (order) => order.status !== "Mercadoria devolvida" && order.billingProgress < 100,
      ),
    [visibleOrders],
  );
  const billingOrder = billableOrders.find((order) => order.id === billingOrderId) ?? null;
  const ordersWithoutPayables = visibleOrders.filter(
    (order) =>
      !financialTitles.some((title) => title.orderId === order.id && title.type === "payable"),
  );
  const negotiationPaymentRows = useMemo(
    () =>
      visibleSimulations
        .filter((simulation) =>
          [
            "Aguardando pagamento",
            "Pagamento realizado",
            "Comprovante anexado",
            "Aguardando validação comercial",
          ].includes(simulation.status),
        )
        .map((simulation) => {
          const titles = visiblePayables.filter(
            (title) =>
              title.simulationId === simulation.id &&
              !title.orderId &&
              title.status !== "cancelled",
          );
          return buildNegotiationPaymentRow(simulation, titles);
        }),
    [visiblePayables, visibleSimulations],
  );
  const receivableOrderRows = useMemo(
    () =>
      buildFinancialOrderRows(
        visibleOrders,
        visibleReceivables.filter((title) => Boolean(title.orderId)),
      ),
    [visibleOrders, visibleReceivables],
  );
  const payableOrderRows = useMemo(
    () =>
      buildFinancialOrderRows(
        visibleOrders,
        visiblePayables.filter((title) => Boolean(title.orderId)),
      ),
    [visibleOrders, visiblePayables],
  );
  const selectedReceivableOrderRow = useMemo(
    () =>
      receivableOrderRows.find((row) => row.order.id === selectedReceivableOrderId) ??
      receivableOrderRows[0] ??
      null,
    [receivableOrderRows, selectedReceivableOrderId],
  );
  const selectedPayableOrderRow = useMemo(
    () =>
      payableOrderRows.find((row) => row.order.id === selectedPayableOrderId) ??
      payableOrderRows[0] ??
      null,
    [payableOrderRows, selectedPayableOrderId],
  );

  const handleAnticipateTitle = (title: FinancialTitle) => {
    if (!canFinance) {
      toast.error("Seu perfil não pode registrar antecipação.");
      return;
    }
    if (title.type !== "receivable") return;
    const amountText = window.prompt(
      `Valor antecipado para ${title.titleNumber}`,
      Math.max(title.amount - title.paidAmount, 0)
        .toFixed(2)
        .replace(".", ","),
    );
    if (amountText === null) return;
    const anticipatedAmount = parseCurrencyInput(amountText);
    if (anticipatedAmount <= 0) {
      toast.error("Informe um valor antecipado maior que zero.");
      return;
    }
    const costText = window.prompt("Custo da antecipação", "0,00");
    if (costText === null) return;
    const anticipationCost = parseCurrencyInput(costText);
    const bankName = window.prompt("Banco da antecipação", title.bankName || "") ?? title.bankName;
    const now = new Date().toISOString();
    const updatedTitle: FinancialTitle = {
      ...title,
      anticipatedAmount,
      anticipationCost,
      bankName,
      notes: addUniqueText(
        title.notes,
        `Antecipação registrada em ${formatDate(now)} no banco ${bankName || "-"}.`,
      ),
    };
    upsertFinancialTitle(updatedTitle);
    if (anticipationCost > 0) {
      upsertFinancialTitle({
        id: `fin-ant-${title.id}-${Date.now()}`,
        parentTitleId: title.id,
        orderId: title.orderId,
        orderNumber: title.orderNumber,
        simulationId: title.simulationId,
        simulationNumber: title.simulationNumber,
        client: bankName || "Banco da antecipação",
        titleNumber: `${title.titleNumber}-ANT`,
        type: "payable",
        kind: "anticipation",
        status: "open",
        dueDate: now,
        amount: anticipationCost,
        paidAmount: 0,
        anticipatedAmount,
        anticipationCost,
        costOwner: "Master",
        costReason: "Custo financeiro de antecipação de boleto.",
        paymentMethod: "Débito bancário",
        bankName,
        notes: `Custo de antecipação vinculado ao boleto ${title.titleNumber}.`,
        owner: title.owner,
        unit: title.unit,
        createdAt: now,
      });
    }
    toast.success("Antecipação registrada.");
  };

  const handleExtendTitle = (title: FinancialTitle) => {
    if (!canFinance) {
      toast.error("Seu perfil não pode registrar prorrogação.");
      return;
    }
    const nextDueDate = window.prompt(
      "Nova data de vencimento (AAAA-MM-DD)",
      title.dueDate.slice(0, 10),
    );
    if (!nextDueDate) return;
    const costText = window.prompt("Custo da prorrogação", "0,00");
    if (costText === null) return;
    const extensionCost = parseCurrencyInput(costText);
    const reason = window.prompt("Motivo da prorrogação", "") ?? "";
    const now = new Date().toISOString();
    const updatedTitle: FinancialTitle = {
      ...title,
      originalDueDate: title.originalDueDate ?? title.dueDate,
      extendedDueDate: dateInputToIso(nextDueDate),
      dueDate: dateInputToIso(nextDueDate),
      extensionCost,
      costReason: reason,
      notes: addUniqueText(
        title.notes,
        `Prorrogado para ${formatDate(dateInputToIso(nextDueDate))}.`,
      ),
    };
    upsertFinancialTitle(updatedTitle);
    if (extensionCost > 0) {
      upsertFinancialTitle({
        id: `fin-ext-${title.id}-${Date.now()}`,
        parentTitleId: title.id,
        orderId: title.orderId,
        orderNumber: title.orderNumber,
        simulationId: title.simulationId,
        simulationNumber: title.simulationNumber,
        client: "Custo de prorrogação",
        titleNumber: `${title.titleNumber}-PROR`,
        type: "payable",
        kind: "extension",
        status: "open",
        dueDate: now,
        amount: extensionCost,
        paidAmount: 0,
        extensionCost,
        costOwner: "Master",
        costReason: reason || "Custo por prorrogação de boleto.",
        paymentMethod: "A definir",
        bankName: title.bankName,
        notes: `Custo de prorrogação vinculado ao título ${title.titleNumber}.`,
        owner: title.owner,
        unit: title.unit,
        createdAt: now,
      });
    }
    toast.success("Prorrogação registrada.");
  };

  const handleCreateReturnOrShortage = () => {
    if (!canFinance) {
      toast.error("Seu perfil não pode abrir devolução/falta.");
      return;
    }
    const kind = window.confirm(
      "Clique OK para Falta de mercadoria. Clique Cancelar para Devolução.",
    )
      ? "shortage"
      : "return";
    const client = window.prompt("Cliente ou responsável", "")?.trim();
    if (!client) return;
    const amountText = window.prompt("Valor a controlar", "0,00");
    if (amountText === null) return;
    const amount = parseCurrencyInput(amountText);
    if (amount <= 0) {
      toast.error("Informe um valor maior que zero.");
      return;
    }
    const costOwner =
      (window.prompt(
        "Quem vai custear? Master, Comercial, Transportadora, Cliente, Fornecedor ou Outro",
        "Master",
      ) as FinancialTitle["costOwner"]) || "Master";
    const reason = window.prompt("Motivo", "") ?? "";
    const now = new Date().toISOString();
    upsertFinancialTitle({
      id: `fin-${kind}-${Date.now()}`,
      client,
      titleNumber: `${kind === "shortage" ? "FALTA" : "DEV"}-${Date.now().toString().slice(-6)}`,
      type: "payable",
      kind,
      status: "open",
      dueDate: now,
      amount,
      paidAmount: 0,
      costOwner,
      costReason: reason,
      paymentMethod: "A definir",
      bankName: "",
      notes: reason || (kind === "shortage" ? "Falta de mercadoria." : "Devolução de mercadoria."),
      owner: auth.user?.name ?? auth.user?.email ?? "Financeiro",
      unit: auth.user?.unit ?? "Todas as unidades",
      createdAt: now,
    });
    toast.success("Controle financeiro criado.");
  };

  const handleGeneratePayables = () => {
    if (ordersWithoutPayables.length === 0) {
      toast.info("Todos os pedidos visíveis já possuem contas a pagar.");
      return;
    }

    let created = 0;
    ordersWithoutPayables.forEach((order) => {
      const titles = createPayableTitlesFromOrder(order, freights);
      titles.forEach((title) => {
        upsertFinancialTitle(title);
        created += 1;
      });
    });

    if (created === 0) {
      toast.info("Nenhuma conta a pagar foi encontrada nos pedidos visíveis.");
      return;
    }

    toast.success("Contas a pagar geradas a partir dos pedidos.");
  };

  const handleGenerateNegotiationPayment = (row: NegotiationPaymentRow) => {
    if (row.payables.length > 0) {
      toast.info("Esta negociação já possui pagamentos gerados.");
      return row.payables;
    }

    const titles = createPreOrderPayableTitlesFromSimulation(row.simulation);
    if (titles.length === 0) {
      toast.info("Nenhum pagamento previsto foi encontrado para esta negociação.");
      return [];
    }

    titles.forEach(upsertFinancialTitle);
    toast.success(`${titles.length} pagamento(s) gerado(s) para ${row.simulation.number}.`);
    return titles;
  };

  // A lista separa o pagamento que libera o pedido das despesas previstas para depois.
  const handlePayNegotiation = (row: NegotiationPaymentRow) => {
    const payables = row.payables.length ? row.payables : handleGenerateNegotiationPayment(row);
    if (!payables.length) return;
    setPaymentListSimulationId(row.simulation.id);
  };

  const openPaymentDialog = (title: FinancialTitle) => {
    if (isCommissionPayable(title)) {
      toast.info("A comissão é paga em Relatórios, depois de fechar o resultado do pedido.");
      return;
    }
    const remainingAmount = getRemainingAmount(title);
    if (remainingAmount <= 0) {
      toast.info("Este título já está totalmente baixado.");
      return;
    }
    setSelectedPaymentTitle(title);
    setPaymentForm({ amount: remainingAmount, proofFile: null });
  };

  const openPaymentProof = async (title: FinancialTitle) => {
    if (!title.proofFilePath) {
      toast.info(`Comprovante registrado sem arquivo: ${title.proofFileName ?? "sem nome"}.`);
      return;
    }
    try {
      const url = await getPaymentProofSignedUrl(title.proofFilePath);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível abrir o comprovante.");
    }
  };

  // Pagamento que permite a simulação virar pedido: exige quitação e comprovante.
  const isNegotiationTitle = Boolean(
    selectedPaymentTitle?.simulationId &&
    !selectedPaymentTitle.orderId &&
    getRequiredPayablesForSimulation(financialTitles, selectedPaymentTitle.simulationId).some(
      (title) => title.id === selectedPaymentTitle.id,
    ),
  );

  const handleRegisterPayment = async () => {
    if (!selectedPaymentTitle) return;
    if (!canFinance) {
      toast.error("Seu perfil não pode registrar baixas.");
      return;
    }

    const title = selectedPaymentTitle;
    const remainingAmount = getRemainingAmount(title);
    const amount = roundCurrency(paymentForm.amount);
    const { proofFile } = paymentForm;
    if (amount <= 0) {
      toast.error("Informe um valor maior que zero.");
      return;
    }
    if (amount > remainingAmount) {
      toast.error("O valor da baixa não pode ser maior que o saldo do título.");
      return;
    }
    if (isNegotiationTitle && amount !== remainingAmount) {
      toast.error("Para liberar o Comercial, pague o saldo completo da negociação.");
      return;
    }
    if (title.type === "payable" && !proofFile) {
      toast.error("Anexe o comprovante do pagamento.");
      return;
    }
    const validationMessage = proofFile ? validatePaymentProofFile(proofFile) : null;
    if (validationMessage) {
      toast.error(validationMessage);
      return;
    }

    setPaymentSubmitting(true);
    try {
      const actor = auth.user?.name ?? auth.user?.email ?? "Financeiro";
      const now = new Date().toISOString();
      const proof = proofFile
        ? await uploadPaymentProofFile({ titleId: title.id, file: proofFile })
        : null;
      const paidAmount = roundCurrency(title.paidAmount + amount);
      const updatedTitle: FinancialTitle = {
        ...title,
        paidAmount,
        paidAt: paidAmount >= title.amount ? now : title.paidAt,
        ...(proof
          ? {
              proofFileName: proof.proofFileName,
              proofFilePath: proof.proofFilePath,
              proofAttachedAt: now,
              proofAttachedBy: actor,
            }
          : {}),
      };
      updatedTitle.status = getFinancialTitleStatus(updatedTitle);
      upsertFinancialTitle(updatedTitle);
      const nextTitles = upsertTitleInMemory(financialTitles, updatedTitle);

      if (title.type === "receivable") {
        const order = orders.find((item) => item.id === title.orderId);
        const relatedTitles = nextTitles.filter(
          (item) => item.orderId === title.orderId && item.type === "receivable",
        );
        if (order) upsertOrder(updateOrderBilling(order, relatedTitles));
      }

      const simulation = isNegotiationTitle
        ? simulations.find((item) => item.id === title.simulationId)
        : undefined;
      if (simulation) {
        const readyForCommercial = areSimulationPayablesPaidWithProof(simulation, nextTitles);
        upsertSimulation({
          ...simulation,
          status: readyForCommercial ? "Aguardando validação comercial" : "Pagamento realizado",
          paymentPaidAt: now,
          paymentPaidBy: actor,
          paymentReceiptFileName: updatedTitle.proofFileName,
          paymentReceiptFilePath: updatedTitle.proofFilePath,
          paymentReceiptAttachedAt: now,
          paymentReceiptAttachedBy: actor,
          paymentAdjustmentReason: undefined,
        });
        addNotification({
          title: readyForCommercial
            ? "Comprovante aguardando validação"
            : "Pagamento parcial da negociação",
          description: readyForCommercial
            ? `${simulation.number}: o Financeiro pagou a negociação. Confira o comprovante e confirme o pedido.`
            : `${simulation.number}: um pagamento foi registrado e ainda falta quitar o restante.`,
          type: readyForCommercial ? "warning" : "info",
          entityType: "simulation",
          entityId: simulation.id,
          targetUserName: simulation.owner,
          targetRole: "Comercial",
        });
        toast.success(
          readyForCommercial
            ? "Pagamento registrado. O Comercial já pode conferir e gerar o pedido."
            : "Pagamento registrado. Ainda falta quitar o restante da negociação.",
        );
        if (readyForCommercial) setPaymentListSimulationId(null);
      } else {
        toast.success(
          title.type === "payable" ? "Pagamento registrado." : "Recebimento registrado.",
        );
      }
      setSelectedPaymentTitle(null);
      setPaymentForm(createEmptyPaymentForm());
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Não foi possível anexar o comprovante.",
      );
    } finally {
      setPaymentSubmitting(false);
    }
  };

  const receivableOrderColumns = buildFinancialOrderColumns(setSelectedReceivableOrderId);
  const payableOrderColumns = buildFinancialOrderColumns(setSelectedPayableOrderId);
  const negotiationPaymentColumns = buildNegotiationPaymentColumns(
    handlePayNegotiation,
    canFinance,
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title={currentView.title}
        description={currentView.description}
        action={
          view === "payable" ? (
            <Button variant="outline" onClick={handleGeneratePayables}>
              <Plus />
              Gerar contas a pagar
            </Button>
          ) : view === "devolucao" ? (
            <Button onClick={handleCreateReturnOrShortage} disabled={!canFinance}>
              <Plus />
              Abrir devolução/falta
            </Button>
          ) : null
        }
      />

      <StatGroup>
        <StatCard
          label="Contas a receber"
          value={formatCurrency(totalReceive)}
          icon={Wallet}
          tone="info"
        />
        <StatCard
          label="Contas a pagar"
          value={formatCurrency(totalPayable)}
          icon={CreditCard}
          tone="warning"
        />
        <StatCard
          label="Vencido"
          value={formatCurrency(overdue)}
          icon={ArrowDownCircle}
          tone="danger"
        />
        <StatCard
          label="Saldo projetado"
          value={formatCurrency(projectedBalance)}
          icon={Banknote}
          tone={projectedBalance >= 0 ? "success" : "danger"}
        />
      </StatGroup>

      <Tabs
        value={view}
        onValueChange={(value) =>
          void navigate({ to: "/financeiro", search: { ver: value as FinanceView } })
        }
        className="space-y-4"
      >
        {/* Com o menu lateral aberto, o submenu do Financeiro já faz esse papel. */}
        {isMobile || menuState === "collapsed" ? (
          <div className="overflow-x-auto pb-1">
            <TabsList>
              {FINANCE_VIEWS.map((item) => (
                <TabsTrigger key={item.value} value={item.value}>
                  {item.title}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
        ) : null}

        <TabsContent value="negotiation-payment">
          <DataTable
            columns={negotiationPaymentColumns}
            data={negotiationPaymentRows}
            emptyTitle="Sem negociações aguardando pagamento"
            emptyDescription="Quando o Gestor aprovar uma proposta, ela aparecerá nesta fila."
          />
        </TabsContent>

        <TabsContent value="billing">
          <DataTable
            columns={buildBillingOrderColumns((order) => setBillingOrderId(order.id), canBilling)}
            data={billableOrders}
            emptyTitle="Sem pedidos para faturar"
            emptyDescription="Quando o Comercial confirmar um pedido, ele aparece nesta fila."
          />
        </TabsContent>

        <TabsContent value="receivable">
          <OrderTitles
            rows={receivableOrderRows}
            columns={receivableOrderColumns}
            selected={selectedReceivableOrderRow}
            onSelect={setSelectedReceivableOrderId}
            paidLabel="Recebido"
            canManage={canFinance}
            onRegisterPayment={openPaymentDialog}
            onOpenProof={openPaymentProof}
            emptyDescription="Não há pedidos com contas a receber para exibir."
          />
        </TabsContent>

        <TabsContent value="payable">
          <OrderTitles
            rows={payableOrderRows}
            columns={payableOrderColumns}
            selected={selectedPayableOrderRow}
            onSelect={setSelectedPayableOrderId}
            paidLabel="Pago"
            canManage={canFinance}
            onRegisterPayment={openPaymentDialog}
            onOpenProof={openPaymentProof}
            emptyDescription="Não há pedidos com contas a pagar para exibir."
          />
        </TabsContent>

        <TabsContent value="boletos">
          <DataTable
            columns={buildBoletoColumns(
              handleAnticipateTitle,
              handleExtendTitle,
              canBilling || canFinance,
            )}
            data={boletoTitles}
            emptyTitle="Sem boletos faturados"
            emptyDescription="Registre o faturamento para gerar boletos/contas a receber."
          />
        </TabsContent>

        <TabsContent value="antecipacao">
          <DataTable
            columns={buildFinancialEventColumns("Custo de antecipação")}
            data={anticipationTitles}
            emptyTitle="Sem antecipações"
            emptyDescription="Use a ação Antecipar em um boleto para registrar custo financeiro."
          />
        </TabsContent>

        <TabsContent value="prorrogacao">
          <DataTable
            columns={buildFinancialEventColumns("Custo de prorrogação")}
            data={extensionTitles}
            emptyTitle="Sem prorrogações"
            emptyDescription="Use a ação Prorrogar em um boleto ou título para registrar o custo."
          />
        </TabsContent>

        <TabsContent value="devolucao">
          <DataTable
            columns={buildFinancialEventColumns("Responsável pelo custo")}
            data={adjustmentTitles}
            emptyTitle="Sem devoluções ou faltas"
            emptyDescription="Abra um controle quando houver devolução, falta ou diferença de mercadoria."
          />
        </TabsContent>
      </Tabs>

      <Card className="shadow-card">
        <CardHeader>
          <CardTitle>Fluxo de caixa</CardTitle>
        </CardHeader>
        <CardContent className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={cashflow} margin={{ left: 8, right: 12, top: 12, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" vertical={false} />
              <XAxis
                dataKey="month"
                stroke="var(--color-muted-foreground)"
                tickLine={false}
                axisLine={false}
                tick={{ fontSize: 12 }}
              />
              <YAxis
                stroke="var(--color-muted-foreground)"
                tickFormatter={(v) => formatCompactCurrency(v as number)}
                tickLine={false}
                axisLine={false}
                tick={{ fontSize: 12 }}
                width={72}
              />
              <Tooltip
                cursor={{ fill: "color-mix(in oklab, var(--color-chart-1) 8%, transparent)" }}
                formatter={(v) => formatCurrency(Number(v))}
                contentStyle={{
                  background: "var(--color-card)",
                  color: "var(--color-card-foreground)",
                  borderRadius: 12,
                  border: "1px solid var(--color-border)",
                  boxShadow: "var(--shadow-elevated)",
                }}
              />
              <Legend
                iconType="circle"
                wrapperStyle={{
                  fontSize: 12,
                  color: "var(--color-muted-foreground)",
                  paddingTop: 8,
                }}
              />
              <Bar
                dataKey="entradas"
                name="Entradas"
                radius={[8, 8, 0, 0]}
                fill="var(--color-chart-1)"
                animationDuration={800}
              />
              <Bar
                dataKey="saidas"
                name="Saídas"
                radius={[8, 8, 0, 0]}
                fill="var(--color-chart-2)"
                animationDuration={800}
              />
            </BarChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>

      <BillingDialog order={billingOrder} onClose={() => setBillingOrderId(null)} />

      <Dialog
        open={Boolean(paymentListSimulationId)}
        onOpenChange={(open) => {
          if (open) return;
          setPaymentListSimulationId(null);
        }}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Pagamento da negociação</DialogTitle>
            <DialogDescription>
              Pague a mercadoria e anexe o comprovante. As outras despesas não travam o pedido.
            </DialogDescription>
          </DialogHeader>
          {(() => {
            const row = negotiationPaymentRows.find(
              (item) => item.simulation.id === paymentListSimulationId,
            );
            if (!row) {
              return (
                <p className="text-sm text-muted-foreground">
                  Nenhum lançamento a pagar encontrado para esta negociação.
                </p>
              );
            }
            const requiredIds = new Set(row.payables.map((title) => title.id));
            const otherPayables = row.allPayables.filter((title) => !requiredIds.has(title.id));
            return (
              <div className="max-h-[60vh] space-y-4 overflow-y-auto pr-1 text-sm">
                <p className="text-muted-foreground">
                  {row.simulation.number} • {row.simulation.client}
                </p>
                <section className="space-y-2">
                  <h3 className="font-semibold">Pagar agora para virar pedido</h3>
                  {row.payables.map((title) => {
                    const settled = getRemainingAmount(title) <= 0;
                    return (
                      <div
                        key={title.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/40 bg-primary-soft p-3"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold">
                            {getPayableTypeLabel(title)}: {formatCurrency(title.amount)}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {title.client} • vence em {formatDate(title.dueDate)}
                          </p>
                        </div>
                        <Button
                          size="sm"
                          disabled={settled}
                          onClick={() => openPaymentDialog(title)}
                        >
                          <CheckCircle2 />
                          {settled ? "Pago" : "Pagar e anexar comprovante"}
                        </Button>
                      </div>
                    );
                  })}
                </section>
                {otherPayables.length > 0 ? (
                  <section className="space-y-2">
                    <h3 className="font-semibold">Previsto para depois</h3>
                    <p className="text-xs text-muted-foreground">
                      Estas despesas vão para Contas a pagar quando a simulação virar pedido.
                    </p>
                    <ul className="divide-y divide-border rounded-lg border border-border">
                      {otherPayables.map((title) => (
                        <li key={title.id} className="flex justify-between gap-3 px-3 py-2">
                          <span>{getPayableTypeLabel(title)}</span>
                          <span className="tabular-nums">
                            {formatCurrency(title.amount)}
                            {title.status === "paid" ? " (pago)" : ""}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}
              </div>
            );
          })()}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPaymentListSimulationId(null)}>
              Fechar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(selectedPaymentTitle)}
        onOpenChange={(open) => {
          if (open || paymentSubmitting) return;
          setSelectedPaymentTitle(null);
          setPaymentForm(createEmptyPaymentForm());
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {selectedPaymentTitle?.type === "receivable"
                ? "Registrar recebimento"
                : isNegotiationTitle
                  ? "Registrar pagamento da negociação"
                  : "Registrar pagamento"}
            </DialogTitle>
            <DialogDescription>
              {isNegotiationTitle
                ? "Anexe o comprovante. O Comercial confere e transforma a simulação em pedido."
                : "Informe o valor baixado e anexe o comprovante."}
            </DialogDescription>
          </DialogHeader>

          {selectedPaymentTitle ? (
            <div className="space-y-4">
              <div className="rounded-md border border-border bg-card/60 p-3 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground">
                    {selectedPaymentTitle.type === "receivable" ? "Cliente" : "Favorecido"}
                  </span>
                  <strong>{selectedPaymentTitle.client}</strong>
                </div>
                <div className="mt-2 flex items-center justify-between gap-3">
                  <span className="text-muted-foreground">Pedido/Simulação</span>
                  <strong>
                    {selectedPaymentTitle.orderNumber ??
                      selectedPaymentTitle.simulationNumber ??
                      "-"}
                  </strong>
                </div>
                <div className="mt-2 flex items-center justify-between gap-3">
                  <span className="text-muted-foreground">Documento</span>
                  <strong>{selectedPaymentTitle.titleNumber}</strong>
                </div>
                <div className="mt-2 flex items-center justify-between gap-3">
                  <span className="text-muted-foreground">Saldo</span>
                  <strong>{formatCurrency(getRemainingAmount(selectedPaymentTitle))}</strong>
                </div>
              </div>

              <label className="block space-y-1 text-sm font-medium">
                <span>Valor da baixa</span>
                <CurrencyInput
                  value={paymentForm.amount}
                  onValueChange={(amount) => setPaymentForm((current) => ({ ...current, amount }))}
                />
                {isNegotiationTitle ? (
                  <span className="block text-xs text-muted-foreground">
                    Aqui o pagamento precisa quitar o saldo completo.
                  </span>
                ) : null}
              </label>

              <label className="block space-y-1 text-sm font-medium">
                <span>
                  Comprovante{selectedPaymentTitle.type === "receivable" ? " (opcional)" : ""}
                </span>
                <Input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                  onChange={(event) => {
                    const file = event.target.files?.[0] ?? null;
                    setPaymentForm((current) => ({ ...current, proofFile: file }));
                  }}
                />
                <span className="block text-xs text-muted-foreground">
                  PDF, JPG ou PNG até 10 MB.
                </span>
              </label>

              {paymentForm.proofFile ? (
                <div className="rounded-md border border-border bg-muted/40 p-3 text-sm">
                  <span className="text-muted-foreground">Arquivo selecionado: </span>
                  <strong>{paymentForm.proofFile.name}</strong>
                </div>
              ) : null}
            </div>
          ) : null}

          <DialogFooter>
            <Button
              variant="outline"
              disabled={paymentSubmitting}
              onClick={() => {
                setSelectedPaymentTitle(null);
                setPaymentForm(createEmptyPaymentForm());
              }}
            >
              Cancelar
            </Button>
            <Button disabled={paymentSubmitting} onClick={handleRegisterPayment}>
              <FileCheck2 />
              {paymentSubmitting ? "Registrando..." : "Confirmar baixa"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function buildBoletoColumns(
  onAnticipate: (title: FinancialTitle) => void,
  onExtend: (title: FinancialTitle) => void,
  canManage: boolean,
): DataColumn<FinancialTitle>[] {
  return [
    { key: "doc", header: "Boleto/NF", cell: (row) => row.titleNumber },
    { key: "client", header: "Cliente", cell: (row) => row.client },
    { key: "order", header: "Pedido", cell: (row) => row.orderNumber ?? "-" },
    { key: "due", header: "Vencimento", cell: (row) => formatDate(row.dueDate) },
    {
      key: "amount",
      header: "Valor",
      className: "text-right",
      cell: (row) => formatCurrency(row.amount),
    },
    {
      key: "bank",
      header: "Banco",
      cell: (row) => row.bankName || "-",
    },
    {
      key: "status",
      header: "Status",
      cell: (row) => <StatusBadge status={getStatusLabel(row.status)} />,
    },
    {
      key: "actions",
      header: "",
      className: "text-right",
      cell: (row) => (
        <div className="flex justify-end gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={!canManage || row.status === "paid" || row.status === "cancelled"}
            onClick={(event) => {
              event.stopPropagation();
              onAnticipate(row);
            }}
          >
            Antecipar
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!canManage || row.status === "paid" || row.status === "cancelled"}
            onClick={(event) => {
              event.stopPropagation();
              onExtend(row);
            }}
          >
            Prorrogar
          </Button>
        </div>
      ),
    },
  ];
}

function buildFinancialEventColumns(extraLabel: string): DataColumn<FinancialTitle>[] {
  return [
    { key: "doc", header: "Documento", cell: (row) => row.titleNumber },
    { key: "client", header: "Favorecido/Cliente", cell: (row) => row.client },
    {
      key: "ref",
      header: "Referência",
      cell: (row) => row.orderNumber ?? row.simulationNumber ?? row.parentTitleId ?? "-",
    },
    { key: "due", header: "Vencimento", cell: (row) => formatDate(row.dueDate) },
    {
      key: "amount",
      header: "Valor",
      className: "text-right",
      cell: (row) => formatCurrency(row.amount),
    },
    {
      key: "extra",
      header: extraLabel,
      cell: (row) =>
        row.costOwner ??
        (row.anticipationCost ? formatCurrency(row.anticipationCost) : undefined) ??
        (row.extensionCost ? formatCurrency(row.extensionCost) : undefined) ??
        "-",
    },
    {
      key: "status",
      header: "Status",
      cell: (row) => <StatusBadge status={getStatusLabel(row.status)} />,
    },
  ];
}

type NegotiationPaymentRow = {
  simulation: Simulation;
  /** Todos os títulos previstos da simulação, inclusive os que não travam o pedido. */
  allPayables: FinancialTitle[];
  /** Só o que precisa ser pago para a simulação virar pedido. */
  payables: FinancialTitle[];
  amount: number;
  paidAmount: number;
  remainingAmount: number;
  dueDate?: string;
  proofStatus: string;
  status: string;
};

type FinancialOrderRow = {
  order: Order;
  titles: FinancialTitle[];
  amount: number;
  paidAmount: number;
  remainingAmount: number;
  openTitles: number;
  status: string;
};

function buildFinancialOrderRows(orders: Order[], titles: FinancialTitle[]): FinancialOrderRow[] {
  return orders
    .map((order) => {
      const orderTitles = titles.filter(
        (title) => title.orderId === order.id && title.status !== "cancelled",
      );
      const amount = roundCurrency(orderTitles.reduce((sum, title) => sum + title.amount, 0));
      const paidAmount = roundCurrency(
        orderTitles.reduce((sum, title) => sum + Math.min(title.paidAmount, title.amount), 0),
      );
      const remainingAmount = Math.max(0, roundCurrency(amount - paidAmount));
      const openTitles = orderTitles.filter(
        (title) => title.status !== "paid" && title.status !== "cancelled",
      ).length;

      return {
        order,
        titles: orderTitles,
        amount,
        paidAmount,
        remainingAmount,
        openTitles,
        status: openTitles === 0 && orderTitles.length > 0 ? "Quitado" : "Em aberto",
      };
    })
    .filter((row) => row.titles.length > 0);
}

function buildFinancialOrderColumns(
  onSelect: (orderId: string) => void,
): DataColumn<FinancialOrderRow>[] {
  return [
    {
      key: "order",
      header: "Pedido",
      cell: (row) => (
        <div>
          <p className="whitespace-nowrap font-semibold text-foreground">{row.order.number}</p>
          <p className="text-xs text-muted-foreground">{row.order.client}</p>
        </div>
      ),
    },
    {
      key: "amount",
      header: "Valor previsto",
      className: "text-right",
      cell: (row) => <span className="font-medium">{formatCurrency(row.amount)}</span>,
    },
    {
      key: "paid",
      header: "Baixado",
      className: "hidden text-right sm:table-cell",
      cell: (row) => formatCurrency(row.paidAmount),
    },
    {
      key: "remaining",
      header: "Saldo",
      className: "text-right",
      cell: (row) => <span className="font-medium">{formatCurrency(row.remainingAmount)}</span>,
    },
    {
      key: "status",
      header: "Status",
      cell: (row) => (
        <div>
          <StatusBadge status={row.status} />
          <p className="mt-1 whitespace-nowrap text-xs text-muted-foreground">
            {row.openTitles} de {row.titles.length} em aberto
          </p>
        </div>
      ),
    },
    {
      key: "actions",
      header: "",
      className: "text-right",
      cell: (row) => (
        <Button
          size="icon"
          variant="ghost"
          className="h-8 w-8"
          aria-label={`Ver contas de ${row.order.number}`}
          onClick={(event) => {
            event.stopPropagation();
            onSelect(row.order.id);
          }}
        >
          <ChevronRight />
        </Button>
      ),
    },
  ];
}

function buildNegotiationPaymentColumns(
  onPay: (row: NegotiationPaymentRow) => void,
  canManage: boolean,
): DataColumn<NegotiationPaymentRow>[] {
  return [
    {
      key: "number",
      header: "Negociação",
      cell: (row) => (
        <div>
          <p className="font-semibold text-foreground">{row.simulation.number}</p>
          <p className="text-xs text-muted-foreground">{row.simulation.supplier}</p>
        </div>
      ),
    },
    { key: "client", header: "Cliente", cell: (row) => row.simulation.client },
    { key: "owner", header: "Comercial", cell: (row) => row.simulation.owner },
    {
      key: "due",
      header: "Vencimento",
      cell: (row) => (row.dueDate ? formatDate(row.dueDate) : "-"),
    },
    {
      key: "value",
      header: "Pagar ao fornecedor",
      className: "text-right",
      cell: (row) => <span className="font-medium">{formatCurrency(row.amount)}</span>,
    },
    {
      key: "paid",
      header: "Pago",
      className: "text-right",
      cell: (row) => formatCurrency(row.paidAmount),
    },
    {
      key: "remaining",
      header: "Saldo",
      className: "text-right",
      cell: (row) => <span className="font-medium">{formatCurrency(row.remainingAmount)}</span>,
    },
    {
      key: "proof",
      header: "Comprovante",
      cell: (row) => row.proofStatus,
    },
    {
      key: "status",
      header: "Status",
      cell: (row) => <StatusBadge status={row.status} />,
    },
    {
      key: "actions",
      header: "",
      className: "text-right",
      cell: (row) => (
        <Button
          size="sm"
          variant="outline"
          disabled={!canManage || (row.remainingAmount <= 0 && row.payables.length > 0)}
          onClick={(event) => {
            event.stopPropagation();
            onPay(row);
          }}
        >
          <CheckCircle2 />
          Fazer pagamento
        </Button>
      ),
    },
  ];
}

// Deriva um rótulo de "tipo" do lançamento a partir do número do título (sufixo
// após "PAG-") para exibir no modal "Fazer pagamento".
function getPayableTypeLabel(title: FinancialTitle): string {
  const suffix = title.titleNumber.split("PAG-")[1]?.toUpperCase() ?? "";
  const map: Record<string, string> = {
    MERC: "Mercadoria",
    FRETE: "Frete",
    COMISSAO: "Comissão",
    "CUSTO-NF": "Custo NF",
    "CUSTO-FISCAL": "Custo fiscal",
    FINANCEIRO: "Financeiro",
    SEGURO: "Seguro",
    STRINT: "STRINT",
    "PIS-E-COFINS": "PIS/COFINS",
    IMPOSTOS: "Impostos",
    COMPLEMENTO: "Complemento",
    "CHAPA-DESCARGA": "Chapa/Descarga",
    OUTROS: "Outros",
    PALLETS: "Pallets",
    TRIBUTOS: "Tributos",
  };
  if (map[suffix]) return map[suffix];
  if (suffix.startsWith("MERC")) return "Mercadoria";
  return "Conta a pagar";
}

function buildNegotiationPaymentRow(
  simulation: Simulation,
  allPayables: FinancialTitle[],
): NegotiationPaymentRow {
  const payables = getRequiredPayablesForSimulation(allPayables, simulation.id);
  const referencePayables = payables.length
    ? payables
    : getRequiredPayablesForSimulation(
        createPreOrderPayableTitlesFromSimulation(simulation),
        simulation.id,
      );
  const amount = roundCurrency(referencePayables.reduce((sum, title) => sum + title.amount, 0));
  const paidAmount = roundCurrency(
    payables.reduce((sum, title) => sum + Math.min(title.paidAmount, title.amount), 0),
  );
  const remainingAmount = Math.max(0, roundCurrency(amount - paidAmount));
  const sortedDueDates = referencePayables
    .map((title) => title.dueDate)
    .filter(Boolean)
    .sort((a, b) => new Date(a).getTime() - new Date(b).getTime());
  const proofCount = payables.filter(hasPaymentProof).length;
  const paidCount = payables.filter((title) => title.status === "paid").length;
  const status =
    payables.length === 0
      ? "Aguardando pagamento"
      : remainingAmount <= 0 && proofCount === payables.length
        ? "Aguardando validação comercial"
        : paidCount > 0
          ? "Pagamento realizado"
          : "Aguardando pagamento";

  return {
    simulation,
    allPayables,
    payables,
    amount,
    paidAmount,
    remainingAmount,
    dueDate: sortedDueDates[0],
    proofStatus:
      payables.length === 0 ? "Pendente" : `${proofCount}/${payables.length} comprovante(s)`,
    status,
  };
}

type PaymentForm = {
  amount: number;
  proofFile: File | null;
};

function buildBillingOrderColumns(
  onSelect: (order: Order) => void,
  canManage: boolean,
): DataColumn<Order>[] {
  return [
    {
      key: "number",
      header: "Pedido",
      cell: (order) => <span className="font-semibold text-foreground">{order.number}</span>,
    },
    { key: "client", header: "Cliente", cell: (order) => order.client },
    {
      key: "value",
      header: "Valor",
      className: "text-right",
      cell: (order) => <span className="font-medium">{formatCurrency(order.totalValue)}</span>,
    },
    {
      key: "billing",
      header: "Faturado",
      cell: (order) => (
        <div className="w-32 space-y-1">
          <div className="flex items-center justify-between text-xs">
            <span>{order.billingProgress}%</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary"
              style={{ width: `${order.billingProgress}%` }}
            />
          </div>
        </div>
      ),
    },
    { key: "status", header: "Status", cell: (order) => <StatusBadge status={order.status} /> },
    {
      key: "actions",
      header: "",
      className: "text-right",
      cell: (order) => (
        <Button
          size="sm"
          disabled={!canManage}
          onClick={(event) => {
            event.stopPropagation();
            onSelect(order);
          }}
        >
          <ReceiptText />
          Registrar NF
        </Button>
      ),
    },
  ];
}

/** Pedidos à esquerda e, ao lado, as contas do pedido escolhido. */
function OrderTitles({
  rows,
  columns,
  selected,
  onSelect,
  paidLabel,
  canManage,
  onRegisterPayment,
  onOpenProof,
  emptyDescription,
}: {
  rows: FinancialOrderRow[];
  columns: DataColumn<FinancialOrderRow>[];
  selected: FinancialOrderRow | null;
  onSelect: (orderId: string) => void;
  paidLabel: string;
  canManage: boolean;
  onRegisterPayment: (title: FinancialTitle) => void;
  onOpenProof: (title: FinancialTitle) => void;
  emptyDescription: string;
}) {
  if (!selected) {
    return <EmptyState title="Sem pedidos" description={emptyDescription} />;
  }
  const remaining = rows.reduce((sum, row) => sum + row.remainingAmount, 0);

  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
      <Card className="min-w-0">
        <CardContent className="p-4">
          <DataTable
            columns={columns}
            data={rows}
            onRowClick={(row) => onSelect(row.order.id)}
            isRowSelected={(row) => row.order.id === selected.order.id}
            emptyTitle="Sem pedidos"
            emptyDescription={emptyDescription}
          />
          <p className="mt-3 flex flex-wrap justify-between gap-2 border-t border-border px-3 pt-4 text-sm text-muted-foreground">
            <span>
              {rows.length} {rows.length === 1 ? "pedido" : "pedidos"}
            </span>
            <span>
              Saldo <strong className="text-foreground">{formatCurrency(remaining)}</strong>
            </span>
          </p>
        </CardContent>
      </Card>

      <Card className="xl:sticky xl:top-20">
        <CardHeader className="pb-2">
          <CardTitle>{selected.order.number}</CardTitle>
          <p className="text-[13px] text-muted-foreground">
            {selected.order.client} · {selected.order.owner}
          </p>
        </CardHeader>
        <CardContent className="divide-y divide-border">
          {selected.titles.map((title) => {
            const closed = title.status === "paid" || title.status === "cancelled";
            return (
              <div key={title.id} className="space-y-2.5 py-4 last:pb-0">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[15px] font-semibold leading-5">
                      {title.type === "payable" ? getPayableTypeLabel(title) : title.titleNumber}
                    </p>
                    <p className="break-words text-[13px] text-muted-foreground">
                      {title.type === "payable" ? `${title.titleNumber} · ` : ""}
                      {title.client}
                    </p>
                    <p className="text-[13px] text-muted-foreground">
                      Vence em {formatDate(title.dueDate)}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-[15px] font-semibold tabular-nums leading-5">
                      {formatCurrency(title.amount)}
                    </p>
                    {title.paidAmount > 0 && title.status !== "paid" ? (
                      <p className="text-[13px] tabular-nums text-muted-foreground">
                        {paidLabel} {formatCurrency(title.paidAmount)}
                        <br />
                        Falta {formatCurrency(getRemainingAmount(title))}
                      </p>
                    ) : null}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={getStatusLabel(title.status)} />
                  <span className="ml-auto flex gap-2">
                    {hasPaymentProof(title) ? (
                      <Button size="sm" variant="ghost" onClick={() => onOpenProof(title)}>
                        <Paperclip />
                        Comprovante
                      </Button>
                    ) : null}
                    {closed ? null : (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!canManage}
                        onClick={() => onRegisterPayment(title)}
                      >
                        Dar baixa
                      </Button>
                    )}
                  </span>
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>
    </div>
  );
}

function updateOrderBilling(order: Order, titles: FinancialTitle[]): Order {
  // Baixar um recebimento só atualiza o progresso; a etapa do pedido não muda.
  const billingProgress = calculateBillingProgress(titles, order.totalValue);
  return {
    ...order,
    // Não reabre um pedido cujo saldo foi encerrado como desconto no faturamento.
    billingProgress: Math.max(order.billingProgress, billingProgress),
  };
}

function createEmptyPaymentForm(): PaymentForm {
  return {
    amount: 0,
    proofFile: null,
  };
}

function upsertTitleInMemory(titles: FinancialTitle[], title: FinancialTitle) {
  const exists = titles.some((item) => item.id === title.id);
  if (exists) return titles.map((item) => (item.id === title.id ? title : item));
  return [title, ...titles];
}

function dateInputToIso(value: string) {
  if (!value) return new Date().toISOString();
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

function toDateInput(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
}

function formatCurrencyInput(value: number) {
  return roundCurrency(value).toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function addUniqueText(current: string, value: string) {
  if (current.includes(value)) return current;
  return current ? `${current} ${value}` : value;
}

function getRemainingAmount(title: FinancialTitle) {
  return Math.max(0, roundCurrency(title.amount - title.paidAmount));
}

function parseCurrencyInput(value: string) {
  const normalized = value
    .trim()
    .replace(/\s/g, "")
    .replace(/[R$]/g, "")
    .replace(/\./g, "")
    .replace(",", ".");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? roundCurrency(parsed) : 0;
}

function roundCurrency(value: number) {
  return Math.round(value * 100) / 100;
}

function buildCashflow(titles: FinancialTitle[]) {
  const byMonth = new Map<string, { month: string; entradas: number; saidas: number }>();
  titles.forEach((title) => {
    if (title.status === "cancelled") return;
    const date = parseISO(title.dueDate);
    const month = Number.isNaN(date.getTime())
      ? "Sem data"
      : new Intl.DateTimeFormat("pt-BR", { month: "short" }).format(date).replace(".", "");
    const current = byMonth.get(month) ?? { month, entradas: 0, saidas: 0 };
    if (title.type === "payable") {
      current.saidas += title.status === "paid" ? title.paidAmount : title.amount;
    } else {
      current.entradas += title.status === "paid" ? title.paidAmount : title.amount;
    }
    byMonth.set(month, current);
  });

  return Array.from(byMonth.values()).slice(0, 6);
}
