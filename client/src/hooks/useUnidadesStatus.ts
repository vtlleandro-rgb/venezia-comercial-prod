import { useState, useEffect, useCallback, useRef } from "react";
import { toast } from "sonner";
import { UNIDADES, type UnidadeStatus } from "@/data/empreendimento";
import { trpc } from "@/lib/trpc";

const EVENT_NAME = "venezia-status-update";

const STATUS_LABEL: Record<UnidadeStatus, string> = {
  disponivel: "Disponível",
  reservado: "Reservado",
  vendido: "Vendido",
};

/**
 * Hook centralizado para gerenciar e sincronizar o status das unidades
 * entre todos os módulos (Tabela, Dashboard, Navegação).
 *
 * A tela muda na hora, mas a alteração só é confirmada quando o servidor
 * grava no banco. Se a gravação falhar, o status volta ao que era e um
 * aviso aparece, para ninguém achar que salvou quando não salvou.
 */
export function useUnidadesStatus() {
  const [unidadesStatus, setUnidadesStatus] = useState<Record<string, UnidadeStatus>>(() =>
    Object.fromEntries(UNIDADES.map((u) => [u.id, u.status]))
  );
  const utils = trpc.useUtils();
  const statusQuery = trpc.comercial.statusPublic.useQuery(undefined, { retry: 1 });
  const avisouErroLeitura = useRef(false);

  const updateStatusMutation = trpc.comercial.updateStatus.useMutation({
    onSuccess: async (_data, variables) => {
      toast.success(
        `Unidade ${variables.unidadeId} salva como ${STATUS_LABEL[variables.status as UnidadeStatus]}`
      );
      await utils.comercial.statusPublic.invalidate();
      await utils.comercial.snapshot.invalidate();
      window.dispatchEvent(new Event(EVENT_NAME));
    },
  });

  useEffect(() => {
    const status = statusQuery.data;
    if (!status) return;
    setUnidadesStatus((prev) => ({
      ...prev,
      ...Object.fromEntries(status.map((item) => [item.unidadeId, item.status as UnidadeStatus])),
    }));
  }, [statusQuery.data]);

  // Se não der para ler os status salvos, avisa (uma vez) em vez de
  // mostrar silenciosamente a tabela padrão.
  useEffect(() => {
    if (statusQuery.isError && !avisouErroLeitura.current) {
      avisouErroLeitura.current = true;
      console.error("[Status] Falha ao carregar os status salvos", statusQuery.error);
    }
  }, [statusQuery.isError, statusQuery.error]);

  const updateStatus = useCallback((id: string, novoStatus: UnidadeStatus) => {
    const anterior = unidadesStatus[id];
    setUnidadesStatus((prev) => ({ ...prev, [id]: novoStatus }));
    window.dispatchEvent(new Event(EVENT_NAME));

    updateStatusMutation.mutate(
      { unidadeId: id, status: novoStatus },
      {
        onError: (error) => {
          // Desfaz na tela: o banco não gravou.
          setUnidadesStatus((prev) => ({ ...prev, [id]: anterior }));
          window.dispatchEvent(new Event(EVENT_NAME));
          const semPermissao = /permiss|login|FORBIDDEN|UNAUTHORIZED/i.test(error.message);
          toast.error(
            semPermissao
              ? `A unidade ${id} NÃO foi salva: seu acesso expirou. Atualize a página e entre com a senha de novo.`
              : `A unidade ${id} NÃO foi salva. Tente de novo; se continuar, avise o suporte.`,
            { duration: 12000 }
          );
        },
      }
    );
  }, [unidadesStatus, updateStatusMutation]);

  return { unidadesStatus, updateStatus };
}
