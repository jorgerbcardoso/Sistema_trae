import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Search,
  X,
  Download,
  RefreshCw,
  Users,
  Loader2,
  ChevronLeft,
  ChevronRight,
  Phone,
  Building2,
  UserSquare2,
  Info,
  Settings,
} from 'lucide-react';
import { AdminLayout } from '../layouts/AdminLayout';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Input } from '../ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../ui/table';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';
import { Switch } from '../ui/switch';
import { toast } from 'sonner';
import { useAuth } from '../../contexts/AuthContext';
import { usePageTitle } from '../../hooks/usePageTitle';
import { ENVIRONMENT } from '../../config/environment';
import { apiFetch, getDefaultHeaders } from '../../utils/apiUtils';
import { SortableTableHeader, useSortableTable } from '../table/SortableTableHeader';
import { useConfirmDialog } from '../ui/alert-dialog';

/**
 * ================================================================
 * COMERCIAL - VENDEDORES E CARTEIRAS
 * ================================================================
 * - Lista os vendedores (tabela [dominio]_vendedor) com totais da carteira
 * - Permite abrir a carteira do vendedor e definir o status da negociação
 *   de cada cliente (tabela [dominio]_vendedor_cliente: status + data_status)
 * - Importa vendedores e carteiras do TMS
 * - Exporta CSV (vendedores + clientes + status)
 * - Busca um cliente e mostra o(s) vendedor(es) responsáveis
 * ================================================================
 */

const API = `${ENVIRONMENT.apiBaseUrl}/comercial/vendedores_carteiras.php`;
const ITEMS_PER_PAGE = 70;
const ITEMS_PER_PAGE_CARTEIRA = 70;

type StatusCodigo = 'C' | 'D' | 'P' | 'N' | 'R';

const STATUS_LIST: { value: StatusCodigo; label: string; badge: string }[] = [
  {
    value: 'C',
    label: 'CONQUISTA',
    badge: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200',
  },
  {
    value: 'N',
    label: 'EM NEGOCIAÇÃO',
    badge: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-200',
  },
  {
    value: 'P',
    label: 'EM PROSPECÇÃO',
    badge: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200',
  },
  {
    value: 'D',
    label: 'CADASTRADO',
    badge: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  },
  {
    value: 'R',
    label: 'RECONQUISTA',
    badge: 'bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-200',
  },
];

const STATUS_MAP: Record<string, { label: string; badge: string }> = STATUS_LIST.reduce(
  (acc, s) => {
    acc[s.value] = { label: s.label, badge: s.badge };
    return acc;
  },
  {} as Record<string, { label: string; badge: string }>
);

interface Vendedor {
  login: string;
  nome: string;
  tele_venda: boolean;
  com_vend_desc_pis_cofins: boolean;
  com_vend_desc_icms: boolean;
  com_vend_apenas_liq: boolean;
  com_vend_apenas_entr: boolean;
  qtd_clientes: number;
  qtd_conquista: number;
  qtd_negociacao: number;
  qtd_prospeccao: number;
  qtd_reconquista: number;
  qtd_cadastrado: number;
}

interface TotaisVendedores {
  vendedores: number;
  clientes: number;
  conquista: number;
  negociacao: number;
  prospeccao: number;
  reconquista: number;
  cadastrado: number;
}

interface ClienteCarteira extends ComissaoPeriodo {
  cnpj: string;
  cnpj_fmt: string;
  nome: string;
  cidade: string;
  uf: string;
  data_ult_mvto: string;
  status: StatusCodigo;
  status_label: string;
  data_status: string;
}

interface ComissaoPeriodo {
  perc_conquista: number | null;
  data_ini_conquista: string | null;
  data_fin_conquista: string | null;
  perc_manutencao: number | null;
  data_ini_manutencao: string | null;
  data_fin_manutencao: string | null;
  perc_manutencao2: number | null;
  data_ini_manutencao2: string | null;
  data_fin_manutencao2: string | null;
}

interface DefinicaoPeriodo {
  rotulo: string;
  perc: keyof ComissaoPeriodo;
  ini: keyof ComissaoPeriodo;
  fin: keyof ComissaoPeriodo;
}

const PERIODOS_COMISSAO: DefinicaoPeriodo[] = [
  { rotulo: 'Conquista', perc: 'perc_conquista', ini: 'data_ini_conquista', fin: 'data_fin_conquista' },
  { rotulo: 'Manutenção', perc: 'perc_manutencao', ini: 'data_ini_manutencao', fin: 'data_fin_manutencao' },
  { rotulo: 'Manutenção 2', perc: 'perc_manutencao2', ini: 'data_ini_manutencao2', fin: 'data_fin_manutencao2' },
];

function formatarPercentualBR(valor: number | null | undefined): string {
  if (valor === null || valor === undefined) return '';
  return valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

interface TotaisCarteira {
  total: number;
  C: number;
  D: number;
  P: number;
  N: number;
  R: number;
}

interface VendedorDoCliente {
  login: string;
  nome: string;
  tele_venda: boolean;
  status: StatusCodigo;
  status_label: string;
  data_status: string;
}

interface ClienteBusca {
  cnpj: string;
  cnpj_fmt: string;
  nome: string;
  cidade: string;
  uf: string;
  vendedores: VendedorDoCliente[];
}

/** Parâmetros de comissão da empresa ([dominio]_emp_param) — exibição informativa. */
interface ParametrosComissao {
  com_vend_desc_pis_cofins: boolean;
  com_vend_desc_icms: boolean;
  com_vend_apenas_liq: boolean;
  com_vend_apenas_entr: boolean;
}

const PARAMS_COMISSAO_DISPLAY: {
  key: keyof ParametrosComissao;
  label: string;
  title: string;
}[] = [
  {
    key: 'com_vend_desc_pis_cofins',
    label: 'Desconta PIS/COFINS',
    title: 'A base de cálculo da comissão desconta o PIS/COFINS do frete.',
  },
  {
    key: 'com_vend_desc_icms',
    label: 'Desconta ICMS',
    title: 'A base de cálculo da comissão desconta o ICMS do frete.',
  },
  {
    key: 'com_vend_apenas_liq',
    label: 'Só CT-es liquidados',
    title: 'A comissão é paga apenas sobre CT-es liquidados.',
  },
  {
    key: 'com_vend_apenas_entr',
    label: 'Só CT-es entregues',
    title: 'A comissão é paga apenas sobre CT-es entregues.',
  },
];

/** Formulário do dialog de configurações individuais do vendedor. */
type ConfigVendedorForm = ParametrosComissao & { tele_venda: boolean };

function hojeBR(): string {
  return new Date().toLocaleDateString('pt-BR');
}

/** Data de hoje no formato ISO (YYYY-MM-DD), no fuso local. */
function hojeISO(): string {
  const d = new Date();
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mes}-${dia}`;
}

/** Converte uma data ISO (YYYY-MM-DD) em dd/mm/aaaa. */
function dataIsoBR(iso: string | null | undefined): string {
  if (!iso) return '';
  const [ano, mes, dia] = iso.slice(0, 10).split('-');
  if (!ano || !mes || !dia) return iso;
  return `${dia}/${mes}/${ano}`;
}

function dataBRParaOrdenacao(data: string | null | undefined): string {
  if (!data) return '';
  const iso = data.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const br = data.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  return br ? `${br[3]}-${br[2]}-${br[1]}` : data;
}

function StatusBadge({ status }: { status: string }) {
  const info = STATUS_MAP[status] ?? STATUS_MAP['D'];
  return <Badge className={`${info.badge} text-[11px] h-5 px-2 whitespace-nowrap`}>{info.label}</Badge>;
}

/**
 * Exibe (somente leitura) os períodos de comissão do cliente.
 * Destaca o período que contempla a data de hoje.
 */
function PeriodosComissao({ cliente }: { cliente: ClienteCarteira }) {
  const hoje = hojeISO();

  const periodos = PERIODOS_COMISSAO.map((def) => ({
    def,
    perc: cliente[def.perc],
    ini: cliente[def.ini],
    fin: cliente[def.fin],
  })).filter((p) => p.perc !== null && p.perc !== undefined);

  if (periodos.length === 0) {
    return <span className="text-[11px] text-slate-400 dark:text-slate-500">Não definida</span>;
  }

  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      {periodos.map(({ def, perc, ini, fin }) => {
        const ativo = ini !== null && ini <= hoje && (fin === null || hoje <= fin);
        const intervalo = `${dataIsoBR(ini)} – ${fin ? dataIsoBR(fin) : 'sem fim'}`;
        return (
          <div
            key={def.perc}
            title={`${def.rotulo}: ${formatarPercentualBR(perc)}% · ${intervalo}${
              ativo ? ' · vigente hoje' : ''
            }`}
            className={`min-w-0 rounded-md border px-1.5 py-1 text-[10px] leading-tight ${
              ativo
                ? 'border-emerald-500 bg-emerald-600 text-white shadow-sm'
                : 'border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-400'
            }`}
          >
            <div className="flex min-w-0 items-center justify-between gap-1">
              <span className="flex min-w-0 items-center gap-1">
                <span
                  className={`size-1.5 shrink-0 rounded-full ${
                    ativo ? 'bg-white' : 'bg-slate-300 dark:bg-slate-600'
                  }`}
                />
                <span className="truncate">{def.rotulo}</span>
              </span>
              <span className="shrink-0 tabular-nums font-semibold">
                {formatarPercentualBR(perc)}%
              </span>
            </div>
            <div className="whitespace-normal break-words pl-2.5 tabular-nums" title={intervalo}>
              {intervalo}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function VendedoresCarteiras() {
  const { user } = useAuth();
  usePageTitle('Vendedores e Carteiras');
  const { confirm: confirmar, dialog: confirmarDialog } = useConfirmDialog();

  const [loading, setLoading] = useState(true);
  const [importando, setImportando] = useState(false);
  const [exportando, setExportando] = useState(false);
  const [vendedores, setVendedores] = useState<Vendedor[]>([]);
  const [totais, setTotais] = useState<TotaisVendedores | null>(null);
  const [busca, setBusca] = useState('');
  const [pagina, setPagina] = useState(1);
  const [tvFiltro, setTvFiltro] = useState<'all' | 'S' | 'N'>('all');

  // ============ CONFIGURAÇÕES DO VENDEDOR (DIALOG) ============
  const [configOpen, setConfigOpen] = useState(false);
  const [configVendedor, setConfigVendedor] = useState<Vendedor | null>(null);
  const [configForm, setConfigForm] = useState<ConfigVendedorForm>({
    tele_venda: false,
    com_vend_desc_pis_cofins: false,
    com_vend_desc_icms: false,
    com_vend_apenas_liq: false,
    com_vend_apenas_entr: false,
  });
  const [salvandoConfig, setSalvandoConfig] = useState(false);

  // ============ CARTEIRA (DIALOG) ============
  const [carteiraOpen, setCarteiraOpen] = useState(false);
  const [carteiraVendedor, setCarteiraVendedor] = useState<Vendedor | null>(null);
  const [clientes, setClientes] = useState<ClienteCarteira[]>([]);
  const [totaisCarteira, setTotaisCarteira] = useState<TotaisCarteira | null>(null);
  const [loadingClientes, setLoadingClientes] = useState(false);
  const [buscaCliente, setBuscaCliente] = useState('');
  const [paginaCarteira, setPaginaCarteira] = useState(1);
  const [salvandoCnpj, setSalvandoCnpj] = useState<string | null>(null);
  const [statusCarteiraFiltro, setStatusCarteiraFiltro] = useState<StatusCodigo | null>(null);

  // ============ PARÂMETROS DE COMISSÃO DA EMPRESA (DISPLAY) ============
  const [paramsComissao, setParamsComissao] = useState<ParametrosComissao | null>(null);

  // ============ BUSCA DE CLIENTE (DIALOG) ============
  const [buscaGlobal, setBuscaGlobal] = useState('');
  const [resultadoBusca, setResultadoBusca] = useState<ClienteBusca[] | null>(null);
  const [buscandoCliente, setBuscandoCliente] = useState(false);
  const [buscaOpen, setBuscaOpen] = useState(false);

  // ============ ORDENAÇÃO ============
  type VendedorSortField =
    | 'login'
    | 'nome'
    | 'qtd_clientes'
    | 'qtd_conquista'
    | 'qtd_negociacao'
    | 'qtd_prospeccao'
    | 'qtd_cadastrado';
  const vendedorSort = useSortableTable<VendedorSortField>('nome', 'asc');

  type ClienteSortField =
    | 'nome'
    | 'cidade'
    | 'data_ult_mvto'
    | 'status'
    | 'data_status';
  const clienteSort = useSortableTable<ClienteSortField>('nome', 'asc');

  // ============ CARREGAMENTO ============
  const carregarVendedores = useCallback(async () => {
    try {
      setLoading(true);
      const resp = await apiFetch(API);
      if (resp?.success) {
        setVendedores(resp.vendedores || []);
        setTotais(resp.totais || null);
      } else {
        setVendedores([]);
        setTotais(null);
      }
    } catch (e) {
      console.error('Erro ao carregar vendedores:', e);
      setVendedores([]);
      setTotais(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    carregarVendedores();
  }, [carregarVendedores, user?.domain]);

  // Carrega os parâmetros de comissão da empresa apenas para exibição no topo.
  useEffect(() => {
    let ativo = true;
    (async () => {
      try {
        const resp = await apiFetch(
          `${ENVIRONMENT.apiBaseUrl}/admin/empresa_parametros.php`,
          { method: 'GET' },
          true
        );
        if (!ativo || !resp?.success) return;
        const p = resp.params ?? {};
        setParamsComissao({
          com_vend_desc_pis_cofins: !!p.com_vend_desc_pis_cofins,
          com_vend_desc_icms: !!p.com_vend_desc_icms,
          com_vend_apenas_liq: !!p.com_vend_apenas_liq,
          com_vend_apenas_entr: !!p.com_vend_apenas_entr,
        });
      } catch {
        // Exibição apenas informativa — falha não bloqueia a tela.
      }
    })();
    return () => {
      ativo = false;
    };
  }, [user?.domain]);

  const carregarClientes = useCallback(async (login: string) => {
    try {
      setLoadingClientes(true);
      const resp = await apiFetch(`${API}?action=clientes&login=${encodeURIComponent(login)}`);
      if (resp?.success) {
        setClientes(resp.clientes || []);
        setTotaisCarteira(resp.totais || null);
      } else {
        setClientes([]);
        setTotaisCarteira(null);
      }
    } catch (e) {
      console.error('Erro ao carregar carteira:', e);
      setClientes([]);
      setTotaisCarteira(null);
    } finally {
      setLoadingClientes(false);
    }
  }, []);

  const abrirCarteira = (vendedor: Vendedor, status: StatusCodigo | null = null) => {
    setCarteiraVendedor(vendedor);
    setClientes([]);
    setTotaisCarteira(null);
    setBuscaCliente('');
    setPaginaCarteira(1);
    setStatusCarteiraFiltro(status);
    setCarteiraOpen(true);
    carregarClientes(vendedor.login);
  };

  // ============ AÇÕES ============
  const abrirConfig = (vendedor: Vendedor) => {
    setConfigVendedor(vendedor);
    setConfigForm({
      tele_venda: vendedor.tele_venda,
      com_vend_desc_pis_cofins: vendedor.com_vend_desc_pis_cofins,
      com_vend_desc_icms: vendedor.com_vend_desc_icms,
      com_vend_apenas_liq: vendedor.com_vend_apenas_liq,
      com_vend_apenas_entr: vendedor.com_vend_apenas_entr,
    });
    setConfigOpen(true);
  };

  const salvarConfig = async () => {
    if (!configVendedor) return;
    setSalvandoConfig(true);
    try {
      const resp = await apiFetch(API, {
        method: 'POST',
        body: JSON.stringify({
          action: 'update_config',
          login: configVendedor.login,
          ...configForm,
        }),
      });
      if (!resp?.success) return;
      setVendedores((prev) =>
        prev.map((v) => (v.login === configVendedor.login ? { ...v, ...configForm } : v))
      );
      setConfigOpen(false);
    } catch (e) {
      console.error('Erro ao salvar configurações do vendedor:', e);
    } finally {
      setSalvandoConfig(false);
    }
  };

  const alterarStatus = async (cliente: ClienteCarteira, novoStatus: StatusCodigo) => {
    if (!carteiraVendedor || novoStatus === cliente.status) return;

    const anterior = {
      status: cliente.status,
      status_label: cliente.status_label,
      data_status: cliente.data_status,
    };

    setSalvandoCnpj(cliente.cnpj);
    setClientes((prev) =>
      prev.map((c) =>
        c.cnpj === cliente.cnpj
          ? {
              ...c,
              status: novoStatus,
              status_label: STATUS_MAP[novoStatus]?.label ?? '',
              data_status: hojeBR(),
            }
          : c
      )
    );

    try {
      const resp = await apiFetch(API, {
        method: 'POST',
        body: JSON.stringify({
          action: 'update_status',
          login: carteiraVendedor.login,
          cnpj: cliente.cnpj,
          status: novoStatus,
        }),
      });

      if (!resp?.success) {
        setClientes((prev) =>
          prev.map((c) => (c.cnpj === cliente.cnpj ? { ...c, ...anterior } : c))
        );
        return;
      }

      if (totaisCarteira) {
        setTotaisCarteira({
          ...totaisCarteira,
          [anterior.status]: Math.max(0, (totaisCarteira[anterior.status] ?? 0) - 1),
          [novoStatus]: (totaisCarteira[novoStatus] ?? 0) + 1,
        });
      }
      setVendedores((prev) =>
        prev.map((v) =>
          v.login === carteiraVendedor.login ? ajustarContadores(v, anterior.status, novoStatus) : v
        )
      );
    } catch (e) {
      console.error('Erro ao atualizar status:', e);
      setClientes((prev) =>
        prev.map((c) => (c.cnpj === cliente.cnpj ? { ...c, ...anterior } : c))
      );
    } finally {
      setSalvandoCnpj(null);
    }
  };

  const importar = async () => {
    const ok = await confirmar({
      title: 'Importar vendedores e carteiras',
      description:
        'A importação traz do TMS todos os vendedores e as carteiras de clientes, reescrevendo os vínculos existentes.\n\nOs status de negociação já definidos são preservados.\n\nDeseja continuar?',
      confirmText: 'Importar',
    });
    if (!ok) return;

    try {
      setImportando(true);
      await apiFetch(API, {
        method: 'POST',
        body: JSON.stringify({ action: 'importar' }),
      });
      await carregarVendedores();
    } catch (e) {
      console.error('Erro ao importar vendedores:', e);
    } finally {
      setImportando(false);
    }
  };

  const exportarCsv = async () => {
    try {
      setExportando(true);
      const resp = await fetch(`${API}?action=exportar`, {
        method: 'GET',
        headers: getDefaultHeaders(),
      });

      if (!resp.ok) {
        toast.error('Falha ao exportar a planilha');
        return;
      }

      const blob = await resp.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `vendedores_carteiras_${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '')}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      toast.success('Planilha exportada');
    } catch (e: any) {
      toast.error('Erro ao exportar', { description: e?.message || 'Falha inesperada.' });
    } finally {
      setExportando(false);
    }
  };

  const buscarCliente = async () => {
    const termo = buscaGlobal.trim();
    if (termo === '') {
      toast.error('Informe o nome ou o CNPJ do cliente');
      return;
    }

    try {
      setBuscandoCliente(true);
      setBuscaOpen(true);
      setResultadoBusca(null);
      const resp = await apiFetch(`${API}?action=buscar_cliente&q=${encodeURIComponent(termo)}`);
      if (resp?.success) {
        setResultadoBusca(resp.clientes || []);
      } else {
        setResultadoBusca([]);
      }
    } catch (e) {
      console.error('Erro ao buscar cliente:', e);
      setResultadoBusca([]);
    } finally {
      setBuscandoCliente(false);
    }
  };

  // ============ DERIVADOS ============
  const vendedoresFiltrados = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    return vendedores.filter((v) => {
      const combinaTexto =
        !termo ||
        v.login.toLowerCase().includes(termo) ||
        v.nome.toLowerCase().includes(termo);
      const combinaTele =
        tvFiltro === 'all' || (tvFiltro === 'S' ? v.tele_venda : !v.tele_venda);
      return combinaTexto && combinaTele;
    });
  }, [vendedores, busca, tvFiltro]);

  const vendedoresOrdenados = useMemo(
    () => vendedorSort.sortData(vendedoresFiltrados),
    [vendedoresFiltrados, vendedorSort]
  );

  const totalPaginas = Math.max(1, Math.ceil(vendedoresOrdenados.length / ITEMS_PER_PAGE));
  const inicio = (pagina - 1) * ITEMS_PER_PAGE;
  const vendedoresPagina = vendedoresOrdenados.slice(inicio, inicio + ITEMS_PER_PAGE);

  const clientesFiltrados = useMemo(() => {
    const termo = buscaCliente.trim().toLowerCase();
    return clientes.filter(
      (c) =>
        (!termo ||
          c.nome.toLowerCase().includes(termo) ||
          c.cnpj_fmt.toLowerCase().includes(termo) ||
          String(c.cidade ?? '').toLowerCase().includes(termo)) &&
        (!statusCarteiraFiltro || c.status === statusCarteiraFiltro)
    );
  }, [clientes, buscaCliente, statusCarteiraFiltro]);

  const clientesOrdenados = useMemo(() => {
    if (clienteSort.sortField !== 'data_ult_mvto') {
      return clienteSort.sortData(clientesFiltrados);
    }

    const direcao = clienteSort.sortDirection === 'asc' ? 1 : -1;
    return [...clientesFiltrados].sort(
      (a, b) =>
        direcao *
        dataBRParaOrdenacao(a.data_ult_mvto).localeCompare(
          dataBRParaOrdenacao(b.data_ult_mvto)
        )
    );
  }, [clientesFiltrados, clienteSort]);

  const totalPaginasCarteira = Math.max(
    1,
    Math.ceil(clientesOrdenados.length / ITEMS_PER_PAGE_CARTEIRA)
  );
  const inicioCarteira = (paginaCarteira - 1) * ITEMS_PER_PAGE_CARTEIRA;
  const clientesPagina = clientesOrdenados.slice(
    inicioCarteira,
    inicioCarteira + ITEMS_PER_PAGE_CARTEIRA
  );

  return (
    <AdminLayout title="VENDEDORES E CARTEIRAS">
      <Card>
        <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-4 gap-4">
          <div className="min-w-0">
            <CardTitle>Vendedores</CardTitle>
            <CardDescription>
              Carteiras de clientes e status da negociação
            </CardDescription>

            {paramsComissao && (
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Regras de comissão:
                </span>
                {PARAMS_COMISSAO_DISPLAY.map(({ key, label, title }) => {
                  const ativo = paramsComissao[key];
                  return (
                    <Badge
                      key={key}
                      variant="outline"
                      title={ativo ? title : `Inativo — ${title}`}
                      className={`gap-1.5 text-[11px] h-5 px-2 whitespace-nowrap font-normal ${
                        ativo
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300'
                          : 'border-slate-200 bg-slate-50 text-slate-400 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-500'
                      }`}
                    >
                      <span
                        className={`size-1.5 rounded-full ${
                          ativo ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'
                        }`}
                      />
                      {label}
                    </Badge>
                  );
                })}
              </div>
            )}

            <p className="mt-2 text-[11px] text-slate-400 dark:text-slate-500">
              Clique sobre os números para ver os clientes.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              variant="outline"
              size="sm"
              className="gap-2 h-9"
              onClick={importar}
              disabled={importando || loading}
            >
              {importando ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <RefreshCw className="w-4 h-4" />
              )}
              {importando ? 'Importando...' : 'Importar do TMS'}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="gap-2 h-9"
              onClick={exportarCsv}
              disabled={exportando}
            >
              {exportando ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              Exportar CSV
            </Button>
          </div>
        </CardHeader>

        <CardContent>
          {/* FILTROS */}
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[240px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <Input
                type="text"
                placeholder="Buscar vendedor por login ou nome..."
                value={busca}
                onChange={(e) => {
                  setBusca(e.target.value);
                  setPagina(1);
                }}
                className="pl-10 h-9"
              />
            </div>
            {busca && (
              <Button
                variant="ghost"
                size="sm"
                className="gap-2 h-9"
                onClick={() => {
                  setBusca('');
                  setPagina(1);
                }}
              >
                <X className="w-4 h-4" />
                Limpar
              </Button>
            )}

            <div className="flex items-center gap-2 h-9">
              <span className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                Tele-vendas:
              </span>
              <Select
                value={tvFiltro}
                onValueChange={(v) => {
                  setTvFiltro(v as 'all' | 'S' | 'N');
                  setPagina(1);
                }}
              >
                <SelectTrigger className="h-9 w-[110px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Ambos</SelectItem>
                  <SelectItem value="S">Sim</SelectItem>
                  <SelectItem value="N">Não</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="w-px h-6 bg-slate-200 dark:bg-slate-700 mx-1 hidden md:block" />

            <div className="relative flex-1 min-w-[240px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <Input
                type="text"
                placeholder="Buscar cliente (nome ou CNPJ) e ver o vendedor..."
                value={buscaGlobal}
                onChange={(e) => setBuscaGlobal(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') buscarCliente();
                }}
                className="pl-10 h-9"
              />
            </div>
            <Button size="sm" className="gap-2 h-9" onClick={buscarCliente} disabled={buscandoCliente}>
              {buscandoCliente ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Search className="w-4 h-4" />
              )}
              Buscar cliente
            </Button>
          </div>

          {loading ? (
            <div className="flex items-center justify-center py-16">
              <Loader2 className="w-6 h-6 animate-spin text-slate-400" />
            </div>
          ) : (
            <>
              <div className="rounded-md border border-border overflow-hidden [&>div]:overflow-x-hidden">
                <Table className="table-fixed w-full">
                  <TableHeader>
                    <TableRow>
                      <SortableTableHeader
                        field="login"
                        label="Login"
                        currentSortField={vendedorSort.sortField}
                        currentSortDirection={vendedorSort.sortDirection}
                        onSort={vendedorSort.handleSort}
                        className="w-[8%] !px-2 !py-2 text-[11px] leading-tight"
                      />
                      <SortableTableHeader
                        field="nome"
                        label="Nome"
                        currentSortField={vendedorSort.sortField}
                        currentSortDirection={vendedorSort.sortDirection}
                        onSort={vendedorSort.handleSort}
                        className="w-[18%] !px-2 !py-2 text-[11px] leading-tight"
                      />
                      {([
                        ['qtd_cadastrado', 'Cadastrados'],
                        ['qtd_prospeccao', 'Prospecção'],
                        ['qtd_negociacao', 'Negociação'],
                        ['qtd_conquista', 'Conquista'],
                        ['qtd_reconquista', 'Reconquista'],
                      ] as const).map(([field, label]) => (
                        <SortableTableHeader
                          key={field}
                          field={field}
                          label={label}
                          currentSortField={vendedorSort.sortField}
                          currentSortDirection={vendedorSort.sortDirection}
                          onSort={vendedorSort.handleSort}
                          className="w-[10%] !px-2 !py-2 text-[11px] leading-tight text-center [&>button]:mx-auto"
                        />
                      ))}
                      <SortableTableHeader
                        field="qtd_clientes"
                        label="Total"
                        currentSortField={vendedorSort.sortField}
                        currentSortDirection={vendedorSort.sortDirection}
                        onSort={vendedorSort.handleSort}
                        className="w-[16%] !px-2 !py-2 text-[11px] leading-tight text-center [&>button]:mx-auto"
                      />
                      <TableHead className="w-[8%] !px-2 !py-2 text-[11px] leading-tight text-center">
                        Config.
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {vendedoresPagina.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={9} className="text-center text-slate-500 py-10">
                          {busca || tvFiltro !== 'all'
                            ? 'Nenhum vendedor encontrado para os filtros aplicados.'
                            : 'Nenhum vendedor cadastrado. Clique em "Importar do TMS" para começar.'}
                        </TableCell>
                      </TableRow>
                    ) : (
                      vendedoresPagina.map((v) => (
                        <TableRow key={v.login}>
                          <TableCell className="p-2 font-mono text-xs truncate" title={v.login}>
                            {v.login}
                          </TableCell>
                          <TableCell className="p-2 font-medium truncate max-w-0" title={v.nome}>
                            {v.nome}
                          </TableCell>
                          {([
                            ['D', 'qtd_cadastrado', 'text-slate-600 dark:text-slate-300'],
                            ['P', 'qtd_prospeccao', 'text-amber-600 dark:text-amber-400'],
                            ['N', 'qtd_negociacao', 'text-indigo-600 dark:text-indigo-400'],
                            ['C', 'qtd_conquista', 'text-emerald-600 dark:text-emerald-400'],
                            ['R', 'qtd_reconquista', 'text-rose-600 dark:text-rose-400'],
                          ] as const).map(([status, field, color]) => (
                            <TableCell key={status} className="p-2 text-center tabular-nums">
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className={`h-7 min-w-8 px-1 font-semibold ${v[field] > 0 ? color : 'text-slate-400'}`}
                                onClick={() => abrirCarteira(v, status)}
                                disabled={v[field] === 0}
                                title={`Ver clientes ${STATUS_MAP[status].label.toLowerCase()}`}
                              >
                                {v[field]}
                              </Button>
                            </TableCell>
                          ))}
                          <TableCell className="p-2 text-center tabular-nums">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-7 min-w-8 px-1 font-semibold"
                              onClick={() => abrirCarteira(v)}
                              disabled={v.qtd_clientes === 0}
                              title="Ver todos os clientes da carteira"
                            >
                              {v.qtd_clientes}
                            </Button>
                          </TableCell>
                          <TableCell className="p-2 text-center">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-7 w-7 p-0 text-slate-500 hover:text-slate-800 dark:hover:text-slate-100"
                              onClick={() => abrirConfig(v)}
                              title="Configurações do vendedor"
                              aria-label={`Configurações de ${v.nome}`}
                            >
                              <Settings className="w-4 h-4" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>

              {/* TOTALIZADORES */}
              {totais && (
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    {vendedoresFiltrados.length} vendedor(es)
                  </span>
                  <span className="text-slate-300 dark:text-slate-600">|</span>
                  <span>
                    <strong className="text-slate-800 dark:text-slate-100">{totais.clientes}</strong> clientes
                  </span>
                  <StatusBadge status="D" />
                  <span className="tabular-nums">{totais.cadastrado}</span>
                  <StatusBadge status="P" />
                  <span className="tabular-nums">{totais.prospeccao}</span>
                  <StatusBadge status="N" />
                  <span className="tabular-nums">{totais.negociacao}</span>
                  <StatusBadge status="C" />
                  <span className="tabular-nums">{totais.conquista}</span>
                  <StatusBadge status="R" />
                  <span className="tabular-nums">{totais.reconquista}</span>
                </div>
              )}

              {/* PAGINAÇÃO */}
              {totalPaginas > 1 && (
                <div className="flex items-center justify-between mt-4">
                  <div className="text-sm text-slate-600 dark:text-slate-400">
                    Exibindo {inicio + 1} a {Math.min(inicio + ITEMS_PER_PAGE, vendedoresOrdenados.length)} de{' '}
                    {vendedoresOrdenados.length}
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setPagina((p) => Math.max(1, p - 1))}
                      disabled={pagina === 1}
                    >
                      <ChevronLeft className="w-4 h-4" />
                      Anterior
                    </Button>
                    <div className="text-sm text-slate-600 dark:text-slate-400">
                      Página {pagina} de {totalPaginas}
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setPagina((p) => Math.min(totalPaginas, p + 1))}
                      disabled={pagina === totalPaginas}
                    >
                      Próxima
                      <ChevronRight className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* ================= DIALOG: CONFIGURAÇÕES DO VENDEDOR ================= */}
      <Dialog
        open={configOpen}
        onOpenChange={(o) => {
          if (!salvandoConfig) setConfigOpen(o);
        }}
      >
        <DialogContent className="max-w-lg max-h-[90vh] overflow-hidden !flex flex-col">
          <DialogHeader className="shrink-0">
            <DialogTitle className="flex items-center gap-2">
              Configurações do vendedor
              {configVendedor?.login && (
                <Badge className="bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 font-mono text-[11px]">
                  {configVendedor.login}
                </Badge>
              )}
            </DialogTitle>
            <DialogDescription>{configVendedor?.nome ?? '—'}</DialogDescription>
          </DialogHeader>

          <div className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-5">
            <div className="flex items-start justify-between gap-4 rounded-md border border-border p-3">
              <div className="min-w-0">
                <div className="text-sm font-medium">Tele-vendas</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Marca o vendedor como tele-vendas (atendimento por telefone).
                </div>
              </div>
              <Switch
                checked={configForm.tele_venda}
                onCheckedChange={(checked) =>
                  setConfigForm((f) => ({ ...f, tele_venda: checked }))
                }
                disabled={salvandoConfig}
                aria-label="Tele-vendas"
              />
            </div>

            <div>
              <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Regras de comissão (base de cálculo)
              </div>
              <div className="space-y-2">
                {PARAMS_COMISSAO_DISPLAY.map(({ key, label, title }) => (
                  <div
                    key={key}
                    className="flex items-start justify-between gap-4 rounded-md border border-border p-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium">{label}</div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">{title}</div>
                    </div>
                    <Switch
                      checked={configForm[key]}
                      onCheckedChange={(checked) =>
                        setConfigForm((f) => ({ ...f, [key]: checked }))
                      }
                      disabled={salvandoConfig}
                      aria-label={label}
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="shrink-0 flex items-center justify-end gap-2 pt-4">
            <Button
              variant="outline"
              onClick={() => setConfigOpen(false)}
              disabled={salvandoConfig}
            >
              Cancelar
            </Button>
            <Button onClick={salvarConfig} disabled={salvandoConfig} className="gap-2">
              {salvandoConfig && <Loader2 className="w-4 h-4 animate-spin" />}
              Salvar
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ================= DIALOG: CARTEIRA ================= */}
      <Dialog open={carteiraOpen} onOpenChange={setCarteiraOpen}>
        <DialogContent className="max-w-6xl h-[90vh] max-h-[90vh] min-h-0 overflow-hidden !flex flex-col">
          <DialogHeader className="shrink-0">
            <DialogTitle className="flex items-center gap-2">
              Carteira de {carteiraVendedor?.nome ?? '—'}
              {carteiraVendedor?.login && (
                <Badge className="bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 font-mono text-[11px]">
                  {carteiraVendedor.login}
                </Badge>
              )}
              {carteiraVendedor?.tele_venda && (
                <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200 text-[11px]">
                  <Phone className="w-3 h-3 mr-1" />
                  TELE-VENDA
                </Badge>
              )}
            </DialogTitle>
            <DialogDescription>
              {statusCarteiraFiltro
                ? `Clientes com status ${STATUS_MAP[statusCarteiraFiltro].label}`
                : 'Defina o status da negociação de cada cliente da carteira'}
            </DialogDescription>
          </DialogHeader>

          <div className="shrink-0 py-3 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <Input
                  type="text"
                  placeholder="Buscar cliente na carteira..."
                  value={buscaCliente}
                  onChange={(e) => {
                    setBuscaCliente(e.target.value);
                    setPaginaCarteira(1);
                  }}
                  className="pl-10 h-9"
                />
              </div>
              {buscaCliente && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="gap-2 h-9"
                  onClick={() => {
                    setBuscaCliente('');
                    setPaginaCarteira(1);
                  }}
                >
                  <X className="w-4 h-4" />
                  Limpar
                </Button>
              )}
              {statusCarteiraFiltro && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-9"
                  onClick={() => {
                    setStatusCarteiraFiltro(null);
                    setPaginaCarteira(1);
                  }}
                >
                  Ver todos os status
                </Button>
              )}
              <div className="flex items-center gap-2 ml-auto">
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-2 h-9"
                  onClick={() => carteiraVendedor && carregarClientes(carteiraVendedor.login)}
                  disabled={loadingClientes}
                >
                  {loadingClientes ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <RefreshCw className="w-4 h-4" />
                  )}
                  Atualizar
                </Button>
              </div>
            </div>

            {totaisCarteira && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  {statusCarteiraFiltro
                    ? `${totaisCarteira[statusCarteiraFiltro]} cliente(s) neste status`
                    : `${totaisCarteira.total} cliente(s) na carteira`}
                </span>
                {!statusCarteiraFiltro && (
                  <>
                    <span className="text-slate-300 dark:text-slate-600">|</span>
                    <StatusBadge status="D" />
                    <span className="tabular-nums">{totaisCarteira.D}</span>
                    <StatusBadge status="P" />
                    <span className="tabular-nums">{totaisCarteira.P}</span>
                    <StatusBadge status="N" />
                    <span className="tabular-nums">{totaisCarteira.N}</span>
                    <StatusBadge status="C" />
                    <span className="tabular-nums">{totaisCarteira.C}</span>
                    <StatusBadge status="R" />
                    <span className="tabular-nums">{totaisCarteira.R}</span>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pr-1">
            {loadingClientes ? (
              <div className="flex items-center justify-center py-16">
                <Loader2 className="w-6 h-6 animate-spin text-slate-400" />
              </div>
            ) : (
              <div className="rounded-md border border-border overflow-hidden">
                <Table className="w-full table-fixed text-[11px]">
                  <TableHeader>
                    <TableRow>
                      <SortableTableHeader
                        field="nome"
                        label="Cliente"
                        currentSortField={clienteSort.sortField}
                        currentSortDirection={clienteSort.sortDirection}
                        onSort={clienteSort.handleSort}
                        className="w-[23%] !px-2 !py-2 !text-[11px] !normal-case tracking-normal"
                      />
                      <SortableTableHeader
                        field="cidade"
                        label="Cidade/UF"
                        currentSortField={clienteSort.sortField}
                        currentSortDirection={clienteSort.sortDirection}
                        onSort={clienteSort.handleSort}
                        className="w-[13%] !px-2 !py-2 !text-[11px] !normal-case tracking-normal"
                      />
                      <SortableTableHeader
                        field="data_ult_mvto"
                        label="Últ. Mvto."
                        currentSortField={clienteSort.sortField}
                        currentSortDirection={clienteSort.sortDirection}
                        onSort={clienteSort.handleSort}
                        className="w-[10%] !px-2 !py-2 !text-[11px] !normal-case tracking-normal"
                      />
                      <SortableTableHeader
                        field="status"
                        label="Status"
                        currentSortField={clienteSort.sortField}
                        currentSortDirection={clienteSort.sortDirection}
                        onSort={clienteSort.handleSort}
                        className="w-[17%] !px-2 !py-2 !text-[11px] !normal-case tracking-normal"
                      />
                      <SortableTableHeader
                        field="data_status"
                        label="Data Status"
                        currentSortField={clienteSort.sortField}
                        currentSortDirection={clienteSort.sortDirection}
                        onSort={clienteSort.handleSort}
                        className="w-[10%] !px-2 !py-2 !text-[11px] !normal-case tracking-normal"
                      />
                      <TableHead className="w-[27%] !px-2 !py-2 text-left text-[11px] !normal-case tracking-normal">
                        Comissões
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {clientesPagina.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={6} className="text-center text-slate-500 py-10">
                          {buscaCliente
                            ? 'Nenhum cliente encontrado nessa carteira.'
                            : 'Este vendedor não possui clientes na carteira.'}
                        </TableCell>
                      </TableRow>
                    ) : (
                      clientesPagina.map((c) => (
                        <TableRow key={c.cnpj}>
                          <TableCell className="max-w-0 !whitespace-normal !px-2 py-1.5">
                            <div className="truncate font-semibold text-xs" title={c.nome}>
                              {c.nome}
                            </div>
                            <div className="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400" title={c.cnpj_fmt}>
                              {c.cnpj_fmt}
                            </div>
                          </TableCell>
                          <TableCell className="max-w-0 !whitespace-normal !px-2 py-1.5">
                            <div
                              className="truncate text-slate-600 dark:text-slate-300"
                              title={`${c.cidade}${c.uf ? `/${c.uf}` : ''}`}
                            >
                              {c.cidade}{c.uf ? `/${c.uf}` : ''}
                            </div>
                          </TableCell>
                          <TableCell className="!px-2 py-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                            <span className="block truncate" title={c.data_ult_mvto || '—'}>
                              {c.data_ult_mvto || '—'}
                            </span>
                          </TableCell>
                          <TableCell className="!px-2 py-1.5">
                            <div className="flex min-w-0 items-center gap-1">
                              <Select
                                value={c.status}
                                onValueChange={(v) => alterarStatus(c, v as StatusCodigo)}
                                disabled={salvandoCnpj === c.cnpj}
                              >
                                <SelectTrigger className="h-7 min-w-0 w-full px-2 text-[10px]">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {STATUS_LIST.map((s) => (
                                    <SelectItem key={s.value} value={s.value} className="text-xs">
                                      {s.label}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              {salvandoCnpj === c.cnpj && (
                                <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" />
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="!px-2 py-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                            <span className="block truncate" title={c.data_status || '—'}>
                              {c.data_status || '—'}
                            </span>
                          </TableCell>
                          <TableCell className="!whitespace-normal !px-2 py-1.5">
                            <PeriodosComissao cliente={c} />
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            )}
          </div>

          <div className="shrink-0 border-t pt-3 flex items-center justify-between gap-2">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {clientesOrdenados.length > ITEMS_PER_PAGE_CARTEIRA
                ? `Exibindo ${inicioCarteira + 1} a ${Math.min(
                    inicioCarteira + ITEMS_PER_PAGE_CARTEIRA,
                    clientesOrdenados.length
                  )} de ${clientesOrdenados.length}`
                : `${clientesOrdenados.length} cliente(s)`}
            </div>
            <div className="flex items-center gap-2">
              {totalPaginasCarteira > 1 && (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setPaginaCarteira((p) => Math.max(1, p - 1))}
                    disabled={paginaCarteira === 1}
                  >
                    <ChevronLeft className="w-4 h-4" />
                    Anterior
                  </Button>
                  <span className="text-sm text-slate-600 dark:text-slate-400">
                    Página {paginaCarteira} de {totalPaginasCarteira}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setPaginaCarteira((p) => Math.min(totalPaginasCarteira, p + 1))}
                    disabled={paginaCarteira === totalPaginasCarteira}
                  >
                    Próxima
                    <ChevronRight className="w-4 h-4" />
                  </Button>
                </>
              )}
              <Button variant="outline" size="sm" onClick={() => setCarteiraOpen(false)}>
                Fechar
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* ================= DIALOG: BUSCA DE CLIENTE ================= */}
      <Dialog open={buscaOpen} onOpenChange={setBuscaOpen}>
        <DialogContent className="max-w-3xl h-[90vh] max-h-[90vh] min-h-0 overflow-hidden !flex flex-col">
          <DialogHeader className="shrink-0">
            <DialogTitle className="flex items-center gap-2">
              <UserSquare2 className="w-4 h-4" />
              Cliente — {buscaGlobal}
            </DialogTitle>
            <DialogDescription>Vendedor(es) responsáveis pela carteira deste cliente</DialogDescription>
          </DialogHeader>

          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pr-1 py-2 space-y-3">
            {buscandoCliente ? (
              <div className="flex items-center justify-center py-16">
                <Loader2 className="w-6 h-6 animate-spin text-slate-400" />
              </div>
            ) : !resultadoBusca || resultadoBusca.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-slate-500 gap-2">
                <Info className="w-6 h-6" />
                Nenhum cliente encontrado.
              </div>
            ) : (
              resultadoBusca.map((c) => (
                <div
                  key={c.cnpj}
                  className="rounded-lg border border-border p-4 space-y-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Building2 className="w-4 h-4 text-slate-400 shrink-0" />
                      <span className="font-semibold truncate">{c.nome}</span>
                      <Badge className="bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 font-mono text-[11px]">
                        {c.cnpj_fmt}
                      </Badge>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      {c.cidade ? `${c.cidade}${c.uf ? ` / ${c.uf}` : ''}` : '—'}
                    </div>
                  </div>

                  <div className="space-y-2">
                    {c.vendedores.map((v) => (
                      <div
                        key={`${c.cnpj}-${v.login}`}
                        className="flex items-center gap-2 flex-wrap rounded-md bg-slate-50 dark:bg-slate-800/50 px-3 py-2"
                      >
                        <Users className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="font-medium text-sm">{v.nome}</span>
                        <span className="font-mono text-[11px] text-slate-500">{v.login}</span>
                        {v.tele_venda && (
                          <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200 text-[10px] h-5 px-2">
                            <Phone className="w-3 h-3 mr-1" />
                            TELE-VENDA
                          </Badge>
                        )}
                        <span className="ml-auto flex items-center gap-2">
                          <StatusBadge status={v.status} />
                          <span className="text-[11px] text-slate-500 tabular-nums">
                            {v.data_status || '—'}
                          </span>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="shrink-0 border-t pt-3 flex justify-end">
            <Button variant="outline" size="sm" onClick={() => setBuscaOpen(false)}>
              Fechar
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {confirmarDialog}
    </AdminLayout>
  );
}

function campoContador(status: string): keyof Vendedor {
  switch (status) {
    case 'C':
      return 'qtd_conquista';
    case 'N':
      return 'qtd_negociacao';
    case 'P':
      return 'qtd_prospeccao';
    case 'R':
      return 'qtd_reconquista';
    default:
      return 'qtd_cadastrado';
  }
}

function ajustarContadores(v: Vendedor, de: string, para: string): Vendedor {
  const campoDe = campoContador(de);
  const campoPara = campoContador(para);
  const next = { ...v };
  next[campoDe] = Math.max(0, (v[campoDe] as number) - 1);
  next[campoPara] = ((v[campoPara] as number) || 0) + 1;
  return next;
}
