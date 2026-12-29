import { useEffect, useState } from "react";
import { FileCheck2 } from "lucide-react";
import { toast } from "sonner";
import { CurrencyInput } from "@/components/app/currency-input";
import { InstallmentDaysInput } from "@/components/app/installment-days-input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { Order } from "@/data/types";
import { useAppContext } from "@/features/app/app-context";
import {
  buildBillingInstallments,
  getOrderInstallmentDays,
  getRemainingBillingAmount,
  registerOrderBilling,
  roundCurrency,
  toDateInput,
  validateBilling,
  type BillingInstallment,
} from "@/features/finance/billing";
import { createFreightFromOrder } from "@/features/freights/freightHelpers";
import { createWalletEntry, upsertWalletEntry } from "@/features/negotiation-wallets";
import { formatCurrency } from "@/lib/format";
import { canOperateBilling } from "@/lib/permissions";

type FormState = {
  invoiceNumber: string;
  invoiceAmount: number;
  issuedAt: string;
  days: number[];
  installments: BillingInstallment[];
  notes: string;
  differenceIsDiscount: boolean;
};

const EMPTY_FORM: FormState = {
  invoiceNumber: "",
  invoiceAmount: 0,
  issuedAt: "",
  days: [],
  installments: [],
  notes: "",
  differenceIsDiscount: false,
};

/** Registro da NF, usado no Financeiro e no detalhe do pedido. */
export function BillingDialog({ order, onClose }: { order: Order | null; onClose: () => void }) {
  const {
    auth,
    financialTitles,
    freights,
    negotiationWallets,
    simulations,
    addNotification,
    upsertFinancialTitle,
    upsertFreight,
    upsertNegotiationWallet,
    upsertOrder,
  } = useAppContext();
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const orderId = order?.id;

  // Só remonta o formulário ao trocar de pedido: a atualização automática dos dados
  // não pode apagar o que está sendo digitado.
  useEffect(() => {
    if (!order) return;
    const issuedAt = toDateInput(new Date());
    const invoiceAmount = getRemainingBillingAmount(order, financialTitles);
    const days = getOrderInstallmentDays(
      order,
      simulations.find((simulation) => simulation.id === order.simulationId),
    );
    setForm({
      ...EMPTY_FORM,
      invoiceAmount,
      issuedAt,
      days,
      installments: buildBillingInstallments(invoiceAmount, issuedAt, days),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId]);

  if (!order) return null;

  const remaining = getRemainingBillingAmount(order, financialTitles);
  const difference = roundCurrency(remaining - form.invoiceAmount);
  const installmentsTotal = roundCurrency(
    form.installments.reduce((sum, item) => sum + item.amount, 0),
  );

  function updateSchedule(patch: Partial<Pick<FormState, "invoiceAmount" | "issuedAt" | "days">>) {
    setForm((current) => {
      const next = { ...current, ...patch };
      return {
        ...next,
        installments: buildBillingInstallments(next.invoiceAmount, next.issuedAt, next.days),
      };
    });
  }

  function updateInstallment(index: number, patch: Partial<BillingInstallment>) {
    setForm((current) => ({
      ...current,
      installments: current.installments.map((item, position) =>
        position === index ? { ...item, ...patch } : item,
      ),
    }));
  }

  function handleSubmit() {
    if (!order) return;
    if (!canOperateBilling(auth.user)) {
      toast.error("Seu perfil não pode registrar faturamento.");
      return;
    }
    const error = validateBilling(order, financialTitles, form);
    if (error) {
      toast.error(error);
      return;
    }

    const result = registerOrderBilling(order, financialTitles, form, auth.user);
    result.titles.forEach(upsertFinancialTitle);
    const closesBilling = difference > 0 && form.differenceIsDiscount;
    upsertOrder(closesBilling ? { ...result.order, billingProgress: 100 } : result.order);

    const author = auth.user?.name ?? "Faturamento";
    const parcels = `${result.titles.length} parcela${result.titles.length === 1 ? "" : "s"}`;
    const base = {
      entityType: "order" as const,
      entityId: order.id,
      href: `/pedidos/${order.id}`,
    };
    addNotification({
      ...base,
      title: "Nota fiscal registrada",
      description: `${order.number}: ${form.invoiceNumber.trim()} no valor de ${formatCurrency(form.invoiceAmount)}, registrada por ${author}.`,
      type: "success",
      targetUserName: order.owner,
      targetRole: "Comercial",
    });
    addNotification({
      ...base,
      title: "Contas a receber geradas",
      description: `${order.number}: ${parcels} a receber de ${order.client}.`,
      type: "info",
      targetRole: "Financeiro",
    });
    if (result.releasedNow) {
      if (!freights.some((freight) => freight.orderId === order.id)) {
        upsertFreight(createFreightFromOrder(result.order));
      }
      addNotification({
        ...base,
        title: "Frete liberado para contratação",
        description: `${order.number} foi faturado. Contrate o frete e gere o link do motorista.`,
        type: "success",
        href: "/fretes",
        targetRole: "Frete",
      });
    }

    const wallet = negotiationWallets.find((item) => item.orderId === order.id);
    if (wallet && closesBilling) {
      upsertNegotiationWallet(
        upsertWalletEntry(
          wallet,
          createWalletEntry({
            walletId: wallet.id,
            organizationId: wallet.organizationId,
            simulationId: wallet.simulationId,
            orderId: wallet.orderId,
            entryType: "automatic",
            category: "discount_given",
            sourceModule: "financial",
            amount: difference,
            direction: "debit",
            description: "Desconto comercial concedido no faturamento",
            referenceId: result.titles[0].id,
            createdBy: auth.user?.id ?? auth.user?.email,
            metadata: { invoiceNumber: form.invoiceNumber, invoiceAmount: form.invoiceAmount },
          }),
        ),
      );
    }

    toast.success(
      `NF registrada com ${parcels} a receber.${result.releasedNow ? " Frete liberado para contratação." : ""}`,
    );
    onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Registrar NF do pedido {order.number}</DialogTitle>
          <DialogDescription>
            {order.client}. O sistema guarda os dados da nota, gera as contas a receber de cada
            parcela e libera o frete. Ele não emite a nota fiscal.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 md:grid-cols-2">
          <label className="space-y-1 text-sm font-medium">
            <span>Número da NF</span>
            <Input
              value={form.invoiceNumber}
              onChange={(event) =>
                setForm((current) => ({ ...current, invoiceNumber: event.target.value }))
              }
              placeholder="Ex.: NF 587102"
            />
          </label>
          <label className="space-y-1 text-sm font-medium">
            <span>Valor faturado</span>
            <CurrencyInput
              value={form.invoiceAmount}
              onValueChange={(invoiceAmount) => updateSchedule({ invoiceAmount })}
            />
            <span className="block text-xs font-normal text-muted-foreground">
              Restante a faturar: {formatCurrency(remaining)}
            </span>
          </label>
          <label className="space-y-1 text-sm font-medium">
            <span>Emissão</span>
            <Input
              type="date"
              value={form.issuedAt}
              onChange={(event) => updateSchedule({ issuedAt: event.target.value })}
            />
          </label>
          <label className="space-y-1 text-sm font-medium">
            <span>Prazo (dias de cada parcela)</span>
            <InstallmentDaysInput
              days={form.days}
              onDaysChange={(days) => updateSchedule({ days })}
            />
          </label>
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Parcelas a receber</legend>
          {form.installments.map((item, index) => (
            <div
              key={index}
              className="grid grid-cols-[2.5rem_minmax(0,1fr)_minmax(0,1fr)] items-center gap-2"
            >
              <span className="text-sm text-muted-foreground">
                {index + 1}/{form.installments.length}
              </span>
              <Input
                type="date"
                aria-label={`Vencimento da parcela ${index + 1}`}
                value={item.dueDate}
                onChange={(event) => updateInstallment(index, { dueDate: event.target.value })}
              />
              <CurrencyInput
                aria-label={`Valor da parcela ${index + 1}`}
                value={item.amount}
                onValueChange={(amount) => updateInstallment(index, { amount })}
              />
            </div>
          ))}
          <p
            className={
              installmentsTotal === roundCurrency(form.invoiceAmount)
                ? "text-right text-xs text-muted-foreground"
                : "text-right text-xs font-medium text-danger"
            }
          >
            Soma das parcelas: {formatCurrency(installmentsTotal)}
          </p>
        </fieldset>

        {difference > 0 ? (
          <label className="flex items-start gap-2 rounded-md border border-border p-3 text-sm">
            <Checkbox
              checked={form.differenceIsDiscount}
              onCheckedChange={(checked) =>
                setForm((current) => ({ ...current, differenceIsDiscount: checked === true }))
              }
            />
            <span>
              Os {formatCurrency(difference)} restantes são desconto dado ao cliente. Deixe
              desmarcado se ainda vai faturar esse valor em outra nota.
            </span>
          </label>
        ) : null}

        <label className="block space-y-1 text-sm font-medium">
          <span>Observação</span>
          <Textarea
            value={form.notes}
            onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))}
          />
        </label>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={handleSubmit}>
            <FileCheck2 />
            Registrar NF
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
