import { useMemo } from "react";
import { createFileRoute, Link, linkOptions } from "@tanstack/react-router";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis } from "recharts";
import {
  ArrowRight,
  Boxes,
  BriefcaseBusiness,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  Handshake,
  Percent,
  Plus,
  RotateCcw,
  Truck,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { PageHeader } from "@/components/app/page-header";
import { StatCard, StatGroup } from "@/components/app/stat-card";
import { StatusBadge } from "@/components/app/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { formatCurrency, formatPercent } from "@/lib/format";
import { getSimulationTotals } from "@/lib/calculations";
import { downloadTextFile } from "@/lib/actions";
import { ATTENTION_MARGIN_TARGET, MINIMUM_MARGIN_TARGET } from "@/lib/constants";
import { useAppContext } from "@/features/app/app-context";
import { getWorkQueue, type WorkItem } from "@/features/dashboard/workQueue";
import { canCreateSimulation, hasPermission, isPendingApprovalStatus } from "@/lib/permissions";
import { useAppStore } from "@/store/useAppStore";
import {
  filterNegotiationsForUser,
  filterOrdersForUser,
  filterSimulationsForUser,
} from "@/lib/visibility";

export const Route = createFileRoute("/_app/dashboard")({
  component: DashboardPage,
});

const workLinks = {
  approve: linkOptions({ to: "/aprovacoes" }),
  adjust: linkOptions({ to: "/reajustes" }),
  pay: linkOptions({ to: "/financeiro", search: { ver: "negotiation-payment" } }),
  confirm: linkOptions({ to: "/simulacoes" }),
  invoice: linkOptions({ to: "/financeiro", search: { ver: "billing" } }),
  freight: linkOptions({ to: "/fretes", search: { ver: "released" } }),
};
const workIcons: Record<WorkItem["id"], LucideIcon> = {
  approve: ClipboardCheck,
  adjust: RotateCcw,
  pay: Wallet,
  confirm: CheckCircle2,
  invoice: FileText,
  freight: Truck,
};

const marginToneClass = {
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger",
} as const;

function getMarginTone(margin: number) {
  if (margin >= MINIMUM_MARGIN_TARGET) return "success";
  return margin >= ATTENTION_MARGIN_TARGET ? "warning" : "danger";
}

function DashboardPage() {
  const { auth, simulations, orders, financialTitles, freights } = useAppContext();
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
  const workQueue = useMemo(
    () => getWorkQueue({ simulations, orders, financialTitles, freights }, auth.user),
    [auth.user, financialTitles, freights, orders, simulations],
  );
  const pendingApprovals = visibleSimulations.filter((simulation) =>
    isPendingApprovalStatus(simulation.status),
  ).length;
  const revenue = visibleSimulations.reduce(
    (sum, simulation) => sum + getSimulationTotals(simulation).revenue,
    0,
  );
  const averageMargin =
    visibleSimulations.length > 0
      ? visibleSimulations.reduce(
          (sum, simulation) => sum + getSimulationTotals(simulation).marginPercent,
          0,
        ) / visibleSimulations.length
      : 0;
  const statusData = Object.entries(
    visibleNegotiations.reduce<Record<string, number>>((acc, negotiation) => {
      acc[negotiation.status] = (acc[negotiation.status] ?? 0) + 1;
      return acc;
    }, {}),
  )
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);
  const topClients = Object.entries(
    [...visibleSimulations, ...visibleOrders].reduce<Record<string, number>>((acc, item) => {
      const value = "totalValue" in item ? item.totalValue : getSimulationTotals(item).revenue;
      acc[item.client] = (acc[item.client] ?? 0) + value;
      return acc;
    }, {}),
  )
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 5);
  const simulationEvolutionData = useMemo(
    () => buildSimulationEvolution(visibleSimulations),
    [visibleSimulations],
  );
  const evolutionDelta = getEvolutionDelta(simulationEvolutionData.map((item) => item.value));

  function exportDashboardReport() {
    downloadTextFile(
      "dashboard-master-flow.txt",
      `Relatório Dashboard\nGerado em: ${new Date().toLocaleString("pt-BR")}\nSimulações visíveis: ${visibleSimulations.length}\nPedidos visíveis: ${visibleOrders.length}`,
    );
  }

  const recentSimulations = visibleSimulations.slice(0, 4);
  const recentOrders = visibleOrders.slice(0, 4);
  const today = new Date().toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Visão geral"
        description={today.charAt(0).toUpperCase() + today.slice(1)}
        action={
          <>
            <Button variant="outline" onClick={exportDashboardReport}>
              Exportar relatório
            </Button>
            {canCreateSimulation(auth.user) ? (
              <Button asChild>
                <Link to="/simulacoes">
                  <Plus /> Nova simulação
                </Link>
              </Button>
            ) : null}
          </>
        }
      />

      <div className="grid gap-5 xl:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle>Precisa de você</CardTitle>
          </CardHeader>
          <CardContent>
            {workQueue.length ? (
              <ul className="divide-y divide-border">
                {workQueue.map((item) => {
                  const Icon = workIcons[item.id];
                  return (
                    <li key={item.id} className="flex items-center gap-3 py-3">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary-soft text-success">
                        <Icon className="h-[18px] w-[18px]" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-[15px] font-semibold leading-5">{item.title}</p>
                        <p className="text-[13px] text-muted-foreground">
                          {item.count} na fila · {formatCurrency(item.value)}
                        </p>
                      </div>
                      <Button size="sm" variant="outline" asChild>
                        <Link {...workLinks[item.id]}>{item.action}</Link>
                      </Button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="py-8 text-center text-[15px] text-muted-foreground">
                Tudo em dia. Nada esperando por você.
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="flex flex-col">
          <CardHeader className="pb-0">
            <CardTitle className="text-[13px] font-normal tracking-normal text-muted-foreground">
              Receita simulada
            </CardTitle>
            <p
              data-metric
              className="text-[28px] font-bold leading-9 tracking-[-0.024em] md:text-[34px] md:leading-10"
            >
              {formatCurrency(revenue)}
            </p>
            <p className="text-[13px] text-muted-foreground">
              Novas simulações nos últimos 7 dias
              {evolutionDelta !== 0 ? (
                <span
                  className={
                    evolutionDelta > 0 ? "font-semibold text-success" : "font-semibold text-danger"
                  }
                >
                  {" "}
                  {evolutionDelta > 0 ? "+" : ""}
                  {formatPercent(evolutionDelta, 1)}
                </span>
              ) : null}
            </p>
          </CardHeader>
          <CardContent className="min-h-52 flex-1 pt-3">
            <ResponsiveContainer width="100%" height="100%" minHeight={190}>
              <AreaChart
                data={simulationEvolutionData}
                margin={{ left: 12, right: 12, top: 12, bottom: 0 }}
              >
                <defs>
                  <linearGradient id="dashArea" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--color-chart-1)" stopOpacity={0.22} />
                    <stop offset="100%" stopColor="var(--color-chart-1)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="var(--color-border)" vertical={false} />
                <XAxis
                  dataKey="day"
                  stroke="var(--color-muted-foreground)"
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 12 }}
                />
                <Tooltip
                  cursor={{ stroke: "var(--color-chart-1)", strokeOpacity: 0.25, strokeWidth: 2 }}
                  contentStyle={{
                    background: "var(--color-popover)",
                    borderRadius: 14,
                    border: "1px solid var(--color-border)",
                    boxShadow: "var(--shadow-elevated)",
                  }}
                  labelStyle={{ color: "var(--color-popover-foreground)" }}
                  itemStyle={{ color: "var(--color-popover-foreground)" }}
                  formatter={(v) => [formatCurrency(Number(v)), "Receita simulada"]}
                />
                <Area
                  type="monotone"
                  dataKey="value"
                  stroke="var(--color-chart-1)"
                  fill="url(#dashArea)"
                  strokeWidth={2.5}
                  animationDuration={500}
                  activeDot={{ r: 5, strokeWidth: 2, stroke: "var(--color-card)" }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>

      <StatGroup>
        <StatCard
          label="Margem média"
          value={formatPercent(averageMargin, 1)}
          icon={Percent}
          tone={getMarginTone(averageMargin)}
        />
        <StatCard
          label="Em aprovação"
          value={String(pendingApprovals)}
          icon={ClipboardCheck}
          tone="info"
        />
        <StatCard
          label="Negociações"
          value={String(visibleNegotiations.length)}
          icon={Handshake}
          tone="info"
        />
        <StatCard
          label="Simulações"
          value={String(visibleSimulations.length)}
          icon={BriefcaseBusiness}
          tone="info"
        />
        <StatCard
          label="Pedidos ativos"
          value={String(visibleOrders.filter((order) => order.status !== "Entregue").length)}
          icon={Boxes}
          tone="info"
        />
        <StatCard
          label="Pedidos entregues"
          value={String(visibleOrders.filter((order) => order.status === "Entregue").length)}
          icon={CheckCircle2}
        />
      </StatGroup>

      <div className="grid gap-5 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Negociações por etapa</CardTitle>
          </CardHeader>
          <CardContent>
            <BarList
              items={statusData}
              format={(value) => String(value)}
              empty="Nenhuma negociação no seu fluxo."
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Principais clientes</CardTitle>
            <p className="text-[13px] text-muted-foreground">Soma de simulações e pedidos</p>
          </CardHeader>
          <CardContent>
            <BarList
              items={topClients}
              format={formatCurrency}
              empty="Nenhum cliente no seu fluxo."
            />
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle>Últimos pedidos</CardTitle>
            {hasPermission(auth.user, "orders:view") ? (
              <Button variant="ghost" size="sm" asChild>
                <Link to="/pedidos">
                  Ver todos <ArrowRight />
                </Link>
              </Button>
            ) : null}
          </CardHeader>
          <CardContent className="divide-y divide-border">
            {recentOrders.length ? (
              recentOrders.map((order) => (
                <RecentRow
                  key={order.id}
                  title={order.number}
                  subtitle={`${order.client} · ${order.origin} → ${order.destination}`}
                  status={order.status}
                  value={formatCurrency(order.totalValue)}
                  note={`Entrega ${order.deliveryProgress}%`}
                />
              ))
            ) : (
              <p className="py-3 text-sm text-muted-foreground">Nenhum pedido no seu fluxo.</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle>Simulações recentes</CardTitle>
            {hasPermission(auth.user, "simulations:view") ? (
              <Button variant="ghost" size="sm" asChild>
                <Link to="/simulacoes">
                  Ver todas <ArrowRight />
                </Link>
              </Button>
            ) : null}
          </CardHeader>
          <CardContent className="divide-y divide-border">
            {recentSimulations.length ? (
              recentSimulations.map((simulation) => {
                const totals = getSimulationTotals(simulation);
                return (
                  <RecentRow
                    key={simulation.id}
                    title={simulation.number}
                    subtitle={`${simulation.client} · ${simulation.owner}`}
                    status={simulation.status}
                    value={formatCurrency(totals.revenue)}
                    note={`Margem ${formatPercent(totals.marginPercent)}`}
                    noteClassName={marginToneClass[getMarginTone(totals.marginPercent)]}
                  />
                );
              })
            ) : (
              <p className="py-3 text-sm text-muted-foreground">Nenhuma simulação no seu fluxo.</p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function BarList({
  items,
  format,
  empty,
}: {
  items: Array<{ name: string; value: number }>;
  format: (value: number) => string;
  empty: string;
}) {
  const max = Math.max(...items.map((item) => item.value), 0);
  if (!max) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="space-y-4">
      {items.map((item) => (
        <li key={item.name} className="space-y-2">
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="min-w-0">{item.name}</span>
            <span className="shrink-0 font-semibold tabular-nums">{format(item.value)}</span>
          </div>
          <Progress value={(item.value / max) * 100} className="h-1.5" aria-hidden="true" />
        </li>
      ))}
    </ul>
  );
}

function RecentRow({
  title,
  subtitle,
  status,
  value,
  note,
  noteClassName = "text-muted-foreground",
}: {
  title: string;
  subtitle: string;
  status: string;
  value: string;
  note: string;
  noteClassName?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <div className="min-w-[10rem] flex-1">
        <p className="text-[15px] font-semibold leading-5">{title}</p>
        <p className="text-[13px] text-muted-foreground">{subtitle}</p>
      </div>
      <StatusBadge status={status} />
      <div className="ml-auto text-right">
        <p className="text-[15px] font-semibold tabular-nums leading-5">{value}</p>
        <p className={`text-[13px] ${noteClassName}`}>{note}</p>
      </div>
    </div>
  );
}

function buildSimulationEvolution(simulations: ReturnType<typeof filterSimulationsForUser>) {
  const today = new Date();
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(today);
    date.setDate(today.getDate() - (6 - index));
    date.setHours(0, 0, 0, 0);
    return date;
  });
  const valuesByDate = new Map(days.map((date) => [toDateKey(date), 0]));

  for (const simulation of simulations) {
    const createdAt = new Date(simulation.createdAt);
    createdAt.setHours(0, 0, 0, 0);
    const key = toDateKey(createdAt);
    if (!valuesByDate.has(key)) continue;
    valuesByDate.set(key, (valuesByDate.get(key) ?? 0) + getSimulationTotals(simulation).revenue);
  }

  return days.map((date) => ({
    day: date.toLocaleDateString("pt-BR", { weekday: "short" }).replace(".", ""),
    value: valuesByDate.get(toDateKey(date)) ?? 0,
  }));
}

function getEvolutionDelta(values: number[]) {
  const first = values.find((value) => value > 0) ?? 0;
  const last = [...values].reverse().find((value) => value > 0) ?? 0;
  if (first <= 0 && last <= 0) return 0;
  if (first <= 0) return 100;
  return ((last - first) / first) * 100;
}

function toDateKey(date: Date) {
  return date.toISOString().slice(0, 10);
}
