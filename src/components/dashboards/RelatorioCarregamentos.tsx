import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Area,
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  BarChart3,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Eye,
  FileSpreadsheet,
  Filter,
  Loader2,
  MapPin,
  Package,
  Printer,
  RefreshCw,
  Search,
  Truck,
  UserRound,
  Weight,
  X,
  Trash2,
} from 'lucide-react';
import { ENVIRONMENT } from '../../config/environment';
import { apiFetch } from '../../utils/apiUtils';
import { toast } from 'sonner';
import { useTooltipStyle } from './CustomTooltip';
import { FilterSelectVeiculo } from './FilterSelectVeiculo';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Card, CardContent } from '../ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog';
import { Input } from '../ui/input';
import { Label } from '../ui/label';

type FiltrosRelatorio = {
  unidade: string;
  inclusao_de: string;
  inclusao_ate: string;
  finalizacao_de: string;
  finalizacao_ate: string;
  placa: string;
  cnpj_proprietario: string;
  proprietario_label: string;
  status: string;
  ordem_impressa: string;
  tipo_carregamento: string;
  tempo_min: string;
  tempo_max: string;
};

type LinhaRelatorio = {
  unidade: string;
  seq_carregamento: number;
  placa: string;
  inclusao: string;
  finalizacao: string;
  hora_finalizacao: string;
  destinos: string;
  peso_real: number;
  peso_calc: number;
  cubagem: number;
  frete_disponivel: number;
  vlr_merc: number;
  vlr_frete: number;
  volumes: number;
  total_ctes: number;
  status: string;
  tipo_carregamento: string;
  ordem_impressa: boolean;
  proprietario: string;
  cnpj_proprietario: string;
  tempo_horas: number;
};

type ResumoRelatorio = {
  total: number;
  transferencias: number;
  entregas: number;
  simulados: number;
  iniciados: number;
  finalizados: number;
  peso_real: number;
  peso_calc: number;
  cubagem: number;
  frete_disponivel: number;
  vlr_merc: number;
  vlr_frete: number;
  volumes: number;
  tempo_medio_horas: number;
};

type Opcao = { value: string; label: string };

type Props = {
  unidadeUsuario: string;
  isMtz: boolean;
  legacyCards?: React.ReactNode;
  onFinalizar: (row: LinhaRelatorio) => Promise<boolean>;
  onExcluir: (row: LinhaRelatorio) => Promise<boolean>;
  onAbrirRoteirizador: (row: LinhaRelatorio, dadosRota: any) => void;
};

const CORES = ['#6366f1', '#10b981', '#f59e0b', '#ef4444', '#0ea5e9'];

const dataISO = (date: Date) => {
  const ano = date.getFullYear();
  const mes = String(date.getMonth() + 1).padStart(2, '0');
  const dia = String(date.getDate()).padStart(2, '0');
  return `${ano}-${mes}-${dia}`;
};

const periodoPadrao = () => {
  const hoje = new Date();
  const inicio = new Date(hoje);
  inicio.setDate(inicio.getDate() - 6);
  return { inclusao_de: dataISO(inicio), inclusao_ate: dataISO(hoje) };
};

const filtrosIniciais = (unidade: string): FiltrosRelatorio => ({
  unidade,
  ...periodoPadrao(),
  finalizacao_de: '',
  finalizacao_ate: '',
  placa: '',
  cnpj_proprietario: '',
  proprietario_label: '',
  status: 'Todos',
  ordem_impressa: 'Todos',
  tipo_carregamento: 'Todos',
  tempo_min: '0',
  tempo_max: '9999',
});

const fmtNum = (value: unknown, decimals = 0) =>
  (Number(value) || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

const fmtMoney = (value: unknown) =>
  (Number(value) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const fmtCompactMoney = (value: unknown) => {
  const amount = Number(value) || 0;
  return Math.abs(amount) >= 1_000_000
    ? `R$ ${fmtNum(amount / 1_000_000, 2)} mi`
    : fmtMoney(amount);
};

const fmtTons = (value: unknown) => `${fmtNum((Number(value) || 0) / 1000, 2)} t`;

// Converte horas decimais em dias, horas e minutos (ex: 32,4h -> "1 d 8 h 24 min")
const formatTempoHoras = (hours: unknown): string => {
  const totalMin = Math.round((Number(hours) || 0) * 60);
  if (totalMin <= 0) return '0 min';
  const dias = Math.floor(totalMin / 1440);
  const horas = Math.floor((totalMin % 1440) / 60);
  const minutos = totalMin % 60;
  const parts: string[] = [];
  if (dias > 0) parts.push(`${dias} d`);
  if (horas > 0) parts.push(`${horas} h`);
  if (minutos > 0) parts.push(`${minutos} min`);
  return parts.join(' ') || '0 min';
};

const fmtDateTime = (dateValue: string, timeValue = '') => {
  const raw = String(dateValue ?? '').trim();
  if (!raw) return '—';
  const date = raw.slice(0, 10);
  const match = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return raw;
  const time = String(timeValue || raw.slice(11, 16) || '').slice(0, 5);
  return `${match[3]}/${match[2]}${time ? ` ${time}` : ''}`;
};

const ocorToneClass = (tipoUltOcor: string, temCodigo: boolean): string => {
  const t = String(tipoUltOcor ?? '').trim().toUpperCase();
  if (!temCodigo) return 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200';
  if (t === 'P') return 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200';
  if (t === 'C') return 'bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-200';
  if (t === 'S') return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200';
  if (t === 'R') return 'bg-violet-100 text-violet-800 dark:bg-violet-900 dark:text-violet-200';
  if (t === 'I') return 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200';
  return 'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200';
};

const dateRangeValid = (from: string, to: string) => {
  if (!from || !to) return false;
  const start = new Date(`${from}T00:00:00`);
  const end = new Date(`${to}T00:00:00`);
  return !Number.isNaN(start.getTime())
    && !Number.isNaN(end.getTime())
    && end >= start
    && Math.floor((end.getTime() - start.getTime()) / 86400000) + 1 <= 90;
};

export function RelatorioCarregamentos({
  unidadeUsuario,
  isMtz,
  onFinalizar,
  onExcluir,
  onAbrirRoteirizador,
}: Props) {
  const [draft, setDraft] = useState<FiltrosRelatorio>(() => filtrosIniciais(isMtz ? '' : unidadeUsuario));
  const [filters, setFilters] = useState<FiltrosRelatorio>(() => filtrosIniciais(isMtz ? '' : unidadeUsuario));
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [options, setOptions] = useState<Opcao[]>([]);
  const [owners, setOwners] = useState<Opcao[]>([]);
  const [ownerTerm, setOwnerTerm] = useState('');
  const [ownerLoading, setOwnerLoading] = useState(false);
  const [ownerDropdownOpen, setOwnerDropdownOpen] = useState(false);
  const [rows, setRows] = useState<LinhaRelatorio[]>([]);
  const [summary, setSummary] = useState<ResumoRelatorio | null>(null);
  const [charts, setCharts] = useState<{ status: any[]; tipo: any[]; dias: any[] }>({ status: [], tipo: [], dias: [] });
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState('inclusao');
  const [direction, setDirection] = useState<'asc' | 'desc'>('desc');
  const [detail, setDetail] = useState<LinhaRelatorio | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailTab, setDetailTab] = useState<'resumo' | 'rota' | 'ctes'>('resumo');
  const [detailCtes, setDetailCtes] = useState<any[]>([]);
  const [ocorDialogOpen, setOcorDialogOpen] = useState(false);
  const [ocorDialogCte, setOcorDialogCte] = useState<any>(null);
  const [detailTotals, setDetailTotals] = useState<any>(null);
  const [routeData, setRouteData] = useState<any>(null);
  const [routeDataKey, setRouteDataKey] = useState('');
  const [routeLoading, setRouteLoading] = useState(false);
  const [actionKey, setActionKey] = useState('');
  const requestId = useRef(0);
  const detailKeyRef = useRef('');
  const detailRequestId = useRef(0);
  const routeRequestId = useRef(0);
  const tooltipStyle = useTooltipStyle();

  const fetchOptions = useCallback(async (tipo: string, termo: string, unidade: string) => {
    try {
      const result = await apiFetch(
        `${ENVIRONMENT.apiBaseUrl}/dashboards/disponiveis/get_relatorio_carregamentos.php`,
        { method: 'POST', body: JSON.stringify({ acao: 'buscar_opcoes', tipo, termo, unidade }) },
        true,
      );
      return result?.success && Array.isArray(result.items) ? result.items as Opcao[] : [];
    } catch {
      return [];
    }
  }, []);

  useEffect(() => {
    if (!isMtz) return;
    let active = true;
    apiFetch(
      `${ENVIRONMENT.apiBaseUrl}/dashboards/disponiveis/get_relatorio_carregamentos.php`,
      { method: 'POST', body: JSON.stringify({ acao: 'opcoes' }) },
      true,
    ).then((result: any) => {
      if (active && result?.success) setOptions(Array.isArray(result.unidades) ? result.unidades : []);
    }).catch(() => {
      if (active) toast.error('Não foi possível carregar as unidades.');
    });
    return () => { active = false; };
  }, [isMtz]);

  useEffect(() => {
    if (ownerTerm.trim().length < 3) {
      setOwners([]);
      setOwnerLoading(false);
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      setOwnerLoading(true);
      void fetchOptions('proprietario', ownerTerm.trim(), draft.unidade)
        .then((items) => {
          if (active) setOwners(items);
        })
        .finally(() => {
          if (active) setOwnerLoading(false);
        });
    }, 300);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [draft.unidade, fetchOptions, ownerTerm]);

  const loadReport = useCallback(async () => {
    const currentRequest = ++requestId.current;
    setLoading(true);
    try {
      const result: any = await apiFetch(
        `${ENVIRONMENT.apiBaseUrl}/dashboards/disponiveis/get_relatorio_carregamentos.php`,
        {
          method: 'POST',
          body: JSON.stringify({
            ...filters,
            cnpj_proprietario: filters.cnpj_proprietario,
          }),
        },
        true,
      );
      if (currentRequest !== requestId.current) return;
      if (!result?.success) {
        toast.error(result?.message || 'Não foi possível carregar o relatório.');
        setRows([]);
        setSummary(null);
        return;
      }
      setRows(Array.isArray(result.rows) ? result.rows : []);
      setSummary(result.summary ?? null);
      setCharts(result.charts ?? { status: [], tipo: [], dias: [] });
      setPage(1);
    } catch (error: any) {
      if (currentRequest !== requestId.current) return;
      toast.error(error?.message || 'Não foi possível carregar o relatório.');
      setRows([]);
      setSummary(null);
    } finally {
      if (currentRequest === requestId.current) setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  // Ordenação e paginação feitas no cliente (todos os registros já estão carregados)
  const pageSize = 50;
  const sortedRows = useMemo(() => {
    const arr = [...rows];
    arr.sort((a, b) => {
      let av: any = (a as any)[sort];
      let bv: any = (b as any)[sort];
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      if (typeof av === 'number' && typeof bv === 'number') {
        return direction === 'asc' ? av - bv : bv - av;
      }
      av = String(av);
      bv = String(bv);
      return direction === 'asc'
        ? av.localeCompare(bv, 'pt-BR')
        : bv.localeCompare(av, 'pt-BR');
    });
    return arr;
  }, [rows, sort, direction]);

  const pages = Math.max(1, Math.ceil(sortedRows.length / pageSize));
  const pagedRows = useMemo(() => {
    const start = (page - 1) * pageSize;
    return sortedRows.slice(start, start + pageSize);
  }, [sortedRows, page]);

  // Garante que a página atual não ultrapasse o total de páginas
  useEffect(() => {
    if (page > pages) setPage(pages);
  }, [page, pages]);

  const activeFilterLabels = useMemo(() => {
    const labels = [
      `Inclusão: ${fmtDateTime(filters.inclusao_de)} a ${fmtDateTime(filters.inclusao_ate)}`,
    ];
    if (filters.unidade) labels.push(`Unidade: ${filters.unidade}`);
    if (filters.finalizacao_de && filters.finalizacao_ate) {
      labels.push(`Finalização: ${fmtDateTime(filters.finalizacao_de)} a ${fmtDateTime(filters.finalizacao_ate)}`);
    }
    if (filters.placa) labels.push(`Placa: ${filters.placa}`);
    if (filters.cnpj_proprietario) labels.push(`Proprietário: ${filters.proprietario_label || filters.cnpj_proprietario}`);
    if (filters.status !== 'Todos') labels.push(`Status: ${filters.status}`);
    if (filters.ordem_impressa !== 'Todos') labels.push(`Ordem impressa: ${filters.ordem_impressa}`);
    if (filters.tipo_carregamento !== 'Todos') {
      labels.push(`Tipo: ${filters.tipo_carregamento === 'T' ? 'Transferência' : 'Entrega'}`);
    }
    if (filters.tempo_min !== '0' || filters.tempo_max !== '9999') {
      labels.push(`Tempo: ${filters.tempo_min} a ${filters.tempo_max} h`);
    }
    return labels;
  }, [filters]);

  const applyFilters = () => {
    if (!dateRangeValid(draft.inclusao_de, draft.inclusao_ate)) {
      toast.error('O período de inclusão deve ser válido e ter no máximo 90 dias.');
      return;
    }
    const finalStartSet = !!draft.finalizacao_de;
    const finalEndSet = !!draft.finalizacao_ate;
    if (finalStartSet !== finalEndSet || (finalStartSet && !dateRangeValid(draft.finalizacao_de, draft.finalizacao_ate))) {
      toast.error('Informe um período de finalização completo, válido e de até 90 dias.');
      return;
    }
    const tempoMin = draft.tempo_min.trim();
    const tempoMax = draft.tempo_max.trim();
    if (
      (tempoMin !== '' && (!Number.isFinite(Number(tempoMin)) || Number(tempoMin) < 0))
      || (tempoMax !== '' && (!Number.isFinite(Number(tempoMax)) || Number(tempoMax) < 0))
      || (tempoMin !== '' && tempoMax !== '' && Number(tempoMin) > Number(tempoMax))
    ) {
      toast.error('O tempo mínimo não pode ser maior que o máximo.');
      return;
    }
    const next = { ...draft };
    if (!isMtz) next.unidade = unidadeUsuario;
    setPage(1);
    setFilters(next);
    setFiltersOpen(false);
  };

  const resetFilters = () => {
    const next = filtrosIniciais(isMtz ? '' : unidadeUsuario);
    setDraft(next);
    setPage(1);
    setFilters(next);
    setOwnerTerm('');
    setOwnerDropdownOpen(false);
  };

  const toggleSort = (key: string) => {
    if (sort === key) setDirection((current) => current === 'asc' ? 'desc' : 'asc');
    else {
      setSort(key);
      setDirection(key === 'placa' || key === 'destinos' ? 'asc' : 'desc');
    }
    setPage(1);
  };

  const exportExcel = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const token = localStorage.getItem('auth_token');
      const response = await fetch(
        `${ENVIRONMENT.apiBaseUrl}/dashboards/disponiveis/exportar_relatorio_carregamentos.php`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            ...filters,
            rows: sortedRows,
          }),
        },
      );
      if (!response.ok) {
        const body = await response.text();
        let message = 'Erro ao exportar o relatório.';
        try { message = JSON.parse(body)?.message || message; } catch {}
        throw new Error(message);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `relatorio_carregamentos_${dataISO(new Date())}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast.success('Planilha Excel gerada.');
    } catch (error: any) {
      toast.error(error?.message || 'Erro ao exportar o relatório.');
    } finally {
      setExporting(false);
    }
  };

  const printOrder = async (row: LinhaRelatorio) => {
    const key = `${row.unidade}|${row.seq_carregamento}`;
    setActionKey(`print:${key}`);
    try {
      const token = localStorage.getItem('auth_token');
      const response = await fetch(
        `${ENVIRONMENT.apiBaseUrl}/dashboards/disponiveis/exportar_ordem_carregamento.php`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            unidade: row.unidade,
            placa: row.placa,
            seq_carregamento: row.seq_carregamento,
            rota: '',
            linhas: [],
            incluir_finalizados: true,
          }),
        },
      );
      if (!response.ok) {
        const body = await response.text();
        let message = 'Erro ao gerar a ordem de carregamento.';
        try { message = JSON.parse(body)?.message || message; } catch {}
        throw new Error(message);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `ordem_carregamento_${row.placa}_${dataISO(new Date())}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast.success('Ordem de carregamento gerada.');
      void loadReport();
    } catch (error: any) {
      toast.error(error?.message || 'Erro ao gerar a ordem de carregamento.');
    } finally {
      setActionKey('');
    }
  };

  const openDetails = async (row: LinhaRelatorio, tab: 'resumo' | 'rota' | 'ctes' = 'resumo') => {
    const key = `${row.unidade}|${row.seq_carregamento}`;
    const currentRequest = ++detailRequestId.current;
    detailKeyRef.current = key;
    routeRequestId.current += 1;
    setDetail(row);
    setDetailOpen(true);
    setDetailTab(tab);
    setDetailLoading(true);
    setRouteLoading(false);
    setDetailCtes([]);
    setDetailTotals(null);
    setRouteData(null);
    setRouteDataKey('');
    const payload = {
      unidade: row.unidade,
      placa: row.placa,
      seq_carregamento: row.seq_carregamento,
    };
    try {
      const ctesResult: any = await apiFetch(
        `${ENVIRONMENT.apiBaseUrl}/dashboards/disponiveis/get_ctes_carregamento.php`,
        { method: 'POST', body: JSON.stringify(payload) },
        true,
      );
      if (currentRequest !== detailRequestId.current || detailKeyRef.current !== key) return;
      if (ctesResult?.success) {
        setDetailCtes(Array.isArray(ctesResult.ctes) ? ctesResult.ctes : []);
        setDetailTotals(ctesResult.totais ?? null);
      } else {
        toast.error(ctesResult?.message || 'Não foi possível carregar os CT-es.');
      }
    } catch (error: any) {
      if (currentRequest !== detailRequestId.current) return;
      toast.error(error?.message || 'Não foi possível carregar os detalhes.');
    } finally {
      if (currentRequest === detailRequestId.current) setDetailLoading(false);
    }
  };

  const loadRoute = async (row: LinhaRelatorio) => {
    const key = `${row.unidade}|${row.seq_carregamento}`;
    if (routeData && routeDataKey === key) return;
    const currentRequest = ++routeRequestId.current;
    detailKeyRef.current = key;
    setRouteLoading(true);
    try {
      const result: any = await apiFetch(
        `${ENVIRONMENT.apiBaseUrl}/dashboards/disponiveis/get_rota_carregamento.php`,
        {
          method: 'POST',
          body: JSON.stringify({
            unidade: row.unidade,
            placa: row.placa,
            seq_carregamento: row.seq_carregamento,
          }),
        },
        true,
      );
      if (currentRequest !== routeRequestId.current || detailKeyRef.current !== key) return;
      if (result?.success) {
        setRouteData(result);
        setRouteDataKey(key);
      } else {
        toast.error(result?.message || 'Não foi possível carregar o roteiro.');
      }
    } catch (error: any) {
      if (currentRequest === routeRequestId.current) {
        toast.error(error?.message || 'Não foi possível carregar o roteiro.');
      }
    } finally {
      if (currentRequest === routeRequestId.current) setRouteLoading(false);
    }
  };

  const closeDetails = () => {
    detailRequestId.current += 1;
    routeRequestId.current += 1;
    detailKeyRef.current = '';
    setDetailOpen(false);
    setDetailLoading(false);
    setRouteLoading(false);
  };

  const statusData = charts.status ?? [];
  const tipoData = charts.tipo ?? [];
  const dailyData = (charts.dias ?? []).map((item: any) => ({
    ...item,
    dia_label: String(item.categoria ?? '').slice(5).split('-').reverse().join('/'),
  }));

  const MetricCard = ({ title, value, icon: Icon, tone }: { title: string; value: string; icon: any; tone: string }) => (
    <Card className="dark:bg-slate-900 dark:border-slate-700">
      <CardContent className="p-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className={`p-2 rounded-lg ${tone}`}><Icon className="w-4 h-4" /></div>
          <div className="min-w-0">
            <p className="text-lg font-bold text-slate-900 dark:text-slate-100 truncate tabular-nums">{value}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">{title}</p>
          </div>
        </div>
      </CardContent>
    </Card>
  );

  const SortButton = ({ field, children, align = 'left' }: { field: string; children: React.ReactNode; align?: 'left' | 'right' }) => (
    <button
      type="button"
      onClick={() => toggleSort(field)}
      className={`inline-flex items-center gap-1 font-semibold hover:text-indigo-600 dark:hover:text-indigo-400 ${align === 'right' ? 'justify-end' : 'justify-start'}`}
    >
      {children}
      {sort === field ? (direction === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />) : null}
    </button>
  );

  return (
    <div className="relative">
      {loading && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/25 backdrop-blur-sm">
          <div className="rounded-xl border border-slate-200 bg-white px-5 py-4 shadow-lg dark:border-slate-700 dark:bg-slate-900">
            <div className="flex items-center gap-3">
              <Loader2 className="w-5 h-5 animate-spin text-slate-400" />
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">Carregando relatório...</div>
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Buscando carregamentos.
            </div>
          </div>
        </div>
      )}

      <div className={`flex flex-col gap-4 ${loading ? 'blur-[1px] opacity-70 pointer-events-none select-none' : ''}`}>

      <Card className="order-2 dark:bg-slate-900 dark:border-slate-700">
        <CardContent className="p-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-indigo-500" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Indicadores dos carregamentos</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">Todos os indicadores consideram os filtros aplicados.</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => void loadReport()} disabled={loading}>
                {loading ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5 mr-1.5" />}
                Atualizar
              </Button>
              <Button type="button" size="sm" onClick={() => void exportExcel()} disabled={exporting || loading}>
                {exporting ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <FileSpreadsheet className="w-3.5 h-3.5 mr-1.5" />}
                Excel
              </Button>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
            <MetricCard title="Carregamentos" value={fmtNum(summary?.total)} icon={Truck} tone="bg-indigo-100 text-indigo-600 dark:bg-indigo-900/40 dark:text-indigo-300" />
            <MetricCard title="Transferências" value={fmtNum(summary?.transferencias)} icon={Truck} tone="bg-sky-100 text-sky-600 dark:bg-sky-900/40 dark:text-sky-300" />
            <MetricCard title="Entregas" value={fmtNum(summary?.entregas)} icon={MapPin} tone="bg-emerald-100 text-emerald-600 dark:bg-emerald-900/40 dark:text-emerald-300" />
            <MetricCard title="Peso real" value={fmtTons(summary?.peso_real)} icon={Weight} tone="bg-amber-100 text-amber-600 dark:bg-amber-900/40 dark:text-amber-300" />
            <MetricCard title="Frete disponível" value={fmtCompactMoney(summary?.frete_disponivel)} icon={Activity} tone="bg-cyan-100 text-cyan-600 dark:bg-cyan-900/40 dark:text-cyan-300" />
            <MetricCard title="Tempo médio" value={`${fmtNum(summary?.tempo_medio_horas, 1)} h`} icon={Clock3} tone="bg-violet-100 text-violet-600 dark:bg-violet-900/40 dark:text-violet-300" />
          </div>
          <div className="mt-3 grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
            <MetricCard title="Simulados" value={fmtNum(summary?.simulados)} icon={Activity} tone="bg-amber-100 text-amber-600 dark:bg-amber-900/40 dark:text-amber-300" />
            <MetricCard title="Iniciados" value={fmtNum(summary?.iniciados)} icon={Clock3} tone="bg-blue-100 text-blue-600 dark:bg-blue-900/40 dark:text-blue-300" />
            <MetricCard title="Finalizados" value={fmtNum(summary?.finalizados)} icon={Check} tone="bg-emerald-100 text-emerald-600 dark:bg-emerald-900/40 dark:text-emerald-300" />
            <MetricCard title="Peso cálculo" value={fmtTons(summary?.peso_calc)} icon={Weight} tone="bg-orange-100 text-orange-600 dark:bg-orange-900/40 dark:text-orange-300" />
            <MetricCard title="Cubagem" value={`${fmtNum(summary?.cubagem, 3)} m³`} icon={Package} tone="bg-teal-100 text-teal-600 dark:bg-teal-900/40 dark:text-teal-300" />
            <MetricCard title="Volumes" value={fmtNum(summary?.volumes)} icon={Package} tone="bg-fuchsia-100 text-fuchsia-600 dark:bg-fuchsia-900/40 dark:text-fuchsia-300" />
          </div>
          <div className="mt-3 grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="h-60 rounded-lg border border-slate-200 dark:border-slate-700 p-3">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">Status dos carregamentos</p>
              <ResponsiveContainer width="100%" height="90%">
                <PieChart>
                  <Pie data={statusData} dataKey="quantidade" nameKey="categoria" innerRadius={48} outerRadius={78} paddingAngle={3} stroke="none">
                    {statusData.map((item: any, index: number) => <Cell key={`${item.categoria}-${index}`} fill={CORES[index % CORES.length]} />)}
                  </Pie>
                  <Tooltip contentStyle={tooltipStyle as any} formatter={(value: any) => fmtNum(value)} />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="h-60 rounded-lg border border-slate-200 dark:border-slate-700 p-3">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">Tipo de carregamento</p>
              <ResponsiveContainer width="100%" height="90%">
                <PieChart>
                  <Pie data={tipoData} dataKey="quantidade" nameKey="categoria" innerRadius={48} outerRadius={78} paddingAngle={3} stroke="none">
                    {tipoData.map((item: any, index: number) => <Cell key={`${item.categoria}-${index}`} fill={CORES[(index + 1) % CORES.length]} />)}
                  </Pie>
                  <Tooltip contentStyle={tooltipStyle as any} formatter={(value: any) => fmtNum(value)} />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="h-64 rounded-lg border border-slate-200 dark:border-slate-700 p-3 lg:col-span-2">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">Carregamentos e frete por dia de inclusão</p>
              <ResponsiveContainer width="100%" height="88%">
                <ComposedChart data={dailyData} margin={{ left: 4, right: 12 }}>
                  <defs>
                    <linearGradient id="relatorioFreteGradient" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#10b981" stopOpacity={0.35} />
                      <stop offset="100%" stopColor="#10b981" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="dia_label" tick={{ fontSize: 10 }} />
                  <YAxis yAxisId="left" allowDecimals={false} tick={{ fontSize: 10 }} />
                  <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 10 }} />
                  <Tooltip contentStyle={tooltipStyle as any} formatter={(value: any, name: any) => name === 'Frete' ? fmtMoney(value) : fmtNum(value)} />
                  <Legend />
                  <Bar yAxisId="left" dataKey="quantidade" name="Carregamentos" fill="#6366f1" radius={[3, 3, 0, 0]} />
                  <Area
                    type="monotone"
                    yAxisId="right"
                    dataKey="frete"
                    name="Frete"
                    baseValue={0}
                    stroke="#10b981"
                    strokeWidth={2}
                    fill="url(#relatorioFreteGradient)"
                    dot={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <div className="h-64 rounded-lg border border-slate-200 dark:border-slate-700 p-3 lg:col-span-2">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">Tempo médio de carregamento por dia de inclusão</p>
              <ResponsiveContainer width="100%" height="88%">
                <ComposedChart data={dailyData} margin={{ left: 4, right: 12 }}>
                  <defs>
                    <linearGradient id="relatorioTempoGradient" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#f59e0b" stopOpacity={0.35} />
                      <stop offset="100%" stopColor="#f59e0b" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="dia_label" tick={{ fontSize: 10 }} />
                  <YAxis allowDecimals tick={{ fontSize: 10 }} />
                  <Tooltip contentStyle={tooltipStyle as any} formatter={(value: any) => `${fmtNum(value, 1)} h`} />
                  <Legend />
                  <Area
                    type="monotone"
                    dataKey="tempo_medio_horas"
                    name="Tempo médio"
                    baseValue={0}
                    stroke="#f59e0b"
                    strokeWidth={2}
                    fill="url(#relatorioTempoGradient)"
                    dot={{ r: 2 }}
                    connectNulls
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="order-1 dark:bg-slate-900 dark:border-slate-700">
        <CardContent className="p-0">
          <button
            type="button"
            className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left"
            onClick={() => setFiltersOpen((value) => !value)}
          >
            <span className="flex items-center gap-2 text-sm font-semibold text-slate-800 dark:text-slate-100">
              <Filter className="w-4 h-4 text-indigo-500" />
              Filtros do relatório
              <Badge className="bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-200">{activeFilterLabels.length}</Badge>
            </span>
            <span className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              {filtersOpen ? 'Recolher' : 'Alterar filtros'}
              <ChevronDown className={`w-4 h-4 transition-transform ${filtersOpen ? 'rotate-180' : ''}`} />
            </span>
          </button>
          {!filtersOpen ? (
            <div className="px-4 pb-3 flex flex-wrap gap-1.5">
              {activeFilterLabels.map((label) => (
                <Badge key={label} variant="outline" className="font-normal text-[11px]">{label}</Badge>
              ))}
            </div>
          ) : (
            <div className="px-4 pb-4 border-t border-slate-200 dark:border-slate-700 pt-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 gap-3">
                <div className="space-y-1">
                  <Label>Unidade de carregamento</Label>
                  <Input
                    list="relatorio-unidades"
                    value={draft.unidade}
                    onChange={(event) => setDraft((old) => ({ ...old, unidade: event.target.value.toUpperCase() }))}
                    disabled={!isMtz}
                    placeholder={isMtz ? 'Todas as unidades' : unidadeUsuario}
                    className="h-9"
                  />
                  <datalist id="relatorio-unidades">
                    {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </datalist>
                </div>
                <div className="space-y-1">
                  <Label>Inclusão inicial</Label>
                  <Input type="date" value={draft.inclusao_de} onChange={(event) => setDraft((old) => ({ ...old, inclusao_de: event.target.value }))} className="h-9 dark:[color-scheme:dark]" />
                </div>
                <div className="space-y-1">
                  <Label>Inclusão final</Label>
                  <Input type="date" value={draft.inclusao_ate} onChange={(event) => setDraft((old) => ({ ...old, inclusao_ate: event.target.value }))} className="h-9 dark:[color-scheme:dark]" />
                </div>
                <div className="space-y-1">
                  <Label>Finalização inicial</Label>
                  <Input type="date" value={draft.finalizacao_de} onChange={(event) => setDraft((old) => ({ ...old, finalizacao_de: event.target.value }))} className="h-9 dark:[color-scheme:dark]" />
                </div>
                <div className="space-y-1">
                  <Label>Finalização final</Label>
                  <Input type="date" value={draft.finalizacao_ate} onChange={(event) => setDraft((old) => ({ ...old, finalizacao_ate: event.target.value }))} className="h-9 dark:[color-scheme:dark]" />
                </div>
                <div className="space-y-1">
                  <Label>Placa</Label>
                  <div className="[&_input]:h-9">
                    <FilterSelectVeiculo
                      value={draft.placa}
                      onChange={(value) => setDraft((old) => ({ ...old, placa: value.toUpperCase() }))}
                      placeholder="Buscar placa, modelo ou proprietário"
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label>Proprietário</Label>
                  <div
                    className="relative"
                    onBlur={(event) => {
                      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                        setOwnerDropdownOpen(false);
                      }
                    }}
                  >
                    <UserRound className="absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <Input
                      value={draft.proprietario_label}
                      onFocus={() => {
                        setOwnerDropdownOpen(true);
                        if (draft.proprietario_label) setOwnerTerm(draft.proprietario_label);
                      }}
                      onChange={(event) => {
                        const label = event.target.value;
                        setOwnerTerm(label);
                        setOwnerDropdownOpen(true);
                        setDraft((old) => ({ ...old, proprietario_label: label, cnpj_proprietario: '' }));
                      }}
                      placeholder="Buscar nome ou CNPJ"
                      className="h-9 pl-9 pr-9"
                    />
                    {draft.proprietario_label && (
                      <button
                        type="button"
                        className="absolute right-2 top-1/2 z-10 -translate-y-1/2 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                        title="Limpar proprietário"
                        onClick={() => {
                          setDraft((old) => ({ ...old, proprietario_label: '', cnpj_proprietario: '' }));
                          setOwnerTerm('');
                          setOwners([]);
                          setOwnerDropdownOpen(false);
                        }}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {ownerDropdownOpen && ownerTerm.trim().length >= 3 && (
                      <div className="absolute z-50 mt-1 max-h-72 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-800">
                        {ownerLoading ? (
                          <div className="flex items-center justify-center gap-2 px-3 py-4 text-xs text-slate-500 dark:text-slate-400">
                            <Loader2 className="h-4 w-4 animate-spin" />Buscando proprietários...
                          </div>
                        ) : owners.length > 0 ? owners.map((option) => (
                          <button
                            key={option.value}
                            type="button"
                            className="group w-full rounded-md px-3 py-2 text-left transition-colors hover:bg-slate-100 dark:hover:bg-slate-700"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => {
                              setDraft((old) => ({
                                ...old,
                                proprietario_label: option.label,
                                cnpj_proprietario: option.value,
                              }));
                              setOwnerTerm(option.label);
                              setOwnerDropdownOpen(false);
                            }}
                          >
                            <span className="block truncate text-sm font-medium text-slate-800 group-hover:text-indigo-600 dark:text-slate-100 dark:group-hover:text-indigo-300">{option.label || 'Proprietário sem nome'}</span>
                            <span className="mt-0.5 block font-mono text-[11px] text-slate-500 dark:text-slate-400">{option.value}</span>
                          </button>
                        )) : (
                          <div className="px-3 py-4 text-center text-xs text-slate-500 dark:text-slate-400">Nenhum proprietário encontrado.</div>
                        )}
                      </div>
                    )}
                    {ownerDropdownOpen && ownerTerm.trim().length > 0 && ownerTerm.trim().length < 3 && (
                      <div className="absolute z-50 mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-500 shadow-lg dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">
                        Digite ao menos 3 caracteres para buscar.
                      </div>
                    )}
                  </div>
                </div>
                <div className="space-y-1">
                  <Label>Status</Label>
                  <select value={draft.status} onChange={(event) => setDraft((old) => ({ ...old, status: event.target.value }))} className="h-9 w-full rounded-md border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950">
                    {['Todos', 'Simulado', 'Iniciado', 'Finalizado'].map((value) => <option key={value}>{value}</option>)}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label>Ordem impressa</Label>
                  <select value={draft.ordem_impressa} onChange={(event) => setDraft((old) => ({ ...old, ordem_impressa: event.target.value }))} className="h-9 w-full rounded-md border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950">
                    {['Todos', 'Sim', 'Não'].map((value) => <option key={value}>{value}</option>)}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label>Tipo de carregamento</Label>
                  <select value={draft.tipo_carregamento} onChange={(event) => setDraft((old) => ({ ...old, tipo_carregamento: event.target.value }))} className="h-9 w-full rounded-md border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950">
                    <option value="Todos">Todos</option><option value="T">Transferência</option><option value="E">Entrega</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <Label>Tempo mínimo (h)</Label>
                  <Input type="number" min="0" value={draft.tempo_min} onChange={(event) => setDraft((old) => ({ ...old, tempo_min: event.target.value }))} className="h-9" />
                </div>
                <div className="space-y-1">
                  <Label>Tempo máximo (h)</Label>
                  <Input type="number" min="0" value={draft.tempo_max} onChange={(event) => setDraft((old) => ({ ...old, tempo_max: event.target.value }))} className="h-9" />
                </div>
              </div>
              <div className="mt-3 flex flex-wrap justify-end gap-2">
                <Button type="button" variant="outline" size="sm" onClick={resetFilters}>
                  <X className="w-3.5 h-3.5 mr-1.5" />Limpar filtros
                </Button>
                <Button type="button" size="sm" onClick={applyFilters}>
                  <Search className="w-3.5 h-3.5 mr-1.5" />Aplicar filtros
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="order-3 dark:bg-slate-900 dark:border-slate-700">
        <CardContent className="p-0">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 dark:border-slate-700">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Carregamentos</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">{fmtNum(summary?.total)} registros · 50 por página</p>
            </div>
            {loading && <span className="flex items-center gap-1.5 text-xs text-indigo-600 dark:text-indigo-300"><Loader2 className="w-3.5 h-3.5 animate-spin" />Atualizando</span>}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1400px] text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-600 dark:bg-slate-800/70 dark:text-slate-300">
                  {isMtz && <th className="px-2 py-2 text-left"><SortButton field="unidade">Unidade</SortButton></th>}
                  <th className="px-2 py-2 text-left"><SortButton field="seq_carregamento">Número</SortButton></th>
                  <th className="px-2 py-2 text-left"><SortButton field="placa">Placa</SortButton></th>
                  <th className="px-2 py-2 text-left"><SortButton field="inclusao">Inclusão</SortButton></th>
                  <th className="px-2 py-2 text-left"><SortButton field="finalizacao">Finalização</SortButton></th>
                  <th className="px-2 py-2 text-right"><SortButton field="tempo_horas" align="right">Tempo total</SortButton></th>
                  <th className="px-2 py-2 text-left"><SortButton field="destinos">Destinos</SortButton></th>
                  <th className="px-2 py-2 text-right"><SortButton field="peso_real" align="right">Peso Real</SortButton></th>
                  <th className="px-2 py-2 text-right"><SortButton field="peso_calc" align="right">Peso Cálculo</SortButton></th>
                  <th className="px-2 py-2 text-right"><SortButton field="cubagem" align="right">Cubagem</SortButton></th>
                  <th className="px-2 py-2 text-right"><SortButton field="vlr_merc" align="right">Vlr NF</SortButton></th>
                  <th className="px-2 py-2 text-right"><SortButton field="vlr_frete" align="right">Vlr Frete</SortButton></th>
                  <th className="px-2 py-2 text-right"><SortButton field="frete_disponivel" align="right">Frete Disp.</SortButton></th>
                  <th className="px-2 py-2 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {pagedRows.length === 0 && !loading ? (
                  <tr><td colSpan={isMtz ? 14 : 13} className="px-3 py-8 text-center text-slate-500">Nenhum carregamento encontrado para os filtros.</td></tr>
                ) : pagedRows.map((row) => {
                  const key = `${row.unidade}|${row.seq_carregamento}`;
                  return (
                    <tr key={key} className="cursor-pointer hover:bg-slate-50/80 dark:hover:bg-slate-800/40" onClick={() => void openDetails(row)}>
                      {isMtz && <td className="px-2 py-2 font-mono font-semibold">{row.unidade}</td>}
                      <td className="px-2 py-2 font-mono font-semibold text-indigo-700 dark:text-indigo-300">{String(row.seq_carregamento).padStart(6, '0')}</td>
                      <td className="px-2 py-2 font-mono font-semibold">{row.placa || '—'}</td>
                      <td className="px-2 py-2 whitespace-nowrap">{fmtDateTime(row.inclusao)}</td>
                      <td className="px-2 py-2 whitespace-nowrap">{fmtDateTime(row.finalizacao, row.hora_finalizacao)}</td>
                      <td className="px-2 py-2 text-right tabular-nums whitespace-nowrap">{formatTempoHoras(row.tempo_horas)}</td>
                      <td className="px-2 py-2 max-w-[200px] truncate" title={row.destinos}>{row.destinos || '—'}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{fmtNum(row.peso_real, 2)}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{fmtNum(row.peso_calc, 2)}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{fmtNum(row.cubagem, 3)}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{fmtMoney(row.vlr_merc)}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{fmtMoney(row.vlr_frete)}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{fmtMoney(row.frete_disponivel)}</td>
                      <td className="px-2 py-2" onClick={(e) => e.stopPropagation()}>
                        <div className="ml-auto flex w-[128px] items-center justify-end gap-1">
                          {row.status !== 'Finalizado' ? (
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-7 w-7 shrink-0 text-emerald-700 dark:text-emerald-400"
                              title="Finalizar carregamento"
                              disabled={actionKey === `finish:${key}`}
                              onClick={async () => {
                                setActionKey(`finish:${key}`);
                                if (await onFinalizar(row)) void loadReport();
                                setActionKey('');
                              }}
                            >
                              {actionKey === `finish:${key}` ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                            </Button>
                          ) : <span className="h-7 w-7 shrink-0" aria-hidden="true" />}
                          <Button type="button" size="icon" variant="ghost" className="h-7 w-7" title="Ver detalhes, roteiro e CT-es" onClick={() => void openDetails(row)}>
                            <Eye className="w-4 h-4" />
                          </Button>
                          <Button type="button" size="icon" variant="ghost" className="h-7 w-7" title="Imprimir ordem geral" disabled={actionKey === `print:${key}`} onClick={() => void printOrder(row)}>
                            {actionKey === `print:${key}` ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}
                          </Button>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7 text-red-600 dark:text-red-400"
                            title="Excluir carregamento"
                            disabled={actionKey === `delete:${key}`}
                            onClick={async () => {
                              setActionKey(`delete:${key}`);
                              if (await onExcluir(row)) void loadReport();
                              setActionKey('');
                            }}
                          >
                            {actionKey === `delete:${key}` ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-slate-300 bg-slate-50 font-semibold dark:border-slate-700 dark:bg-slate-800/70">
                  {isMtz && <td className="px-2 py-2" />}
                  <td className="px-2 py-2" colSpan={6}>Total filtrado: {fmtNum(summary?.total)} carregamentos</td>
                  <td className="px-2 py-2 text-right tabular-nums">{fmtNum(summary?.peso_real, 2)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{fmtNum(summary?.peso_calc, 2)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{fmtNum(summary?.cubagem, 3)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{fmtMoney(summary?.vlr_merc)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{fmtMoney(summary?.vlr_frete)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{fmtMoney(summary?.frete_disponivel)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-t border-slate-200 dark:border-slate-700">
            <span className="text-xs text-slate-500 dark:text-slate-400">Página {page} de {pages}</span>
            <div className="flex items-center gap-2">
              <Button type="button" size="sm" variant="outline" disabled={page <= 1 || loading} onClick={() => setPage((value) => Math.max(1, value - 1))}>
                <ChevronLeft className="w-3.5 h-3.5 mr-1" />Anterior
              </Button>
              <Button type="button" size="sm" variant="outline" disabled={page >= pages || loading} onClick={() => setPage((value) => Math.min(pages, value + 1))}>
                Próxima<ChevronRight className="w-3.5 h-3.5 ml-1" />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Dialog open={detailOpen} onOpenChange={(open) => open ? setDetailOpen(true) : closeDetails()}>
        <DialogContent className="sm:max-w-[1000px] max-h-[90vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle>
              Carregamento {detail ? String(detail.seq_carregamento).padStart(6, '0') : ''} · {detail?.placa}
            </DialogTitle>
            <DialogDescription>
              {detail?.unidade} · {detail?.status} · {detail?.tipo_carregamento === 'T' ? 'Transferência' : 'Entrega'}
            </DialogDescription>
          </DialogHeader>
          <div className="flex gap-1 border-b border-slate-200 dark:border-slate-700">
            {([
              ['resumo', 'Resumo'],
              ['rota', 'Roteirizador'],
              ['ctes', `CT-es (${detailCtes.length})`],
            ] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => {
                  setDetailTab(value);
                  if (value === 'rota' && detail) void loadRoute(detail);
                }}
                className={`px-3 py-2 text-xs font-semibold border-b-2 ${detailTab === value ? 'border-indigo-500 text-indigo-600 dark:text-indigo-400' : 'border-transparent text-slate-500'}`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto py-3">
            {detailLoading || (detailTab === 'rota' && routeLoading) ? (
              <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-500"><Loader2 className="w-4 h-4 animate-spin" />Carregando detalhes...</div>
            ) : detailTab === 'resumo' && detail ? (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  <Badge className={detail.status === 'Finalizado' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200' : 'bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200'}>{detail.status}</Badge>
                  <Badge variant="outline">{detail.ordem_impressa ? 'Ordem impressa' : 'Ordem não impressa'}</Badge>
                  {detail.proprietario && <Badge variant="outline">{detail.proprietario}</Badge>}
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40 p-3">
                  <div className="text-[10px] font-semibold uppercase text-slate-500 dark:text-slate-400">Destinos</div>
                  <div className="mt-1 text-sm font-mono font-semibold">{detail.destinos || '—'}</div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {[
                    ['Inclusão', fmtDateTime(detail.inclusao)],
                    ['Finalização', fmtDateTime(detail.finalizacao, detail.hora_finalizacao)],
                    ['Peso real', `${fmtNum(detail.peso_real, 2)} kg`],
                    ['Peso cálculo', `${fmtNum(detail.peso_calc, 2)} kg`],
                    ['Cubagem', `${fmtNum(detail.cubagem, 3)} m³`],
                    ['Frete disponível', fmtMoney(detail.frete_disponivel)],
                    ['Valor NF', fmtMoney(detail.vlr_merc)],
                    ['Valor frete', fmtMoney(detail.vlr_frete)],
                    ['Volumes', fmtNum(detail.volumes)],
                    ['CT-es', fmtNum(detail.total_ctes)],
                    ['Tempo', formatTempoHoras(detail.tempo_horas)],
                    ['Proprietário', detail.proprietario || '—'],
                  ].map(([label, value]) => (
                    <div key={label} className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2">
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">{label}</div>
                      <div className="mt-1 text-xs font-semibold break-words">{value}</div>
                    </div>
                  ))}
                </div>
                {detailTotals && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Total dos CT-es: {fmtNum(detailTotals.peso, 2)} kg · {fmtNum(detailTotals.cubagem, 3)} m³ · {fmtMoney(detailTotals.vlr_frete)}
                  </p>
                )}
              </div>
            ) : detailTab === 'rota' ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300"><MapPin className="w-4 h-4 text-indigo-500" />Sequência de unidades e destinos</div>
                  {detail && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!routeData || routeDataKey !== `${detail?.unidade}|${detail?.seq_carregamento}`}
                      onClick={() => {
                        closeDetails();
                        onAbrirRoteirizador(detail, routeData);
                      }}
                    >
                      <MapPin className="w-3.5 h-3.5 mr-1.5" />Abrir roteirizador completo
                    </Button>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {(routeData?.carregamento?.paradas ?? []).map((stop: string, index: number) => (
                    <React.Fragment key={`${stop}-${index}`}>
                      {index > 0 && <ChevronRight className="w-3 h-3 text-slate-400" />}
                      <Badge variant="outline" className="font-mono">{stop}</Badge>
                    </React.Fragment>
                  ))}
                  {(routeData?.carregamento?.paradas ?? []).length === 0 && <span className="text-sm text-slate-500">Nenhuma parada informada no carregamento.</span>}
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-700 overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead><tr className="bg-slate-50 dark:bg-slate-800/70 text-left"><th className="px-3 py-2">Ordem</th><th className="px-3 py-2">Destino</th><th className="px-3 py-2">CT-e</th><th className="px-3 py-2">Destinatário</th><th className="px-3 py-2 text-right">Peso Calc.</th><th className="px-3 py-2 text-right">Frete Disp.</th></tr></thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {(routeData?.ctes ?? []).map((cte: any, index: number) => (
                        <tr key={`${cte.ser_cte}-${cte.nro_cte}-${index}`}>
                          <td className="px-3 py-2">{cte.ordem ?? index + 1}</td>
                          <td className="px-3 py-2 font-mono">{cte.destino_cte || '—'}</td>
                          <td className="px-3 py-2 font-mono">{cte.ser_cte}-{cte.nro_cte}</td>
                          <td className="px-3 py-2">{cte.destinatario || '—'}</td>
                          <td className="px-3 py-2 text-right">{fmtNum(cte.peso_calc, 2)}</td>
                          <td className="px-3 py-2 text-right">{fmtMoney(cte.frete_disponivel)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-slate-200 dark:border-slate-700 overflow-x-auto">
                <table className="w-full text-xs">
                  <thead><tr className="bg-slate-50 dark:bg-slate-800/70 text-left"><th className="px-3 py-2">CT-e</th><th className="px-3 py-2">Destino</th><th className="px-3 py-2">Remetente</th><th className="px-3 py-2">Destinatário</th><th className="px-3 py-2 text-right">Peso</th><th className="px-3 py-2 text-right">Cubagem</th><th className="px-3 py-2 text-right">Frete</th><th className="px-3 py-2">Última Ocorrência</th></tr></thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {detailCtes.map((cte: any, index) => (
                      <tr key={`${cte.ctrc}-${index}`}>
                        <td className="px-3 py-2 font-mono">{cte.ctrc || `${cte.ser_cte}-${cte.nro_cte}`}</td>
                        <td className="px-3 py-2 font-mono">{cte.sigla_dest_display || cte.destino_cte || cte.setor || '—'}</td>
                        <td className="px-3 py-2">{cte.remetente || '—'}</td>
                        <td className="px-3 py-2">{cte.destinatario || '—'}</td>
                        <td className="px-3 py-2 text-right">{fmtNum(cte.peso, 2)}</td>
                        <td className="px-3 py-2 text-right">{fmtNum(cte.cubagem, 3)}</td>
                        <td className="px-3 py-2 text-right">{fmtMoney(cte.vlr_frete)}</td>
                        <td className="px-3 py-2 max-w-[220px]">
                          {(() => {
                            const cod = String(cte.codUltOcor ?? '').trim();
                            const tem = cod !== '' && cod !== '0';
                            const desc = String(cte.descUltOcor ?? '').trim();
                            const dataHora = String(cte.dataUltOcor ?? '').trim();
                            if (!tem) return <span className="text-slate-400">—</span>;
                            const title = `${cod}${desc ? ` - ${desc}` : ''}${dataHora ? ` (${dataHora})` : ''}`;
                            return (
                              <button
                                type="button"
                                className={`inline-flex items-center gap-1 max-w-full px-2 py-0.5 rounded text-[10px] ${ocorToneClass(cte.tipoUltOcor ?? '', tem)}`}
                                title={title}
                                onClick={() => { setOcorDialogCte(cte); setOcorDialogOpen(true); }}
                              >
                                <span className="shrink-0 font-mono font-bold">{cod}</span>
                                {desc && <span className="truncate opacity-90">{desc}</span>}
                              </button>
                            );
                          })()}
                        </td>
                      </tr>
                    ))}
                    {detailCtes.length === 0 && <tr><td colSpan={8} className="px-3 py-8 text-center text-slate-500">Nenhum CT-e localizado.</td></tr>}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-200 dark:border-slate-700 pt-3">
            <Button type="button" variant="outline" size="sm" onClick={closeDetails}>Fechar</Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={ocorDialogOpen}
        onOpenChange={(open) => {
          setOcorDialogOpen(open);
          if (!open) setOcorDialogCte(null);
        }}
      >
        <DialogContent className="sm:max-w-[640px]">
          <DialogHeader>
            <DialogTitle>Última ocorrência</DialogTitle>
            <DialogDescription>Detalhes da última ocorrência do CT-e.</DialogDescription>
          </DialogHeader>
          {ocorDialogCte ? (
            <div className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">CT-e</div>
                <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">{ocorDialogCte.ctrc || `${ocorDialogCte.ser_cte ?? ''}-${ocorDialogCte.nro_cte ?? ''}`}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">NF</div>
                <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">{ocorDialogCte.nfs || '-'}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Emissão</div>
                <div className="text-slate-900 dark:text-slate-100">{ocorDialogCte.data_emissao || '-'}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Data/Hora</div>
                <div className="text-slate-900 dark:text-slate-100">{String(ocorDialogCte.dataUltOcor ?? '').trim() || '-'}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Código</div>
                <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">{String(ocorDialogCte.codUltOcor ?? '').trim() || '-'}</div>
              </div>
              <div className="col-span-2">
                <div className="text-xs text-slate-500 dark:text-slate-400">Descrição</div>
                <div className="text-slate-900 dark:text-slate-100">{ocorDialogCte.descUltOcor || '-'}</div>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
      </div>
    </div>
  );
}
