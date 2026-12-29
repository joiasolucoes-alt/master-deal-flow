import { Link, useRouterState } from "@tanstack/react-router";
import { Ellipsis } from "lucide-react";
import { isNavigationItemActive, navigationGroups } from "@/components/app/navigation";
import { useSidebar } from "@/components/ui/sidebar";
import { useAppContext } from "@/features/app/app-context";
import { hasPermission } from "@/lib/permissions";
import { cn } from "@/lib/utils";

const TAB_PATHS = ["/dashboard", "/simulacoes", "/pedidos", "/financeiro", "/fretes"];
const TAB_TITLES: Record<string, string> = { "/dashboard": "Início" };
const allItems = navigationGroups.flatMap((group) => group.items);

/** Navegação do celular: até quatro telas do perfil e "Mais", que abre o menu completo. */
export function MobileTabBar() {
  const currentPath = useRouterState({ select: (state) => state.location.pathname });
  const { auth } = useAppContext();
  const { setOpenMobile } = useSidebar();
  const tabs = TAB_PATHS.flatMap((path) => allItems.filter((item) => item.to === path))
    .filter((item) => hasPermission(auth.user, item.permission))
    .slice(0, 4);
  const tabClass =
    "flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-full text-[11px] font-semibold leading-none";

  return (
    <nav
      aria-label="Navegação principal"
      className="material fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 flex h-16 rounded-[32px] border border-border px-1.5 shadow-elevated md:hidden"
    >
      {tabs.map((item) => {
        const active = isNavigationItemActive(currentPath, item.to);
        return (
          <Link
            key={item.to}
            to={item.to}
            aria-current={active ? "page" : undefined}
            className={cn(tabClass, active ? "text-success" : "text-muted-foreground")}
          >
            <item.icon className="h-[21px] w-[21px]" />
            {TAB_TITLES[item.to] ?? item.title}
          </Link>
        );
      })}
      <button
        type="button"
        onClick={() => setOpenMobile(true)}
        className={cn(tabClass, "text-muted-foreground")}
      >
        <Ellipsis className="h-[21px] w-[21px]" />
        Mais
      </button>
    </nav>
  );
}
