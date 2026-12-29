import {
  Boxes,
  BriefcaseBusiness,
  ChartNoAxesColumn,
  ClipboardCheck,
  Handshake,
  LayoutDashboard,
  RotateCcw,
  Settings,
  Sparkles,
  Truck,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { Permission } from "@/lib/permissions";

export type NavigationItem = {
  title: string;
  to: string;
  icon: LucideIcon;
  permission: Permission;
};

export const navigationGroups: Array<{ title?: string; items: NavigationItem[] }> = [
  {
    items: [
      { title: "Dashboard", to: "/dashboard", icon: LayoutDashboard, permission: "dashboard:view" },
    ],
  },
  {
    title: "Comercial",
    items: [
      {
        title: "Negociações",
        to: "/negociacoes",
        icon: Handshake,
        permission: "negotiations:view",
      },
      { title: "Clientes", to: "/clientes", icon: Users, permission: "clients:view" },
      {
        title: "Simulações",
        to: "/simulacoes",
        icon: BriefcaseBusiness,
        permission: "simulations:view",
      },
      { title: "Reajustes", to: "/reajustes", icon: RotateCcw, permission: "adjustments:view" },
      {
        title: "Aprovações",
        to: "/aprovacoes",
        icon: ClipboardCheck,
        permission: "approvals:view",
      },
      { title: "Pedidos", to: "/pedidos", icon: Boxes, permission: "orders:view" },
      {
        title: "Oportunidades",
        to: "/pool-oportunidades",
        icon: Sparkles,
        permission: "opportunity-pool:view",
      },
    ],
  },
  {
    title: "Operação",
    items: [
      { title: "Financeiro", to: "/financeiro", icon: Wallet, permission: "finance:view" },
      { title: "Fretes", to: "/fretes", icon: Truck, permission: "freights:view" },
    ],
  },
  {
    title: "Gestão",
    items: [
      {
        title: "Relatórios",
        to: "/relatorios",
        icon: ChartNoAxesColumn,
        permission: "reports:view",
      },
      {
        title: "Configurações",
        to: "/configuracoes",
        icon: Settings,
        permission: "settings:manage",
      },
    ],
  },
];

export function isNavigationItemActive(currentPath: string, itemPath: string) {
  if (itemPath === "/dashboard") return currentPath === itemPath;
  return currentPath === itemPath || currentPath.startsWith(`${itemPath}/`);
}
