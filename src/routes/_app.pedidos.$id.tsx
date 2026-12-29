import { useEffect, useState } from "react";
import { createFileRoute, Link, useParams } from "@tanstack/react-router";
import { ArrowLeft, Download, FileText, PackageCheck, Printer } from "lucide-react";
import { PageHeader } from "@/components/app/page-header";
import { StatusBadge } from "@/components/app/status-badge";
import { Timeline } from "@/components/app/timeline";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAppContext } from "@/features/app/app-context";
import { BillingDialog } from "@/features/finance/billing-dialog";
import {
  getOrderBillingLabel,
  getOrderFreightLabel,
  getOrderGeneralLabel,
} from "@/features/orders/orderStatus";
import {
  fetchDriverAccessSummary,
  getDeliveryProofSignedUrl,
  type DriverAccessSummary,
} from "@/lib/driverTracking";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/format";
import { hasPermission } from "@/lib/permissions";
import { filterOrdersForUser } from "@/lib/visibility";
import { toast } from "sonner";
import { NegotiationWalletSection } from "@/features/negotiation-wallets-ui";

export const Route = createFileRoute("/_app/pedidos/$id")({
  component: OrderDetailPage,
});

function OrderDetailPage() {
  const { id } = useParams({ from: "/_app/pedidos/$id" });
  const {
    auth,
    orders,
    freights,
    financialTitles,
    realizedResults,
    negotiationWallets,
    opportunityPools,
    upsertNegotiationWallet,
    transferNegotiationWalletToPool,
  } = useAppContext();
  const [billingOpen, setBillingOpen] = useState(false);
  const [driverSummary, setDriverSummary] = useState<DriverAccessSummary | null>(null);
  const orderFreight = freights.find((freight) => freight.orderId === id);
  const orderFreightId = orderFreight?.id;
  useEffect(() => {
    if (!orderFreight) {
      setDriverSummary(null);
      return;
    }
    let active = true;
    fetchDriverAccessSummary(orderFreight)
      .then((summary) => {
        if (active) setDriverSummary(summary);
      })
      .catch(() => {
        if (active) setDriverSummary(null);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderFreightId]);
  const order = filterOrdersForUser(orders, auth.user).find((o) => o.id === id);
  if (!order) {
    return (
      <div className="space-y-6">
        <Button asChild variant="ghost" size="sm">
          <Link to="/pedidos">
            <ArrowLeft /> Voltar
          </Link>
        </Button>
        <p className="text-muted-foreground">Pedido não encontrado.</p>
      </div>
    );
  }
  const orderReceivables = financialTitles.filter(
    (title) => title.orderId === order.id && title.type === "receivable",
  );
  const billedAmount = orderReceivables
    .filter((title) => title.status !== "cancelled")
    .reduce((sum, title) => sum + title.amount, 0);
  const receivedAmount = orderReceivables.reduce((sum, title) => sum + title.paidAmount, 0);
  // O registro de faturamento é responsabilidade do Financeiro/Faturamento/Admin.
  // O Comercial e o Frete apenas visualizam o status; não executam o faturamento.
  const canRegisterBilling = hasPermission(auth.user, "orders:invoice");
  const orderIsInBillingStage =
    order.status === "Pedido confirmado" ||
    order.status === "Frete liberado" ||
    order.status === "Aguardando frete" ||
    order.status === "Aguardando faturamento" ||
    order.status === "Em faturamento";
  const canBillOrder = canRegisterBilling && orderIsInBillingStage;
  const wallet = negotiationWallets.find((item) => item.orderId === order.id);
  const realizedResult = realizedResults.find((item) => item.orderId === order.id);
  const opportunityPool =
    opportunityPools.find((item) => item.organizationId === wallet?.organizationId) ??
    opportunityPools[0];

  const handleOpenBilling = () => {
    if (!canBillOrder || order.billingProgress >= 100) {
      toast.info("Este pedido já saiu da etapa de faturamento.");
      return;
    }

    setBillingOpen(true);
  };

  async function openDriverProof(path: string) {
    try {
      const url = await getDeliveryProofSignedUrl(path);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível abrir o comprovante.");
    }
  }

  return (
    <div className="space-y-6">
      <Button asChild variant="ghost" size="sm" className="w-fit">
        <Link to="/pedidos">
          <ArrowLeft /> Voltar para pedidos
        </Link>
      </Button>

      <PageHeader
        title={order.number}
        description={`${order.client} • ${order.origin} → ${order.destination}`}
        action={
          <>
            <Button variant="outline">
              <Printer /> Imprimir
            </Button>
            <Button variant="outline">
              <Download /> Exportar PDF
            </Button>
            {canBillOrder && order.billingProgress < 100 ? (
              <Button onClick={handleOpenBilling}>
                <FileText /> Registrar faturamento/NF
              </Button>
            ) : null}
          </>
        }
      />

      <BillingDialog order={billingOpen ? order : null} onClose={() => setBillingOpen(false)} />

      <div className="flex flex-wrap items-center gap-3">
        {/* Um pedido tem três situações próprias: geral, frete e faturamento. */}
        <StatusBadge status={getOrderGeneralLabel(order)} />
        <Badge variant="outline" className="rounded-full">
          Frete: {getOrderFreightLabel(order)}
        </Badge>
        <Badge variant="outline" className="rounded-full text-muted-foreground">
          Faturamento: {getOrderBillingLabel(order)}
        </Badge>
        <Badge variant="outline" className="rounded-full">
          Prioridade: {order.priority}
        </Badge>
        <Badge variant="outline" className="rounded-full">
          Pagamento: {order.paymentTerms}
        </Badge>
      </div>

      <NegotiationWalletSection
        wallet={wallet}
        realizedResult={realizedResult}
        pool={opportunityPool}
        user={auth.user}
        onChange={upsertNegotiationWallet}
        onTransfer={transferNegotiationWalletToPool}
      />

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <Card className="shadow-card">
            <CardHeader>
              <CardTitle>Resumo do pedido</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 md:grid-cols-3">
              <Info label="Responsável" value={order.owner} />
              <Info label="Unidade" value={order.unit} />
              <Info label="Valor total" value={formatCurrency(order.totalValue)} highlight />
              <Info label="Data do pedido" value={formatDateTime(order.date)} />
              <Info label="Previsão de entrega" value={formatDateTime(order.expectedDelivery)} />
              <Info label="Status logístico" value={order.logisticsStatus} />
            </CardContent>
          </Card>

          <Card className="shadow-card">
            <CardHeader>
              <CardTitle>Produtos</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Produto</TableHead>
                    <TableHead className="text-right">Caixas</TableHead>
                    <TableHead className="text-right">Un/Cx</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                    <TableHead className="text-right">Valor un.</TableHead>
                    <TableHead className="text-right">Subtotal</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {order.products.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell>{p.product}</TableCell>
                      <TableCell className="text-right">{p.boxes}</TableCell>
                      <TableCell className="text-right">{p.unitsPerBox}</TableCell>
                      <TableCell className="text-right">{p.quantityTotal}</TableCell>
                      <TableCell className="text-right">{formatCurrency(p.saleUnit)}</TableCell>
                      <TableCell className="text-right font-medium">
                        {formatCurrency(p.saleUnit * p.quantityTotal)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card className="shadow-card">
            <CardHeader>
              <CardTitle>Faturamento</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 md:grid-cols-3">
              <Info label="NF principal" value={order.invoiceNumber ?? "Não faturado"} />
              <Info label="Valor faturado" value={formatCurrency(billedAmount)} highlight />
              <Info label="Valor recebido" value={formatCurrency(receivedAmount)} />
              <Info
                label="Emissão"
                value={order.invoiceIssuedAt ? formatDate(order.invoiceIssuedAt) : "-"}
              />
              <Info
                label="Vencimento"
                value={order.billingDueDate ? formatDate(order.billingDueDate) : "-"}
              />
              <Info label="Faturado por" value={order.billedBy ?? "-"} />
              <div className="md:col-span-3">
                <p className="text-xs text-muted-foreground">Observação</p>
                <p className="mt-1 font-medium text-foreground">
                  {order.billingNotes || "Sem observação registrada."}
                </p>
              </div>
            </CardContent>
          </Card>

          <Card className="shadow-card">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <PackageCheck className="h-4 w-4 text-primary" /> Entrega e comprovante
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {(() => {
                const proof = driverSummary?.proofs?.[0];
                const completedEvent = driverSummary?.events?.find(
                  (event) => event.eventType === "completed",
                );
                const receiverEvent = driverSummary?.events?.find((event) => event.receiverName);
                const delivered = order.status === "Entregue" || Boolean(proof);
                if (!orderFreight) {
                  return (
                    <p className="text-sm text-muted-foreground">
                      Frete ainda não gerado para este pedido.
                    </p>
                  );
                }
                return (
                  <div className="grid gap-3 md:grid-cols-2">
                    <Info
                      label="Situação"
                      value={delivered ? "Entrega comprovada" : "Em andamento"}
                      highlight={delivered}
                    />
                    <Info
                      label="Data da entrega"
                      value={
                        completedEvent
                          ? formatDateTime(completedEvent.occurredAt)
                          : driverSummary?.completedAt
                            ? formatDateTime(driverSummary.completedAt)
                            : "-"
                      }
                    />
                    <Info label="Recebedor" value={receiverEvent?.receiverName ?? "-"} />
                    <div className="flex items-end">
                      {proof ? (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void openDriverProof(proof.filePath)}
                        >
                          <FileText className="h-4 w-4" /> Ver canhoto ({proof.fileName})
                        </Button>
                      ) : (
                        <span className="text-sm text-muted-foreground">
                          Canhoto ainda não anexado.
                        </span>
                      )}
                    </div>
                  </div>
                );
              })()}
              {driverSummary?.events?.some((event) => event.eventType === "occurrence") ? (
                <div className="rounded-lg border border-warning/40 bg-warning-soft/30 p-3">
                  <p className="text-xs font-semibold text-warning">Ocorrências registradas</p>
                  <ul className="mt-1 space-y-1 text-xs text-muted-foreground">
                    {driverSummary.events
                      .filter((event) => event.eventType === "occurrence")
                      .map((event) => (
                        <li key={event.id}>
                          {event.occurrenceType || "Ocorrência"}
                          {event.notes ? ` — ${event.notes}` : ""} ({formatDate(event.occurredAt)})
                        </li>
                      ))}
                  </ul>
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card className="shadow-card">
            <CardHeader>
              <CardTitle>Documentos e anotações</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3 md:grid-cols-2">
              <div>
                <p className="mb-2 text-sm font-medium text-foreground">Documentos</p>
                <ul className="space-y-1 text-sm text-muted-foreground">
                  {order.documents.map((doc) => (
                    <li key={doc} className="flex items-center gap-2">
                      <FileText className="h-4 w-4 text-primary" />
                      {doc}
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="mb-2 text-sm font-medium text-foreground">Anotações</p>
                <ul className="space-y-1 text-sm text-muted-foreground">
                  {order.notes.map((note, i) => (
                    <li key={i}>• {note}</li>
                  ))}
                </ul>
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <Card className="shadow-card">
            <CardHeader>
              <CardTitle>Progresso</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <Bar label="Faturamento" value={order.billingProgress} />
              <Bar label="Entrega" value={order.deliveryProgress} />
            </CardContent>
          </Card>

          <Card className="shadow-card">
            <CardHeader>
              <CardTitle>Linha do tempo</CardTitle>
            </CardHeader>
            <CardContent>
              <Timeline items={order.timeline} />
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Info({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p
        className={`mt-1 ${highlight ? "text-lg font-semibold text-foreground" : "font-medium text-foreground"}`}
      >
        {value}
      </p>
    </div>
  );
}

function Bar({ label, value }: { label: string; value: number }) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-sm">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-medium">{value}%</span>
      </div>
      <Progress value={value} className="h-2" />
    </div>
  );
}
