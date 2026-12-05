import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Building2, Info, Warehouse } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { ENVIRONMENT } from '../../config/environment';
import { apiFetch } from '../../utils/apiUtils';
import { getMenu } from '../../services/menuService';
import { toast } from 'sonner';
import { Button } from '../ui/button';
import { Card, CardContent } from '../ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';
import { FilterSelectUnidadeSingle } from '../cadastros/FilterSelectUnidadeSingle';

/**
 * Cards exibidos para usuários da unidade MTZ na aba Relatório de Carregamentos.
 * 1) Aviso de restrição de visão operacional.
 * 2) Atalho para o painel de Condição Geral dos Armazéns.
 * 3) Troca de unidade para visualizar o piso de uma unidade específica.
 */
export function MtzAcessoArmazens() {
  const { user, changeUnidade } = useAuth();
  const navigate = useNavigate();
  const [pisoOpen, setPisoOpen] = useState(false);
  const [unidadeSelecionada, setUnidadeSelecionada] = useState('');
  const [abrindoCondicao, setAbrindoCondicao] = useState(false);
  const [salvandoPiso, setSalvandoPiso] = useState(false);

  const allowedUnidades = (() => {
    if (!user?.unidades || user.unidades.trim() === '') return undefined;
    const permitidas = user.unidades.split(',').map((u) => u.trim()).filter(Boolean);
    const unidadePadrao = user.unidade?.trim();
    return unidadePadrao ? Array.from(new Set([unidadePadrao, ...permitidas])) : permitidas;
  })();

  const abrirCondicaoArmazens = async () => {
    setAbrindoCondicao(true);
    try {
      const result = await getMenu(user?.domain || '', user?.username, user?.is_admin);
      const sections = result?.menu?.sections ?? [];
      let alvo: any = null;
      for (const section of sections) {
        for (const item of (section?.items ?? [])) {
          const cp = String(item?.component_path ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
          if (cp.includes('condicaoarmazens')) { alvo = item; break; }
        }
        if (alvo) break;
      }
      if (!alvo?.route_path) {
        toast.error('Não foi possível localizar o painel de Condição dos Armazéns.');
        return;
      }
      const routePath = String(alvo.route_path).replace(/^\/+/, '');
      navigate(`/${routePath}`);
    } catch {
      toast.error('Não foi possível abrir o painel de Condição dos Armazéns.');
    } finally {
      setAbrindoCondicao(false);
    }
  };

  const confirmarPiso = async () => {
    const siglaSel = unidadeSelecionada.trim().toUpperCase();
    if (!siglaSel) return;
    if (!user?.troca_unidade) {
      toast.error('Você não tem permissão para trocar de unidade.');
      return;
    }
    setSalvandoPiso(true);
    try {
      const res: any = await apiFetch(
        `${ENVIRONMENT.apiBaseUrl}/dashboards/disponiveis/check_unidade_carregamento.php`,
        { method: 'POST', body: JSON.stringify({ sigla: siglaSel }) },
        true,
      );
      if (res?.success && res.efetua_carregamento === false) {
        toast.error('Unidade não configurada para efetuar carregamentos no CADASTRO DE UNIDADES.');
        return;
      }
    } catch {
      // Sem validação disponível, segue com a troca.
    } finally {
      setSalvandoPiso(false);
    }
    changeUnidade(siglaSel);
    toast.success('Unidade alterada com sucesso!', {
      description: `Você está operando agora na unidade ${siglaSel}`,
    });
    setPisoOpen(false);
    setUnidadeSelecionada('');
  };

  return (
    <>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Card className="border-amber-200 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/40">
          <CardContent className="flex h-full items-start gap-3 p-4">
            <div className="rounded-lg bg-amber-100 p-2 dark:bg-amber-900/50">
              <Info className="h-4 w-4 text-amber-700 dark:text-amber-300" />
            </div>
            <p className="text-sm font-medium text-amber-800 dark:text-amber-200">
              Você está logado na unidade MTZ e, portanto, não terá a visão dos carregamentos e das mercadorias disponíveis.
            </p>
          </CardContent>
        </Card>

        <Card className="dark:border-slate-700 dark:bg-slate-900">
          <CardContent className="flex h-full flex-col justify-between gap-3 p-4">
            <div className="flex items-start gap-3">
              <div className="rounded-lg bg-indigo-100 p-2 dark:bg-indigo-900/40">
                <Warehouse className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              </div>
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                Visão consolidada da condição de todos os armazéns do domínio.
              </p>
            </div>
            <Button
              type="button"
              className="w-full"
              disabled={abrindoCondicao}
              onClick={() => void abrirCondicaoArmazens()}
            >
              Ver Condição Geral dos Armazéns
            </Button>
          </CardContent>
        </Card>

        <Card className="dark:border-slate-700 dark:bg-slate-900">
          <CardContent className="flex h-full flex-col justify-between gap-3 p-4">
            <div className="flex items-start gap-3">
              <div className="rounded-lg bg-emerald-100 p-2 dark:bg-emerald-900/40">
                <Building2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                Selecione uma unidade para operar diretamente no piso dela.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              className="w-full"
              disabled={!user?.troca_unidade}
              onClick={() => { setUnidadeSelecionada(''); setPisoOpen(true); }}
            >
              Ver o piso de uma unidade
            </Button>
          </CardContent>
        </Card>
      </div>

      <Dialog open={pisoOpen} onOpenChange={setPisoOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Ver o piso de uma unidade</DialogTitle>
            <DialogDescription>
              Selecione a unidade que deseja visualizar. Sua unidade de operação será alterada para a escolhida.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <label className="text-sm font-medium text-slate-700 dark:text-slate-200">Unidade</label>
            <FilterSelectUnidadeSingle
              value={unidadeSelecionada}
              onChange={setUnidadeSelecionada}
              allowedUnidades={allowedUnidades}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPisoOpen(false)}>
              Cancelar
            </Button>
            <Button
              type="button"
              disabled={!unidadeSelecionada.trim() || salvandoPiso}
              onClick={() => void confirmarPiso()}
            >
              Abrir painel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
