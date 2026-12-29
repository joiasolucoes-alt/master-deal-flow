import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { DataTable, type DataColumn } from "@/components/app/data-table";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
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
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  createRegistryEntry,
  REGISTRY_LABEL,
  validateRegistryEntry,
  type RegistryEntry,
  type RegistryKind,
  type useFreightRegistry,
} from "@/features/freights/freightRegistry";
import { maskCpf, maskCpfOrCnpj, maskPhone, maskPlate, onlyDigits } from "@/lib/masks";

export function FreightRegistryPanel({
  kind,
  registry,
}: {
  kind: RegistryKind;
  registry: ReturnType<typeof useFreightRegistry>;
}) {
  const label = REGISTRY_LABEL[kind];
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<RegistryEntry | null>(null);
  const [removing, setRemoving] = useState<RegistryEntry | null>(null);
  const [saving, setSaving] = useState(false);
  const term = query.trim().toLowerCase();
  const rows = registry.entries.filter(
    (entry) =>
      entry.kind === kind &&
      `${entry.name} ${entry.document ?? ""} ${onlyDigits(entry.document ?? "")} ${entry.plate ?? ""}`
        .toLowerCase()
        .includes(term),
  );

  function update(patch: Partial<RegistryEntry>) {
    setEditing((current) => (current ? { ...current, ...patch } : current));
  }

  async function handleSave() {
    if (!editing) return;
    const message = validateRegistryEntry(editing, registry.entries);
    if (message) {
      toast.error(message);
      return;
    }
    setSaving(true);
    try {
      await registry.save({ ...editing, name: editing.name.trim() });
      toast.success("Cadastro salvo.");
      setEditing(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível salvar.");
    } finally {
      setSaving(false);
    }
  }

  async function handleRemove() {
    if (!removing) return;
    try {
      await registry.remove(removing.id);
      toast.success("Cadastro excluído.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível excluir.");
    }
    setRemoving(null);
  }

  const details: DataColumn<RegistryEntry>[] =
    kind === "vehicle"
      ? [
          { key: "plate", header: "Placa", cell: (row) => row.plate ?? "-" },
          { key: "trailer", header: "Carreta", cell: (row) => row.trailerPlate || "-" },
          { key: "antt", header: "RNTRC / ANTT", cell: (row) => row.antt || "-" },
        ]
      : [
          {
            key: "document",
            header: kind === "driver" ? "CPF" : "CNPJ/CPF",
            cell: (row) => row.document || "-",
          },
          { key: "phone", header: "Telefone", cell: (row) => row.phone || "-" },
        ];

  const columns: DataColumn<RegistryEntry>[] = [
    {
      key: "name",
      header: kind === "vehicle" ? "Descrição" : "Nome",
      cell: (row) => <span className="font-medium">{row.name}</span>,
    },
    ...details,
    { key: "active", header: "Situação", cell: (row) => (row.active ? "Ativo" : "Inativo") },
    {
      key: "actions",
      header: "",
      className: "text-right",
      cell: (row) => (
        <div className="flex justify-end gap-1">
          <Button
            size="icon"
            variant="ghost"
            aria-label={`Editar ${row.name}`}
            onClick={() => setEditing(row)}
          >
            <Pencil />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            aria-label={`Excluir ${row.name}`}
            onClick={() => setRemoving(row)}
          >
            <Trash2 />
          </Button>
        </div>
      ),
    },
  ];

  return (
    <Card className="shadow-card">
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 space-y-0">
        <CardTitle>{label.many}</CardTitle>
        <div className="flex flex-wrap gap-2">
          <Input
            aria-label={`Buscar em ${label.many}`}
            placeholder={kind === "vehicle" ? "Buscar descrição ou placa" : "Buscar nome ou CPF"}
            className="w-56"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <Button onClick={() => setEditing(createRegistryEntry(kind))}>
            <Plus />
            Cadastrar {label.one.toLowerCase()}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {registry.error ? <p className="text-sm text-danger">{registry.error}</p> : null}
        {registry.localOnly && !registry.error ? (
          <p className="rounded-lg border border-warning/40 bg-warning-soft p-3 text-sm text-warning">
            Estes cadastros estão salvos só neste navegador. Outras pessoas ainda não os enxergam.
          </p>
        ) : null}
        <DataTable
          columns={columns}
          data={rows}
          emptyTitle={term ? "Nada encontrado" : "Nenhum cadastro ainda"}
          emptyDescription={
            term
              ? "Tente outro nome, documento ou placa."
              : "O que você cadastrar aqui pode ser escolhido ao preencher um frete."
          }
        />
      </CardContent>

      <Dialog open={Boolean(editing)} onOpenChange={(open) => (open ? null : setEditing(null))}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{label.one}</DialogTitle>
            <DialogDescription>Estes dados preenchem o frete automaticamente.</DialogDescription>
          </DialogHeader>
          {editing ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="space-y-1 text-sm font-medium sm:col-span-2">
                <span>{kind === "vehicle" ? "Descrição" : "Nome"}</span>
                <Input
                  value={editing.name}
                  placeholder={kind === "vehicle" ? "Truck, carreta, baú" : undefined}
                  onChange={(event) => update({ name: event.target.value })}
                />
              </label>
              {kind === "vehicle" ? (
                <>
                  <label className="space-y-1 text-sm font-medium">
                    <span>Placa</span>
                    <Input
                      value={editing.plate ?? ""}
                      placeholder="ABC1D23"
                      onChange={(event) => update({ plate: maskPlate(event.target.value) })}
                    />
                  </label>
                  <label className="space-y-1 text-sm font-medium">
                    <span>Placa da carreta</span>
                    <Input
                      value={editing.trailerPlate ?? ""}
                      placeholder="Se houver"
                      onChange={(event) => update({ trailerPlate: maskPlate(event.target.value) })}
                    />
                  </label>
                  <label className="space-y-1 text-sm font-medium">
                    <span>RNTRC / ANTT</span>
                    <Input
                      inputMode="numeric"
                      value={editing.antt ?? ""}
                      onChange={(event) =>
                        update({ antt: onlyDigits(event.target.value).slice(0, 12) })
                      }
                    />
                  </label>
                </>
              ) : (
                <>
                  <label className="space-y-1 text-sm font-medium">
                    <span>{kind === "driver" ? "CPF" : "CNPJ/CPF"}</span>
                    <Input
                      inputMode="numeric"
                      value={editing.document ?? ""}
                      onChange={(event) =>
                        update({
                          document: (kind === "driver" ? maskCpf : maskCpfOrCnpj)(
                            event.target.value,
                          ),
                        })
                      }
                    />
                  </label>
                  <label className="space-y-1 text-sm font-medium">
                    <span>Telefone / WhatsApp</span>
                    <Input
                      inputMode="tel"
                      value={editing.phone ?? ""}
                      placeholder="(00) 00000-0000"
                      onChange={(event) => update({ phone: maskPhone(event.target.value) })}
                    />
                  </label>
                </>
              )}
              {kind === "driver" ? (
                <div className="space-y-1 text-sm font-medium">
                  <span>Vínculo</span>
                  <Select
                    value={editing.employmentType ?? ""}
                    onValueChange={(value) =>
                      update({ employmentType: value as RegistryEntry["employmentType"] })
                    }
                  >
                    <SelectTrigger aria-label="Vínculo">
                      <SelectValue placeholder="Selecione" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="autonomo">Autônomo (TAC)</SelectItem>
                      <SelectItem value="transportadora">Transportadora</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              ) : null}
              <label className="flex items-center gap-2 text-sm font-medium sm:col-span-2">
                <Switch checked={editing.active} onCheckedChange={(active) => update({ active })} />
                Disponível para novos fretes
              </label>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>
              Voltar
            </Button>
            <Button disabled={saving} onClick={() => void handleSave()}>
              {saving ? "Salvando..." : "Salvar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(removing)}
        onOpenChange={(open) => (open ? null : setRemoving(null))}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir {removing?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              O cadastro sai da lista de escolha. Os fretes já preenchidos não mudam.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleRemove()}>Excluir</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
