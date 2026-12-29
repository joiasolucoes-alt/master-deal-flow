import { Link, useRouterState } from "@tanstack/react-router";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { isNavigationItemActive, navigationGroups } from "@/components/app/navigation";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useAppContext } from "@/features/app/app-context";
import { getApprovalsForUser } from "@/features/dashboard/workQueue";
import {
  FINANCE_VIEWS,
  getDefaultFinanceView,
  type FinanceView,
} from "@/features/finance/financeViews";
import { canOperateFinance, hasPermission, type Permission } from "@/lib/permissions";

type FreightView =
  | "preparation"
  | "released"
  | "in_progress"
  | "finished"
  | "carrier"
  | "driver"
  | "vehicle";

const freightSubmenu: Array<{ title: string; ver?: FreightView; permission: Permission }> = [
  { title: "Todos", permission: "freights:view" },
  { title: "Preparação", ver: "preparation", permission: "freights:view" },
  { title: "Liberados", ver: "released", permission: "freights:view" },
  { title: "Em andamento", ver: "in_progress", permission: "freights:view" },
  { title: "Finalizados", ver: "finished", permission: "freights:view" },
  { title: "Transportadoras", ver: "carrier", permission: "freights:operate" },
  { title: "Motoristas", ver: "driver", permission: "freights:operate" },
  { title: "Veículos", ver: "vehicle", permission: "freights:operate" },
];

const subLinkClass =
  "h-auto min-h-7 max-md:min-h-11 translate-x-0 rounded-lg py-1 pl-[38px] text-[13px] text-muted-foreground data-[active=true]:font-semibold [&>span:last-child]:whitespace-normal";

export function AppSidebar() {
  const currentPath = useRouterState({ select: (state) => state.location.pathname });
  const currentView = useRouterState({
    select: (state) => (state.location.search as { ver?: string }).ver,
  });
  const { auth, simulations } = useAppContext();
  const approvalCount = getApprovalsForUser(simulations, auth.user).length;
  const { state, toggleSidebar, isMobile, setOpenMobile } = useSidebar();
  const collapsed = state === "collapsed" && !isMobile;
  const financeView = currentView ?? getDefaultFinanceView(canOperateFinance(auth.user));
  const closeOnMobile = () => {
    if (isMobile) setOpenMobile(false);
  };

  const submenus: Record<
    string,
    Array<{ title: string; ver?: FinanceView | FreightView; active: boolean }>
  > = {
    "/financeiro": FINANCE_VIEWS.map((view) => ({
      title: view.title,
      ver: view.value,
      active: financeView === view.value,
    })),
    "/fretes": freightSubmenu
      .filter((entry) => hasPermission(auth.user, entry.permission))
      .map((entry) => ({ title: entry.title, ver: entry.ver, active: currentView === entry.ver })),
  };

  return (
    <Sidebar collapsible="icon" className="border-r-0">
      <SidebarHeader className="px-4 pb-2 pt-5 group-data-[collapsible=icon]:px-2">
        <div className="flex items-center gap-2.5 overflow-hidden px-1 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
          <img src="/logo-master.svg" alt="" className="h-8 w-auto shrink-0" />
          {!collapsed ? (
            <p className="truncate text-base font-bold leading-tight tracking-[-0.015em]">
              Master Flow
            </p>
          ) : null}
        </div>
      </SidebarHeader>

      <SidebarContent className="gap-0 px-1 [scrollbar-color:var(--sidebar-border)_transparent] [scrollbar-width:thin]">
        {navigationGroups.map((group) => {
          const items = group.items.filter((item) => hasPermission(auth.user, item.permission));
          if (!items.length) return null;
          return (
            <SidebarGroup key={group.title ?? "inicio"} className="py-1">
              {group.title ? (
                <SidebarGroupLabel className="h-6 text-xs font-semibold text-muted-foreground">
                  {group.title}
                </SidebarGroupLabel>
              ) : null}
              <SidebarMenu className="gap-px">
                {items.map((item) => {
                  const active = isNavigationItemActive(currentPath, item.to);
                  const submenu = submenus[item.to];
                  const Chevron = active ? ChevronDown : ChevronRight;
                  return (
                    <SidebarMenuItem key={item.to}>
                      <SidebarMenuButton
                        asChild
                        // Com o submenu aberto, o destaque fica no item escolhido dele.
                        isActive={active && (!submenu || collapsed)}
                        tooltip={item.title}
                        className="h-8 rounded-[9px] max-md:h-11 px-2.5 font-medium data-[active=true]:font-semibold"
                      >
                        <Link
                          to={item.to}
                          onClick={submenu ? undefined : closeOnMobile}
                          className="flex items-center gap-2.5"
                        >
                          <item.icon
                            className={cn(
                              "h-[18px] w-[18px]",
                              active ? "text-success" : "text-muted-foreground",
                            )}
                          />
                          <span className="flex-1">{item.title}</span>
                          {item.to === "/aprovacoes" && approvalCount > 0 && !collapsed ? (
                            <span
                              className="text-xs font-semibold tabular-nums text-muted-foreground"
                              aria-label={`${approvalCount} esperando`}
                            >
                              {approvalCount}
                            </span>
                          ) : null}
                          {submenu && !collapsed ? (
                            <Chevron className="!size-3.5 text-muted-foreground" />
                          ) : null}
                        </Link>
                      </SidebarMenuButton>
                      {submenu && active ? (
                        <SidebarMenuSub className="mx-0 gap-px border-l-0 px-0 py-0.5">
                          {submenu.map((entry) => (
                            <SidebarMenuSubItem key={entry.title}>
                              <SidebarMenuSubButton
                                asChild
                                isActive={entry.active}
                                className={subLinkClass}
                              >
                                <Link
                                  to={item.to}
                                  search={entry.ver ? { ver: entry.ver } : {}}
                                  onClick={closeOnMobile}
                                >
                                  <span>{entry.title}</span>
                                </Link>
                              </SidebarMenuSubButton>
                            </SidebarMenuSubItem>
                          ))}
                        </SidebarMenuSub>
                      ) : null}
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroup>
          );
        })}
      </SidebarContent>

      {!isMobile ? (
        <SidebarFooter className="px-3 py-3 group-data-[collapsible=icon]:px-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={toggleSidebar}
            aria-label={collapsed ? "Expandir menu" : undefined}
            className="w-full justify-start px-2.5 text-muted-foreground hover:bg-sidebar-accent group-data-[collapsible=icon]:justify-center"
          >
            <ChevronLeft className="group-data-[collapsible=icon]:rotate-180" />
            {!collapsed ? <span>Recolher menu</span> : null}
          </Button>
        </SidebarFooter>
      ) : null}
    </Sidebar>
  );
}
