import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
  CartesianGrid,
  BarChart,
  Bar,
  AreaChart,
  Area,
  LineChart,
  Line,
  Legend,
} from 'recharts';
import {
  Filter,
  Loader2,
  Search,
  Download,
  Target,
  TrendingUp,
  Users,
  Building2,
  User as UserIcon,
  ArrowUpRight,
  Trophy,
  MapPin,
  CalendarDays,
  AlertTriangle,
  BadgePercent,
  FileText,
  Hourglass,
  Handshake,
  Truck,
  Wallet,
  ClipboardList,
} from 'lucide-react';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Card, CardContent } from '../ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '../ui/dialog';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip';
import { FilterSelectUnidadeSingle } from '../cadastros/FilterSelectUnidadeSingle';
import { FilterSelectCliente } from './FilterSelectCliente';
import { FilterSelectVendedor } from '../relatorios/FilterSelectVendedor';
import { useTooltipStyle } from './CustomTooltip';
import { useAuth } from '../../contexts/AuthContext';
import { usePageTitle } from '../../hooks/usePageTitle';
import { ENVIRONMENT } from '../../config/environment';
import { apiFetch } from '../../utils/apiUtils';
import { toast } from 'sonner';

type FreteTipoFiltro = 'C' | 'F' | 'T';
type SituacaoFiltro = 'C' | 'D' | 'F' | 'E' | 'K' | 'T';

type StatusKind = 'COTADO' | 'CONTRAT' | 'CTRC_EMI' | 'OUTRO';

interface CotacaoRow {
  cotacao: string;
  unidade_inclusao: string;
  usuario_inclusao: string;
  cnpj_pagador: string;
  nome_pagador: string;
  vendedor: string;
  vendedor_login?: string;
  origem: string;
  destino: string;
  tipo_frete: string;
  valor_nf: number;
  peso: number;
  cubagem: number;
  proposta_atual: number;
  situacao: string;
  status_kind: StatusKind;
  ctrc: string;
  data_inclusao: string;
  validade: string;
  data_emissao_ctrc: string;
  frete_ctrc: number;
}

interface AggRow {
  key: string;
  label: string;
  cotacoes: number;
  contratadas: number;
  ctrc_emi: number;
  potencial: number;
  convertido: number;
  conversao: number;
}

interface ApiData {
  totals: {
    cotacoes: number;
    cotado: number;
    contrat: number;
    cot_fix: number;
    ctrc_emi: number;
    potencial: number;
    convertido: number;
    conversao: number;
  };
  byStatus: AggRow[];
  byUser: AggRow[];
  byUnidadeInclusao: AggRow[];
  byCliente: AggRow[];
  rows: CotacaoRow[];
  comparisons?: {
    prev_period?: { periodo_ini: string; periodo_fim: string; totals: ApiData['totals'] | null };
    year_ago?: { periodo_ini: string; periodo_fim: string; totals: ApiData['totals'] | null };
  };
  meta?: { truncated?: boolean; max_rows?: number; ssw_url?: string };
}

interface Filters {
  periodoIni: string;
  periodoFim: string;
  f7: FreteTipoFiltro;
  f8: SituacaoFiltro;
  f11: string;
  f13: string;
  f14: string;
  f16: string;
  vendedorLogin: string;
}

const PALETTE = ['#22c55e', '#f59e0b', '#3b82f6', '#ef4444', '#a855f7', '#94a3b8'];
const USER_LINE_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#a855f7', '#ef4444'];

const pad = (n: number) => String(n).padStart(2, '0');
const fmtIso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayIso = () => fmtIso(new Date());

const funilSituacaoLabel = (raw: string) => {
  const k = String(raw || '—')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
  if (k === 'COT CLI') return 'Cotado pelo cliente';
  if (k === 'COTADO') return 'Cotado pelo operador';
  if (k === 'CTRC EMI') return 'CTRC emitido';
  if (k === 'COT FIXO') return 'Contratado com valor fixo';
  if (k === 'CONTRAT') return 'Contratado';
  return String(raw || '—').trim() || '—';
};

const shortDateLabel = (s: string) => {
  const v = String(s || '').trim();
  const mIso = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (mIso) return `${mIso[3]}/${mIso[2]}/${mIso[1].slice(-2)}`;
  const mBr = v.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (mBr) return `${mBr[1]}/${mBr[2]}/${mBr[3].slice(-2)}`;
  return v.slice(0, 10);
};

const cotacaoKeyLabel = (r: { unidade_inclusao: string; cotacao: string }) => {
  const un = String(r.unidade_inclusao || '').trim().toUpperCase();
  const raw = String(r.cotacao || '').trim();
  const digits = raw.replace(/\D/g, '');
  const num = digits ? digits.slice(-6).padStart(6, '0') : raw.padStart(6, '0').slice(-6);
  return `${un}${num}`;
};

const situacaoCompact = (raw: string) => {
  const k = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
  if (!k) return '-';
  if (k === 'COT CLI') return 'Cot. cli';
  if (k === 'COTADO') return 'Cotado';
  if (k === 'CTRC EMI') return 'CTRC';
  if (k === 'COT FIXO') return 'Fix.';
  if (k === 'CONTRAT') return 'Contrat';
  return k.length > 10 ? `${k.slice(0, 10)}…` : k;
};

const situacaoBadgeClass = (statusKind: StatusKind, raw: string) => {
  const k = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
  if (statusKind === 'CTRC_EMI' || k === 'CTRC EMI') return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200';
  if (statusKind === 'CONTRAT' || k === 'CONTRAT' || k === 'COT FIXO')
    return 'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200';
  if (statusKind === 'COTADO' || k === 'COTADO' || k === 'COT CLI')
    return 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200';
  return 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200';
};

const toNumber = (v: any) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const formatNumber = (n: number) => new Intl.NumberFormat('pt-BR').format(toNumber(n));
const formatCurrency = (n: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(toNumber(n));
const formatPercent = (n: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(
    Math.max(0, Math.min(1, toNumber(n)))
  );

const conversaoBarClass = (n: number) => {
  const p = Math.max(0, toNumber(n)) * 100;
  if (p <= 2) return 'bg-red-500';
  if (p <= 5) return 'bg-orange-500';
  if (p <= 10) return 'bg-yellow-500';
  return 'bg-emerald-500';
};

const ConversaoBar = ({ value }: { value: number }) => {
  const pct = Math.max(0, Math.min(1, toNumber(value)));
  const w = Math.max(2, Math.round(pct * 100));
  const label = formatPercent(pct);
  return (
    <div className="flex items-center justify-end">
      <div className="relative w-[110px] h-5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
        <div className={`h-full ${conversaoBarClass(pct)}`} style={{ width: `${w}%` }} />
        <div className="absolute inset-0 flex items-center justify-center px-2">
          <span className="font-mono text-[11px] font-semibold text-white drop-shadow tabular-nums">{label}</span>
        </div>
      </div>
    </div>
  );
};

const parseIso = (s: string) => {
  if (!s) return null;
  const ts = Date.parse(s.includes(' ') ? s.replace(' ', 'T') : s);
  return Number.isFinite(ts) ? ts : null;
};

const isSoon = (isoDateOrDateTime: string, days: number) => {
  const ts = parseIso(isoDateOrDateTime);
  if (!ts) return false;
  const now = new Date();
  const limit = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 23, 59, 59, 999).getTime();
  return ts <= limit;
};

const downloadTextFile = (content: string, filename: string) => {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
};

const csvEscape = (v: any) => {
  const s = String(v ?? '');
  if (s.includes('"') || s.includes(';') || s.includes('\n') || s.includes('\r')) return `"${s.replace(/"/g, '""')}"`;
  return s;
};

export function BICotacoes() {
  usePageTitle('BI · Cotações');
  const { user } = useAuth();
  // ✅ Se o login do usuário for um vendedor, o filtro de vendedor vem preenchido e bloqueado
  const usuarioEhVendedorLogado = !!user?.is_vendedor;
  const vendedorLoginLogado = String(user?.username || '');

  const getDefaultFilters = useCallback((): Filters => {
    const end = new Date();
    const start = new Date();
    start.setDate(end.getDate() - 6);
    const unidadeUser = String(user?.unidade_atual || user?.unidade || '').toUpperCase();
    const sugestaoF11 = unidadeUser && unidadeUser !== 'MTZ' ? unidadeUser : '';
    return {
      periodoIni: fmtIso(start),
      periodoFim: fmtIso(end),
      f7: 'T',
      f8: 'T',
      f11: sugestaoF11,
      f13: '',
      f14: '',
      f16: '',
      vendedorLogin: usuarioEhVendedorLogado ? vendedorLoginLogado : '',
    };
  }, [user, usuarioEhVendedorLogado, vendedorLoginLogado]);

  const [showFilters, setShowFilters] = useState(false);
  const [filters, setFilters] = useState<Filters>(() => getDefaultFilters());
  const [tempFilters, setTempFilters] = useState<Filters>(() => getDefaultFilters());

  const [activeTab, setActiveTab] = useState<'pipeline' | 'usuarios' | 'clientes' | 'vendedores' | 'origem-destino' | 'ranking' | 'lista'>('pipeline');
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState('');
  const [data, setData] = useState<ApiData | null>(null);

  const [quickStatus, setQuickStatus] = useState<'ALL' | 'COTADO' | 'CONTRAT' | 'CTRC_EMI'>('ALL');
  const [search, setSearch] = useState('');
  const [dailyMode, setDailyMode] = useState<'todas' | 'cotacoes' | 'simuladas' | 'contratadas' | 'ctrc_emi'>('cotacoes');
  const [usersDailyMode, setUsersDailyMode] = useState<'cotacoes' | 'simuladas' | 'contratadas' | 'ctrc_emi'>('cotacoes');
  const [clientsDailyMode, setClientsDailyMode] = useState<'cotacoes' | 'simuladas' | 'contratadas' | 'ctrc_emi'>('cotacoes');
  const [vendorsDailyMode, setVendorsDailyMode] = useState<'cotacoes' | 'simuladas' | 'contratadas' | 'ctrc_emi'>('cotacoes');
  const [origemDestinoMode, setOrigemDestinoMode] = useState<'origem' | 'destino'>('origem');
  const tooltipStyle = useTooltipStyle();

  const [drillOpen, setDrillOpen] = useState(false);
  const [drillTitle, setDrillTitle] = useState('');
  const [drillRows, setDrillRows] = useState<CotacaoRow[]>([]);
  const [drillSearch, setDrillSearch] = useState('');
  const [drillSort, setDrillSort] = useState<{
    key: 'cotacao' | 'inclusao' | 'situacao' | 'cliente' | 'origem' | 'destino' | 'valor';
    dir: 'asc' | 'desc';
  }>({ key: 'inclusao', dir: 'desc' });

  const [usersSort, setUsersSort] = useState<{ key: 'usuario' | 'cotacoes' | 'contratadas' | 'ctrc_emi' | 'conversao' | 'potencial' | 'convertido'; dir: 'asc' | 'desc' }>({
    key: 'ctrc_emi',
    dir: 'desc',
  });
  const [clientsSort, setClientsSort] = useState<{ key: 'cliente' | 'cotacoes' | 'contratadas' | 'ctrc_emi' | 'conversao' | 'potencial' | 'convertido'; dir: 'asc' | 'desc' }>({
    key: 'ctrc_emi',
    dir: 'desc',
  });
  const [vendorsSort, setVendorsSort] = useState<{ key: 'vendedor' | 'cotacoes' | 'contratadas' | 'ctrc_emi' | 'conversao' | 'potencial' | 'convertido'; dir: 'asc' | 'desc' }>({
    key: 'ctrc_emi',
    dir: 'desc',
  });
  const [listSort, setListSort] = useState<{
    key:
      | 'cotacao'
      | 'data'
      | 'situacao'
      | 'cliente'
      | 'origem'
      | 'destino'
      | 'usuario'
      | 'proposta'
      | 'frete_ctrc'
      | 'ctrc';
    dir: 'asc' | 'desc';
  }>({ key: 'proposta', dir: 'desc' });
  const [rankingConvertidoSort, setRankingConvertidoSort] = useState<{
    key: 'usuario' | 'cotacoes' | 'ctrc_emi' | 'conversao' | 'potencial' | 'convertido';
    dir: 'asc' | 'desc';
  }>({ key: 'convertido', dir: 'desc' });
  const [rankingWindowDays, setRankingWindowDays] = useState<15 | 30 | 90>(90);
  const [rankingBaseLoading, setRankingBaseLoading] = useState(false);
  const [rankingBaseRows, setRankingBaseRows] = useState<CotacaoRow[] | null>(null);
  const rankingBaseRunRef = useRef(0);
  const rankingBaseKeyRef = useRef('');
  const [clientsPage, setClientsPage] = useState(1);
  const [vendorsPage, setVendorsPage] = useState(1);
  const [listPage, setListPage] = useState(1);
  const [usersPage, setUsersPage] = useState(1);

  const runRef = useRef(0);
  const initialLoadRef = useRef(false);

  const clearFilters = () => {
    const d = getDefaultFilters();
    setTempFilters(d);
  };

  const gerar = () => {
    const next = { ...tempFilters };
    setFilters(next);
    setTempFilters(next);
    setShowFilters(false);
    carregar(next);
  };

  const cancelFilters = () => {
    setTempFilters({ ...filters });
    setShowFilters(false);
  };

  const addDaysIso = useCallback((iso: string, deltaDays: number) => {
    const base = Date.parse(`${String(iso || '').slice(0, 10)}T12:00:00`);
    if (!Number.isFinite(base)) return '';
    const d = new Date(base);
    d.setDate(d.getDate() + deltaDays);
    return fmtIso(d);
  }, []);

  const cotacoesApiUrl = `${ENVIRONMENT.apiBaseUrl}/dashboards/bi-cotacoes/get_cotacoes.php`;

  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

  const runGetCotacoes = async (
    basePayload: any,
    isAborted: () => boolean,
    onStatus?: (s: string) => void
  ): Promise<any> => {
    const start = (await apiFetch(
      cotacoesApiUrl,
      {
        method: 'POST',
        body: JSON.stringify({ ...basePayload, step: 'START' }),
        cache: 'no-store',
      } as any
    )) as any;

    if (isAborted()) return null;
    if (!start?.success) return start;

    if (start.status === 'ready' && (start.result === 'data' || start.result === 'empty')) return start;

    if (start.status !== 'started') return start;

    const baselineSeq = Number(start.baseline_seq) || 0;
    const requestStartTs = Number(start.request_start_ts) || 0;
    if (!baselineSeq || !requestStartTs) return { success: false, message: 'Resposta inválida ao iniciar processamento.' };

    const deadline = Date.now() + 90000;
    if (onStatus) onStatus('Processando relatório...');

    while (Date.now() < deadline) {
      if (isAborted()) return null;
      const poll = (await apiFetch(
        cotacoesApiUrl,
        {
          method: 'POST',
          body: JSON.stringify({ ...basePayload, step: 'POLL', baseline_seq: baselineSeq, request_start_ts: requestStartTs }),
          cache: 'no-store',
        } as any
      )) as any;

      if (isAborted()) return null;
      if (!poll?.success) return poll;

      if (poll.status === 'pending') {
        await sleep(1000);
        continue;
      }

      if (poll.status === 'ready' && poll.result === 'empty') return poll;

      if (poll.status === 'ready' && poll.result === 'links') {
        const acts = Array.isArray(poll.acts) ? poll.acts : [];
        if (acts.length === 0) return { success: false, message: 'Relatório concluído, mas sem links de download.' };
        if (onStatus) onStatus('Baixando relatório...');
        const dl = (await apiFetch(
          cotacoesApiUrl,
          {
            method: 'POST',
            body: JSON.stringify({ ...basePayload, step: 'DOWNLOAD', act: String(acts[0]) }),
            cache: 'no-store',
          } as any
        )) as any;
        return dl;
      }

      return { success: false, message: 'Resposta inesperada ao processar relatório.' };
    }

    return { success: false, message: 'Timeout ao aguardar o relatório.' };
  };

  const fetchRankingBase = useCallback(
    async (baseFilters: Filters) => {
      const endIso = String(baseFilters.periodoFim || '').slice(0, 10);
      if (!endIso) return;
      const start90 = addDaysIso(endIso, -89);
      if (!start90) return;

      const key = [
        endIso,
        start90,
        baseFilters.f7,
        baseFilters.f8,
        baseFilters.f11,
        baseFilters.f13,
        baseFilters.f14,
        baseFilters.f16,
      ].join('|');
      if (rankingBaseKeyRef.current === key && Array.isArray(rankingBaseRows)) return;

      const runId = Date.now();
      rankingBaseRunRef.current = runId;
      rankingBaseKeyRef.current = key;
      setRankingBaseRows(null);
      setRankingBaseLoading(true);
      try {
        const payload: any = {
          periodo_ini: start90,
          periodo_fim: endIso,
          f7: baseFilters.f7,
          f8: baseFilters.f8,
          f11: baseFilters.f11,
          f13: baseFilters.f13,
          f14: baseFilters.f14,
          f16: baseFilters.f16,
          include_comparisons: false,
          _nonce: Date.now(),
        };
        const json = await runGetCotacoes(payload, () => rankingBaseRunRef.current !== runId);
        if (rankingBaseRunRef.current !== runId) return;
        if (!json?.success) {
          setRankingBaseRows([]);
          return;
        }
        setRankingBaseRows(Array.isArray(json.rows) ? json.rows : []);
      } catch {
        if (rankingBaseRunRef.current !== runId) return;
        setRankingBaseRows([]);
      } finally {
        if (rankingBaseRunRef.current === runId) setRankingBaseLoading(false);
      }
    },
    [addDaysIso, rankingBaseRows]
  );

  const carregar = async (override?: Filters) => {
    const runId = Date.now();
    runRef.current = runId;
    setLoading(true);
    setStatus('Buscando cotações...');
    try {
      const isFilters = (x: any): x is Filters =>
        !!x && typeof x === 'object' && typeof x.periodoIni === 'string' && typeof x.periodoFim === 'string';
      const f = isFilters(override) ? override : filters;
      const payload: any = {
        periodo_ini: f.periodoIni,
        periodo_fim: f.periodoFim,
        f7: f.f7,
        f8: f.f8,
        f11: f.f11,
        f13: f.f13,
        f14: f.f14,
        f16: f.f16,
        include_comparisons: true,
        _nonce: Date.now(),
      };
      const json = await runGetCotacoes(payload, () => runRef.current !== runId, setStatus);
      if (!json?.success) {
        toast.error(json?.message || 'Falha ao buscar cotações.');
        setData(null);
        return;
      }
      if (runRef.current !== runId) return;
      const parsed: ApiData = {
        totals: json.totals,
        byStatus: Array.isArray(json.byStatus) ? json.byStatus : [],
        byUser: Array.isArray(json.byUser) ? json.byUser : [],
        byUnidadeInclusao: Array.isArray(json.byUnidadeInclusao) ? json.byUnidadeInclusao : [],
        byCliente: Array.isArray(json.byCliente) ? json.byCliente : [],
        rows: Array.isArray(json.rows) ? json.rows : [],
        comparisons: json.comparisons || {},
        meta: json.meta || {},
      };
      setData(parsed);
      setRankingWindowDays(90);
      fetchRankingBase(f);
      toast.success('Cotações carregadas.');
    } catch (e: any) {
      console.error(e);
      toast.error('Erro ao buscar cotações.');
      setData(null);
    } finally {
      if (runRef.current === runId) {
        setLoading(false);
        setStatus('');
      }
    }
  };

  useEffect(() => {
    if (initialLoadRef.current) return;
    if (!user) return;
    const d = getDefaultFilters();
    initialLoadRef.current = true;
    setFilters(d);
    setTempFilters(d);
    carregar(d);
  }, [user, getDefaultFilters]);

  const baseRows = data?.rows ?? [];
  const baseSearchIndex = useMemo(() => {
    if (!baseRows.length) return [];
    return baseRows.map((r) =>
      [
        r.cotacao,
        r.unidade_inclusao,
        r.usuario_inclusao,
        r.cnpj_pagador,
        r.nome_pagador,
        String((r as any).vendedor_login ?? ''),
        r.vendedor,
        r.origem,
        r.destino,
        r.situacao,
        r.ctrc,
      ]
        .join(' ')
        .toLowerCase()
    );
  }, [baseRows]);

  const rowsFiltered = useMemo(() => {
    if (!baseRows.length) return [];
    const q = search.trim().toLowerCase();
    const hasQ = !!q;
    const vKey = String(filters.vendedorLogin || '').trim().toLowerCase();
    const hasV = !!vKey;

    const out: CotacaoRow[] = [];
    for (let i = 0; i < baseRows.length; i++) {
      const r = baseRows[i];
      if (quickStatus === 'COTADO' && r.status_kind !== 'COTADO') continue;
      if (quickStatus === 'CONTRAT' && r.status_kind !== 'CONTRAT' && r.status_kind !== 'CTRC_EMI') continue;
      if (quickStatus === 'CTRC_EMI' && r.status_kind !== 'CTRC_EMI') continue;

      if (hasV) {
        const login = String((r as any).vendedor_login ?? '').trim().toLowerCase();
        if (vKey === '__sem_vendedor__') {
          if (login !== '') continue;
        } else if (login !== vKey) {
          continue;
        }
      }

      if (hasQ) {
        const bag = baseSearchIndex[i] || '';
        if (!bag.includes(q)) continue;
      }

      out.push(r);
    }
    return out;
  }, [baseRows, baseSearchIndex, filters.vendedorLogin, quickStatus, search]);

  const rowsSimuladas = useMemo(() => rowsFiltered.filter((r) => r.status_kind === 'COTADO'), [rowsFiltered]);
  const rowsContratadas = useMemo(
    () => rowsFiltered.filter((r) => r.status_kind === 'CONTRAT' || r.status_kind === 'CTRC_EMI'),
    [rowsFiltered]
  );
  const rowsCtrecEmit = useMemo(() => rowsFiltered.filter((r) => r.status_kind === 'CTRC_EMI'), [rowsFiltered]);

  const rankingRowsBaseFiltered = useMemo(() => {
    const base = Array.isArray(rankingBaseRows) ? rankingBaseRows : [];
    const byQuick =
      quickStatus === 'ALL'
        ? base
        : base.filter((r) => {
            if (quickStatus === 'COTADO') return r.status_kind === 'COTADO';
            if (quickStatus === 'CONTRAT') return r.status_kind === 'CONTRAT';
            if (quickStatus === 'CTRC_EMI') return r.status_kind === 'CTRC_EMI';
            return true;
          });

    const vKey = String(filters.vendedorLogin || '').trim().toLowerCase();
    const byVendor = !vKey
      ? byQuick
      : byQuick.filter((r) => {
          const login = String((r as any).vendedor_login ?? '').trim().toLowerCase();
          if (vKey === '__sem_vendedor__') return login === '';
          return login === vKey;
        });

    const q = search.trim().toLowerCase();
    if (!q) return byVendor;
    return byVendor.filter((r) => {
      const bag = [
        r.cotacao,
        r.unidade_inclusao,
        r.usuario_inclusao,
        r.cnpj_pagador,
        r.nome_pagador,
        String((r as any).vendedor_login ?? ''),
        r.vendedor,
        r.origem,
        r.destino,
        r.situacao,
        r.ctrc,
      ]
        .join(' ')
        .toLowerCase();
      return bag.includes(q);
    });
  }, [filters.vendedorLogin, quickStatus, rankingBaseRows, search]);

  const openDrill = useCallback((title: string, rows: CotacaoRow[]) => {
    setDrillTitle(title);
    setDrillRows(Array.isArray(rows) ? rows : []);
    setDrillSearch('');
    setDrillOpen(true);
  }, []);

  const rowsForDailyIso = useCallback(
    (iso: string, mode: 'todas' | 'cotacoes' | 'simuladas' | 'contratadas' | 'ctrc_emi') => {
      const datePart = (s: string) => (s && s.length >= 10 ? s.slice(0, 10) : '');
      const uniq = new Map<string, CotacaoRow>();
      const add = (r: CotacaoRow) => {
        const k = `${r.cotacao || ''}||${r.ctrc || ''}||${r.data_inclusao || ''}||${r.data_emissao_ctrc || ''}`;
        if (!uniq.has(k)) uniq.set(k, r);
      };
      if (mode === 'ctrc_emi') {
        for (const r of rowsFiltered) {
          if (r.status_kind !== 'CTRC_EMI') continue;
          const d = datePart(r.data_emissao_ctrc) || datePart(r.data_inclusao);
          if (d === iso) add(r);
        }
        return Array.from(uniq.values());
      }

      for (const r of rowsFiltered) {
        const di = datePart(r.data_inclusao);
        if (di !== iso) continue;
        if (mode === 'cotacoes') add(r);
        else if (mode === 'simuladas') {
          if (r.status_kind === 'COTADO') add(r);
        } else if (mode === 'contratadas') {
          if (r.status_kind === 'CONTRAT' || r.status_kind === 'CTRC_EMI') add(r);
        } else if (mode === 'todas') add(r);
      }

      if (mode === 'todas') {
        for (const r of rowsFiltered) {
          if (r.status_kind !== 'CTRC_EMI') continue;
          const d = datePart(r.data_emissao_ctrc) || datePart(r.data_inclusao);
          if (d === iso) add(r);
        }
      }

      return Array.from(uniq.values());
    },
    [rowsFiltered]
  );

  const rowsForUsersDailyIso = useCallback(
    (iso: string, mode: 'cotacoes' | 'simuladas' | 'contratadas' | 'ctrc_emi') => {
      const datePart = (s: string) => (s && s.length >= 10 ? s.slice(0, 10) : '');
      const userSet = new Set(topUsuarios5.map((u) => String(u || '').trim().toLowerCase()).filter(Boolean));
      const out: CotacaoRow[] = [];
      for (const r of rowsFiltered) {
        if (!userSet.has(String(r.usuario_inclusao || '').trim().toLowerCase())) continue;
        if (mode === 'ctrc_emi') {
          if (r.status_kind !== 'CTRC_EMI') continue;
          const d = datePart(r.data_emissao_ctrc) || datePart(r.data_inclusao);
          if (d === iso) out.push(r);
          continue;
        }
        const di = datePart(r.data_inclusao);
        if (di !== iso) continue;
        if (mode === 'cotacoes') out.push(r);
        else if (mode === 'simuladas') {
          if (r.status_kind === 'COTADO') out.push(r);
        } else if (mode === 'contratadas') {
          if (r.status_kind === 'CONTRAT' || r.status_kind === 'CTRC_EMI') out.push(r);
        }
      }
      return out;
    },
    [rowsFiltered]
  );

  const rowsForClientsDailyIso = useCallback(
    (iso: string, mode: 'cotacoes' | 'simuladas' | 'contratadas' | 'ctrc_emi') => {
      const datePart = (s: string) => (s && s.length >= 10 ? s.slice(0, 10) : '');
      const clientSet = new Set(topClientes5.map((c) => c.key).filter(Boolean));
      const out: CotacaoRow[] = [];
      for (const r of rowsFiltered) {
        const cnpj = String(r.cnpj_pagador || '').trim();
        const nome = String(r.nome_pagador || '').trim();
        const ck = String((cnpj || nome).trim()).toLowerCase();
        if (!clientSet.has(ck)) continue;
        if (mode === 'ctrc_emi') {
          if (r.status_kind !== 'CTRC_EMI') continue;
          const d = datePart(r.data_emissao_ctrc) || datePart(r.data_inclusao);
          if (d === iso) out.push(r);
          continue;
        }
        const di = datePart(r.data_inclusao);
        if (di !== iso) continue;
        if (mode === 'cotacoes') out.push(r);
        else if (mode === 'simuladas') {
          if (r.status_kind === 'COTADO') out.push(r);
        } else if (mode === 'contratadas') {
          if (r.status_kind === 'CONTRAT' || r.status_kind === 'CTRC_EMI') out.push(r);
        }
      }
      return out;
    },
    [rowsFiltered]
  );

  const rowsForVendorsDailyIso = useCallback(
    (iso: string, mode: 'cotacoes' | 'simuladas' | 'contratadas' | 'ctrc_emi') => {
      const datePart = (s: string) => (s && s.length >= 10 ? s.slice(0, 10) : '');
      const vendorSet = new Set(topVendedores5.map((v) => v.key).filter(Boolean));
      const out: CotacaoRow[] = [];
      for (const r of rowsFiltered) {
        const loginRaw = String((r as any).vendedor_login ?? '').trim();
        const loginKey = loginRaw ? loginRaw.toLowerCase() : '__sem_vendedor__';
        if (!vendorSet.has(loginKey)) continue;
        if (mode === 'ctrc_emi') {
          if (r.status_kind !== 'CTRC_EMI') continue;
          const d = datePart(r.data_emissao_ctrc) || datePart(r.data_inclusao);
          if (d === iso) out.push(r);
          continue;
        }
        const di = datePart(r.data_inclusao);
        if (di !== iso) continue;
        if (mode === 'cotacoes') out.push(r);
        else if (mode === 'simuladas') {
          if (r.status_kind === 'COTADO') out.push(r);
        } else if (mode === 'contratadas') {
          if (r.status_kind === 'CONTRAT' || r.status_kind === 'CTRC_EMI') out.push(r);
        }
      }
      return out;
    },
    [rowsFiltered]
  );

  const drillRowsFiltradas = useMemo(() => {
    const q = drillSearch.trim().toLowerCase();
    if (!q) return drillRows;
    return drillRows.filter((r) => {
      const bag = [
        r.cotacao,
        funilSituacaoLabel(r.situacao),
        r.cnpj_pagador,
        r.nome_pagador,
        r.origem,
        r.destino,
        r.usuario_inclusao,
        r.unidade_inclusao,
        r.ctrc,
        r.data_inclusao,
        r.validade,
        r.data_emissao_ctrc,
      ]
        .join(' ')
        .toLowerCase();
      return bag.includes(q);
    });
  }, [drillRows, drillSearch]);

  const drillRowsOrdenadas = useMemo(() => {
    const dir = drillSort.dir === 'asc' ? 1 : -1;
    const cmpStr = (a: string, b: string) => a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' });
    const getCliente = (r: CotacaoRow) => String(r.nome_pagador || r.cnpj_pagador || '').trim();
    const getSituacao = (r: CotacaoRow) => String(funilSituacaoLabel(r.situacao) || '').trim();
    const getCot = (r: CotacaoRow) => cotacaoKeyLabel(r as any);
    const getInclTs = (r: CotacaoRow) => {
      const d = String(r.data_inclusao || '').slice(0, 10);
      const t = Date.parse(`${d}T00:00:00`);
      return Number.isFinite(t) ? t : 0;
    };
    const arr = [...drillRowsFiltradas];
    arr.sort((a, b) => {
      let c = 0;
      if (drillSort.key === 'cotacao') c = cmpStr(getCot(a), getCot(b));
      else if (drillSort.key === 'inclusao') {
        c = getInclTs(a) - getInclTs(b);
        if (c === 0) c = cmpStr(String(a.usuario_inclusao || ''), String(b.usuario_inclusao || ''));
      } else if (drillSort.key === 'situacao') c = cmpStr(getSituacao(a), getSituacao(b));
      else if (drillSort.key === 'cliente') c = cmpStr(getCliente(a), getCliente(b));
      else if (drillSort.key === 'origem') c = cmpStr(String(a.origem || ''), String(b.origem || ''));
      else if (drillSort.key === 'destino') c = cmpStr(String(a.destino || ''), String(b.destino || ''));
      else if (drillSort.key === 'valor') c = toNumber(a.proposta_atual) - toNumber(b.proposta_atual);
      return c === 0 ? 0 : c * dir;
    });
    return arr;
  }, [drillRowsFiltradas, drillSort]);

  const drillTotals = useMemo(() => {
    let potencial = 0;
    let convertido = 0;
    let ctrc = 0;
    for (const r of drillRowsFiltradas) {
      potencial += toNumber(r.proposta_atual);
      if (r.status_kind === 'CTRC_EMI') {
        ctrc += 1;
        convertido += toNumber(r.frete_ctrc);
      }
    }
    return { rows: drillRowsFiltradas.length, potencial, convertido, ctrc };
  }, [drillRowsFiltradas]);

  const totalsView = useMemo(() => {
    const rows = rowsFiltered;
    const t = {
      cotacoes: rows.length,
      clientes: 0,
      cotado: 0,
      contrat: 0,
      ctrc_emi: 0,
      potencial: 0,
      convertido: 0,
    };
    const clientes = new Set<string>();
    for (const r of rows) {
      t.potencial += toNumber(r.proposta_atual);
      const ck = String(r.cnpj_pagador || '').trim() || String(r.nome_pagador || '').trim();
      if (ck) clientes.add(ck);
      if (r.status_kind === 'COTADO') t.cotado++;
      if (r.status_kind === 'CONTRAT' || r.status_kind === 'CTRC_EMI') t.contrat++;
      if (r.status_kind === 'CTRC_EMI') {
        t.ctrc_emi++;
        t.convertido += toNumber(r.frete_ctrc);
      }
    }
    t.clientes = clientes.size;
    return {
      ...t,
      conversao: t.cotacoes > 0 ? t.ctrc_emi / t.cotacoes : 0,
    };
  }, [rowsFiltered]);

  const listPageSize = 40;

  const toggleListSort = useCallback((key: typeof listSort.key) => {
    const defaultDir: Record<typeof listSort.key, 'asc' | 'desc'> = {
      cotacao: 'asc',
      data: 'desc',
      situacao: 'asc',
      cliente: 'asc',
      origem: 'asc',
      destino: 'asc',
      usuario: 'asc',
      proposta: 'desc',
      frete_ctrc: 'desc',
      ctrc: 'asc',
    };
    setListSort((p) => (p.key === key ? { key, dir: p.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: defaultDir[key] }));
  }, [listSort.key]);

  useEffect(() => {
    setListPage(1);
  }, [listSort.key, listSort.dir, rowsFiltered]);

  const listSorted = useMemo(() => {
    const dir = listSort.dir === 'asc' ? 1 : -1;
    const cmpStr = (a: string, b: string) => a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' });
    const getCliente = (r: CotacaoRow) => String(r.nome_pagador || r.cnpj_pagador || '').trim();
    const getSituacao = (r: CotacaoRow) => String(funilSituacaoLabel(r.situacao) || '').trim();
    const getDataTs = (r: CotacaoRow) => {
      const d = String(r.data_inclusao || '').slice(0, 10);
      const t = Date.parse(`${d}T00:00:00`);
      return Number.isFinite(t) ? t : 0;
    };
    const getCot = (r: CotacaoRow) => cotacaoKeyLabel(r as any);
    const rows = [...rowsFiltered];
    rows.sort((a, b) => {
      let c = 0;
      if (listSort.key === 'cotacao') c = cmpStr(getCot(a), getCot(b));
      else if (listSort.key === 'data') c = getDataTs(a) - getDataTs(b);
      else if (listSort.key === 'situacao') c = cmpStr(getSituacao(a), getSituacao(b));
      else if (listSort.key === 'cliente') c = cmpStr(getCliente(a), getCliente(b));
      else if (listSort.key === 'origem') c = cmpStr(String(a.origem || ''), String(b.origem || ''));
      else if (listSort.key === 'destino') c = cmpStr(String(a.destino || ''), String(b.destino || ''));
      else if (listSort.key === 'usuario') c = cmpStr(String(a.usuario_inclusao || ''), String(b.usuario_inclusao || ''));
      else if (listSort.key === 'ctrc') c = cmpStr(String(a.ctrc || ''), String(b.ctrc || ''));
      else if (listSort.key === 'proposta') c = toNumber(a.proposta_atual) - toNumber(b.proposta_atual);
      else if (listSort.key === 'frete_ctrc') c = toNumber(a.frete_ctrc) - toNumber(b.frete_ctrc);
      return c === 0 ? 0 : c * dir;
    });
    return rows;
  }, [listSort.dir, listSort.key, rowsFiltered]);

  const listTotalPages = Math.max(1, Math.ceil(listSorted.length / listPageSize));
  const listPageSafe = Math.min(Math.max(1, listPage), listTotalPages);
  const listPageRows = useMemo(() => {
    const start = (listPageSafe - 1) * listPageSize;
    return listSorted.slice(start, start + listPageSize);
  }, [listPageSafe, listSorted]);

  const periodDays = useMemo(() => {
    const start = filters.periodoIni;
    const end = filters.periodoFim;
    const s = Date.parse(`${start}T12:00:00`);
    const e = Date.parse(`${end}T12:00:00`);
    if (!Number.isFinite(s) || !Number.isFinite(e) || s > e) return [];
    const out: string[] = [];
    const cur = new Date(s);
    const endDt = new Date(e);
    while (cur.getTime() <= endDt.getTime()) {
      out.push(fmtIso(cur));
      cur.setDate(cur.getDate() + 1);
    }
    return out;
  }, [filters.periodoIni, filters.periodoFim]);

  const dailySeries = useMemo(() => {
    const datePart = (s: string) => (s && s.length >= 10 ? s.slice(0, 10) : '');
    const byDay = new Map<
      string,
      { cotacoes: number; simuladas: number; contratadas: number; contratadas_base: number; ctrc_emi: number; potencial: number; convertido: number }
    >();
    for (const d of periodDays) {
      byDay.set(d, { cotacoes: 0, simuladas: 0, contratadas: 0, contratadas_base: 0, ctrc_emi: 0, potencial: 0, convertido: 0 });
    }
    for (const r of rowsFiltered) {
      const di = datePart(r.data_inclusao);
      if (byDay.has(di)) {
        const a = byDay.get(di)!;
        a.cotacoes += 1;
        a.potencial += toNumber(r.proposta_atual);
        if (r.status_kind === 'COTADO') a.simuladas += 1;
        if (r.status_kind === 'CONTRAT') a.contratadas_base += 1;
        if (r.status_kind === 'CONTRAT' || r.status_kind === 'CTRC_EMI') a.contratadas += 1;
      }
      if (r.status_kind === 'CTRC_EMI') {
        const de = datePart(r.data_emissao_ctrc) || di;
        if (byDay.has(de)) {
          const a = byDay.get(de)!;
          a.ctrc_emi += 1;
          a.convertido += toNumber(r.frete_ctrc);
        }
      }
    }
    const pad2 = (n: number) => String(n).padStart(2, '0');
    return periodDays.map((iso) => {
      const dt = new Date(`${iso}T12:00:00`);
      const label = `${pad2(dt.getDate())}/${pad2(dt.getMonth() + 1)}`;
      const v =
        byDay.get(iso) || { cotacoes: 0, simuladas: 0, contratadas: 0, contratadas_base: 0, ctrc_emi: 0, potencial: 0, convertido: 0 };
      return { iso, label, ...v };
    });
  }, [periodDays, rowsFiltered]);

  const topUsuarios5 = useMemo(() => {
    const map = new Map<string, { display: string; cotacoes: number }>();
    for (const r of rowsFiltered) {
      const display = String(r.usuario_inclusao || '').trim();
      const key = display.toLowerCase();
      if (!key) continue;
      if (!map.has(key)) map.set(key, { display, cotacoes: 0 });
      map.get(key)!.cotacoes += 1;
    }
    const out = Array.from(map.values());
    out.sort((a, b) => b.cotacoes - a.cotacoes || a.display.localeCompare(b.display));
    return out.slice(0, 5).map((x) => x.display);
  }, [rowsFiltered]);

  const topClientes5 = useMemo(() => {
    const map = new Map<string, { key: string; display: string; cotacoes: number }>();
    for (const r of rowsFiltered) {
      const cnpj = String(r.cnpj_pagador || '').trim();
      const nome = String(r.nome_pagador || '').trim();
      const raw = (cnpj || nome).trim();
      if (!raw) continue;
      const key = raw.toLowerCase();
      const display = nome || cnpj || raw;
      if (!map.has(key)) map.set(key, { key, display, cotacoes: 0 });
      map.get(key)!.cotacoes += 1;
    }
    const out = Array.from(map.values());
    out.sort((a, b) => b.cotacoes - a.cotacoes || a.display.localeCompare(b.display));
    return out.slice(0, 5);
  }, [rowsFiltered]);

  const topVendedores5 = useMemo(() => {
    const map = new Map<string, { key: string; display: string; cotacoes: number }>();
    for (const r of rowsFiltered) {
      const loginRaw = String((r as any).vendedor_login ?? '').trim();
      const key = loginRaw ? loginRaw.toLowerCase() : '__sem_vendedor__';
      const display = loginRaw || 'Sem Vendedor';
      if (!map.has(key)) map.set(key, { key, display, cotacoes: 0 });
      map.get(key)!.cotacoes += 1;
    }
    const out = Array.from(map.values());
    out.sort((a, b) => b.cotacoes - a.cotacoes || a.display.localeCompare(b.display));
    return out.slice(0, 5);
  }, [rowsFiltered]);

  const usersDailySeries = useMemo(() => {
    const datePart = (s: string) => (s && s.length >= 10 ? s.slice(0, 10) : '');
    const pad2 = (n: number) => String(n).padStart(2, '0');
    const idxByUser = new Map<string, number>();
    topUsuarios5.forEach((u, i) => idxByUser.set(String(u || '').trim().toLowerCase(), i));
    const byDay = new Map<string, Record<string, number>>();
    for (const d of periodDays) {
      const rec: Record<string, number> = {};
      for (let i = 0; i < topUsuarios5.length; i++) rec[`u${i}`] = 0;
      byDay.set(d, rec);
    }
    for (const r of rowsFiltered) {
      const userKey = String(r.usuario_inclusao || '').trim().toLowerCase();
      const idx = idxByUser.get(userKey);
      if (idx === undefined) continue;

      if (usersDailyMode === 'ctrc_emi') {
        if (r.status_kind !== 'CTRC_EMI') continue;
        const d = datePart(r.data_emissao_ctrc) || datePart(r.data_inclusao);
        if (!byDay.has(d)) continue;
        byDay.get(d)![`u${idx}`] += 1;
        continue;
      }

      const di = datePart(r.data_inclusao);
      if (!byDay.has(di)) continue;
      if (usersDailyMode === 'cotacoes') {
        byDay.get(di)![`u${idx}`] += 1;
      } else if (usersDailyMode === 'simuladas') {
        if (r.status_kind === 'COTADO') byDay.get(di)![`u${idx}`] += 1;
      } else if (usersDailyMode === 'contratadas') {
        if (r.status_kind === 'CONTRAT' || r.status_kind === 'CTRC_EMI') byDay.get(di)![`u${idx}`] += 1;
      }
    }
    return periodDays.map((iso) => {
      const dt = new Date(`${iso}T12:00:00`);
      const label = `${pad2(dt.getDate())}/${pad2(dt.getMonth() + 1)}`;
      return { iso, label, ...(byDay.get(iso) || {}) };
    });
  }, [periodDays, rowsFiltered, topUsuarios5, usersDailyMode]);

  const clientsDailySeries = useMemo(() => {
    const datePart = (s: string) => (s && s.length >= 10 ? s.slice(0, 10) : '');
    const pad2 = (n: number) => String(n).padStart(2, '0');
    const idxByClient = new Map<string, number>();
    topClientes5.forEach((c, i) => idxByClient.set(c.key, i));
    const byDay = new Map<string, Record<string, number>>();
    for (const d of periodDays) {
      const rec: Record<string, number> = {};
      for (let i = 0; i < topClientes5.length; i++) rec[`c${i}`] = 0;
      byDay.set(d, rec);
    }
    for (const r of rowsFiltered) {
      const cnpj = String(r.cnpj_pagador || '').trim();
      const nome = String(r.nome_pagador || '').trim();
      const key = String((cnpj || nome).trim()).toLowerCase();
      const idx = idxByClient.get(key);
      if (idx === undefined) continue;

      if (clientsDailyMode === 'ctrc_emi') {
        if (r.status_kind !== 'CTRC_EMI') continue;
        const d = datePart(r.data_emissao_ctrc) || datePart(r.data_inclusao);
        if (!byDay.has(d)) continue;
        byDay.get(d)![`c${idx}`] += 1;
        continue;
      }

      const di = datePart(r.data_inclusao);
      if (!byDay.has(di)) continue;
      if (clientsDailyMode === 'cotacoes') {
        byDay.get(di)![`c${idx}`] += 1;
      } else if (clientsDailyMode === 'simuladas') {
        if (r.status_kind === 'COTADO') byDay.get(di)![`c${idx}`] += 1;
      } else if (clientsDailyMode === 'contratadas') {
        if (r.status_kind === 'CONTRAT' || r.status_kind === 'CTRC_EMI') byDay.get(di)![`c${idx}`] += 1;
      }
    }
    return periodDays.map((iso) => {
      const dt = new Date(`${iso}T12:00:00`);
      const label = `${pad2(dt.getDate())}/${pad2(dt.getMonth() + 1)}`;
      return { iso, label, ...(byDay.get(iso) || {}) };
    });
  }, [clientsDailyMode, periodDays, rowsFiltered, topClientes5]);

  const vendorsDailySeries = useMemo(() => {
    const datePart = (s: string) => (s && s.length >= 10 ? s.slice(0, 10) : '');
    const pad2 = (n: number) => String(n).padStart(2, '0');
    const idxByVendor = new Map<string, number>();
    topVendedores5.forEach((v, i) => idxByVendor.set(v.key, i));
    const byDay = new Map<string, Record<string, number>>();
    for (const d of periodDays) {
      const rec: Record<string, number> = {};
      for (let i = 0; i < topVendedores5.length; i++) rec[`v${i}`] = 0;
      byDay.set(d, rec);
    }
    for (const r of rowsFiltered) {
      const loginRaw = String((r as any).vendedor_login ?? '').trim();
      const key = loginRaw ? loginRaw.toLowerCase() : '__sem_vendedor__';
      const idx = idxByVendor.get(key);
      if (idx === undefined) continue;

      if (vendorsDailyMode === 'ctrc_emi') {
        if (r.status_kind !== 'CTRC_EMI') continue;
        const d = datePart(r.data_emissao_ctrc) || datePart(r.data_inclusao);
        if (!byDay.has(d)) continue;
        byDay.get(d)![`v${idx}`] += 1;
        continue;
      }

      const di = datePart(r.data_inclusao);
      if (!byDay.has(di)) continue;
      if (vendorsDailyMode === 'cotacoes') {
        byDay.get(di)![`v${idx}`] += 1;
      } else if (vendorsDailyMode === 'simuladas') {
        if (r.status_kind === 'COTADO') byDay.get(di)![`v${idx}`] += 1;
      } else if (vendorsDailyMode === 'contratadas') {
        if (r.status_kind === 'CONTRAT' || r.status_kind === 'CTRC_EMI') byDay.get(di)![`v${idx}`] += 1;
      }
    }
    return periodDays.map((iso) => {
      const dt = new Date(`${iso}T12:00:00`);
      const label = `${pad2(dt.getDate())}/${pad2(dt.getMonth() + 1)}`;
      return { iso, label, ...(byDay.get(iso) || {}) };
    });
  }, [periodDays, rowsFiltered, topVendedores5, vendorsDailyMode]);

  const rankingPeriodDays = useMemo(() => {
    const end = String(filters.periodoFim || '').slice(0, 10);
    if (!end) return [];
    const start = addDaysIso(end, -(rankingWindowDays - 1));
    if (!start) return [];
    const s = Date.parse(`${start}T12:00:00`);
    const e = Date.parse(`${end}T12:00:00`);
    if (!Number.isFinite(s) || !Number.isFinite(e) || s > e) return [];
    const out: string[] = [];
    const cur = new Date(s);
    const endDt = new Date(e);
    while (cur.getTime() <= endDt.getTime()) {
      out.push(fmtIso(cur));
      cur.setDate(cur.getDate() + 1);
    }
    return out;
  }, [addDaysIso, filters.periodoFim, rankingWindowDays]);

  const rankingRowsInWindow = useMemo(() => {
    const start = rankingPeriodDays[0];
    const end = rankingPeriodDays[rankingPeriodDays.length - 1];
    if (!start || !end) return [];
    const datePart = (s: string) => (s && s.length >= 10 ? s.slice(0, 10) : '');
    return rankingRowsBaseFiltered.filter((r) => {
      const di = datePart(r.data_inclusao);
      return di >= start && di <= end;
    });
  }, [rankingPeriodDays, rankingRowsBaseFiltered]);

  const rankingConvertedSeries = useMemo(() => {
    const datePart = (s: string) => (s && s.length >= 10 ? s.slice(0, 10) : '');
    const byDay = new Map<string, number>();
    for (const d of rankingPeriodDays) byDay.set(d, 0);
    for (const r of rankingRowsInWindow) {
      if (r.status_kind !== 'CTRC_EMI') continue;
      const di = datePart(r.data_inclusao);
      if (!byDay.has(di)) continue;
      byDay.set(di, (byDay.get(di) || 0) + toNumber(r.frete_ctrc));
    }
    const pad2 = (n: number) => String(n).padStart(2, '0');
    return rankingPeriodDays.map((iso) => {
      const dt = new Date(`${iso}T12:00:00`);
      const label = `${pad2(dt.getDate())}/${pad2(dt.getMonth() + 1)}`;
      return { iso, label, convertido: byDay.get(iso) || 0 };
    });
  }, [rankingPeriodDays, rankingRowsInWindow]);

  const rankingConvertedTotal = useMemo(
    () => rankingConvertedSeries.reduce((acc, x) => acc + toNumber((x as any).convertido), 0),
    [rankingConvertedSeries]
  );

  const rankingUsuariosConvertidoTab = useMemo(() => {
    const map = new Map<string, { usuario: string; cotacoes: number; ctrc_emi: number; potencial: number; convertido: number }>();
    for (const r of rankingRowsInWindow) {
      const key = (r.usuario_inclusao || '').trim().toLowerCase();
      if (!key) continue;
      if (!map.has(key)) map.set(key, { usuario: key, cotacoes: 0, ctrc_emi: 0, potencial: 0, convertido: 0 });
      const a = map.get(key)!;
      a.cotacoes++;
      a.potencial += toNumber(r.proposta_atual);
      if (r.status_kind === 'CTRC_EMI') {
        a.ctrc_emi++;
        a.convertido += toNumber(r.frete_ctrc);
      }
    }
    const out = Array.from(map.values()).map((x) => ({ ...x, conversao: x.cotacoes > 0 ? x.ctrc_emi / x.cotacoes : 0 }));
    out.sort((a, b) => b.convertido - a.convertido || b.ctrc_emi - a.ctrc_emi || b.cotacoes - a.cotacoes || a.usuario.localeCompare(b.usuario));
    return out.slice(0, 25);
  }, [rankingRowsInWindow]);

  const rankingUsersCount = useMemo(() => {
    const set = new Set<string>();
    for (const r of rankingRowsInWindow) {
      const k = String(r.usuario_inclusao || '').trim().toLowerCase();
      if (k) set.add(k);
    }
    return set.size;
  }, [rankingRowsInWindow]);

  const rankingPositionByUser = useMemo(() => {
    const map = new Map<string, number>();
    rankingUsuariosConvertidoTab.forEach((u, idx) => map.set(u.usuario, idx + 1));
    return map;
  }, [rankingUsuariosConvertidoTab]);

  const ufFromPlace = (s: string) => {
    const v = String(s || '').trim();
    const parts = v.split('/');
    if (parts.length < 2) return '';
    const uf = parts[parts.length - 1].trim().toUpperCase();
    return uf.length === 2 ? uf : '';
  };

  const origemDestinoUF = useMemo(() => {
    const mapOrig = new Map<string, { uf: string; cotacoes: number; ctrc_emi: number; potencial: number; convertido: number }>();
    const mapDest = new Map<string, { uf: string; cotacoes: number; ctrc_emi: number; potencial: number; convertido: number }>();
    const bump = (map: Map<string, any>, uf: string, r: CotacaoRow) => {
      if (!uf) return;
      if (!map.has(uf)) map.set(uf, { uf, cotacoes: 0, ctrc_emi: 0, potencial: 0, convertido: 0 });
      const a = map.get(uf)!;
      a.cotacoes += 1;
      a.potencial += toNumber(r.proposta_atual);
      if (r.status_kind === 'CTRC_EMI') {
        a.ctrc_emi += 1;
        a.convertido += toNumber(r.frete_ctrc);
      }
    };
    for (const r of rowsFiltered) {
      bump(mapOrig, ufFromPlace(r.origem), r);
      bump(mapDest, ufFromPlace(r.destino), r);
    }
    const toSorted = (map: Map<string, any>) =>
      Array.from(map.values())
        .map((x) => ({ ...x, conversao: x.cotacoes > 0 ? x.ctrc_emi / x.cotacoes : 0 }))
        .sort((a, b) => b.cotacoes - a.cotacoes || a.uf.localeCompare(b.uf));
    return { origem: toSorted(mapOrig), destino: toSorted(mapDest) };
  }, [rowsFiltered]);

  const donutData = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of rowsFiltered) {
      const k = funilSituacaoLabel(r.situacao || '—');
      map.set(k, (map.get(k) || 0) + 1);
    }
    const out = Array.from(map.entries()).map(([name, value]) => ({ name, value }));
    out.sort((a, b) => b.value - a.value);
    return out;
  }, [rowsFiltered]);

  const rankingUsuarios = useMemo(() => {
    const map = new Map<string, { usuario: string; cotacoes: number; contratadas: number; ctrc_emi: number; potencial: number; convertido: number }>();
    for (const r of rowsFiltered) {
      const key = (r.usuario_inclusao || '').trim().toLowerCase();
      if (!key) continue;
      if (!map.has(key)) map.set(key, { usuario: key, cotacoes: 0, contratadas: 0, ctrc_emi: 0, potencial: 0, convertido: 0 });
      const a = map.get(key)!;
      a.cotacoes++;
      a.potencial += toNumber(r.proposta_atual);
      if (r.status_kind === 'CONTRAT' || r.status_kind === 'CTRC_EMI') a.contratadas++;
      if (r.status_kind === 'CTRC_EMI') {
        a.ctrc_emi++;
        a.convertido += toNumber(r.frete_ctrc);
      }
    }
    const out = Array.from(map.values()).map((x) => ({ ...x, conversao: x.cotacoes > 0 ? x.ctrc_emi / x.cotacoes : 0 }));
    out.sort((a, b) => b.ctrc_emi - a.ctrc_emi || b.cotacoes - a.cotacoes || a.usuario.localeCompare(b.usuario));
    return out;
  }, [rowsFiltered]);

  const rankingClientes = useMemo(() => {
    const map = new Map<string, { cnpj: string; nome: string; cotacoes: number; contratadas: number; ctrc_emi: number; potencial: number; convertido: number }>();
    for (const r of rowsFiltered) {
      const cnpj = (r.cnpj_pagador || '').trim();
      const nome = (r.nome_pagador || '').trim();
      const key = cnpj || nome;
      if (!key) continue;
      if (!map.has(key)) map.set(key, { cnpj, nome, cotacoes: 0, contratadas: 0, ctrc_emi: 0, potencial: 0, convertido: 0 });
      const a = map.get(key)!;
      a.cotacoes++;
      a.potencial += toNumber(r.proposta_atual);
      if (r.status_kind === 'CONTRAT' || r.status_kind === 'CTRC_EMI') a.contratadas++;
      if (r.status_kind === 'CTRC_EMI') {
        a.ctrc_emi++;
        a.convertido += toNumber(r.frete_ctrc);
      }
    }
    const out = Array.from(map.values()).map((x) => ({ ...x, conversao: x.cotacoes > 0 ? x.ctrc_emi / x.cotacoes : 0 }));
    out.sort((a, b) => b.ctrc_emi - a.ctrc_emi || b.potencial - a.potencial || (a.nome || a.cnpj).localeCompare(b.nome || b.cnpj));
    return out;
  }, [rowsFiltered]);

  const rankingVendedores = useMemo(() => {
    const map = new Map<string, { key: string; login: string; cotacoes: number; contratadas: number; ctrc_emi: number; potencial: number; convertido: number }>();
    for (const r of rowsFiltered) {
      const loginRaw = String((r as any).vendedor_login ?? '').trim();
      const loginKey = loginRaw ? loginRaw.toLowerCase() : '__sem_vendedor__';
      const display = loginRaw || 'Sem Vendedor';
      if (!map.has(loginKey)) map.set(loginKey, { key: loginKey, login: display, cotacoes: 0, contratadas: 0, ctrc_emi: 0, potencial: 0, convertido: 0 });
      const a = map.get(loginKey)!;
      a.cotacoes++;
      a.potencial += toNumber(r.proposta_atual);
      if (r.status_kind === 'CONTRAT' || r.status_kind === 'CTRC_EMI') a.contratadas++;
      if (r.status_kind === 'CTRC_EMI') {
        a.ctrc_emi++;
        a.convertido += toNumber(r.frete_ctrc);
      }
    }
    const out = Array.from(map.values()).map((x) => ({ ...x, conversao: x.cotacoes > 0 ? x.ctrc_emi / x.cotacoes : 0 }));
    out.sort((a, b) => b.ctrc_emi - a.ctrc_emi || b.potencial - a.potencial || a.login.localeCompare(b.login));
    return out;
  }, [rowsFiltered]);

  const toggleUsersSort = useCallback((key: typeof usersSort.key) => {
    setUsersSort((p) => (p.key === key ? { key, dir: p.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'desc' }));
  }, []);

  const toggleClientsSort = useCallback((key: typeof clientsSort.key) => {
    setClientsSort((p) => (p.key === key ? { key, dir: p.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'desc' }));
  }, []);

  const toggleVendorsSort = useCallback((key: typeof vendorsSort.key) => {
    setVendorsSort((p) => (p.key === key ? { key, dir: p.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'desc' }));
  }, []);

  const toggleRankingConvertidoSort = useCallback((key: typeof rankingConvertidoSort.key) => {
    setRankingConvertidoSort((p) => (p.key === key ? { key, dir: p.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'desc' }));
  }, []);

  const rankingUsuariosSorted = useMemo(() => {
    const rows = [...rankingUsuarios];
    rows.sort((a, b) => {
      if (usersSort.key === 'usuario') return usersSort.dir === 'asc' ? a.usuario.localeCompare(b.usuario) : b.usuario.localeCompare(a.usuario);
      const av = toNumber(a[usersSort.key]);
      const bv = toNumber(b[usersSort.key]);
      return usersSort.dir === 'asc' ? av - bv : bv - av;
    });
    return rows;
  }, [rankingUsuarios, usersSort.dir, usersSort.key]);

  useEffect(() => {
    setUsersPage(1);
  }, [usersSort.key, usersSort.dir, rankingUsuariosSorted.length]);

  const usersPageSize = 40;
  const usersTotalPages = Math.max(1, Math.ceil(rankingUsuariosSorted.length / usersPageSize));
  const usersPageSafe = Math.min(Math.max(1, usersPage), usersTotalPages);
  const rankingUsuariosPage = useMemo(() => {
    const start = (usersPageSafe - 1) * usersPageSize;
    return rankingUsuariosSorted.slice(start, start + usersPageSize);
  }, [rankingUsuariosSorted, usersPageSafe]);

  const rankingUsuariosConvertidoSorted = useMemo(() => {
    const rows = [...rankingUsuariosConvertidoTab];
    rows.sort((a, b) => {
      if (rankingConvertidoSort.key === 'usuario')
        return rankingConvertidoSort.dir === 'asc' ? a.usuario.localeCompare(b.usuario) : b.usuario.localeCompare(a.usuario);
      const av = toNumber((a as any)[rankingConvertidoSort.key]);
      const bv = toNumber((b as any)[rankingConvertidoSort.key]);
      return rankingConvertidoSort.dir === 'asc' ? av - bv : bv - av;
    });
    return rows;
  }, [rankingConvertidoSort.dir, rankingConvertidoSort.key, rankingUsuariosConvertidoTab]);

  const rankingClientesSorted = useMemo(() => {
    const rows = [...rankingClientes];
    rows.sort((a, b) => {
      if (clientsSort.key === 'cliente')
        return clientsSort.dir === 'asc' ? (a.nome || a.cnpj).localeCompare(b.nome || b.cnpj) : (b.nome || b.cnpj).localeCompare(a.nome || a.cnpj);
      const av = toNumber(a[clientsSort.key]);
      const bv = toNumber(b[clientsSort.key]);
      return clientsSort.dir === 'asc' ? av - bv : bv - av;
    });
    return rows;
  }, [clientsSort.dir, clientsSort.key, rankingClientes]);

  const rankingVendedoresSorted = useMemo(() => {
    const rows = [...rankingVendedores];
    rows.sort((a, b) => {
      if (vendorsSort.key === 'vendedor') return vendorsSort.dir === 'asc' ? a.login.localeCompare(b.login) : b.login.localeCompare(a.login);
      const av = toNumber((a as any)[vendorsSort.key]);
      const bv = toNumber((b as any)[vendorsSort.key]);
      return vendorsSort.dir === 'asc' ? av - bv : bv - av;
    });
    return rows;
  }, [rankingVendedores, vendorsSort.dir, vendorsSort.key]);

  const usersTotalsRow = useMemo(() => {
    let cotacoes = 0;
    let contratadas = 0;
    let ctrc_emi = 0;
    let potencial = 0;
    let convertido = 0;
    for (const u of rankingUsuariosSorted) {
      cotacoes += toNumber(u.cotacoes);
      contratadas += toNumber(u.contratadas);
      ctrc_emi += toNumber(u.ctrc_emi);
      potencial += toNumber(u.potencial);
      convertido += toNumber(u.convertido);
    }
    return { cotacoes, contratadas, ctrc_emi, conversao: cotacoes > 0 ? ctrc_emi / cotacoes : 0, potencial, convertido };
  }, [rankingUsuariosSorted]);

  const rankingConvertidoTotalsRow = useMemo(() => {
    let cotacoes = 0;
    let ctrc_emi = 0;
    let potencial = 0;
    let convertido = 0;
    for (const r of rankingUsuariosConvertidoTab) {
      cotacoes += toNumber(r.cotacoes);
      ctrc_emi += toNumber(r.ctrc_emi);
      potencial += toNumber(r.potencial);
      convertido += toNumber(r.convertido);
    }
    return { cotacoes, ctrc_emi, potencial, convertido, conversao: cotacoes > 0 ? ctrc_emi / cotacoes : 0 };
  }, [rankingUsuariosConvertidoTab]);

  const clientsTotalsRow = useMemo(() => {
    let cotacoes = 0;
    let contratadas = 0;
    let ctrc_emi = 0;
    let potencial = 0;
    let convertido = 0;
    for (const c of rankingClientesSorted) {
      cotacoes += toNumber(c.cotacoes);
      contratadas += toNumber(c.contratadas);
      ctrc_emi += toNumber(c.ctrc_emi);
      potencial += toNumber(c.potencial);
      convertido += toNumber(c.convertido);
    }
    return { cotacoes, contratadas, ctrc_emi, conversao: cotacoes > 0 ? ctrc_emi / cotacoes : 0, potencial, convertido };
  }, [rankingClientesSorted]);

  const clientsPageSize = 40;
  const clientsTotalPages = Math.max(1, Math.ceil(rankingClientesSorted.length / clientsPageSize));
  const clientsPageSafe = Math.min(Math.max(1, clientsPage), clientsTotalPages);
  const rankingClientesPage = useMemo(() => {
    const start = (clientsPageSafe - 1) * clientsPageSize;
    return rankingClientesSorted.slice(start, start + clientsPageSize);
  }, [clientsPageSafe, rankingClientesSorted]);

  const vendorsTotalsRow = useMemo(() => {
    let cotacoes = 0;
    let contratadas = 0;
    let ctrc_emi = 0;
    let potencial = 0;
    let convertido = 0;
    for (const v of rankingVendedoresSorted) {
      cotacoes += toNumber(v.cotacoes);
      contratadas += toNumber(v.contratadas);
      ctrc_emi += toNumber(v.ctrc_emi);
      potencial += toNumber(v.potencial);
      convertido += toNumber(v.convertido);
    }
    return { cotacoes, contratadas, ctrc_emi, conversao: cotacoes > 0 ? ctrc_emi / cotacoes : 0, potencial, convertido };
  }, [rankingVendedoresSorted]);

  const vendorsPageSize = 40;
  const vendorsTotalPages = Math.max(1, Math.ceil(rankingVendedoresSorted.length / vendorsPageSize));
  const vendorsPageSafe = Math.min(Math.max(1, vendorsPage), vendorsTotalPages);
  const rankingVendedoresPage = useMemo(() => {
    const start = (vendorsPageSafe - 1) * vendorsPageSize;
    return rankingVendedoresSorted.slice(start, start + vendorsPageSize);
  }, [rankingVendedoresSorted, vendorsPageSafe]);

  const exportCsv = () => {
    if (!data) {
      toast.info('Nenhum dado carregado para exportar.');
      return;
    }
    const header = [
      'COTACAO',
      'UNIDADE_INCLUSAO',
      'USUARIO_INCLUSAO',
      'CNPJ_PAGADOR',
      'NOME_PAGADOR',
      'VENDEDOR',
      'ORIGEM',
      'DESTINO',
      'TIPO_FRETE',
      'SITUACAO',
      'CTRC',
      'DATA_INCLUSAO',
      'VALIDADE',
      'DATA_EMISSAO_CTRC',
      'PROPOSTA_ATUAL',
      'FRETE_CTRC',
      'VALOR_NF',
      'PESO',
      'CUBAGEM',
    ];
    const lines = [header.map(csvEscape).join(';')];
    for (const r of rowsFiltered) {
      lines.push(
        [
          r.cotacao,
          r.unidade_inclusao,
          r.usuario_inclusao,
          r.cnpj_pagador,
          r.nome_pagador,
          String((r as any).vendedor_login ?? r.vendedor ?? ''),
          r.origem,
          r.destino,
          r.tipo_frete,
          funilSituacaoLabel(r.situacao),
          r.ctrc,
          r.data_inclusao,
          r.validade,
          r.data_emissao_ctrc,
          toNumber(r.proposta_atual).toFixed(2),
          toNumber(r.frete_ctrc).toFixed(2),
          toNumber(r.valor_nf).toFixed(2),
          toNumber(r.peso).toFixed(2),
          toNumber(r.cubagem).toFixed(3),
        ].map(csvEscape).join(';')
      );
    }
    downloadTextFile(lines.join('\n'), `bi_cotacoes_${filters.periodoIni}_a_${filters.periodoFim}.csv`);
  };

  const exportDrilldownCsv = useCallback(() => {
    if (drillRowsFiltradas.length === 0) {
      toast.info('Nenhum registro para exportar.');
      return;
    }
    const header = [
      'COTACAO',
      'UNIDADE_INCLUSAO',
      'USUARIO_INCLUSAO',
      'CNPJ_PAGADOR',
      'NOME_PAGADOR',
      'VENDEDOR',
      'ORIGEM',
      'DESTINO',
      'TIPO_FRETE',
      'SITUACAO',
      'CTRC',
      'DATA_INCLUSAO',
      'VALIDADE',
      'DATA_EMISSAO_CTRC',
      'PROPOSTA_ATUAL',
      'FRETE_CTRC',
      'VALOR_NF',
      'PESO',
      'CUBAGEM',
    ];
    const lines = [header.map(csvEscape).join(';')];
    for (const r of drillRowsFiltradas) {
      lines.push(
        [
          r.cotacao,
          r.unidade_inclusao,
          r.usuario_inclusao,
          r.cnpj_pagador,
          r.nome_pagador,
          String((r as any).vendedor_login ?? r.vendedor ?? ''),
          r.origem,
          r.destino,
          r.tipo_frete,
          funilSituacaoLabel(r.situacao),
          r.ctrc,
          r.data_inclusao,
          r.validade,
          r.data_emissao_ctrc,
          toNumber(r.proposta_atual).toFixed(2),
          toNumber(r.frete_ctrc).toFixed(2),
          toNumber(r.valor_nf).toFixed(2),
          toNumber(r.peso).toFixed(2),
          toNumber(r.cubagem).toFixed(3),
        ].map(csvEscape).join(';')
      );
    }
    downloadTextFile(lines.join('\n'), `bi_cotacoes_detalhe_${filters.periodoIni}_a_${filters.periodoFim}.csv`);
  }, [drillRowsFiltradas, filters.periodoFim, filters.periodoIni]);

  const hasFiltrosAtivos = useMemo(() => {
    const d = getDefaultFilters();
    return JSON.stringify(filters) !== JSON.stringify(d);
  }, [filters, getDefaultFilters]);

  return (
    <DashboardLayout
      title="BI · Cotações"
      description={user?.client_name}
      headerActions={
        <div className="flex items-center gap-2 md:gap-3">
          <Dialog open={showFilters} onOpenChange={setShowFilters}>
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DialogTrigger asChild>
                    <Button variant="outline" size="icon" className="relative dark:border-slate-600 dark:hover:bg-slate-800 print:hidden">
                      <Filter className="w-4 h-4" />
                      {hasFiltrosAtivos && <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-blue-600" />}
                    </Button>
                  </DialogTrigger>
                </TooltipTrigger>
                <TooltipContent>
                  <p>Filtros</p>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>

            <DialogContent className="sm:max-w-[820px] bg-white dark:bg-slate-900 h-[calc(100vh-80px)] overflow-hidden flex flex-col">
              <DialogHeader>
                <DialogTitle className="text-slate-900 dark:text-slate-100">Filtros</DialogTitle>
                <DialogDescription className="text-slate-600 dark:text-slate-400">
                  Refine a busca de cotações por período, tipo, situação e responsáveis.
                </DialogDescription>
              </DialogHeader>

              <div className="flex-1 overflow-y-auto pr-2 space-y-6">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 bg-slate-50/60 dark:bg-slate-900/40">
                  <div className="flex items-center justify-between gap-3 mb-3">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">Período de inclusão</div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 dark:border-slate-700 dark:hover:bg-slate-800"
                        onClick={() => {
                          const end = new Date();
                          const start = new Date();
                          start.setDate(end.getDate() - 6);
                          setTempFilters((p) => ({ ...p, periodoIni: fmtIso(start), periodoFim: fmtIso(end) }));
                        }}
                      >
                        7 dias
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 dark:border-slate-700 dark:hover:bg-slate-800"
                        onClick={() => {
                          const end = new Date();
                          const start = new Date();
                          start.setDate(end.getDate() - 29);
                          setTempFilters((p) => ({ ...p, periodoIni: fmtIso(start), periodoFim: fmtIso(end) }));
                        }}
                      >
                        30 dias
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 dark:border-slate-700 dark:hover:bg-slate-800"
                        onClick={() => setTempFilters((p) => ({ ...p, periodoIni: todayIso(), periodoFim: todayIso() }))}
                      >
                        Hoje
                      </Button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label className="text-slate-700 dark:text-slate-200">Início</Label>
                    <Input
                      type="date"
                      value={tempFilters.periodoIni}
                      onChange={(e) => setTempFilters({ ...tempFilters, periodoIni: e.target.value })}
                      className="dark:border-slate-700 dark:bg-slate-900"
                    />
                    </div>
                    <div className="space-y-2">
                      <Label className="text-slate-700 dark:text-slate-200">Fim</Label>
                    <Input
                      type="date"
                      value={tempFilters.periodoFim}
                      onChange={(e) => setTempFilters({ ...tempFilters, periodoFim: e.target.value })}
                      className="dark:border-slate-700 dark:bg-slate-900"
                    />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4">
                    <div className="space-y-2">
                      <Label className="text-slate-700 dark:text-slate-200">Tipo de frete</Label>
                      <Select value={tempFilters.f7} onValueChange={(v: any) => setTempFilters({ ...tempFilters, f7: v })}>
                        <SelectTrigger className="dark:border-slate-700 dark:bg-slate-900">
                          <SelectValue placeholder="Selecione" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="T">Todos</SelectItem>
                          <SelectItem value="C">CIF</SelectItem>
                          <SelectItem value="F">FOB</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4">
                    <div className="space-y-2">
                      <Label className="text-slate-700 dark:text-slate-200">Situação</Label>
                      <Select value={tempFilters.f8} onValueChange={(v: any) => setTempFilters({ ...tempFilters, f8: v })}>
                        <SelectTrigger className="dark:border-slate-700 dark:bg-slate-900">
                          <SelectValue placeholder="Selecione" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="T">Todos</SelectItem>
                          <SelectItem value="C">Cotada</SelectItem>
                          <SelectItem value="F">Contratada</SelectItem>
                          <SelectItem value="E">CTRC emitido</SelectItem>
                          <SelectItem value="K">Cotada cliente</SelectItem>
                          <SelectItem value="D">Cancelada</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4">
                    <div className="space-y-2">
                      <Label className="text-slate-700 dark:text-slate-200">Usuário</Label>
                      <Input
                        value={tempFilters.f14}
                        onChange={(e) => setTempFilters({ ...tempFilters, f14: e.target.value })}
                        placeholder="Login do usuário"
                        className="dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4">
                    <div className="space-y-2">
                      <Label className="text-slate-700 dark:text-slate-200">Unidade de inclusão</Label>
                      <FilterSelectUnidadeSingle value={tempFilters.f11} onChange={(v) => setTempFilters({ ...tempFilters, f11: v })} />
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4">
                    <div className="space-y-2">
                      <Label className="text-slate-700 dark:text-slate-200">Unidade de origem</Label>
                      <FilterSelectUnidadeSingle value={tempFilters.f13} onChange={(v) => setTempFilters({ ...tempFilters, f13: v })} />
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4">
                    <div className="space-y-2">
                      <Label className="text-slate-700 dark:text-slate-200">Pagador</Label>
                      <FilterSelectCliente type="pagador" value={tempFilters.f16} onChange={(v) => setTempFilters({ ...tempFilters, f16: v })} />
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4">
                    <div className="space-y-2">
                      <Label className="text-slate-700 dark:text-slate-200">Vendedor</Label>
                      <FilterSelectVendedor
                        value={tempFilters.vendedorLogin}
                        onChange={(v) => setTempFilters({ ...tempFilters, vendedorLogin: v })}
                        includeSemVendedor
                        disabled={usuarioEhVendedorLogado}
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2">
                <Button variant="outline" onClick={clearFilters} className="dark:border-slate-700 dark:hover:bg-slate-800">
                  Limpar tudo
                </Button>
                <div className="flex gap-2">
                  <Button variant="outline" onClick={cancelFilters} className="dark:border-slate-700 dark:hover:bg-slate-800">
                    Cancelar
                  </Button>
                  <Button onClick={gerar} disabled={loading} className="bg-blue-600 hover:bg-blue-700 text-white gap-2">
                    {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                    Gerar
                  </Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>

          <Button variant="outline" onClick={exportCsv} disabled={!data || loading} className="gap-2 dark:border-slate-600 dark:hover:bg-slate-800 print:hidden">
            <Download className="w-4 h-4" />
            CSV
          </Button>

          {loading && (
            <Badge className="bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-200 flex items-center gap-1">
              <Loader2 className="w-3 h-3 animate-spin" />
              {status || 'Processando...'}
            </Badge>
          )}
        </div>
      }
    >
      <div className="relative">
        {loading && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/25 backdrop-blur-sm">
            <div className="rounded-xl border border-slate-200 bg-white px-5 py-4 shadow-lg dark:border-slate-700 dark:bg-slate-900">
              <div className="flex items-center gap-3">
                <Loader2 className="w-5 h-5 animate-spin text-slate-400" />
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">Gerando relatório...</div>
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {status || 'Buscando cotações.'}
              </div>
            </div>
          </div>
        )}

        <div className={loading ? 'space-y-6 blur-[1px] opacity-70 pointer-events-none select-none' : 'space-y-6'}>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Card
            role="button"
            tabIndex={0}
            onClick={() => openDrill('Cotações', rowsFiltered)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') openDrill('Cotações', rowsFiltered); }}
            className="bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-900 cursor-pointer hover:opacity-95"
          >
            <CardContent className="p-4">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs tracking-wide text-blue-700 dark:text-blue-200">Cotações</p>
                  <p className="text-2xl font-semibold text-slate-900 dark:text-slate-100">{formatNumber(totalsView.cotacoes)}</p>
                </div>
                <FileText className="w-5 h-5 text-blue-600 dark:text-blue-300" />
              </div>
            </CardContent>
          </Card>

          <Card
            role="button"
            tabIndex={0}
            onClick={() => openDrill('Clientes (registros)', rowsFiltered)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') openDrill('Clientes (registros)', rowsFiltered); }}
            className="bg-violet-50 dark:bg-violet-950/30 border-violet-200 dark:border-violet-900 cursor-pointer hover:opacity-95"
          >
            <CardContent className="p-4">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs tracking-wide text-violet-800 dark:text-violet-200">Clientes</p>
                  <p className="text-2xl font-semibold text-slate-900 dark:text-slate-100">{formatNumber(totalsView.clientes)}</p>
                </div>
                <Users className="w-5 h-5 text-violet-600 dark:text-violet-300" />
              </div>
            </CardContent>
          </Card>

          <Card
            role="button"
            tabIndex={0}
            onClick={() => openDrill('Simuladas', rowsSimuladas)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') openDrill('Simuladas', rowsSimuladas); }}
            className="bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 cursor-pointer hover:opacity-95"
          >
            <CardContent className="p-4">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs tracking-wide text-slate-700 dark:text-slate-200">Simuladas</p>
                  <p className="text-2xl font-semibold text-slate-900 dark:text-slate-100">{formatNumber(totalsView.cotado)}</p>
                </div>
                <Hourglass className="w-5 h-5 text-slate-600 dark:text-slate-300" />
              </div>
            </CardContent>
          </Card>

          <Card
            role="button"
            tabIndex={0}
            onClick={() => openDrill('Contratadas', rowsContratadas)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') openDrill('Contratadas', rowsContratadas); }}
            className="bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900 cursor-pointer hover:opacity-95"
          >
            <CardContent className="p-4">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs tracking-wide text-amber-800 dark:text-amber-200">Contratadas</p>
                  <p className="text-2xl font-semibold text-slate-900 dark:text-slate-100">{formatNumber(totalsView.contrat)}</p>
                </div>
                <Handshake className="w-5 h-5 text-amber-500" />
              </div>
            </CardContent>
          </Card>

          <Card
            role="button"
            tabIndex={0}
            onClick={() => openDrill('CTRC emit.', rowsCtrecEmit)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') openDrill('CTRC emit.', rowsCtrecEmit); }}
            className="bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 cursor-pointer hover:opacity-95"
          >
            <CardContent className="p-4">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs tracking-wide text-emerald-800 dark:text-emerald-200">CTRC emit.</p>
                  <p className="text-2xl font-semibold text-slate-900 dark:text-slate-100">{formatNumber(totalsView.ctrc_emi)}</p>
                </div>
                <Truck className="w-5 h-5 text-emerald-500" />
              </div>
            </CardContent>
          </Card>

          <Card
            role="button"
            tabIndex={0}
            onClick={() => openDrill('Conversão (base)', rowsFiltered)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') openDrill('Conversão (base)', rowsFiltered); }}
            className="bg-indigo-50 dark:bg-indigo-950/30 border-indigo-200 dark:border-indigo-900 cursor-pointer hover:opacity-95"
          >
            <CardContent className="p-4">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs tracking-wide text-indigo-800 dark:text-indigo-200">Cotações Convertidas</p>
                  <p className="text-2xl font-semibold text-slate-900 dark:text-slate-100">{formatPercent(totalsView.conversao)}</p>
                </div>
                <BadgePercent className="w-5 h-5 text-indigo-600 dark:text-indigo-300" />
              </div>
            </CardContent>
          </Card>

          <Card
            role="button"
            tabIndex={0}
            onClick={() => openDrill('Frete cotado (base)', rowsFiltered)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') openDrill('Frete cotado (base)', rowsFiltered); }}
            className="bg-cyan-50 dark:bg-cyan-950/30 border-cyan-200 dark:border-cyan-900 cursor-pointer hover:opacity-95"
          >
            <CardContent className="p-4">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs tracking-wide text-cyan-800 dark:text-cyan-200">Frete cotado</p>
                  <p className="text-2xl font-semibold text-slate-900 dark:text-slate-100">{formatCurrency(totalsView.potencial)}</p>
                </div>
                <ClipboardList className="w-5 h-5 text-cyan-600 dark:text-cyan-300" />
              </div>
            </CardContent>
          </Card>

          <Card
            role="button"
            tabIndex={0}
            onClick={() => openDrill('Frete CTRC', rowsCtrecEmit)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') openDrill('Frete CTRC', rowsCtrecEmit); }}
            className="bg-green-50 dark:bg-green-950/30 border-green-200 dark:border-green-900 cursor-pointer hover:opacity-95"
          >
            <CardContent className="p-4">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs tracking-wide text-green-800 dark:text-green-200">Frete CTRC</p>
                  <p className="text-2xl font-semibold text-slate-900 dark:text-slate-100">{formatCurrency(totalsView.convertido)}</p>
                  <p className="text-xs mt-1 text-slate-600 dark:text-slate-300">
                    {totalsView.potencial > 0 ? `${formatPercent(totalsView.convertido / totalsView.potencial)} do Frete cotado` : '—'}
                  </p>
                </div>
                <Wallet className="w-5 h-5 text-green-700 dark:text-green-300" />
              </div>
            </CardContent>
          </Card>
          </div>

          <Card className="border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40">
            <CardContent className="p-3">
              <div className="flex items-start gap-3">
                <ArrowUpRight className="w-4 h-4 mt-0.5 text-indigo-600 dark:text-indigo-300" />
                <div className="text-sm text-slate-700 dark:text-slate-200">
                  Quase tudo é clicável para análise: cards, gráficos, tabelas e itens de ranking abrem a lista detalhada de cotações.
                </div>
              </div>
            </CardContent>
          </Card>

        <div className="space-y-3">
          <Tabs value={activeTab} onValueChange={(v: any) => setActiveTab(v)}>
            <TabsList className="w-full h-12 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 grid grid-cols-7">
              <TabsTrigger value="pipeline" className="h-10 gap-2 data-[state=active]:bg-indigo-600 data-[state=active]:text-white">
                <Target className="w-4 h-4" />
                <span className="hidden sm:inline">Pipeline</span>
              </TabsTrigger>
              <TabsTrigger value="usuarios" className="h-10 gap-2 data-[state=active]:bg-indigo-600 data-[state=active]:text-white">
                <UserIcon className="w-4 h-4" />
                <span className="hidden sm:inline">Usuários</span>
              </TabsTrigger>
              <TabsTrigger value="clientes" className="h-10 gap-2 data-[state=active]:bg-indigo-600 data-[state=active]:text-white">
                <Users className="w-4 h-4" />
                <span className="hidden sm:inline">Clientes</span>
              </TabsTrigger>
              <TabsTrigger value="vendedores" className="h-10 gap-2 data-[state=active]:bg-indigo-600 data-[state=active]:text-white">
                <UserIcon className="w-4 h-4" />
                <span className="hidden sm:inline">Vendedores</span>
              </TabsTrigger>
              <TabsTrigger value="origem-destino" className="h-10 gap-2 data-[state=active]:bg-indigo-600 data-[state=active]:text-white">
                <MapPin className="w-4 h-4" />
                <span className="hidden sm:inline">Origem/Destino</span>
              </TabsTrigger>
              <TabsTrigger value="ranking" className="h-10 gap-2 data-[state=active]:bg-indigo-600 data-[state=active]:text-white">
                <Trophy className="w-4 h-4" />
                <span className="hidden sm:inline">Ranking</span>
              </TabsTrigger>
              <TabsTrigger value="lista" className="h-10 gap-2 data-[state=active]:bg-indigo-600 data-[state=active]:text-white">
                <ClipboardList className="w-4 h-4" />
                <span className="hidden sm:inline">Lista</span>
              </TabsTrigger>
            </TabsList>

          <div className="flex flex-col md:flex-row md:items-center gap-2">
            <div className="flex items-center gap-2">
              <Button
                variant={quickStatus === 'ALL' ? 'default' : 'outline'}
                className={
                  quickStatus === 'ALL'
                    ? 'bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200'
                    : 'border-slate-300 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
                }
                onClick={() => setQuickStatus('ALL')}
              >
                Todos
              </Button>
              <Button
                variant={quickStatus === 'COTADO' ? 'default' : 'outline'}
                onClick={() => setQuickStatus('COTADO')}
                className={
                  quickStatus === 'COTADO'
                    ? 'bg-blue-600 hover:bg-blue-700 text-white border-blue-600'
                    : 'border-blue-300 text-blue-700 hover:bg-blue-50 dark:border-blue-900/60 dark:text-blue-200 dark:hover:bg-blue-950/30'
                }
              >
                Cotado
              </Button>
              <Button
                variant={quickStatus === 'CONTRAT' ? 'default' : 'outline'}
                onClick={() => setQuickStatus('CONTRAT')}
                className={
                  quickStatus === 'CONTRAT'
                    ? 'bg-amber-600 hover:bg-amber-700 text-white border-amber-600'
                    : 'border-amber-300 text-amber-800 hover:bg-amber-50 dark:border-amber-900/60 dark:text-amber-200 dark:hover:bg-amber-950/30'
                }
              >
                Contrat
              </Button>
              <Button
                variant={quickStatus === 'CTRC_EMI' ? 'default' : 'outline'}
                onClick={() => setQuickStatus('CTRC_EMI')}
                className={
                  quickStatus === 'CTRC_EMI'
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600'
                    : 'border-emerald-300 text-emerald-800 hover:bg-emerald-50 dark:border-emerald-900/60 dark:text-emerald-200 dark:hover:bg-emerald-950/30'
                }
              >
                CTRC
              </Button>
            </div>

            <div className="relative flex-1 min-w-[260px]">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar cotação, cliente, origem/destino, CTRC..."
                className="pl-9 dark:border-slate-700 dark:bg-slate-900"
              />
            </div>
          </div>
          <TabsContent value="pipeline" className="mt-0">
            <div className="space-y-4">
              <Card
                role="button"
                tabIndex={0}
                onClick={() => {
                  const rs =
                    dailyMode === 'simuladas'
                      ? rowsSimuladas
                      : dailyMode === 'contratadas'
                        ? rowsContratadas
                        : dailyMode === 'ctrc_emi'
                          ? rowsCtrecEmit
                          : rowsFiltered;
                  openDrill(`Volume diário · ${dailyMode === 'todas' ? 'Todas' : dailyMode === 'cotacoes' ? 'Cotações' : dailyMode === 'simuladas' ? 'Simuladas' : dailyMode === 'contratadas' ? 'Contratadas' : 'CTRC emit.'}`, rs);
                }}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' && e.key !== ' ') return;
                  const rs =
                    dailyMode === 'simuladas'
                      ? rowsSimuladas
                      : dailyMode === 'contratadas'
                        ? rowsContratadas
                        : dailyMode === 'ctrc_emi'
                          ? rowsCtrecEmit
                          : rowsFiltered;
                  openDrill(`Volume diário · ${dailyMode === 'todas' ? 'Todas' : dailyMode === 'cotacoes' ? 'Cotações' : dailyMode === 'simuladas' ? 'Simuladas' : dailyMode === 'contratadas' ? 'Contratadas' : 'CTRC emit.'}`, rs);
                }}
                className="dark:bg-slate-900 dark:border-slate-700 cursor-pointer hover:opacity-95"
              >
                <CardContent className="p-4">
                  <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 mb-3">
                    <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100 font-semibold">
                      <CalendarDays className="w-4 h-4 text-indigo-500" />
                      Volume diário
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant={dailyMode === 'todas' ? 'default' : 'outline'}
                        className={
                          dailyMode === 'todas'
                            ? 'bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200'
                            : 'border-slate-300 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
                        }
                        onClick={(e) => { e.stopPropagation(); setDailyMode('todas'); }}
                      >
                        Todas
                      </Button>
                      <Button
                        size="sm"
                        variant={dailyMode === 'cotacoes' ? 'default' : 'outline'}
                        className={
                          dailyMode === 'cotacoes'
                            ? 'bg-blue-600 hover:bg-blue-700 text-white border-blue-600'
                            : 'border-blue-300 text-blue-700 hover:bg-blue-50 dark:border-blue-900/60 dark:text-blue-200 dark:hover:bg-blue-950/30'
                        }
                        onClick={(e) => { e.stopPropagation(); setDailyMode('cotacoes'); }}
                      >
                        Cotações
                      </Button>
                      <Button
                        size="sm"
                        variant={dailyMode === 'simuladas' ? 'default' : 'outline'}
                        className={
                          dailyMode === 'simuladas'
                            ? 'bg-slate-600 hover:bg-slate-700 text-white border-slate-600'
                            : 'border-slate-300 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
                        }
                        onClick={(e) => { e.stopPropagation(); setDailyMode('simuladas'); }}
                      >
                        Simuladas
                      </Button>
                      <Button
                        size="sm"
                        variant={dailyMode === 'contratadas' ? 'default' : 'outline'}
                        className={
                          dailyMode === 'contratadas'
                            ? 'bg-amber-600 hover:bg-amber-700 text-white border-amber-600'
                            : 'border-amber-300 text-amber-800 hover:bg-amber-50 dark:border-amber-900/60 dark:text-amber-200 dark:hover:bg-amber-950/30'
                        }
                        onClick={(e) => { e.stopPropagation(); setDailyMode('contratadas'); }}
                      >
                        Contratadas
                      </Button>
                      <Button
                        size="sm"
                        variant={dailyMode === 'ctrc_emi' ? 'default' : 'outline'}
                        className={
                          dailyMode === 'ctrc_emi'
                            ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600'
                            : 'border-emerald-300 text-emerald-800 hover:bg-emerald-50 dark:border-emerald-900/60 dark:text-emerald-200 dark:hover:bg-emerald-950/30'
                        }
                        onClick={(e) => { e.stopPropagation(); setDailyMode('ctrc_emi'); }}
                      >
                        CTRC emit.
                      </Button>
                    </div>
                  </div>
                  <div className="h-[260px]">
                    {!data ? (
                      <div className="h-full flex items-center justify-center text-sm text-slate-500">Gere para visualizar.</div>
                    ) : dailySeries.length === 0 ? (
                      <div className="h-full flex items-center justify-center text-sm text-slate-500">Sem dados.</div>
                    ) : (
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={dailySeries} margin={{ top: 10, right: 20, bottom: 10, left: 0 }}>
                          <defs>
                            <linearGradient id="bi_ct_line_cotacoes" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.35} />
                              <stop offset="95%" stopColor="#3b82f6" stopOpacity={0} />
                            </linearGradient>
                            <linearGradient id="bi_ct_line_simuladas" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor="#64748b" stopOpacity={0.35} />
                              <stop offset="95%" stopColor="#64748b" stopOpacity={0} />
                            </linearGradient>
                            <linearGradient id="bi_ct_line_contratadas" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor="#f59e0b" stopOpacity={0.35} />
                              <stop offset="95%" stopColor="#f59e0b" stopOpacity={0} />
                            </linearGradient>
                            <linearGradient id="bi_ct_line_ctrc" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                              <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                            </linearGradient>
                          </defs>
                          <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.15} />
                          <XAxis dataKey="label" interval="preserveStartEnd" />
                          <YAxis allowDecimals={false} />
                          <RechartsTooltip
                            contentStyle={tooltipStyle as any}
                            formatter={(v: any, name: any) => {
                              const n = String(name);
                              const label =
                                n === 'cotacoes'
                                  ? 'Cotações'
                                  : n === 'simuladas'
                                    ? 'Simuladas'
                                    : n === 'contratadas_base'
                                      ? 'Contratadas'
                                      : n === 'contratadas'
                                        ? 'Contratadas'
                                        : n === 'ctrc_emi'
                                          ? 'CTRC emit.'
                                          : n;
                              return [formatNumber(Number(v)), label];
                            }}
                            labelFormatter={(l: any) => String(l)}
                          />
                          {dailyMode === 'todas' ? (
                            <>
                              <Legend wrapperStyle={{ fontSize: 11 }} />
                              <Area
                                type="monotone"
                                dataKey="simuladas"
                                name="Simuladas"
                                stackId="1"
                                stroke="#64748b"
                                strokeWidth={2}
                                fill="url(#bi_ct_line_simuladas)"
                                dot={false}
                                onClick={(d: any, _i: any, e: any) => {
                                  e?.stopPropagation?.();
                                  const iso = d?.payload?.iso;
                                  if (iso) openDrill('Volume diário · Todas', rowsForDailyIso(String(iso), 'todas'));
                                }}
                              />
                              <Area
                                type="monotone"
                                dataKey="contratadas_base"
                                name="Contratadas"
                                stackId="1"
                                stroke="#f59e0b"
                                strokeWidth={2}
                                fill="url(#bi_ct_line_contratadas)"
                                dot={false}
                                onClick={(d: any, _i: any, e: any) => {
                                  e?.stopPropagation?.();
                                  const iso = d?.payload?.iso;
                                  if (iso) openDrill('Volume diário · Todas', rowsForDailyIso(String(iso), 'todas'));
                                }}
                              />
                              <Area
                                type="monotone"
                                dataKey="ctrc_emi"
                                name="CTRC emit."
                                stackId="1"
                                stroke="#10b981"
                                strokeWidth={2}
                                fill="url(#bi_ct_line_ctrc)"
                                dot={false}
                                onClick={(d: any, _i: any, e: any) => {
                                  e?.stopPropagation?.();
                                  const iso = d?.payload?.iso;
                                  if (iso) openDrill('Volume diário · Todas', rowsForDailyIso(String(iso), 'todas'));
                                }}
                              />
                            </>
                          ) : (
                            <Area
                              type="monotone"
                              dataKey={
                                dailyMode === 'cotacoes'
                                  ? 'cotacoes'
                                  : dailyMode === 'simuladas'
                                    ? 'simuladas'
                                    : dailyMode === 'contratadas'
                                      ? 'contratadas'
                                      : 'ctrc_emi'
                              }
                              name={
                                dailyMode === 'cotacoes'
                                  ? 'Cotações'
                                  : dailyMode === 'simuladas'
                                    ? 'Simuladas'
                                    : dailyMode === 'contratadas'
                                      ? 'Contratadas'
                                      : 'CTRC emit.'
                              }
                              stroke={
                                dailyMode === 'cotacoes'
                                  ? '#3b82f6'
                                  : dailyMode === 'simuladas'
                                    ? '#64748b'
                                    : dailyMode === 'contratadas'
                                      ? '#f59e0b'
                                      : '#10b981'
                              }
                              strokeWidth={2}
                              fill={
                                dailyMode === 'cotacoes'
                                  ? 'url(#bi_ct_line_cotacoes)'
                                  : dailyMode === 'simuladas'
                                    ? 'url(#bi_ct_line_simuladas)'
                                    : dailyMode === 'contratadas'
                                      ? 'url(#bi_ct_line_contratadas)'
                                      : 'url(#bi_ct_line_ctrc)'
                              }
                              dot={false}
                              activeDot={{ r: 5 }}
                              onClick={(d: any, _i: any, e: any) => {
                                e?.stopPropagation?.();
                                const iso = d?.payload?.iso;
                                if (!iso) return;
                                openDrill(
                                  `Volume diário · ${
                                    dailyMode === 'cotacoes'
                                      ? 'Cotações'
                                      : dailyMode === 'simuladas'
                                        ? 'Simuladas'
                                        : dailyMode === 'contratadas'
                                          ? 'Contratadas'
                                          : 'CTRC emit.'
                                  }`,
                                  rowsForDailyIso(String(iso), dailyMode)
                                );
                              }}
                            />
                          )}
                        </AreaChart>
                      </ResponsiveContainer>
                    )}
                  </div>
                </CardContent>
              </Card>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <Card
                  role="button"
                  tabIndex={0}
                  onClick={() => openDrill('Funil por Situação', rowsFiltered)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') openDrill('Funil por Situação', rowsFiltered); }}
                  className="dark:bg-slate-900 dark:border-slate-700 lg:col-span-1 cursor-pointer hover:opacity-95"
                >
                  <CardContent className="p-4">
                    <div className="flex items-center justify-between mb-3">
                      <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100 font-semibold">
                        <Target className="w-4 h-4 text-blue-500" />
                        Funil por Situação
                      </div>
                      <Badge variant="outline">{formatNumber(rowsFiltered.length)} itens</Badge>
                    </div>
                    <div className="h-[260px]">
                      {!data ? (
                        <div className="h-full flex items-center justify-center text-sm text-slate-500">Gere para visualizar.</div>
                      ) : donutData.length === 0 ? (
                        <div className="h-full flex items-center justify-center text-sm text-slate-500">Sem dados.</div>
                      ) : (
                        <ResponsiveContainer width="100%" height="100%">
                          <PieChart>
                            <Pie
                              data={donutData}
                              dataKey="value"
                              nameKey="name"
                              innerRadius={55}
                              outerRadius={90}
                              paddingAngle={2}
                              stroke="none"
                              onClick={(d: any, _i: any, e: any) => {
                                e?.stopPropagation?.();
                                const name = String(d?.name ?? d?.payload?.name ?? '').trim();
                                if (!name) return;
                                openDrill(`Funil por Situação: ${name}`, rowsFiltered.filter((r) => funilSituacaoLabel(r.situacao) === name));
                              }}
                            >
                              {donutData.map((_, i) => (
                                <Cell key={i} fill={PALETTE[i % PALETTE.length]} />
                              ))}
                            </Pie>
                            <RechartsTooltip
                              contentStyle={tooltipStyle as any}
                              formatter={(v: any, n: any) => [formatNumber(Number(v)), String(n)]}
                            />
                          </PieChart>
                        </ResponsiveContainer>
                      )}
                    </div>
                    <div className="mt-3 space-y-1">
                      {donutData.slice(0, 6).map((d, i) => (
                        <div key={d.name} className="flex items-center justify-between text-sm">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="w-2.5 h-2.5 rounded-full" style={{ background: PALETTE[i % PALETTE.length] }} />
                            <span className="truncate">{d.name}</span>
                          </div>
                          <span className="font-mono text-slate-700 dark:text-slate-200">{formatNumber(d.value)}</span>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>

                <Card
                  role="button"
                  tabIndex={0}
                  onClick={() => openDrill('Receita · Potencial vs Convertida', rowsFiltered)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') openDrill('Receita · Potencial vs Convertida', rowsFiltered); }}
                  className="dark:bg-slate-900 dark:border-slate-700 lg:col-span-2 cursor-pointer hover:opacity-95"
                >
                  <CardContent className="p-4">
                    <div className="flex items-center justify-between mb-3">
                      <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100 font-semibold">
                        <TrendingUp className="w-4 h-4 text-emerald-500" />
                        Receita · Potencial vs Convertida
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge className="bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                          Potencial: {formatCurrency(totalsView.potencial)}
                        </Badge>
                        <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200">
                          Convertido: {formatCurrency(totalsView.convertido)}
                        </Badge>
                      </div>
                    </div>

                    <div className="h-[320px]">
                      {!data ? (
                        <div className="h-full flex items-center justify-center text-sm text-slate-500">Gere para visualizar.</div>
                      ) : (
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart
                            data={rankingUsuarios.slice(0, 10).map((u) => ({ name: u.usuario, potencial: u.potencial, convertido: u.convertido }))}
                            margin={{ top: 10, right: 20, bottom: 40, left: 10 }}
                          >
                            <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                            <XAxis dataKey="name" interval={0} angle={-25} textAnchor="end" height={60} />
                            <YAxis tickFormatter={(v) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(Math.round(v)))} />
                            <RechartsTooltip contentStyle={tooltipStyle as any} formatter={(v: any) => formatCurrency(Number(v))} />
                            <Bar
                              dataKey="potencial"
                              fill="#93c5fd"
                              radius={[4, 4, 0, 0]}
                              onClick={(d: any, _i: any, e: any) => {
                                e?.stopPropagation?.();
                                const usuario = d?.payload?.name;
                                if (!usuario) return;
                                openDrill(`Usuário: ${String(usuario)}`, rowsFiltered.filter((r) => String(r.usuario_inclusao || '').trim().toLowerCase() === String(usuario).trim().toLowerCase()));
                              }}
                            />
                            <Bar
                              dataKey="convertido"
                              fill="#34d399"
                              radius={[4, 4, 0, 0]}
                              onClick={(d: any, _i: any, e: any) => {
                                e?.stopPropagation?.();
                                const usuario = d?.payload?.name;
                                if (!usuario) return;
                                openDrill(`Usuário: ${String(usuario)}`, rowsFiltered.filter((r) => String(r.usuario_inclusao || '').trim().toLowerCase() === String(usuario).trim().toLowerCase()));
                              }}
                            />
                          </BarChart>
                        </ResponsiveContainer>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 mt-2 flex items-center gap-2">
                      <Users className="w-3.5 h-3.5" />
                      Top 10 usuários · Potencial (proposta) vs Convertido (frete CTRC)
                    </div>
                  </CardContent>
                </Card>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="usuarios" className="mt-0">
            <div className="space-y-4">
              <Card
                role="button"
                tabIndex={0}
                onClick={() => {
                  const userSet = new Set(topUsuarios5.map((u) => String(u || '').trim().toLowerCase()).filter(Boolean));
                  const base = rowsFiltered.filter((r) => userSet.has(String(r.usuario_inclusao || '').trim().toLowerCase()));
                  const rs =
                    usersDailyMode === 'simuladas'
                      ? base.filter((r) => r.status_kind === 'COTADO')
                      : usersDailyMode === 'contratadas'
                        ? base.filter((r) => r.status_kind === 'CONTRAT' || r.status_kind === 'CTRC_EMI')
                        : usersDailyMode === 'ctrc_emi'
                          ? base.filter((r) => r.status_kind === 'CTRC_EMI')
                          : base;
                  openDrill(
                    `Usuários · Série diária · ${usersDailyMode === 'cotacoes' ? 'Cotações' : usersDailyMode === 'simuladas' ? 'Simuladas' : usersDailyMode === 'contratadas' ? 'Contratadas' : 'CTRC emit.'} (Top ${formatNumber(topUsuarios5.length)})`,
                    rs
                  );
                }}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' && e.key !== ' ') return;
                  const userSet = new Set(topUsuarios5.map((u) => String(u || '').trim().toLowerCase()).filter(Boolean));
                  const base = rowsFiltered.filter((r) => userSet.has(String(r.usuario_inclusao || '').trim().toLowerCase()));
                  const rs =
                    usersDailyMode === 'simuladas'
                      ? base.filter((r) => r.status_kind === 'COTADO')
                      : usersDailyMode === 'contratadas'
                        ? base.filter((r) => r.status_kind === 'CONTRAT' || r.status_kind === 'CTRC_EMI')
                        : usersDailyMode === 'ctrc_emi'
                          ? base.filter((r) => r.status_kind === 'CTRC_EMI')
                          : base;
                  openDrill(
                    `Usuários · Série diária · ${usersDailyMode === 'cotacoes' ? 'Cotações' : usersDailyMode === 'simuladas' ? 'Simuladas' : usersDailyMode === 'contratadas' ? 'Contratadas' : 'CTRC emit.'} (Top ${formatNumber(topUsuarios5.length)})`,
                    rs
                  );
                }}
                className="dark:bg-slate-900 dark:border-slate-700 cursor-pointer hover:opacity-95"
              >
                <CardContent className="p-4">
                  <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 mb-3">
                    <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100 font-semibold">
                      <UserIcon className="w-4 h-4 text-indigo-500" />
                      Volume diário por usuário
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <Button
                        size="sm"
                        variant={usersDailyMode === 'cotacoes' ? 'default' : 'outline'}
                        className={
                          usersDailyMode === 'cotacoes'
                            ? 'bg-blue-600 hover:bg-blue-700 text-white border-blue-600'
                            : 'border-blue-300 text-blue-700 hover:bg-blue-50 dark:border-blue-900/60 dark:text-blue-200 dark:hover:bg-blue-950/30'
                        }
                        onClick={(e) => { e.stopPropagation(); setUsersDailyMode('cotacoes'); }}
                      >
                        Cotações
                      </Button>
                      <Button
                        size="sm"
                        variant={usersDailyMode === 'simuladas' ? 'default' : 'outline'}
                        className={
                          usersDailyMode === 'simuladas'
                            ? 'bg-slate-600 hover:bg-slate-700 text-white border-slate-600'
                            : 'border-slate-300 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
                        }
                        onClick={(e) => { e.stopPropagation(); setUsersDailyMode('simuladas'); }}
                      >
                        Simuladas
                      </Button>
                      <Button
                        size="sm"
                        variant={usersDailyMode === 'contratadas' ? 'default' : 'outline'}
                        className={
                          usersDailyMode === 'contratadas'
                            ? 'bg-amber-600 hover:bg-amber-700 text-white border-amber-600'
                            : 'border-amber-300 text-amber-800 hover:bg-amber-50 dark:border-amber-900/60 dark:text-amber-200 dark:hover:bg-amber-950/30'
                        }
                        onClick={(e) => { e.stopPropagation(); setUsersDailyMode('contratadas'); }}
                      >
                        Contratadas
                      </Button>
                      <Button
                        size="sm"
                        variant={usersDailyMode === 'ctrc_emi' ? 'default' : 'outline'}
                        className={
                          usersDailyMode === 'ctrc_emi'
                            ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600'
                            : 'border-emerald-300 text-emerald-800 hover:bg-emerald-50 dark:border-emerald-900/60 dark:text-emerald-200 dark:hover:bg-emerald-950/30'
                        }
                        onClick={(e) => { e.stopPropagation(); setUsersDailyMode('ctrc_emi'); }}
                      >
                        CTRC emit.
                      </Button>
                    </div>
                  </div>

                  <div className="h-[280px]">
                    {!data ? (
                      <div className="h-full flex items-center justify-center text-sm text-slate-500">Gere para visualizar.</div>
                    ) : topUsuarios5.length === 0 ? (
                      <div className="h-full flex items-center justify-center text-sm text-slate-500">Sem usuários.</div>
                    ) : (
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={usersDailySeries} margin={{ top: 10, right: 20, bottom: 10, left: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.15} />
                          <XAxis dataKey="label" interval="preserveStartEnd" />
                          <YAxis allowDecimals={false} />
                          <RechartsTooltip contentStyle={tooltipStyle as any} formatter={(v: any, name: any) => [formatNumber(Number(v)), String(name)]} />
                          <Legend wrapperStyle={{ fontSize: 11 }} />
                          {topUsuarios5.map((u, idx) => (
                            <Line
                              key={u}
                              type="monotone"
                              dataKey={`u${idx}`}
                              name={u}
                              stroke={USER_LINE_COLORS[idx % USER_LINE_COLORS.length]}
                              strokeWidth={2}
                              dot={false}
                              activeDot={{ r: 5 }}
                              onClick={(d: any, _i: any, e: any) => {
                                e?.stopPropagation?.();
                                const iso = d?.payload?.iso;
                                if (!iso) return;
                                openDrill(
                                  `Usuários · Série diária · ${
                                    usersDailyMode === 'cotacoes'
                                      ? 'Cotações'
                                      : usersDailyMode === 'simuladas'
                                        ? 'Simuladas'
                                        : usersDailyMode === 'contratadas'
                                          ? 'Contratadas'
                                          : 'CTRC emit.'
                                  } · ${String(iso)}`,
                                  rowsForUsersDailyIso(String(iso), usersDailyMode)
                                );
                              }}
                            />
                          ))}
                        </LineChart>
                      </ResponsiveContainer>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 mt-2">
                    Top {formatNumber(topUsuarios5.length)} usuários cotadores · Série diária do período selecionado
                  </div>
                </CardContent>
              </Card>

              <Card className="dark:bg-slate-900 dark:border-slate-700">
                <CardContent className="p-4">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100 font-semibold">
                      <UserIcon className="w-4 h-4 text-indigo-500" />
                      Performance por Usuário
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant="outline">{formatNumber(rankingUsuariosSorted.length)} usuários</Badge>
                      <Button
                        variant="outline"
                        size="sm"
                        className="dark:border-slate-700"
                        onClick={() => setUsersPage((p) => Math.max(1, p - 1))}
                        disabled={usersPageSafe <= 1}
                      >
                        Anterior
                      </Button>
                      <Badge variant="outline">
                        {formatNumber(usersPageSafe)} / {formatNumber(usersTotalPages)}
                      </Badge>
                      <Button
                        variant="outline"
                        size="sm"
                        className="dark:border-slate-700"
                        onClick={() => setUsersPage((p) => Math.min(usersTotalPages, p + 1))}
                        disabled={usersPageSafe >= usersTotalPages}
                      >
                        Próxima
                      </Button>
                    </div>
                  </div>

                  <div className="overflow-auto rounded-md border border-slate-200 dark:border-slate-800">
                    <table className="min-w-[980px] w-full text-sm">
                      <thead className="bg-slate-50 dark:bg-slate-900/50">
                        <tr className="text-left">
                          <th className="py-2 px-3">
                            <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleUsersSort('usuario')}>
                              Usuário{usersSort.key === 'usuario' ? (usersSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                            </button>
                          </th>
                          <th className="py-2 px-3 text-right">
                            <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleUsersSort('cotacoes')}>
                              Cotações{usersSort.key === 'cotacoes' ? (usersSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                            </button>
                          </th>
                          <th className="py-2 px-3 text-right">
                            <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleUsersSort('contratadas')}>
                              Contratadas{usersSort.key === 'contratadas' ? (usersSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                            </button>
                          </th>
                          <th className="py-2 px-3 text-right">
                            <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleUsersSort('ctrc_emi')}>
                              CTRC{usersSort.key === 'ctrc_emi' ? (usersSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                            </button>
                          </th>
                          <th className="py-2 px-3 text-right">
                            <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleUsersSort('conversao')}>
                              Conversão{usersSort.key === 'conversao' ? (usersSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                            </button>
                          </th>
                          <th className="py-2 px-3 text-right">
                            <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleUsersSort('potencial')}>
                              Potencial{usersSort.key === 'potencial' ? (usersSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                            </button>
                          </th>
                          <th className="py-2 px-3 text-right">
                            <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleUsersSort('convertido')}>
                              Convertido{usersSort.key === 'convertido' ? (usersSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                            </button>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {rankingUsuariosSorted.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="py-10 text-center text-slate-500">
                              {data ? 'Sem usuários para os filtros atuais.' : 'Gere para visualizar.'}
                            </td>
                          </tr>
                        ) : (
                          rankingUsuariosPage.map((u) => (
                            <tr
                              key={u.usuario}
                              role="button"
                              tabIndex={0}
                              onClick={() => openDrill(`Usuário: ${u.usuario}`, rowsFiltered.filter((r) => String(r.usuario_inclusao || '').trim().toLowerCase() === u.usuario))}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') openDrill(`Usuário: ${u.usuario}`, rowsFiltered.filter((r) => String(r.usuario_inclusao || '').trim().toLowerCase() === u.usuario));
                              }}
                              className="border-t border-slate-100 dark:border-slate-800 hover:bg-slate-50/60 dark:hover:bg-slate-900/40 cursor-pointer"
                            >
                              <td className="py-2 px-3 font-mono">{u.usuario}</td>
                              <td className="py-2 px-3 text-right font-mono">{formatNumber(u.cotacoes)}</td>
                              <td className="py-2 px-3 text-right font-mono">{formatNumber(u.contratadas)}</td>
                              <td className="py-2 px-3 text-right font-mono">{formatNumber(u.ctrc_emi)}</td>
                              <td className="py-2 px-3 text-right">
                                <ConversaoBar value={u.conversao} />
                              </td>
                              <td className="py-2 px-3 text-right font-mono">{formatCurrency(u.potencial)}</td>
                              <td className="py-2 px-3 text-right font-mono">{formatCurrency(u.convertido)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                      {rankingUsuariosSorted.length > 0 && (
                        <tfoot>
                          <tr className="border-t font-semibold bg-slate-50/60 dark:bg-slate-900/30">
                            <td className="py-2 px-3">TOTAL ({formatNumber(rankingUsuariosSorted.length)} usuários)</td>
                            <td className="py-2 px-3 text-right font-mono">{formatNumber(usersTotalsRow.cotacoes)}</td>
                            <td className="py-2 px-3 text-right font-mono">{formatNumber(usersTotalsRow.contratadas)}</td>
                            <td className="py-2 px-3 text-right font-mono">{formatNumber(usersTotalsRow.ctrc_emi)}</td>
                            <td className="py-2 px-3 text-right">
                              <ConversaoBar value={usersTotalsRow.conversao} />
                            </td>
                            <td className="py-2 px-3 text-right font-mono">{formatCurrency(usersTotalsRow.potencial)}</td>
                            <td className="py-2 px-3 text-right font-mono">{formatCurrency(usersTotalsRow.convertido)}</td>
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </div>
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="clientes" className="mt-0">
            <div className="space-y-4">
              <Card
                role="button"
                tabIndex={0}
                onClick={() => {
                  const clientSet = new Set(topClientes5.map((c) => c.key).filter(Boolean));
                  const base = rowsFiltered.filter((r) => {
                    const cnpj = String(r.cnpj_pagador || '').trim();
                    const nome = String(r.nome_pagador || '').trim();
                    const ck = String((cnpj || nome).trim()).toLowerCase();
                    return clientSet.has(ck);
                  });
                  const rs =
                    clientsDailyMode === 'simuladas'
                      ? base.filter((r) => r.status_kind === 'COTADO')
                      : clientsDailyMode === 'contratadas'
                        ? base.filter((r) => r.status_kind === 'CONTRAT' || r.status_kind === 'CTRC_EMI')
                        : clientsDailyMode === 'ctrc_emi'
                          ? base.filter((r) => r.status_kind === 'CTRC_EMI')
                          : base;
                  openDrill(
                    `Clientes · Série diária · ${clientsDailyMode === 'cotacoes' ? 'Cotações' : clientsDailyMode === 'simuladas' ? 'Simuladas' : clientsDailyMode === 'contratadas' ? 'Contratadas' : 'CTRC emit.'} (Top ${formatNumber(topClientes5.length)})`,
                    rs
                  );
                }}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' && e.key !== ' ') return;
                  const clientSet = new Set(topClientes5.map((c) => c.key).filter(Boolean));
                  const base = rowsFiltered.filter((r) => {
                    const cnpj = String(r.cnpj_pagador || '').trim();
                    const nome = String(r.nome_pagador || '').trim();
                    const ck = String((cnpj || nome).trim()).toLowerCase();
                    return clientSet.has(ck);
                  });
                  const rs =
                    clientsDailyMode === 'simuladas'
                      ? base.filter((r) => r.status_kind === 'COTADO')
                      : clientsDailyMode === 'contratadas'
                        ? base.filter((r) => r.status_kind === 'CONTRAT' || r.status_kind === 'CTRC_EMI')
                        : clientsDailyMode === 'ctrc_emi'
                          ? base.filter((r) => r.status_kind === 'CTRC_EMI')
                          : base;
                  openDrill(
                    `Clientes · Série diária · ${clientsDailyMode === 'cotacoes' ? 'Cotações' : clientsDailyMode === 'simuladas' ? 'Simuladas' : clientsDailyMode === 'contratadas' ? 'Contratadas' : 'CTRC emit.'} (Top ${formatNumber(topClientes5.length)})`,
                    rs
                  );
                }}
                className="dark:bg-slate-900 dark:border-slate-700 cursor-pointer hover:opacity-95"
              >
                <CardContent className="p-4">
                  <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 mb-3">
                    <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100 font-semibold">
                      <Building2 className="w-4 h-4 text-emerald-500" />
                      Volume diário por cliente
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <Button
                        size="sm"
                        variant={clientsDailyMode === 'cotacoes' ? 'default' : 'outline'}
                        className={
                          clientsDailyMode === 'cotacoes'
                            ? 'bg-blue-600 hover:bg-blue-700 text-white border-blue-600'
                            : 'border-blue-300 text-blue-700 hover:bg-blue-50 dark:border-blue-900/60 dark:text-blue-200 dark:hover:bg-blue-950/30'
                        }
                        onClick={(e) => { e.stopPropagation(); setClientsDailyMode('cotacoes'); }}
                      >
                        Cotações
                      </Button>
                      <Button
                        size="sm"
                        variant={clientsDailyMode === 'simuladas' ? 'default' : 'outline'}
                        className={
                          clientsDailyMode === 'simuladas'
                            ? 'bg-slate-600 hover:bg-slate-700 text-white border-slate-600'
                            : 'border-slate-300 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
                        }
                        onClick={(e) => { e.stopPropagation(); setClientsDailyMode('simuladas'); }}
                      >
                        Simuladas
                      </Button>
                      <Button
                        size="sm"
                        variant={clientsDailyMode === 'contratadas' ? 'default' : 'outline'}
                        className={
                          clientsDailyMode === 'contratadas'
                            ? 'bg-amber-600 hover:bg-amber-700 text-white border-amber-600'
                            : 'border-amber-300 text-amber-800 hover:bg-amber-50 dark:border-amber-900/60 dark:text-amber-200 dark:hover:bg-amber-950/30'
                        }
                        onClick={(e) => { e.stopPropagation(); setClientsDailyMode('contratadas'); }}
                      >
                        Contratadas
                      </Button>
                      <Button
                        size="sm"
                        variant={clientsDailyMode === 'ctrc_emi' ? 'default' : 'outline'}
                        className={
                          clientsDailyMode === 'ctrc_emi'
                            ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600'
                            : 'border-emerald-300 text-emerald-800 hover:bg-emerald-50 dark:border-emerald-900/60 dark:text-emerald-200 dark:hover:bg-emerald-950/30'
                        }
                        onClick={(e) => { e.stopPropagation(); setClientsDailyMode('ctrc_emi'); }}
                      >
                        CTRC emit.
                      </Button>
                    </div>
                  </div>

                  <div className="h-[280px]">
                    {!data ? (
                      <div className="h-full flex items-center justify-center text-sm text-slate-500">Gere para visualizar.</div>
                    ) : topClientes5.length === 0 ? (
                      <div className="h-full flex items-center justify-center text-sm text-slate-500">Sem clientes.</div>
                    ) : (
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={clientsDailySeries} margin={{ top: 10, right: 20, bottom: 10, left: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.15} />
                          <XAxis dataKey="label" interval="preserveStartEnd" />
                          <YAxis allowDecimals={false} />
                          <RechartsTooltip contentStyle={tooltipStyle as any} formatter={(v: any, name: any) => [formatNumber(Number(v)), String(name)]} />
                          <Legend wrapperStyle={{ fontSize: 11 }} />
                          {topClientes5.map((c, idx) => (
                            <Line
                              key={c.key}
                              type="monotone"
                              dataKey={`c${idx}`}
                              name={c.display}
                              stroke={USER_LINE_COLORS[idx % USER_LINE_COLORS.length]}
                              strokeWidth={2}
                              dot={false}
                              activeDot={{ r: 5 }}
                              onClick={(d: any, _i: any, e: any) => {
                                e?.stopPropagation?.();
                                const iso = d?.payload?.iso;
                                if (!iso) return;
                                openDrill(
                                  `Clientes · Série diária · ${
                                    clientsDailyMode === 'cotacoes'
                                      ? 'Cotações'
                                      : clientsDailyMode === 'simuladas'
                                        ? 'Simuladas'
                                        : clientsDailyMode === 'contratadas'
                                          ? 'Contratadas'
                                          : 'CTRC emit.'
                                  } · ${String(iso)}`,
                                  rowsForClientsDailyIso(String(iso), clientsDailyMode)
                                );
                              }}
                            />
                          ))}
                        </LineChart>
                      </ResponsiveContainer>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 mt-2">
                    Top {formatNumber(topClientes5.length)} clientes · Série diária do período selecionado
                  </div>
                </CardContent>
              </Card>

              <Card className="dark:bg-slate-900 dark:border-slate-700">
                <CardContent className="p-4">
                  <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 mb-3">
                    <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100 font-semibold">
                      <Building2 className="w-4 h-4 text-emerald-500" />
                      Performance por Cliente (Pagador)
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant="outline">{formatNumber(rankingClientesSorted.length)} clientes</Badge>
                      <Button
                        variant="outline"
                        size="sm"
                        className="dark:border-slate-700"
                        onClick={() => setClientsPage((p) => Math.max(1, p - 1))}
                        disabled={clientsPageSafe <= 1}
                      >
                        Anterior
                      </Button>
                      <Badge variant="outline">
                        {formatNumber(clientsPageSafe)} / {formatNumber(clientsTotalPages)}
                      </Badge>
                      <Button
                        variant="outline"
                        size="sm"
                        className="dark:border-slate-700"
                        onClick={() => setClientsPage((p) => Math.min(clientsTotalPages, p + 1))}
                        disabled={clientsPageSafe >= clientsTotalPages}
                      >
                        Próxima
                      </Button>
                    </div>
                  </div>

                  <div className="overflow-auto rounded-md border border-slate-200 dark:border-slate-800">
                    <table className="min-w-[1040px] w-full text-sm">
                      <thead className="bg-slate-50 dark:bg-slate-900/50">
                        <tr className="text-left">
                          <th className="py-2 px-3">
                            <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleClientsSort('cliente')}>
                              Cliente{clientsSort.key === 'cliente' ? (clientsSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                            </button>
                          </th>
                          <th className="py-2 px-3 text-right">
                            <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleClientsSort('cotacoes')}>
                              Cotações{clientsSort.key === 'cotacoes' ? (clientsSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                            </button>
                          </th>
                          <th className="py-2 px-3 text-right">
                            <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleClientsSort('contratadas')}>
                              Contratadas{clientsSort.key === 'contratadas' ? (clientsSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                            </button>
                          </th>
                          <th className="py-2 px-3 text-right">
                            <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleClientsSort('ctrc_emi')}>
                              CTRC{clientsSort.key === 'ctrc_emi' ? (clientsSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                            </button>
                          </th>
                          <th className="py-2 px-3 text-right">
                            <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleClientsSort('conversao')}>
                              Conversão{clientsSort.key === 'conversao' ? (clientsSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                            </button>
                          </th>
                          <th className="py-2 px-3 text-right">
                            <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleClientsSort('potencial')}>
                              Potencial{clientsSort.key === 'potencial' ? (clientsSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                            </button>
                          </th>
                          <th className="py-2 px-3 text-right">
                            <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleClientsSort('convertido')}>
                              Convertido{clientsSort.key === 'convertido' ? (clientsSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                            </button>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {rankingClientesSorted.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="py-10 text-center text-slate-500">
                              {data ? 'Sem clientes para os filtros atuais.' : 'Gere para visualizar.'}
                            </td>
                          </tr>
                        ) : (
                          rankingClientesPage.map((c) => (
                            <tr
                              key={c.cnpj || c.nome}
                              role="button"
                              tabIndex={0}
                              onClick={() => {
                                const title = c.nome ? `Cliente: ${c.nome}` : `Cliente: ${c.cnpj || '-'}`;
                                const rs = rowsFiltered.filter((r) => {
                                  if (c.cnpj) return String(r.cnpj_pagador || '').trim() === String(c.cnpj).trim();
                                  if (c.nome) return String(r.nome_pagador || '').trim() === String(c.nome).trim();
                                  return false;
                                });
                                openDrill(title, rs);
                              }}
                              onKeyDown={(e) => {
                                if (e.key !== 'Enter' && e.key !== ' ') return;
                                const title = c.nome ? `Cliente: ${c.nome}` : `Cliente: ${c.cnpj || '-'}`;
                                const rs = rowsFiltered.filter((r) => {
                                  if (c.cnpj) return String(r.cnpj_pagador || '').trim() === String(c.cnpj).trim();
                                  if (c.nome) return String(r.nome_pagador || '').trim() === String(c.nome).trim();
                                  return false;
                                });
                                openDrill(title, rs);
                              }}
                              className="border-t border-slate-100 dark:border-slate-800 hover:bg-slate-50/60 dark:hover:bg-slate-900/40 cursor-pointer"
                            >
                              <td className="py-2 px-3">
                                <div className="min-w-0">
                                  <div className="truncate">{c.nome || c.cnpj || '-'}</div>
                                  <div className="text-xs text-slate-500 font-mono">{c.cnpj || '-'}</div>
                                </div>
                              </td>
                              <td className="py-2 px-3 text-right font-mono">{formatNumber(c.cotacoes)}</td>
                              <td className="py-2 px-3 text-right font-mono">{formatNumber(c.contratadas)}</td>
                              <td className="py-2 px-3 text-right font-mono">{formatNumber(c.ctrc_emi)}</td>
                              <td className="py-2 px-3 text-right">
                                <ConversaoBar value={c.conversao} />
                              </td>
                              <td className="py-2 px-3 text-right font-mono">{formatCurrency(c.potencial)}</td>
                              <td className="py-2 px-3 text-right font-mono">{formatCurrency(c.convertido)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                      {rankingClientesSorted.length > 0 && (
                        <tfoot>
                          <tr className="border-t font-semibold bg-slate-50/60 dark:bg-slate-900/30">
                            <td className="py-2 px-3">TOTAL ({formatNumber(rankingClientesSorted.length)} clientes)</td>
                            <td className="py-2 px-3 text-right font-mono">{formatNumber(clientsTotalsRow.cotacoes)}</td>
                            <td className="py-2 px-3 text-right font-mono">{formatNumber(clientsTotalsRow.contratadas)}</td>
                            <td className="py-2 px-3 text-right font-mono">{formatNumber(clientsTotalsRow.ctrc_emi)}</td>
                            <td className="py-2 px-3 text-right">
                              <ConversaoBar value={clientsTotalsRow.conversao} />
                            </td>
                            <td className="py-2 px-3 text-right font-mono">{formatCurrency(clientsTotalsRow.potencial)}</td>
                            <td className="py-2 px-3 text-right font-mono">{formatCurrency(clientsTotalsRow.convertido)}</td>
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </div>
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="vendedores" className="mt-0">
            <div className="space-y-4">
              <Card
                role="button"
                tabIndex={0}
                onClick={() => {
                  const vendorSet = new Set(topVendedores5.map((v) => v.key).filter(Boolean));
                  const base = rowsFiltered.filter((r) => {
                    const loginRaw = String((r as any).vendedor_login ?? '').trim();
                    const key = loginRaw ? loginRaw.toLowerCase() : '__sem_vendedor__';
                    return vendorSet.has(key);
                  });
                  const rs =
                    vendorsDailyMode === 'simuladas'
                      ? base.filter((r) => r.status_kind === 'COTADO')
                      : vendorsDailyMode === 'contratadas'
                        ? base.filter((r) => r.status_kind === 'CONTRAT' || r.status_kind === 'CTRC_EMI')
                        : vendorsDailyMode === 'ctrc_emi'
                          ? base.filter((r) => r.status_kind === 'CTRC_EMI')
                          : base;
                  openDrill(
                    `Vendedores · Série diária · ${
                      vendorsDailyMode === 'cotacoes'
                        ? 'Cotações'
                        : vendorsDailyMode === 'simuladas'
                          ? 'Simuladas'
                          : vendorsDailyMode === 'contratadas'
                            ? 'Contratadas'
                            : 'CTRC emit.'
                    } (Top ${formatNumber(topVendedores5.length)})`,
                    rs
                  );
                }}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' && e.key !== ' ') return;
                  const vendorSet = new Set(topVendedores5.map((v) => v.key).filter(Boolean));
                  const base = rowsFiltered.filter((r) => {
                    const loginRaw = String((r as any).vendedor_login ?? '').trim();
                    const key = loginRaw ? loginRaw.toLowerCase() : '__sem_vendedor__';
                    return vendorSet.has(key);
                  });
                  const rs =
                    vendorsDailyMode === 'simuladas'
                      ? base.filter((r) => r.status_kind === 'COTADO')
                      : vendorsDailyMode === 'contratadas'
                        ? base.filter((r) => r.status_kind === 'CONTRAT' || r.status_kind === 'CTRC_EMI')
                        : vendorsDailyMode === 'ctrc_emi'
                          ? base.filter((r) => r.status_kind === 'CTRC_EMI')
                          : base;
                  openDrill(
                    `Vendedores · Série diária · ${
                      vendorsDailyMode === 'cotacoes'
                        ? 'Cotações'
                        : vendorsDailyMode === 'simuladas'
                          ? 'Simuladas'
                          : vendorsDailyMode === 'contratadas'
                            ? 'Contratadas'
                            : 'CTRC emit.'
                    } (Top ${formatNumber(topVendedores5.length)})`,
                    rs
                  );
                }}
                className="dark:bg-slate-900 dark:border-slate-700 cursor-pointer hover:opacity-95"
              >
                <CardContent className="p-4">
                  <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 mb-3">
                    <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100 font-semibold">
                      <UserIcon className="w-4 h-4 text-sky-500" />
                      Volume diário por vendedor
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <Button
                        size="sm"
                        variant={vendorsDailyMode === 'cotacoes' ? 'default' : 'outline'}
                        className={
                          vendorsDailyMode === 'cotacoes'
                            ? 'bg-blue-600 hover:bg-blue-700 text-white border-blue-600'
                            : 'border-blue-300 text-blue-700 hover:bg-blue-50 dark:border-blue-900/60 dark:text-blue-200 dark:hover:bg-blue-950/30'
                        }
                        onClick={(e) => { e.stopPropagation(); setVendorsDailyMode('cotacoes'); }}
                      >
                        Cotações
                      </Button>
                      <Button
                        size="sm"
                        variant={vendorsDailyMode === 'simuladas' ? 'default' : 'outline'}
                        className={
                          vendorsDailyMode === 'simuladas'
                            ? 'bg-slate-600 hover:bg-slate-700 text-white border-slate-600'
                            : 'border-slate-300 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
                        }
                        onClick={(e) => { e.stopPropagation(); setVendorsDailyMode('simuladas'); }}
                      >
                        Simuladas
                      </Button>
                      <Button
                        size="sm"
                        variant={vendorsDailyMode === 'contratadas' ? 'default' : 'outline'}
                        className={
                          vendorsDailyMode === 'contratadas'
                            ? 'bg-amber-600 hover:bg-amber-700 text-white border-amber-600'
                            : 'border-amber-300 text-amber-800 hover:bg-amber-50 dark:border-amber-900/60 dark:text-amber-200 dark:hover:bg-amber-950/30'
                        }
                        onClick={(e) => { e.stopPropagation(); setVendorsDailyMode('contratadas'); }}
                      >
                        Contratadas
                      </Button>
                      <Button
                        size="sm"
                        variant={vendorsDailyMode === 'ctrc_emi' ? 'default' : 'outline'}
                        className={
                          vendorsDailyMode === 'ctrc_emi'
                            ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600'
                            : 'border-emerald-300 text-emerald-800 hover:bg-emerald-50 dark:border-emerald-900/60 dark:text-emerald-200 dark:hover:bg-emerald-950/30'
                        }
                        onClick={(e) => { e.stopPropagation(); setVendorsDailyMode('ctrc_emi'); }}
                      >
                        CTRC emit.
                      </Button>
                    </div>
                  </div>

                  <div className="h-[280px]">
                    {!data ? (
                      <div className="h-full flex items-center justify-center text-sm text-slate-500">Gere para visualizar.</div>
                    ) : topVendedores5.length === 0 ? (
                      <div className="h-full flex items-center justify-center text-sm text-slate-500">Sem vendedores.</div>
                    ) : (
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={vendorsDailySeries} margin={{ top: 10, right: 20, bottom: 10, left: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.15} />
                          <XAxis dataKey="label" interval="preserveStartEnd" />
                          <YAxis allowDecimals={false} />
                          <RechartsTooltip contentStyle={tooltipStyle as any} formatter={(v: any, name: any) => [formatNumber(Number(v)), String(name)]} />
                          <Legend wrapperStyle={{ fontSize: 11 }} />
                          {topVendedores5.map((v, idx) => (
                            <Line
                              key={v.key}
                              type="monotone"
                              dataKey={`v${idx}`}
                              name={v.display}
                              stroke={USER_LINE_COLORS[idx % USER_LINE_COLORS.length]}
                              strokeWidth={2}
                              dot={false}
                              activeDot={{ r: 5 }}
                              onClick={(d: any, _i: any, e: any) => {
                                e?.stopPropagation?.();
                                const iso = d?.payload?.iso;
                                if (!iso) return;
                                openDrill(
                                  `Vendedores · Série diária · ${
                                    vendorsDailyMode === 'cotacoes'
                                      ? 'Cotações'
                                      : vendorsDailyMode === 'simuladas'
                                        ? 'Simuladas'
                                        : vendorsDailyMode === 'contratadas'
                                          ? 'Contratadas'
                                          : 'CTRC emit.'
                                  } · ${String(iso)}`,
                                  rowsForVendorsDailyIso(String(iso), vendorsDailyMode)
                                );
                              }}
                            />
                          ))}
                        </LineChart>
                      </ResponsiveContainer>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 mt-2">
                    Top {formatNumber(topVendedores5.length)} vendedores · Série diária do período selecionado
                  </div>
                </CardContent>
              </Card>

              <Card className="dark:bg-slate-900 dark:border-slate-700">
                <CardContent className="p-4">
                  <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 mb-3">
                    <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100 font-semibold">
                      <UserIcon className="w-4 h-4 text-sky-500" />
                      Performance por Vendedor
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant="outline">{formatNumber(rankingVendedoresSorted.length)} vendedores</Badge>
                      <Button
                        variant="outline"
                        size="sm"
                        className="dark:border-slate-700"
                        onClick={() => setVendorsPage((p) => Math.max(1, p - 1))}
                        disabled={vendorsPageSafe <= 1}
                      >
                        Anterior
                      </Button>
                      <Badge variant="outline">
                        {formatNumber(vendorsPageSafe)} / {formatNumber(vendorsTotalPages)}
                      </Badge>
                      <Button
                        variant="outline"
                        size="sm"
                        className="dark:border-slate-700"
                        onClick={() => setVendorsPage((p) => Math.min(vendorsTotalPages, p + 1))}
                        disabled={vendorsPageSafe >= vendorsTotalPages}
                      >
                        Próxima
                      </Button>
                    </div>
                  </div>

                  <div className="overflow-auto rounded-md border border-slate-200 dark:border-slate-800">
                    <table className="min-w-[1040px] w-full text-sm">
                      <thead className="bg-slate-50 dark:bg-slate-900/50">
                        <tr className="text-left">
                          <th className="py-2 px-3">
                            <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleVendorsSort('vendedor')}>
                              Vendedor{vendorsSort.key === 'vendedor' ? (vendorsSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                            </button>
                          </th>
                          <th className="py-2 px-3 text-right">
                            <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleVendorsSort('cotacoes')}>
                              Cotações{vendorsSort.key === 'cotacoes' ? (vendorsSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                            </button>
                          </th>
                          <th className="py-2 px-3 text-right">
                            <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleVendorsSort('contratadas')}>
                              Contratadas{vendorsSort.key === 'contratadas' ? (vendorsSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                            </button>
                          </th>
                          <th className="py-2 px-3 text-right">
                            <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleVendorsSort('ctrc_emi')}>
                              CTRC{vendorsSort.key === 'ctrc_emi' ? (vendorsSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                            </button>
                          </th>
                          <th className="py-2 px-3 text-right">
                            <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleVendorsSort('conversao')}>
                              Conversão{vendorsSort.key === 'conversao' ? (vendorsSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                            </button>
                          </th>
                          <th className="py-2 px-3 text-right">
                            <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleVendorsSort('potencial')}>
                              Potencial{vendorsSort.key === 'potencial' ? (vendorsSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                            </button>
                          </th>
                          <th className="py-2 px-3 text-right">
                            <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleVendorsSort('convertido')}>
                              Convertido{vendorsSort.key === 'convertido' ? (vendorsSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                            </button>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {rankingVendedoresSorted.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="py-8 px-3 text-center text-slate-500">
                              Sem dados.
                            </td>
                          </tr>
                        ) : (
                          rankingVendedoresPage.map((v) => (
                            <tr
                              key={v.key}
                              role="button"
                              tabIndex={0}
                              onClick={() => {
                                const rs = rowsFiltered.filter((r) => {
                                  const login = String((r as any).vendedor_login ?? '').trim().toLowerCase();
                                  if (v.key === '__sem_vendedor__') return login === '';
                                  return login === v.key;
                                });
                                openDrill(`Vendedor: ${v.login}`, rs);
                              }}
                              onKeyDown={(e) => {
                                if (e.key !== 'Enter' && e.key !== ' ') return;
                                const rs = rowsFiltered.filter((r) => {
                                  const login = String((r as any).vendedor_login ?? '').trim().toLowerCase();
                                  if (v.key === '__sem_vendedor__') return login === '';
                                  return login === v.key;
                                });
                                openDrill(`Vendedor: ${v.login}`, rs);
                              }}
                              className="border-t border-slate-100 dark:border-slate-800 hover:bg-slate-50/60 dark:hover:bg-slate-900/40 cursor-pointer"
                            >
                              <td className="py-2 px-3 font-mono">{v.login}</td>
                              <td className="py-2 px-3 text-right font-mono">{formatNumber(v.cotacoes)}</td>
                              <td className="py-2 px-3 text-right font-mono">{formatNumber(v.contratadas)}</td>
                              <td className="py-2 px-3 text-right font-mono">{formatNumber(v.ctrc_emi)}</td>
                              <td className="py-2 px-3 text-right">
                                <ConversaoBar value={v.conversao} />
                              </td>
                              <td className="py-2 px-3 text-right font-mono">{formatCurrency(v.potencial)}</td>
                              <td className="py-2 px-3 text-right font-mono">{formatCurrency(v.convertido)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                      {rankingVendedoresSorted.length > 0 && (
                        <tfoot>
                          <tr className="border-t font-semibold bg-slate-50/60 dark:bg-slate-900/30">
                            <td className="py-2 px-3">TOTAL ({formatNumber(rankingVendedoresSorted.length)} vendedores)</td>
                            <td className="py-2 px-3 text-right font-mono">{formatNumber(vendorsTotalsRow.cotacoes)}</td>
                            <td className="py-2 px-3 text-right font-mono">{formatNumber(vendorsTotalsRow.contratadas)}</td>
                            <td className="py-2 px-3 text-right font-mono">{formatNumber(vendorsTotalsRow.ctrc_emi)}</td>
                            <td className="py-2 px-3 text-right">
                              <ConversaoBar value={vendorsTotalsRow.conversao} />
                            </td>
                            <td className="py-2 px-3 text-right font-mono">{formatCurrency(vendorsTotalsRow.potencial)}</td>
                            <td className="py-2 px-3 text-right font-mono">{formatCurrency(vendorsTotalsRow.convertido)}</td>
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </div>
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="origem-destino" className="mt-0">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <Card
                role="button"
                tabIndex={0}
                onClick={() => openDrill(`Origem / Destino · ${origemDestinoMode === 'origem' ? 'Origem' : 'Destino'}`, rowsFiltered)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') openDrill(`Origem / Destino · ${origemDestinoMode === 'origem' ? 'Origem' : 'Destino'}`, rowsFiltered);
                }}
                className="dark:bg-slate-900 dark:border-slate-700 lg:col-span-1 cursor-pointer hover:opacity-95"
              >
                <CardContent className="p-4">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100 font-semibold">
                      <MapPin className="w-4 h-4 text-blue-500" />
                      Origem / Destino
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant={origemDestinoMode === 'origem' ? 'default' : 'outline'}
                        className={
                          origemDestinoMode === 'origem'
                            ? 'bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200'
                            : 'dark:border-slate-700'
                        }
                        onClick={(e) => { e.stopPropagation(); setOrigemDestinoMode('origem'); }}
                      >
                        Origem
                      </Button>
                      <Button
                        size="sm"
                        variant={origemDestinoMode === 'destino' ? 'default' : 'outline'}
                        className={
                          origemDestinoMode === 'destino'
                            ? 'bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200'
                            : 'dark:border-slate-700'
                        }
                        onClick={(e) => { e.stopPropagation(); setOrigemDestinoMode('destino'); }}
                      >
                        Destino
                      </Button>
                    </div>
                  </div>

                  <div className="h-[360px]">
                    {!data ? (
                      <div className="h-full flex items-center justify-center text-sm text-slate-500">Gere para visualizar.</div>
                    ) : (origemDestinoUF[origemDestinoMode].length === 0) ? (
                      <div className="h-full flex items-center justify-center text-sm text-slate-500">Sem dados.</div>
                    ) : (
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <RechartsTooltip
                            contentStyle={tooltipStyle as any}
                            formatter={(v: any) => formatNumber(Number(v))}
                            labelFormatter={(l: any) => `UF ${String(l || '')}`}
                          />
                          <Pie
                            data={origemDestinoUF[origemDestinoMode]}
                            dataKey="cotacoes"
                            nameKey="uf"
                            innerRadius="55%"
                            outerRadius="80%"
                            paddingAngle={2}
                            stroke="transparent"
                            onClick={(d: any, _i: any, e: any) => {
                              e?.stopPropagation?.();
                              const uf = d?.payload?.uf;
                              if (!uf) return;
                              const rs = rowsFiltered.filter((x) => {
                                const u = origemDestinoMode === 'origem' ? ufFromPlace(x.origem) : ufFromPlace(x.destino);
                                return u === uf;
                              });
                              openDrill(`UF ${String(uf)} · ${origemDestinoMode === 'origem' ? 'Origem' : 'Destino'}`, rs);
                            }}
                          >
                            {origemDestinoUF[origemDestinoMode].map((_, i) => (
                              <Cell key={i} fill={PALETTE[i % PALETTE.length]} />
                            ))}
                          </Pie>
                        </PieChart>
                      </ResponsiveContainer>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 mt-2 flex items-center gap-2">
                    <MapPin className="w-3.5 h-3.5" />
                    UFs por volume de cotações
                  </div>
                </CardContent>
              </Card>

              <Card className="dark:bg-slate-900 dark:border-slate-700 lg:col-span-2">
                <CardContent className="p-4">
                  <div className="flex items-center justify-between mb-3">
                    <div className="text-slate-900 dark:text-slate-100 font-semibold">
                      Detalhe por UF ({origemDestinoMode === 'origem' ? 'Origem' : 'Destino'})
                    </div>
                    <Badge variant="outline">{formatNumber(origemDestinoUF[origemDestinoMode].length)} UFs</Badge>
                  </div>
                  <div className="overflow-auto rounded-md border border-slate-200 dark:border-slate-800">
                    <table className="min-w-[560px] w-full text-xs table-fixed">
                      <thead className="bg-slate-50 dark:bg-slate-900/50">
                        <tr className="text-left">
                          <th className="py-1.5 px-2 w-[44px] whitespace-nowrap">UF</th>
                          <th className="py-1.5 px-2 w-[70px] text-right whitespace-nowrap">Cot.</th>
                          <th className="py-1.5 px-2 w-[70px] text-right whitespace-nowrap">CTRC</th>
                          <th className="py-1.5 px-2 w-[70px] text-right whitespace-nowrap">%</th>
                          <th className="py-1.5 px-2 w-[120px] text-right whitespace-nowrap">Pot.</th>
                          <th className="py-1.5 px-2 w-[120px] text-right whitespace-nowrap">Conv.</th>
                        </tr>
                      </thead>
                      <tbody>
                        {!data ? (
                          <tr>
                            <td colSpan={6} className="py-10 text-center text-slate-500">
                              Gere para visualizar.
                            </td>
                          </tr>
                        ) : origemDestinoUF[origemDestinoMode].length === 0 ? (
                          <tr>
                            <td colSpan={6} className="py-10 text-center text-slate-500">
                              Sem dados.
                            </td>
                          </tr>
                        ) : (
                          origemDestinoUF[origemDestinoMode].map((r) => (
                            <tr
                              key={r.uf}
                              role="button"
                              tabIndex={0}
                              onClick={() => {
                                const rs = rowsFiltered.filter((x) => {
                                  const uf = origemDestinoMode === 'origem' ? ufFromPlace(x.origem) : ufFromPlace(x.destino);
                                  return uf === r.uf;
                                });
                                openDrill(`UF ${r.uf} · ${origemDestinoMode === 'origem' ? 'Origem' : 'Destino'}`, rs);
                              }}
                              onKeyDown={(e) => {
                                if (e.key !== 'Enter' && e.key !== ' ') return;
                                const rs = rowsFiltered.filter((x) => {
                                  const uf = origemDestinoMode === 'origem' ? ufFromPlace(x.origem) : ufFromPlace(x.destino);
                                  return uf === r.uf;
                                });
                                openDrill(`UF ${r.uf} · ${origemDestinoMode === 'origem' ? 'Origem' : 'Destino'}`, rs);
                              }}
                              className="border-t border-slate-100 dark:border-slate-800 hover:bg-slate-50/60 dark:hover:bg-slate-900/40 cursor-pointer"
                            >
                              <td className="py-1.5 px-2 font-mono whitespace-nowrap">{r.uf}</td>
                              <td className="py-1.5 px-2 text-right font-mono whitespace-nowrap">{formatNumber(r.cotacoes)}</td>
                              <td className="py-1.5 px-2 text-right font-mono whitespace-nowrap">{formatNumber(r.ctrc_emi)}</td>
                              <td className="py-1.5 px-2 text-right font-mono whitespace-nowrap">{formatPercent(r.conversao)}</td>
                              <td className="py-1.5 px-2 text-right font-mono whitespace-nowrap">{formatCurrency(r.potencial)}</td>
                              <td className="py-1.5 px-2 text-right font-mono whitespace-nowrap">{formatCurrency(r.convertido)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="ranking" className="mt-0">
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 mb-4">
              <div className="flex items-center gap-2">
                <Badge variant="outline">Base: 90 dias</Badge>
                {rankingBaseLoading && <Badge variant="outline">Atualizando base…</Badge>}
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <Button
                  size="sm"
                  variant={rankingWindowDays === 15 ? 'default' : 'outline'}
                  className={rankingWindowDays === 15 ? 'bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200' : 'dark:border-slate-700'}
                  onClick={() => setRankingWindowDays(15)}
                >
                  15 dias
                </Button>
                <Button
                  size="sm"
                  variant={rankingWindowDays === 30 ? 'default' : 'outline'}
                  className={rankingWindowDays === 30 ? 'bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200' : 'dark:border-slate-700'}
                  onClick={() => setRankingWindowDays(30)}
                >
                  30 dias
                </Button>
                <Button
                  size="sm"
                  variant={rankingWindowDays === 90 ? 'default' : 'outline'}
                  className={rankingWindowDays === 90 ? 'bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200' : 'dark:border-slate-700'}
                  onClick={() => setRankingWindowDays(90)}
                >
                  90 dias
                </Button>
              </div>
            </div>

            <Card className="border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 mb-4">
              <CardContent className="p-3">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="w-4 h-4 mt-0.5 text-amber-600 dark:text-amber-300" />
                  <div className="text-sm text-slate-700 dark:text-slate-200">
                    Dica: o Ranking respeita os filtros (tipo de frete, situação, unidade, usuário e cliente), mas a base sempre usa 90 dias até a data final do período informado.
                  </div>
                </div>
              </CardContent>
            </Card>

            {!Array.isArray(rankingBaseRows) ? (
              <Card className="dark:bg-slate-900 dark:border-slate-700">
                <CardContent className="p-8">
                  <div className="flex items-center justify-center gap-3 text-center text-sm text-slate-600 dark:text-slate-300">
                    {rankingBaseLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>
                      {rankingBaseLoading
                        ? 'Carregando a base de 90 dias para montar o ranking…'
                        : 'Aguardando a base de 90 dias para montar o ranking…'}
                    </span>
                  </div>
                </CardContent>
              </Card>
            ) : (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <Card
                role="button"
                tabIndex={0}
                onClick={() => openDrill(`Frete convertido no período (${rankingWindowDays}d)`, rankingRowsInWindow.filter((r) => r.status_kind === 'CTRC_EMI'))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ')
                    openDrill(`Frete convertido no período (${rankingWindowDays}d)`, rankingRowsInWindow.filter((r) => r.status_kind === 'CTRC_EMI'));
                }}
                className="dark:bg-slate-900 dark:border-slate-700 lg:col-span-2 cursor-pointer hover:opacity-95"
              >
                <CardContent className="p-4">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100 font-semibold">
                      <TrendingUp className="w-4 h-4 text-emerald-500" />
                      Frete convertido no período
                    </div>
                    <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200">
                      Total: {formatCurrency(rankingConvertedTotal)}
                    </Badge>
                  </div>
                  <div className="h-[300px]">
                    {!data ? (
                      <div className="h-full flex items-center justify-center text-sm text-slate-500">Gere para visualizar.</div>
                    ) : rankingConvertedSeries.length === 0 ? (
                      <div className="h-full flex items-center justify-center text-sm text-slate-500">Sem dados.</div>
                    ) : (
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={rankingConvertedSeries} margin={{ top: 10, right: 20, bottom: 10, left: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.15} />
                          <XAxis dataKey="label" />
                          <YAxis tickFormatter={(v) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(Math.round(v)))} />
                          <RechartsTooltip contentStyle={tooltipStyle as any} formatter={(v: any) => formatCurrency(Number(v))} />
                          <Area
                            type="monotone"
                            dataKey="convertido"
                            stroke="#10b981"
                            fill="#10b981"
                            fillOpacity={0.18}
                            strokeWidth={2}
                            onClick={(d: any, _i: any, e: any) => {
                              e?.stopPropagation?.();
                              const iso = d?.payload?.iso;
                              const label = d?.payload?.label;
                              if (!iso) return;
                              const datePart = (s: string) => (s && s.length >= 10 ? s.slice(0, 10) : '');
                              const rs = rankingRowsInWindow.filter((r) => r.status_kind === 'CTRC_EMI' && datePart(r.data_inclusao) === String(iso));
                              openDrill(`Frete convertido · ${String(label || iso)}`, rs);
                            }}
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    )}
                  </div>
                </CardContent>
              </Card>

              <Card className="dark:bg-slate-900 dark:border-slate-700 lg:col-span-1">
                <CardContent className="p-4">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100 font-semibold">
                      <Trophy className="w-4 h-4 text-amber-500" />
                      Top 3 usuários
                    </div>
                    <Badge variant="outline">{formatNumber(rankingUsersCount)} usuários</Badge>
                  </div>

                  {rankingUsuariosConvertidoTab.length === 0 ? (
                    <div className="h-[300px] flex items-center justify-center text-sm text-slate-500">
                      {data ? 'Sem dados.' : 'Gere para visualizar.'}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {rankingUsuariosConvertidoTab.slice(0, 3).map((u, i) => (
                        <div
                          key={u.usuario}
                          role="button"
                          tabIndex={0}
                          onClick={() =>
                            openDrill(
                              `Usuário: ${u.usuario} · ${rankingWindowDays} dias`,
                              rankingRowsInWindow.filter((r) => String(r.usuario_inclusao || '').trim().toLowerCase() === u.usuario)
                            )
                          }
                          onKeyDown={(e) => {
                            if (e.key !== 'Enter' && e.key !== ' ') return;
                            openDrill(
                              `Usuário: ${u.usuario} · ${rankingWindowDays} dias`,
                              rankingRowsInWindow.filter((r) => String(r.usuario_inclusao || '').trim().toLowerCase() === u.usuario)
                            );
                          }}
                          className={[
                            'rounded-lg border p-3 flex items-center justify-between gap-3 cursor-pointer hover:opacity-95',
                            i === 0 ? 'border-amber-300 bg-amber-50/70 dark:bg-amber-950/30 dark:border-amber-900' : 'border-slate-200 dark:border-slate-800',
                          ].join(' ')}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <Badge className={i === 0 ? 'bg-amber-200 text-amber-900' : i === 1 ? 'bg-slate-200 text-slate-900' : 'bg-orange-200 text-orange-900'}>
                                {i + 1}º
                              </Badge>
                              <span className="font-mono truncate">{u.usuario}</span>
                            </div>
                            <div className="text-xs text-slate-500 mt-1">
                              CTRC: {formatNumber(u.ctrc_emi)} · Conversão: {formatPercent(u.conversao)}
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="font-mono">{formatCurrency(u.convertido)}</div>
                            <div className="text-xs text-slate-500">convertido</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card className="dark:bg-slate-900 dark:border-slate-700 lg:col-span-3">
                <CardContent className="p-4">
                  <div className="flex items-center justify-between mb-3">
                    <div className="text-slate-900 dark:text-slate-100 font-semibold">Ranking por Frete Convertido (usuário) · {rankingWindowDays} dias</div>
                    <Badge variant="outline">Top {formatNumber(rankingUsuariosConvertidoTab.length)}</Badge>
                  </div>
                  <div className="overflow-auto rounded-md border border-slate-200 dark:border-slate-800">
                    <table className="min-w-[980px] w-full text-sm">
                      <thead className="bg-slate-50 dark:bg-slate-900/50">
                        <tr className="text-left">
                          <th className="py-2 px-3">Pos.</th>
                          <th className="py-2 px-3">
                            <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleRankingConvertidoSort('usuario')}>
                              Usuário{rankingConvertidoSort.key === 'usuario' ? (rankingConvertidoSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                            </button>
                          </th>
                          <th className="py-2 px-3 text-right">
                            <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleRankingConvertidoSort('cotacoes')}>
                              Cotações{rankingConvertidoSort.key === 'cotacoes' ? (rankingConvertidoSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                            </button>
                          </th>
                          <th className="py-2 px-3 text-right">
                            <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleRankingConvertidoSort('ctrc_emi')}>
                              CTRC{rankingConvertidoSort.key === 'ctrc_emi' ? (rankingConvertidoSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                            </button>
                          </th>
                          <th className="py-2 px-3 text-right">
                            <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleRankingConvertidoSort('conversao')}>
                              Conversão{rankingConvertidoSort.key === 'conversao' ? (rankingConvertidoSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                            </button>
                          </th>
                          <th className="py-2 px-3 text-right">
                            <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleRankingConvertidoSort('potencial')}>
                              Potencial{rankingConvertidoSort.key === 'potencial' ? (rankingConvertidoSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                            </button>
                          </th>
                          <th className="py-2 px-3 text-right">
                            <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleRankingConvertidoSort('convertido')}>
                              Convertido{rankingConvertidoSort.key === 'convertido' ? (rankingConvertidoSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                            </button>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {rankingUsuariosConvertidoTab.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="py-10 text-center text-slate-500">
                              {data ? 'Sem dados.' : 'Gere para visualizar.'}
                            </td>
                          </tr>
                        ) : (
                          rankingUsuariosConvertidoSorted.map((u) => (
                            <tr
                              key={u.usuario}
                              role="button"
                              tabIndex={0}
                              onClick={() => openDrill(`Usuário: ${u.usuario} · ${rankingWindowDays} dias`, rankingRowsInWindow.filter((r) => String(r.usuario_inclusao || '').trim().toLowerCase() === u.usuario))}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ')
                                  openDrill(`Usuário: ${u.usuario} · ${rankingWindowDays} dias`, rankingRowsInWindow.filter((r) => String(r.usuario_inclusao || '').trim().toLowerCase() === u.usuario));
                              }}
                              className="border-t border-slate-100 dark:border-slate-800 hover:bg-slate-50/60 dark:hover:bg-slate-900/40 cursor-pointer"
                            >
                              <td className="py-2 px-3 font-mono">{(rankingPositionByUser.get(u.usuario) || 0) > 0 ? `${rankingPositionByUser.get(u.usuario)}º` : '-'}</td>
                              <td className="py-2 px-3 font-mono">{u.usuario}</td>
                              <td className="py-2 px-3 text-right font-mono">{formatNumber(u.cotacoes)}</td>
                              <td className="py-2 px-3 text-right font-mono">{formatNumber(u.ctrc_emi)}</td>
                              <td className="py-2 px-3 text-right">
                                <ConversaoBar value={u.conversao} />
                              </td>
                              <td className="py-2 px-3 text-right font-mono">{formatCurrency(u.potencial)}</td>
                              <td className="py-2 px-3 text-right font-mono">{formatCurrency(u.convertido)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                      {rankingUsuariosConvertidoTab.length > 0 && (
                        <tfoot>
                          <tr className="border-t font-semibold bg-slate-50/60 dark:bg-slate-900/30">
                            <td className="py-2 px-3" />
                            <td className="py-2 px-3">TOTAL ({formatNumber(rankingUsuariosConvertidoTab.length)} usuários)</td>
                            <td className="py-2 px-3 text-right font-mono">{formatNumber(rankingConvertidoTotalsRow.cotacoes)}</td>
                            <td className="py-2 px-3 text-right font-mono">{formatNumber(rankingConvertidoTotalsRow.ctrc_emi)}</td>
                            <td className="py-2 px-3 text-right">
                              <ConversaoBar value={rankingConvertidoTotalsRow.conversao} />
                            </td>
                            <td className="py-2 px-3 text-right font-mono">{formatCurrency(rankingConvertidoTotalsRow.potencial)}</td>
                            <td className="py-2 px-3 text-right font-mono">{formatCurrency(rankingConvertidoTotalsRow.convertido)}</td>
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </div>
                </CardContent>
              </Card>
            </div>
            )}
          </TabsContent>

          <TabsContent value="lista" className="mt-0">
            <Card className="dark:bg-slate-900 dark:border-slate-700">
              <CardContent className="p-4">
                <div className="flex items-center justify-between mb-3">
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => openDrill('Lista', rowsFiltered)}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') openDrill('Lista', rowsFiltered); }}
                    className="text-slate-900 dark:text-slate-100 font-semibold cursor-pointer hover:opacity-95"
                  >
                    Lista
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="outline">{formatNumber(rowsFiltered.length)} registros</Badge>
                    <Badge className="bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">Potencial: {formatCurrency(totalsView.potencial)}</Badge>
                    <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200">Convertido: {formatCurrency(totalsView.convertido)}</Badge>
                    <Button
                      variant="outline"
                      size="sm"
                      className="dark:border-slate-700"
                      onClick={() => setListPage((p) => Math.max(1, p - 1))}
                      disabled={listPageSafe <= 1}
                    >
                      Anterior
                    </Button>
                    <Badge variant="outline">
                      {formatNumber(listPageSafe)} / {formatNumber(listTotalPages)}
                    </Badge>
                    <Button
                      variant="outline"
                      size="sm"
                      className="dark:border-slate-700"
                      onClick={() => setListPage((p) => Math.min(listTotalPages, p + 1))}
                      disabled={listPageSafe >= listTotalPages}
                    >
                      Próxima
                    </Button>
                  </div>
                </div>

                <div className="overflow-auto rounded-md border border-slate-200 dark:border-slate-800">
                  <table className="min-w-[1200px] w-full text-sm">
                    <thead className="bg-slate-50 dark:bg-slate-900/50">
                      <tr className="text-left">
                        <th className="py-2 px-3">
                          <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleListSort('cotacao')}>
                            Cotação{listSort.key === 'cotacao' ? (listSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                          </button>
                        </th>
                        <th className="py-2 px-3">
                          <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleListSort('data')}>
                            Data{listSort.key === 'data' ? (listSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                          </button>
                        </th>
                        <th className="py-2 px-3">
                          <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleListSort('situacao')}>
                            Situação{listSort.key === 'situacao' ? (listSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                          </button>
                        </th>
                        <th className="py-2 px-3">
                          <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleListSort('cliente')}>
                            Cliente{listSort.key === 'cliente' ? (listSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                          </button>
                        </th>
                        <th className="py-2 px-3">
                          <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleListSort('origem')}>
                            Origem{listSort.key === 'origem' ? (listSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                          </button>
                        </th>
                        <th className="py-2 px-3">
                          <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleListSort('destino')}>
                            Destino{listSort.key === 'destino' ? (listSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                          </button>
                        </th>
                        <th className="py-2 px-3">
                          <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleListSort('usuario')}>
                            Usuário{listSort.key === 'usuario' ? (listSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                          </button>
                        </th>
                        <th className="py-2 px-3 text-right">
                          <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleListSort('proposta')}>
                            Proposta{listSort.key === 'proposta' ? (listSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                          </button>
                        </th>
                        <th className="py-2 px-3 text-right">
                          <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleListSort('frete_ctrc')}>
                            Frete CTRC{listSort.key === 'frete_ctrc' ? (listSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                          </button>
                        </th>
                        <th className="py-2 px-3">
                          <button type="button" className="hover:text-slate-900 dark:hover:text-slate-100" onClick={() => toggleListSort('ctrc')}>
                            CTRC{listSort.key === 'ctrc' ? (listSort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                          </button>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {!data ? (
                        <tr>
                          <td colSpan={10} className="py-10 text-center text-slate-500">
                            Gere para visualizar.
                          </td>
                        </tr>
                      ) : rowsFiltered.length === 0 ? (
                        <tr>
                          <td colSpan={10} className="py-10 text-center text-slate-500">
                            Nenhum registro com os filtros atuais.
                          </td>
                        </tr>
                      ) : (
                        listPageRows.map((r, idx) => (
                          <tr key={`${r.cotacao}-${idx}`} className="border-t border-slate-100 dark:border-slate-800 hover:bg-slate-50/60 dark:hover:bg-slate-900/40">
                            <td className="py-2 px-3 font-mono">{cotacaoKeyLabel(r)}</td>
                            <td className="py-2 px-3 font-mono">{shortDateLabel(r.data_inclusao)}</td>
                            <td className="py-2 px-3">
                              <Badge
                                className={
                                  r.status_kind === 'CTRC_EMI'
                                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200'
                                    : r.status_kind === 'CONTRAT'
                                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200'
                                      : r.status_kind === 'COTADO'
                                        ? 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200'
                                        : 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200'
                                }
                              >
                                {r.situacao ? funilSituacaoLabel(r.situacao) : '-'}
                              </Badge>
                            </td>
                            <td className="py-2 px-3">
                              <div className="min-w-0">
                                <div className="truncate">{r.nome_pagador || r.cnpj_pagador || '-'}</div>
                                <div className="text-xs text-slate-500 font-mono">{r.cnpj_pagador || '-'}</div>
                              </div>
                            </td>
                            <td className="py-2 px-3">{r.origem || '-'}</td>
                            <td className="py-2 px-3">{r.destino || '-'}</td>
                            <td className="py-2 px-3 font-mono">{r.usuario_inclusao || '-'}</td>
                            <td className="py-2 px-3 text-right font-mono">{formatCurrency(r.proposta_atual)}</td>
                            <td className="py-2 px-3 text-right font-mono">{formatCurrency(r.frete_ctrc)}</td>
                            <td className="py-2 px-3 font-mono">{r.ctrc || '-'}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                    {data && (
                      <tfoot>
                        <tr className="border-t font-semibold bg-slate-50/60 dark:bg-slate-900/30">
                          <td className="py-2 px-3" colSpan={7}>
                            TOTAL ({formatNumber(rowsFiltered.length)} registros)
                          </td>
                          <td className="py-2 px-3 text-right font-mono">{formatCurrency(totalsView.potencial)}</td>
                          <td className="py-2 px-3 text-right font-mono">{formatCurrency(totalsView.convertido)}</td>
                          <td className="py-2 px-3" />
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </CardContent>
            </Card>
        </TabsContent>
        </Tabs>
        </div>
      </div>
      </div>
      <Dialog open={drillOpen} onOpenChange={setDrillOpen}>
        <DialogContent className="max-w-[1200px] bg-white dark:bg-slate-900 h-[calc(100vh-80px)] overflow-hidden flex flex-col">
          <div className="flex items-start justify-between gap-3 pr-10">
            <DialogHeader>
              <DialogTitle className="text-slate-900 dark:text-slate-100">{drillTitle || 'Detalhe'}</DialogTitle>
              <DialogDescription className="text-slate-600 dark:text-slate-400">
                {formatNumber(drillTotals.rows)} cotaç{drillTotals.rows !== 1 ? 'ões' : 'ão'} · Valor: {formatCurrency(drillTotals.potencial)}
              </DialogDescription>
            </DialogHeader>
            <Button
              variant="outline"
              size="sm"
              onClick={exportDrilldownCsv}
              disabled={drillRowsFiltradas.length === 0}
              className="dark:border-slate-700 mr-2"
            >
              <Download className="w-4 h-4" />
              <span className="ml-1.5">Exportar CSV</span>
            </Button>
          </div>

          <div className="mt-2">
            <Input
              value={drillSearch}
              onChange={(e) => setDrillSearch(e.target.value)}
              placeholder="Filtrar por cotação, situação, cliente, origem/destino, usuário, CTRC..."
              className="dark:bg-slate-800 dark:border-slate-700"
            />
          </div>

          <div className="mt-3 flex-1 overflow-auto rounded-xl border border-slate-200 dark:border-slate-700">
            <div className="sticky top-0 z-20 grid gap-x-2 grid-cols-[110px_140px_110px_minmax(0,3fr)_minmax(0,2fr)_minmax(0,2fr)_120px] bg-slate-50 dark:bg-slate-900/90 border-b border-slate-200 dark:border-slate-700 px-3 py-2 text-[11px] font-semibold text-slate-600 dark:text-slate-300 backdrop-blur">
              <button
                type="button"
                onClick={() => setDrillSort((p) => (p.key === 'cotacao' ? { key: 'cotacao', dir: p.dir === 'asc' ? 'desc' : 'asc' } : { key: 'cotacao', dir: 'asc' }))}
                className="font-mono text-left hover:text-slate-900 dark:hover:text-slate-100"
              >
                Cotação{drillSort.key === 'cotacao' ? (drillSort.dir === 'asc' ? ' ↑' : ' ↓') : ''}
              </button>
              <button
                type="button"
                onClick={() => setDrillSort((p) => (p.key === 'inclusao' ? { key: 'inclusao', dir: p.dir === 'asc' ? 'desc' : 'asc' } : { key: 'inclusao', dir: 'desc' }))}
                className="text-left hover:text-slate-900 dark:hover:text-slate-100"
              >
                Inclusão{drillSort.key === 'inclusao' ? (drillSort.dir === 'asc' ? ' ↑' : ' ↓') : ''}
              </button>
              <button
                type="button"
                onClick={() => setDrillSort((p) => (p.key === 'situacao' ? { key: 'situacao', dir: p.dir === 'asc' ? 'desc' : 'asc' } : { key: 'situacao', dir: 'asc' }))}
                className="text-left hover:text-slate-900 dark:hover:text-slate-100"
              >
                Situação{drillSort.key === 'situacao' ? (drillSort.dir === 'asc' ? ' ↑' : ' ↓') : ''}
              </button>
              <button
                type="button"
                onClick={() => setDrillSort((p) => (p.key === 'cliente' ? { key: 'cliente', dir: p.dir === 'asc' ? 'desc' : 'asc' } : { key: 'cliente', dir: 'asc' }))}
                className="text-left hover:text-slate-900 dark:hover:text-slate-100"
              >
                Cliente{drillSort.key === 'cliente' ? (drillSort.dir === 'asc' ? ' ↑' : ' ↓') : ''}
              </button>
              <button
                type="button"
                onClick={() => setDrillSort((p) => (p.key === 'origem' ? { key: 'origem', dir: p.dir === 'asc' ? 'desc' : 'asc' } : { key: 'origem', dir: 'asc' }))}
                className="text-left hover:text-slate-900 dark:hover:text-slate-100"
              >
                Origem{drillSort.key === 'origem' ? (drillSort.dir === 'asc' ? ' ↑' : ' ↓') : ''}
              </button>
              <button
                type="button"
                onClick={() => setDrillSort((p) => (p.key === 'destino' ? { key: 'destino', dir: p.dir === 'asc' ? 'desc' : 'asc' } : { key: 'destino', dir: 'asc' }))}
                className="text-left hover:text-slate-900 dark:hover:text-slate-100"
              >
                Destino{drillSort.key === 'destino' ? (drillSort.dir === 'asc' ? ' ↑' : ' ↓') : ''}
              </button>
              <button
                type="button"
                onClick={() => setDrillSort((p) => (p.key === 'valor' ? { key: 'valor', dir: p.dir === 'asc' ? 'desc' : 'asc' } : { key: 'valor', dir: 'desc' }))}
                className="text-right hover:text-slate-900 dark:hover:text-slate-100"
              >
                Valor{drillSort.key === 'valor' ? (drillSort.dir === 'asc' ? ' ↑' : ' ↓') : ''}
              </button>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {drillRowsOrdenadas.length === 0 ? (
                <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">Nenhum registro encontrado.</div>
              ) : (
                drillRowsOrdenadas.map((r, idx) => {
                  const incl = `${shortDateLabel(r.data_inclusao)} ${String(r.usuario_inclusao || '').trim().toLowerCase()}`.trim();
                  const cliente = r.nome_pagador || r.cnpj_pagador || '-';
                  return (
                    <div
                      key={`${r.cotacao}-${r.ctrc}-${idx}`}
                      className="grid gap-x-2 grid-cols-[110px_140px_110px_minmax(0,3fr)_minmax(0,2fr)_minmax(0,2fr)_120px] px-3 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/40"
                    >
                      <div className="font-mono truncate">{cotacaoKeyLabel(r)}</div>
                      <div className="font-mono truncate">{incl || '-'}</div>
                      <div>
                        <Badge className={situacaoBadgeClass(r.status_kind, r.situacao)}>{situacaoCompact(r.situacao)}</Badge>
                      </div>
                      <div className="truncate">{cliente}</div>
                      <div className="truncate">{r.origem || '-'}</div>
                      <div className="truncate">{r.destino || '-'}</div>
                      <div className="text-right font-mono">{formatCurrency(r.proposta_atual)}</div>
                    </div>
                  );
                })
              )}
            </div>
            <div className="sticky bottom-0 z-20 grid gap-x-2 grid-cols-[110px_140px_110px_minmax(0,3fr)_minmax(0,2fr)_minmax(0,2fr)_120px] bg-slate-50 dark:bg-slate-900/90 border-t border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 backdrop-blur">
              <div className="font-mono">TOTAL</div>
              <div className="font-mono">{formatNumber(drillTotals.rows)}</div>
              <div />
              <div />
              <div />
              <div className="text-right">Total</div>
              <div className="text-right font-mono">{formatCurrency(drillTotals.potencial)}</div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </DashboardLayout>
  );
}
