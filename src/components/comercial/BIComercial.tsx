import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Award,
  Building2,
  Calculator,
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Filter,
  Gauge,
  Info,
  Loader2,
  MapPin,
  Package,
  RefreshCw,
  Target,
  TrendingUp,
  Truck,
  Users,
  Wallet,
  Weight,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../contexts/AuthContext';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useTheme } from '../ThemeProvider';
import { ENVIRONMENT } from '../../config/environment';
import { apiFetch, getDefaultHeaders } from '../../utils/apiUtils';
import { formatCteComDv } from '../../utils/cteUtils';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { FilterSelectVendedor } from '../relatorios/FilterSelectVendedor';
import { CteDetalhesDialog, type CteDetalhesData } from '../dashboards/CteDetalhesDialog';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Card, CardContent } from '../ui/card';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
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
import { Tabs, TabsList, TabsTrigger, TabsContent } from '../ui/tabs';

/**
 * ================================================================
 * COMERCIAL - BI COMERCIAL
 * ================================================================
 * Painel analítico do módulo Comercial. Cruza os CT-es
 * ([dominio]_cte) com a carteira de clientes por vendedor
 * ([dominio]_vendedor_cliente), sempre pelo CNPJ PAGADOR (cnpj_pag).
 *
 * Entrega: KPIs, funil de vendas (status dos clientes), evolução
 * (frete x comissão), ranking de vendedores com estimativa de
 * comissões, top clientes e incidência de frete por UF de entrega
 * (choropleth Leaflet + malhas do IBGE).
 *
 * Drill-down: TODO indicador abre a lista de CT-es que o compõe, e
 * cada CT-e abre o dialog de detalhes (CteDetalhesDialog).
 * ================================================================
 */

const API = `${ENVIRONMENT.apiBaseUrl}/comercial/bi_comercial.php`;

const PALETTE = [
  '#6366f1', '#3b82f6', '#06b6d4', '#10b981', '#f59e0b',
  '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6', '#f97316',
];

// ============================================================
// FORMATADORES (padrão brasileiro / sem abreviações)
// ============================================================
function fmtBRL(v: number) {
  return (Number(v) || 0).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}
function fmtNum(v: number) {
  return (Number(v) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 0 });
}
function fmtPeso(v: number) {
  const n = Number(v) || 0;
  if (n >= 1000) return (n / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' t';
  return n.toLocaleString('pt-BR', { maximumFractionDigits: 0 }) + ' kg';
}
function fmtPct(v: number) {
  return `${(Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
}
function fmtCnpj(cnpj: string | number | null | undefined) {
  const d = String(cnpj ?? '').replace(/\D/g, '');
  if (d.length === 14) {
    return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  }
  return String(cnpj ?? '');
}
function ymd(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}
function brDate(iso: string) {
  if (!iso) return '';
  const [y, m, d] = String(iso).split('-');
  return `${d}/${m}/${y}`;
}
function fmtCte(ser: string | null | undefined, nro: number | null | undefined) {
  const s = String(ser ?? '').trim().toUpperCase();
  const n = String(nro ?? 0).padStart(6, '0');
  return `${s}${n}`;
}
function fmtDateShort(iso: string | null | undefined) {
  if (!iso) return '';
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(iso);
  return `${m[3]}/${m[2]}/${String(m[1]).slice(2)}`;
}
function csvEscape(v: any) {
  return `"${String(v ?? '').replace(/"/g, '""')}"`;
}
function fmtDecimalCsv(v: any) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '';
  return new Intl.NumberFormat('pt-BR', {
    useGrouping: false,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n);
}

// ============================================================
// STATUS DO FUNIL
// ============================================================
type StatusCodigo = 'D' | 'P' | 'N' | 'C' | 'R';

const STATUS_META: Record<
  StatusCodigo,
  { label: string; bar: string; badge: string; dot: string }
> = {
  D: {
    label: 'Cadastrado',
    bar: '#94a3b8',
    badge: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
    dot: 'bg-slate-400',
  },
  P: {
    label: 'Prospecção',
    bar: '#f59e0b',
    badge: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200',
    dot: 'bg-amber-500',
  },
  N: {
    label: 'Negociação',
    bar: '#6366f1',
    badge: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-200',
    dot: 'bg-indigo-500',
  },
  C: {
    label: 'Conquista',
    bar: '#10b981',
    badge: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200',
    dot: 'bg-emerald-500',
  },
  R: {
    label: 'Reconquista',
    bar: '#f43f5e',
    badge: 'bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-200',
    dot: 'bg-rose-500',
  },
};
const FUNIL_ORDEM: StatusCodigo[] = ['D', 'P', 'N', 'C', 'R'];

// ============================================================
// TIPOS
// ============================================================
interface Kpis {
  total_frete: number;
  total_merc: number;
  total_ctes: number;
  total_peso: number;
  total_volumes: number;
  ticket_medio: number;
  frete_por_kg: number;
  comissao: number;
  clientes_ativos: number;
  clientes_carteira: number;
}
interface FunilItem {
  status: StatusCodigo;
  label: string;
  clientes: number;
  ctes: number;
  frete: number;
}
interface EvolucaoItem {
  periodo: string;
  label: string;
  ctes: number;
  frete: number;
  comissao: number;
}
interface RankingItem {
  login: string;
  nome: string;
  ctes: number;
  clientes_ativos: number;
  frete: number;
  base_calculo: number;
  comissao: number;
  pct: number;
}
interface TopCliente {
  cnpj: string;
  nome: string;
  cidade: string;
  uf: string;
  ctes: number;
  frete: number;
  peso: number;
}
interface UfItem {
  uf: string;
  ctes: number;
  frete: number;
  nome?: string;
  regiao?: string;
  codigo_ibge_uf?: string;
}
interface TpFreteItem {
  tp: string;
  label: string;
  ctes: number;
  frete: number;
}
interface Parametros {
  desc_icms: boolean;
  desc_pis_cofins: boolean;
  apenas_liq: boolean;
  apenas_entr: boolean;
}
/** Linha do "Mapa de comissionamento" — totais por vendedor. */
interface ComissaoVendedor {
  login: string;
  nome: string;
  ctes: number;
  frete: number;
  base_calculo: number;
  comissao: number;
}
/** CT-e que compõe a comissão de um vendedor. */
interface ComissaoCte {
  seq_cte: number;
  ser_cte: string;
  nro_cte: number;
  tp_documento: string;
  login: string;
  cliente_nome: string;
  nf: string;
  data_emissao: string;
  data_entrega: string;
  data_liquidacao: string;
  peso_real: number;
  vlr_merc: number;
  vlr_frete: number;
  base_calculo: number;
  perc_com: number | null;
  comissao: number;
}
interface TotaisComissao {
  ctes: number;
  frete: number;
  base_calculo: number;
  comissao: number;
  peso: number;
  merc: number;
}
interface BiData {
  success: boolean;
  visao: 'grupos' | 'clientes';
  periodo: { ini: string; fim: string; dias: number; granularidade: 'dia' | 'mes' };
  parametros: Parametros;
  kpis: Kpis;
  funil: FunilItem[];
  evolucao: EvolucaoItem[];
  ranking: RankingItem[];
  comissao_vendedores?: ComissaoVendedor[];
  top_clientes: TopCliente[];
  por_uf: UfItem[];
  ufs_mapa?: UfItem[];
  por_tp_frete: TpFreteItem[];
  gerado_em: string;
}

interface Filtros {
  ini: string;
  fim: string;
  login: string;
  tpFrete: string;
  tv: string;
}

interface CteRow {
  seq_cte: number;
  ser_cte: string;
  nro_cte: number;
  tp_documento: string;
  tp_frete: string;
  data_emissao: string;
  data_chegada_unid: string;
  data_prev_ent: string;
  data_entrega: string;
  sigla_emit: string;
  sigla_dest: string;
  unid_atual: string;
  nome_pag: string;
  nome_emit: string;
  nome_dest: string;
  cnpj_emit: string;
  cnpj_dest: string;
  cnpj_pag: string;
  qtde_vol: number;
  cubagem: number;
  peso_real: number;
  peso_calc: number;
  vlr_frete: number;
  vlr_merc: number;
  placa_coleta: string;
  nfs: string;
  cep_entrega: string;
  endereco_entrega: string;
  bairro_entrega: string;
  cidade_entrega: string;
  uf_entrega: string;
  cidade_emit: string;
  uf_emit: string;
  liquidado: boolean;
  custo_seguro?: number;
  custo_icms?: number;
  custo_pis_cofins?: number;
  custo_gris?: number;
  custo_pedagio?: number;
  custo_expedicao?: number;
  custo_transbordo?: number;
  custo_vendedor?: number;
  custo_recepcao?: number;
  custo_desp_div?: number;
  custo_transferencia_real?: number;
}

// ============================================================
// MAPA (choropleth por UF — geometria estática local)
// ============================================================
// A malha fica no bundle local; códigos, nomes e regiões vêm das tabelas uf/cidade.
const GEOJSON_UFS = new URL('../../assets/maps/brasil_ufs.geojson', import.meta.url).href;
let leafletLoadPromise: Promise<void> | null = null;

function carregarLeaflet(): Promise<void> {
  if (window.L) return Promise.resolve();
  if (leafletLoadPromise) return leafletLoadPromise;

  leafletLoadPromise = new Promise<void>((resolve, reject) => {
    const cssId = 'leaflet-css';
    if (!document.getElementById(cssId)) {
      const link = document.createElement('link');
      link.id = cssId;
      link.rel = 'stylesheet';
      link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
      link.integrity = 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=';
      link.crossOrigin = '';
      document.head.appendChild(link);
    }

    let script = document.getElementById('leaflet-js') as HTMLScriptElement | null;
    if (script && !window.L) {
      script.remove();
      script = null;
    }
    const onLoad = () => {
      if (window.L) {
        resolve();
      } else {
        leafletLoadPromise = null;
        reject(new Error('A biblioteca do mapa não inicializou.'));
      }
    };
    const onError = () => {
      leafletLoadPromise = null;
      reject(new Error('Não foi possível carregar a biblioteca do mapa.'));
    };

    if (!script) {
      script = document.createElement('script');
      script.id = 'leaflet-js';
      script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
      script.integrity = 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=';
      script.crossOrigin = '';
    }
    script.addEventListener('load', onLoad, { once: true });
    script.addEventListener('error', onError, { once: true });
    if (!script.isConnected) document.head.appendChild(script);
  });

  return leafletLoadPromise;
}

// Escala contínua do azul do sistema, reservando branco para UFs sem frete.
const ESCALA_UF = ['#eff6ff', '#dbeafe', '#bfdbfe', '#93c5fd', '#60a5fa', '#3b82f6', '#1d4ed8'];
function corUf(ratio: number): string {
  const r = Math.max(0, Math.min(1, Number(ratio) || 0));
  const scaled = r * (ESCALA_UF.length - 1);
  const index = Math.min(ESCALA_UF.length - 2, Math.floor(scaled));
  const mix = scaled - index;
  const parse = (hex: string) => [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
  const start = parse(ESCALA_UF[index]);
  const end = parse(ESCALA_UF[index + 1]);
  return `#${start.map((value, i) => Math.round(value + (end[i] - value) * mix).toString(16).padStart(2, '0')).join('')}`;
}

// Posição externa dos rótulos das UFs pequenas. As linhas-guia partem do
// centro do território e terminam no rótulo deslocado.
const CHAMADAS_UF: Record<string, [number, number]> = {
  RN: [-3.7, -34.8],
  PB: [-5.9, -34.8],
  PE: [-8.1, -34.8],
  AL: [-10.3, -34.8],
  SE: [-12.5, -34.8],
  DF: [-15.7, -50.3],
  ES: [-19.5, -38.7],
  RJ: [-23.5, -39.4],
};

// ============================================================
// LEAFLET (choropleth das UFs)
// ============================================================
declare global {
  interface Window {
    L: any;
  }
}

function useLeafletUfChoropleth(
  containerRef: React.RefObject<HTMLDivElement | null>,
  porUf: UfItem[],
  active: boolean,
  visible: boolean,
  isDark: boolean,
  onDrill?: (uf: string) => void
): string {
  const mapRef = useRef<any>(null);
  const layerRef = useRef<any>(null);
  const annotationRef = useRef<any>(null);
  const geoRef = useRef<any>(null);
  const [loaded, setLoaded] = useState(false);
  const [geo, setGeo] = useState<any>(null);
  const [mapError, setMapError] = useState('');

  // Compartilha o carregamento para evitar corrida com scripts já inseridos no DOM.
  useEffect(() => {
    if (!active) return;
    let cancelado = false;
    carregarLeaflet()
      .then(() => {
        if (!cancelado) {
          setLoaded(true);
          setMapError('');
        }
      })
      .catch((error) => {
        if (!cancelado) setMapError(error?.message || 'Não foi possível carregar o mapa.');
      });
    return () => {
      cancelado = true;
    };
  }, [active]);

  // Carrega a malha local uma única vez, cacheada em memória.
  useEffect(() => {
    if (!active) return;
    if (geoRef.current) {
      setGeo(geoRef.current);
      return;
    }
    let cancelado = false;
    (async () => {
      try {
        const resp = await fetch(GEOJSON_UFS);
        if (!resp.ok) throw new Error(`Falha ao carregar a malha local (${resp.status}).`);
        const json = await resp.json();
        if (!json?.features?.length) throw new Error('A malha local das UFs está vazia.');
        if (cancelado) return;
        geoRef.current = json;
        setGeo(json);
      } catch (error: any) {
        if (!cancelado) {
          setMapError(error?.message || 'Não foi possível carregar a malha local do mapa.');
        }
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [active]);

  useEffect(() => {
    if (!loaded || !active || !visible || !geo || !containerRef.current) return;
    const L = window.L;
    if (!L) {
      setMapError('Não foi possível inicializar o mapa.');
      return;
    }

    const host = containerRef.current;
    // Ao trocar de aba, o Radix desmonta o conteúdo inativo e o container do mapa
    // é substituído por um novo nó. Nesse caso, descarta o mapa antigo (que ficou
    // preso a um nó removido do DOM) para recriá-lo no container atual.
    if (mapRef.current && mapRef.current.getContainer() !== host) {
      try { mapRef.current.remove(); } catch { /* noop */ }
      mapRef.current = null;
      layerRef.current = null;
      annotationRef.current = null;
    }

    if (!mapRef.current) {
      const map = L.map(containerRef.current, {
        zoomControl: true,
        attributionControl: false,
        preferCanvas: true,
        minZoom: 2,
      });
      map.getContainer().style.background = isDark ? '#0f172a' : '#f1f5f9';
      mapRef.current = map;
    }
    const map = mapRef.current;
    map.getContainer().style.background = isDark ? '#0f172a' : '#f1f5f9';

    if (layerRef.current) {
      map.removeLayer(layerRef.current);
      layerRef.current = null;
    }
    if (annotationRef.current) {
      map.removeLayer(annotationRef.current);
      annotationRef.current = null;
    }

    const info: Record<string, UfItem> = {};
    porUf.forEach((u) => {
      const k = String(u.codigo_ibge_uf ?? '').trim().padStart(2, '0');
      if (k) info[k] = u;
    });
    const maxFrete = Math.max(1, ...porUf.map((u) => Number(u.frete) || 0));
    const annotationLayer = L.layerGroup();

    const geoLayer: any = L.geoJSON(geo, {
      style: (feat: any) => {
        const codigo = String(feat?.properties?.codarea ?? '').trim().padStart(2, '0');
        const frete = Number(info[codigo]?.frete) || 0;
        return {
          color: isDark ? '#64748b' : '#94a3b8',
          weight: 1,
          fillColor: frete > 0 ? corUf(Math.log1p(frete) / Math.log1p(maxFrete)) : '#ffffff',
          fillOpacity: 1,
        };
      },
      onEachFeature: (feat: any, lyr: any) => {
        const codigo = String(feat?.properties?.codarea ?? '').trim().padStart(2, '0');
        const item = info[codigo];
        const sigla = String(item?.uf ?? '');
        const nomeUf = String(item?.nome || sigla || 'UF');
        const regiao = String(item?.regiao ?? '');
        const frete = Number(item?.frete) || 0;
        const ctes = Number(item?.ctes) || 0;
        const temDados = frete > 0 || ctes > 0;

        lyr.bindTooltip(
          `<div style="font-weight:700;margin-bottom:2px">${escapeHtml(nomeUf)}${sigla ? ` (${escapeHtml(sigla)})` : ''}</div>
           ${regiao ? `<div>${escapeHtml(regiao)}</div>` : ''}
           <div>Frete: <b>${escapeHtml(fmtBRL(frete))}</b></div>
           <div>CT-es: <b>${escapeHtml(fmtNum(ctes))}</b></div>`,
          { sticky: true, direction: 'top', opacity: 0.98 }
        );
        lyr.bindPopup(
          `<div style="font-family:inherit;min-width:170px">
             <div style="font-weight:700;margin-bottom:4px">${escapeHtml(nomeUf)}${sigla ? ` (${escapeHtml(sigla)})` : ''}</div>
             <div style="font-size:12px">Frete: <b>${escapeHtml(fmtBRL(frete))}</b></div>
             <div style="font-size:12px;margin-bottom:6px">CT-es: <b>${escapeHtml(fmtNum(ctes))}</b></div>
             ${temDados ? '<button class="bi-popup-uf" style="width:100%;cursor:pointer;border:0;border-radius:6px;padding:4px 8px;background:#6366f1;color:#fff;font-size:11px;font-weight:600">Ver CT-es</button>' : ''}
           </div>`
        );
        lyr.on('mouseover', () => lyr.setStyle({ weight: 2, color: '#2563eb' }));
        lyr.on('mouseout', () => geoLayer.resetStyle(lyr));
        if (ctes > 0 && sigla) {
          const centro = lyr.getBounds().getCenter();
          const chamada = CHAMADAS_UF[sigla];
          const destino = chamada ? L.latLng(chamada[0], chamada[1]) : centro;
          if (chamada) {
            L.polyline([centro, destino], {
              color: '#2563eb',
              weight: 1.5,
              opacity: 0.9,
              interactive: false,
            }).addTo(annotationLayer);
          }
          L.marker(destino, {
            interactive: false,
            icon: L.divIcon({
              className: 'bi-uf-count-icon',
              html: `<span style="display:block;min-width:24px;padding:1px 4px;border:1px solid #2563eb;border-radius:4px;background:rgba(255,255,255,.96);color:#0f172a;font:700 10px/14px system-ui,sans-serif;text-align:center;white-space:nowrap;box-shadow:0 1px 3px rgba(15,23,42,.25)">${escapeHtml(fmtNum(ctes))}</span>`,
              iconSize: [38, 18],
              iconAnchor: [19, 9],
            }),
          }).addTo(annotationLayer);
        }
        if (onDrill && temDados) {
          lyr.on('popupopen', (e: any) => {
            const el = e?.popup?.getElement?.()?.querySelector?.('.bi-popup-uf');
            if (el) (el as HTMLElement).onclick = () => onDrill(sigla);
          });
        }
      },
    }).addTo(map);
    annotationLayer.addTo(map);
    layerRef.current = geoLayer;
    annotationRef.current = annotationLayer;

    // Mantém o Brasil inteiro centralizado, independente das UFs com dados.
    const fitBrasil = () => {
      try {
        map.fitBounds(geoLayer.getBounds().pad(0.12), { padding: [2, 2], animate: false });
      } catch {
        /* noop */
      }
    };
    fitBrasil();

    const t = setTimeout(() => {
      try {
        map.invalidateSize();
      } catch {
        /* noop */
      }
      fitBrasil();
    }, 250);

    return () => clearTimeout(t);
  }, [loaded, active, visible, geo, porUf, isDark, onDrill]);

  useEffect(() => {
    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        layerRef.current = null;
        annotationRef.current = null;
      }
    };
  }, []);

  return mapError;
}

function escapeHtml(s: unknown) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ============================================================
// COMPONENTE
// ============================================================
export function BIComercial() {
  const { user } = useAuth();
  const { theme } = useTheme();
  usePageTitle('BI Comercial');

  // ✅ Se o login do usuário for um vendedor, o filtro de vendedor vem preenchido e bloqueado
  const usuarioEhVendedorLogado = !!user?.is_vendedor;
  const vendedorLoginLogado = String(user?.username || '');

  const hoje = useMemo(() => new Date(), []);
  const [filtros, setFiltros] = useState<Filtros>(() => ({
    ini: ymd(new Date(hoje.getFullYear(), hoje.getMonth(), 1)),
    fim: ymd(new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0)),
    login: usuarioEhVendedorLogado ? vendedorLoginLogado : '',
    tpFrete: 'TODOS',
    tv: 'TODOS',
  }));
  const [aplicado, setAplicado] = useState<Filtros>(filtros);
  const [dados, setDados] = useState<BiData | null>(null);
  const [loading, setLoading] = useState(true);
  const [filtrosAbertos, setFiltrosAbertos] = useState(false);
  const [visao, setVisao] = useState<'grupos' | 'clientes'>('grupos');
  const mapaRef = useRef<HTMLDivElement>(null);
  const [aba, setAba] = useState<'indicadores' | 'comissao'>('indicadores');

  // ---------- Mapa de comissionamento (tabela de vendedores) ----------
  const [comVendedores, setComVendedores] = useState<ComissaoVendedor[]>([]);
  const [comLoading, setComLoading] = useState(false);
  const [comErro, setComErro] = useState('');
  const [comRetry, setComRetry] = useState(0);
  const comCacheKeyRef = useRef('');
  const [comSort, setComSort] = useState<{
    key: keyof ComissaoVendedor;
    dir: 'asc' | 'desc';
  }>({ key: 'comissao', dir: 'desc' });
  const [comPagina, setComPagina] = useState(1);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportando, setExportando] = useState<'sintetica' | 'analitica' | null>(null);

  // ---------- Dialog de CT-es da comissão ----------
  const [comCteOpen, setComCteOpen] = useState(false);
  const [comCteLoading, setComCteLoading] = useState(false);
  const [comCteTitulo, setComCteTitulo] = useState('');
  const [comCteRows, setComCteRows] = useState<ComissaoCte[]>([]);
  const [comCteTotais, setComCteTotais] = useState<TotaisComissao>({
    ctes: 0,
    frete: 0,
    base_calculo: 0,
    comissao: 0,
    peso: 0,
    merc: 0,
  });

  // ---------- Drill-down (lista de CT-es) ----------
  const [drillOpen, setDrillOpen] = useState(false);
  const [drillLoading, setDrillLoading] = useState(false);
  const [drillTitulo, setDrillTitulo] = useState('');
  const [drillRows, setDrillRows] = useState<CteRow[]>([]);
  const [drillTotais, setDrillTotais] = useState({ ctes: 0, frete: 0, merc: 0, peso: 0, volumes: 0 });
  const [drillSort, setDrillSort] = useState<{ key: string; dir: 'asc' | 'desc' }>({
    key: 'data_emissao',
    dir: 'desc',
  });

  // ---------- Detalhes do CT-e ----------
  const [cteDialogOpen, setCteDialogOpen] = useState(false);
  const [cteDialogData, setCteDialogData] = useState<CteDetalhesData | null>(null);

  const dirties =
    filtros.ini !== aplicado.ini ||
    filtros.fim !== aplicado.fim ||
    filtros.login !== aplicado.login ||
    filtros.tpFrete !== aplicado.tpFrete ||
    filtros.tv !== aplicado.tv;

  const isDark = theme === 'dark';

  // ============ CARREGAMENTO ============
  const carregar = useCallback(async (f: Filtros) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        ini: f.ini,
        fim: f.fim,
        login: f.login || '',
        tp_frete: f.tpFrete === 'TODOS' ? '' : f.tpFrete,
        tv: f.tv === 'TODOS' ? '' : f.tv,
        groupBy: visao,
      });
      const res = await apiFetch(`${API}?${qs.toString()}`);
      if (!res || res.success === false || !res.periodo) {
        throw new Error(res?.message || 'Falha ao carregar o BI Comercial.');
      }
      setDados(res as BiData);
    } catch (err: any) {
      toast.error(err?.message || 'Erro ao carregar o BI Comercial.');
      setDados(null);
    } finally {
      setLoading(false);
    }
  }, [visao]);

  useEffect(() => {
    carregar(aplicado);
    setComPagina(1);
  }, [aplicado, carregar]);

  useEffect(() => {
    if (aba !== 'comissao') return;

    const cacheKey = JSON.stringify([aplicado, visao]);
    if (comCacheKeyRef.current === cacheKey) return;

    let cancelado = false;
    setComLoading(true);
    setComErro('');
    setComVendedores([]);
    setComPagina(1);

    const carregarComissoes = async () => {
      try {
        const qs = new URLSearchParams({
          action: 'comissao_vendedores',
          ini: aplicado.ini,
          fim: aplicado.fim,
          login: aplicado.login || '',
          tp_frete: aplicado.tpFrete === 'TODOS' ? '' : aplicado.tpFrete,
          tv: aplicado.tv === 'TODOS' ? '' : aplicado.tv,
          groupBy: visao,
        });
        const res = await apiFetch(`${API}?${qs.toString()}`);
        if (!res || res.success === false || !Array.isArray(res.vendedores)) {
          throw new Error(res?.message || 'Falha ao carregar o mapa de comissionamento.');
        }
        if (cancelado) return;
        setComVendedores(res.vendedores as ComissaoVendedor[]);
        comCacheKeyRef.current = cacheKey;
      } catch (err: any) {
        if (cancelado) return;
        setComErro(err?.message || 'Erro ao carregar o mapa de comissionamento.');
        toast.error(err?.message || 'Erro ao carregar o mapa de comissionamento.');
      } finally {
        if (!cancelado) setComLoading(false);
      }
    };

    carregarComissoes();
    return () => {
      cancelado = true;
    };
  }, [aba, aplicado, visao, comRetry]);

  const aplicar = () => setAplicado(filtros);

  const atalho = (ini: string, fim: string) => {
    const novo = { ...filtros, ini, fim };
    setFiltros(novo);
    setAplicado(novo);
  };

  const atalhos = useMemo(() => {
    const d = new Date();
    const primeiroDiaMes = new Date(d.getFullYear(), d.getMonth(), 1);
    const ultimoDiaMes = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    const primeiroDiaMesAnt = new Date(d.getFullYear(), d.getMonth() - 1, 1);
    const ultimoDiaMesAnt = new Date(d.getFullYear(), d.getMonth(), 0);
    const menos7 = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 6);
    const menos30 = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 29);
    return [
      { key: 'hoje', label: 'Hoje', ini: ymd(d), fim: ymd(d) },
      { key: '7d', label: '7 dias', ini: ymd(menos7), fim: ymd(d) },
      { key: '30d', label: '30 dias', ini: ymd(menos30), fim: ymd(d) },
      { key: 'mes', label: 'Mês atual', ini: ymd(primeiroDiaMes), fim: ymd(ultimoDiaMes) },
      { key: 'mesant', label: 'Mês anterior', ini: ymd(primeiroDiaMesAnt), fim: ymd(ultimoDiaMesAnt) },
    ];
  }, []);

  const atalhoAtivo = (ini: string, fim: string) => aplicado.ini === ini && aplicado.fim === fim;

  // ============ DRILL-DOWN ============
  const abrirDrill = useCallback(
    async (f: string, v: string, titulo: string) => {
      setDrillOpen(true);
      setDrillTitulo(titulo);
      setDrillRows([]);
      setDrillLoading(true);
      try {
        const qs = new URLSearchParams({
          action: 'ctes',
          ini: aplicado.ini,
          fim: aplicado.fim,
          login: aplicado.login || '',
          tp_frete: aplicado.tpFrete === 'TODOS' ? '' : aplicado.tpFrete,
          tv: aplicado.tv === 'TODOS' ? '' : aplicado.tv,
          groupBy: visao,
          f,
          v: v || '',
        });
        const res = await apiFetch(`${API}?${qs.toString()}`);
        if (!res || res.success === false || !Array.isArray(res.ctes)) {
          throw new Error(res?.message || 'Falha ao carregar os CT-es.');
        }
        setDrillRows((res.ctes as CteRow[]) || []);
        setDrillTotais(res.total || { ctes: 0, frete: 0, merc: 0, peso: 0, volumes: 0 });
      } catch (err: any) {
        toast.error(err?.message || 'Erro ao carregar os CT-es.');
        setDrillRows([]);
      } finally {
        setDrillLoading(false);
      }
    },
    [aplicado, visao]
  );

  const abrirDrillUf = useCallback(
    (uf: string) => abrirDrill('uf', uf, `UF de entrega — ${uf}`),
    [abrirDrill]
  );

  const openCte = useCallback((r: CteRow) => {
    const nfiscal = String(r.nfs || '')
      .split(',')
      .map((x) => x.trim())
      .filter((x) => x !== '')[0];
    const data: CteDetalhesData = {
      serCte: r.ser_cte,
      nroCte: r.nro_cte,
      seqCte: r.seq_cte,
      tpDocumento: r.tp_documento,
      emissao: brDate(r.data_emissao),
      prevEnt: brDate(r.data_prev_ent),
      chegadaUnid: brDate(r.data_chegada_unid),
      unidAtual: r.unid_atual,
      unidadeOrigem: r.sigla_emit,
      unidadeDest: r.sigla_dest,
      unidadeEntrega: r.sigla_dest,
      remetente: r.nome_emit,
      pagador: r.nome_pag,
      destinatario: r.nome_dest,
      cnpjEmit: r.cnpj_emit,
      cnpjPag: r.cnpj_pag,
      cnpjDest: r.cnpj_dest,
      cidadeEmitente: [String(r.cidade_emit || '').trim(), String(r.uf_emit || '').trim()]
        .filter(Boolean)
        .join('/'),
      placaColeta: r.placa_coleta,
      nfiscal: nfiscal || '',
      frete: r.vlr_frete,
      vlrMerc: r.vlr_merc,
      pesoReal: r.peso_real,
      pesoCalc: r.peso_calc,
      cubagem: r.cubagem,
      qtdeVol: r.qtde_vol,
      cidadeEntrega: [String(r.cidade_entrega || '').trim(), String(r.uf_entrega || '').trim()]
        .filter(Boolean)
        .join('/'),
      cepEntrega: r.cep_entrega,
      enderecoEntrega: r.endereco_entrega,
      bairroEntrega: r.bairro_entrega,
      custoSeguro: r.custo_seguro,
      custoIcms: r.custo_icms,
      custoPisCofins: r.custo_pis_cofins,
      custoGris: r.custo_gris,
      custoPedagio: r.custo_pedagio,
      custoExpedicao: r.custo_expedicao,
      custoTransbordo: r.custo_transbordo,
      custoVendedor: r.custo_vendedor,
      custoRecepcao: r.custo_recepcao,
      custoDespDiv: r.custo_desp_div,
      custoTransferenciaReal: r.custo_transferencia_real,
    };
    setCteDialogData(data);
    setCteDialogOpen(true);
  }, []);

  const abrirDetalheComissaoCte = useCallback((r: ComissaoCte) => {
    setCteDialogData({
      serCte: r.ser_cte,
      nroCte: r.nro_cte,
      seqCte: r.seq_cte,
      tpDocumento: r.tp_documento,
      emissao: brDate(r.data_emissao),
      prevEnt: brDate(r.data_entrega),
      nfiscal: r.nf,
      pagador: r.cliente_nome,
      vlrNf: r.vlr_merc,
      vlrMerc: r.vlr_merc,
      frete: r.vlr_frete,
      pesoReal: r.peso_real,
    });
    setCteDialogOpen(true);
  }, []);

  const drillSortedRows = useMemo(() => {
    const copy = [...drillRows];
    const mul = drillSort.dir === 'asc' ? 1 : -1;
    const num = (v: any) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? -Infinity : Number(v));
    const str = (v: any) => String(v ?? '').trim().toUpperCase();
    const dateMs = (iso: any) => {
      if (!iso) return -Infinity;
      const ms = Date.parse(String(iso));
      return Number.isFinite(ms) ? ms : -Infinity;
    };
    const cteKey = (r: CteRow) =>
      `${String(r.ser_cte ?? '').trim().toUpperCase()}${String(r.nro_cte ?? 0).padStart(6, '0')}`;

    copy.sort((a, b) => {
      switch (drillSort.key) {
        case 'cte':
          return cteKey(a).localeCompare(cteKey(b)) * mul;
        case 'data_emissao':
          return (dateMs(a.data_emissao) - dateMs(b.data_emissao)) * mul;
        case 'data_prev_ent':
          return (dateMs(a.data_prev_ent) - dateMs(b.data_prev_ent)) * mul;
        case 'data_entrega':
          return (dateMs(a.data_entrega) - dateMs(b.data_entrega)) * mul;
        case 'cliente':
          return str(a.nome_pag).localeCompare(str(b.nome_pag)) * mul;
        case 'cidade':
          return (
            `${str(a.cidade_entrega)}/${str(a.uf_entrega)}`.localeCompare(
              `${str(b.cidade_entrega)}/${str(b.uf_entrega)}`
            ) * mul
          );
        case 'peso':
          return (num(a.peso_real) - num(b.peso_real)) * mul;
        case 'volumes':
          return (num(a.qtde_vol) - num(b.qtde_vol)) * mul;
        case 'vlr_merc':
          return (num(a.vlr_merc) - num(b.vlr_merc)) * mul;
        case 'vlr_frete':
          return (num(a.vlr_frete) - num(b.vlr_frete)) * mul;
        default:
          return 0;
      }
    });
    return copy;
  }, [drillRows, drillSort]);

  const toggleSort = (key: string, defaultDir: 'asc' | 'desc' = 'asc') =>
    setDrillSort((s) => ({ key, dir: s.key === key ? (s.dir === 'asc' ? 'desc' : 'asc') : defaultDir }));

  const sortArrow = (key: string) =>
    drillSort.key === key ? (drillSort.dir === 'asc' ? ' ▲' : ' ▼') : '';

  const exportarDrillCSV = () => {
    if (!drillRows.length) {
      toast.info('Nenhum registro para exportar.');
      return;
    }
    const header = [
      'CT-e',
      'Emissão',
      'Prev. entrega',
      'Entrega',
      'Tipo frete',
      'Cliente (pagador)',
      'CNPJ pagador',
      'Cidade/UF entrega',
      'Peso (kg)',
      'Volumes',
      'Cubagem',
      'Vlr. mercadoria',
      'Frete',
      'Liquidado',
    ];
    const rows = drillRows.map((r) => [
      csvEscape(formatCteComDv(r.ser_cte, r.nro_cte)),
      csvEscape(r.data_emissao ?? ''),
      csvEscape(r.data_prev_ent ?? ''),
      csvEscape(r.data_entrega ?? ''),
      csvEscape(r.tp_frete ?? ''),
      csvEscape(r.nome_pag ?? ''),
      csvEscape(r.cnpj_pag ?? ''),
      csvEscape(`${r.cidade_entrega ?? ''}${r.uf_entrega ? '/' + r.uf_entrega : ''}`),
      csvEscape(fmtDecimalCsv(r.peso_real)),
      csvEscape(fmtDecimalCsv(r.qtde_vol)),
      csvEscape(fmtDecimalCsv(r.cubagem)),
      csvEscape(fmtDecimalCsv(r.vlr_merc)),
      csvEscape(fmtDecimalCsv(r.vlr_frete)),
      csvEscape(r.liquidado ? 'SIM' : 'NÃO'),
    ]);
    const csv = [header.join(';'), ...rows.map((r) => r.join(';'))].join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safe = String(drillTitulo || 'drilldown')
      .replace(/\s+/g, '_')
      .replace(/[^\w\-_.]+/g, '')
      .slice(0, 80);
    a.href = url;
    a.download = `bi_comercial_${safe}_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // ============ MAPA DE COMISSIONAMENTO ============
  const COM_PER_PAGE = 50;

  const comOrdenados = useMemo(() => {
    const mul = comSort.dir === 'asc' ? 1 : -1;
    const copy = [...comVendedores];
    copy.sort((a, b) => {
      const k = comSort.key;
      if (k === 'login' || k === 'nome') {
        return String(a[k] ?? '').localeCompare(String(b[k] ?? ''), 'pt-BR') * mul;
      }
      return ((Number(a[k]) || 0) - (Number(b[k]) || 0)) * mul;
    });
    return copy;
  }, [comVendedores, comSort]);

  const comTotalPaginas = Math.max(1, Math.ceil(comOrdenados.length / COM_PER_PAGE));
  const comInicio = (comPagina - 1) * COM_PER_PAGE;
  const comPaginaRows = comOrdenados.slice(comInicio, comInicio + COM_PER_PAGE);

  const comTotais = useMemo(() => {
    return comVendedores.reduce(
      (acc, v) => {
        acc.ctes += Number(v.ctes) || 0;
        acc.frete += Number(v.frete) || 0;
        acc.base_calculo += Number(v.base_calculo) || 0;
        acc.comissao += Number(v.comissao) || 0;
        return acc;
      },
      { ctes: 0, frete: 0, base_calculo: 0, comissao: 0 }
    );
  }, [comVendedores]);

  const comToggleSort = (key: keyof ComissaoVendedor, defaultDir: 'asc' | 'desc' = 'desc') =>
    setComSort((s) => ({
      key,
      dir: s.key === key ? (s.dir === 'asc' ? 'desc' : 'asc') : defaultDir,
    }));

  const comSortArrow = (key: keyof ComissaoVendedor) =>
    comSort.key === key ? (comSort.dir === 'asc' ? ' ▲' : ' ▼') : '';

  // Abre o dialog com os CT-es que compõem a comissão. Sem `login`, totaliza
  // todos os vendedores respeitando o filtro de vendedor do topo, quando houver.
  const abrirComissaoCtes = useCallback(
    async (login: string | null, nome: string) => {
      const loginParam = login ?? aplicado.login ?? '';
      setComCteOpen(true);
      setComCteTitulo(
        loginParam
          ? `Comissão — ${nome || loginParam}`
          : 'Comissão — todos os vendedores'
      );
      setComCteRows([]);
      setComCteLoading(true);
      try {
        const qs = new URLSearchParams({
          action: 'comissao_ctes',
          ini: aplicado.ini,
          fim: aplicado.fim,
          login: loginParam,
          tp_frete: aplicado.tpFrete === 'TODOS' ? '' : aplicado.tpFrete,
          tv: aplicado.tv === 'TODOS' ? '' : aplicado.tv,
        });
        const res = await apiFetch(`${API}?${qs.toString()}`);
        if (!res || res.success === false || !Array.isArray(res.ctes)) {
          throw new Error(res?.message || 'Falha ao carregar os CT-es da comissão.');
        }
        setComCteRows((res.ctes as ComissaoCte[]) || []);
        setComCteTotais(res.total || { ctes: 0, frete: 0, base_calculo: 0, comissao: 0, peso: 0, merc: 0 });
      } catch (err: any) {
        toast.error(err?.message || 'Erro ao carregar os CT-es da comissão.');
        setComCteRows([]);
      } finally {
        setComCteLoading(false);
      }
    },
    [aplicado]
  );

  const exportarComissao = async (tipo: 'sintetica' | 'analitica') => {
    setExportando(tipo);
    try {
      const headers = new Headers(getDefaultHeaders());
      headers.set('Content-Type', 'application/json');
      const resp = await fetch(
        `${ENVIRONMENT.apiBaseUrl}/comercial/exportar_comissao_excel.php`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            ini: aplicado.ini,
            fim: aplicado.fim,
            login: aplicado.login || '',
            tp_frete: aplicado.tpFrete === 'TODOS' ? '' : aplicado.tpFrete,
            tv: aplicado.tv === 'TODOS' ? '' : aplicado.tv,
            tipo,
          }),
        }
      );

      const contentType = resp.headers.get('content-type') || '';
      if (!resp.ok || !contentType.includes('spreadsheet')) {
        const responseBody = await resp.text();
        let mensagem = 'Não foi possível gerar a planilha Excel.';
        let json: any = null;
        try {
          json = JSON.parse(responseBody);
          if (json?.message) mensagem = json.message;
        } catch {
          json = null;
        }
        console.error('Falha ao exportar comissão:', {
          status: resp.status,
          contentType,
          detail: json?.detail,
          body: json ? undefined : responseBody.slice(0, 1200),
        });
        toast.error(mensagem);
        return;
      }

      const blob = await resp.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `comissao_${tipo}_${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      toast.success('Planilha gerada');
      setExportOpen(false);
    } catch (e: any) {
      toast.error('Erro ao gerar a planilha', { description: e?.message || 'Falha inesperada.' });
    } finally {
      setExportando(null);
    }
  };

  // ============ DADOS ============
  const kpis = dados?.kpis;
  const ranking = dados?.ranking ?? [];
  const maxRankFrete = useMemo(
    () => Math.max(1, ...ranking.map((r) => Number(r.frete) || 0)),
    [ranking]
  );
  const funil = dados?.funil ?? [];
  const maxFunilClientes = useMemo(
    () => Math.max(1, ...funil.map((f) => Number(f.clientes) || 0)),
    [funil]
  );
  const funilTotal = useMemo(
    () => funil.reduce((a, f) => a + (Number(f.clientes) || 0), 0),
    [funil]
  );
  const topClientes = dados?.top_clientes ?? [];
  const porUf = dados?.por_uf ?? [];
  const porTp = dados?.por_tp_frete ?? [];
  const evolucao = dados?.evolucao ?? [];

  // Mapa choropleth: dados geográficos das tabelas Presto e malha estática local.
  const ufsMapa = dados?.ufs_mapa ?? porUf;
  const mapError = useLeafletUfChoropleth(
    mapaRef,
    ufsMapa,
    !!dados && ufsMapa.length > 0,
    aba === 'indicadores',
    isDark,
    abrirDrillUf
  );

  const tooltipStyle = {
    backgroundColor: isDark ? '#0f172a' : '#ffffff',
    border: `1px solid ${isDark ? '#1e293b' : '#e2e8f0'}`,
    borderRadius: 10,
    fontSize: 12,
    boxShadow: '0 8px 24px rgba(0,0,0,0.12)',
  };

  const headerActions = (
    <div className="hidden md:flex items-center gap-2">
      <Badge variant="secondary" className="bg-primary/10 text-primary">
        <Calendar className="w-3 h-3 mr-1" />
        {brDate(aplicado.ini)} — {brDate(aplicado.fim)}
      </Badge>
      <Button variant="outline" size="icon" onClick={() => carregar(aplicado)} title="Atualizar">
        <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
      </Button>
    </div>
  );

  return (
    <DashboardLayout title="BI Comercial" description={user?.client_name} headerActions={headerActions}>
      <div className="px-3 md:px-6 py-4 space-y-4">
        {/* ================= BARRA DE FILTROS ================= */}
        <Card className="border-border/60 shadow-sm">
          <CardContent className="p-3 md:p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground mr-1">
                <Gauge className="w-4 h-4 text-primary" />
                Período
              </div>
              {atalhos.map((a) => (
                <Button
                  key={a.key}
                  variant={atalhoAtivo(a.ini, a.fim) ? 'default' : 'outline'}
                  size="sm"
                  className="h-8"
                  onClick={() => atalho(a.ini, a.fim)}
                >
                  {a.label}
                </Button>
              ))}
              <div className="flex-1" />
              {aba === 'indicadores' && (
                <div className="flex items-center bg-slate-100 dark:bg-slate-800 rounded-lg p-1 gap-1 shrink-0">
                  <button
                    onClick={() => setVisao('grupos')}
                    className={`px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${
                      visao === 'grupos'
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                    }`}
                  >
                    Grupos
                  </button>
                  <button
                    onClick={() => setVisao('clientes')}
                    className={`px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${
                      visao === 'clientes'
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                    }`}
                  >
                    Clientes
                  </button>
                </div>
              )}
              <Button
                variant="ghost"
                size="sm"
                className="h-8"
                onClick={() => setFiltrosAbertos((v) => !v)}
              >
                <Filter className="w-3.5 h-3.5 mr-1.5" />
                Filtros
                <ChevronDown className={`w-3.5 h-3.5 ml-1.5 transition-transform ${filtrosAbertos ? 'rotate-180' : ''}`} />
              </Button>
              <Button
                size="sm"
                className="h-8"
                onClick={aplicar}
                disabled={!dirties && !loading}
              >
                {loading ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5 mr-1.5" />}
                Gerar
              </Button>
            </div>

            {filtrosAbertos && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-border/60">
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">Data inicial</Label>
                  <Input
                    type="date"
                    value={filtros.ini}
                    max={filtros.fim}
                    onChange={(e) => setFiltros((p) => ({ ...p, ini: e.target.value }))}
                    className="h-9"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">Data final</Label>
                  <Input
                    type="date"
                    value={filtros.fim}
                    min={filtros.ini}
                    onChange={(e) => setFiltros((p) => ({ ...p, fim: e.target.value }))}
                    className="h-9"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">Vendedor</Label>
                  <FilterSelectVendedor
                    value={filtros.login}
                    onChange={(v) => setFiltros((p) => ({ ...p, login: v }))}
                    disabled={usuarioEhVendedorLogado}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">Tipo de frete</Label>
                  <Select
                    value={filtros.tpFrete}
                    onValueChange={(v) => setFiltros((p) => ({ ...p, tpFrete: v }))}
                  >
                    <SelectTrigger className="h-9">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="TODOS">Todos</SelectItem>
                      <SelectItem value="C">CIF (C)</SelectItem>
                      <SelectItem value="F">FOB (F)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">Tele-vendas</Label>
                  <Select
                    value={filtros.tv}
                    onValueChange={(v) => setFiltros((p) => ({ ...p, tv: v }))}
                  >
                    <SelectTrigger className="h-9">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="TODOS">Ambos</SelectItem>
                      <SelectItem value="S">Sim</SelectItem>
                      <SelectItem value="N">Não</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            )}

            {dados?.parametros && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="text-[11px] uppercase tracking-wide text-muted-foreground mr-1">
                  Base de comissão (padrão empresa)
                </span>
                <Badge variant="outline" className="text-[10px] font-normal">
                  {dados.parametros.desc_icms ? 'Frete − ICMS' : 'Frete bruto'}
                </Badge>
                {dados.parametros.desc_pis_cofins && (
                  <Badge variant="outline" className="text-[10px] font-normal">− PIS/COFINS</Badge>
                )}
                {dados.parametros.apenas_liq && (
                  <Badge variant="outline" className="text-[10px] font-normal">Somente liquidados</Badge>
                )}
                {dados.parametros.apenas_entr && (
                  <Badge variant="outline" className="text-[10px] font-normal">Somente entregues</Badge>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        {/* ================= ABAS ================= */}
        <Tabs
          value={aba}
          onValueChange={(v) => setAba(v as 'indicadores' | 'comissao')}
          className="space-y-4"
        >
          <TabsList className="w-full h-auto justify-start rounded-none border-b border-slate-200 bg-transparent p-0 dark:border-slate-700">
            <TabsTrigger
              value="indicadores"
              className="flex-none gap-2 rounded-none border-x-0 border-t-0 border-b-2 border-b-transparent px-6 py-3 text-sm font-semibold text-slate-500 shadow-none transition-colors hover:text-slate-800 data-[state=active]:border-b-indigo-500 data-[state=active]:bg-transparent data-[state=active]:text-indigo-600 data-[state=active]:shadow-none dark:text-slate-400 dark:hover:text-slate-200 dark:data-[state=active]:border-b-indigo-400 dark:data-[state=active]:bg-transparent dark:data-[state=active]:text-indigo-400"
            >
              <TrendingUp className="h-4 w-4" />
              Indicadores
            </TabsTrigger>
            <TabsTrigger
              value="comissao"
              className="flex-none gap-2 rounded-none border-x-0 border-t-0 border-b-2 border-b-transparent px-6 py-3 text-sm font-semibold text-slate-500 shadow-none transition-colors hover:text-slate-800 data-[state=active]:border-b-emerald-500 data-[state=active]:bg-transparent data-[state=active]:text-emerald-600 data-[state=active]:shadow-none dark:text-slate-400 dark:hover:text-slate-200 dark:data-[state=active]:border-b-emerald-400 dark:data-[state=active]:bg-transparent dark:data-[state=active]:text-emerald-400"
            >
              <Wallet className="h-4 w-4" />
              Mapa de comissionamento
            </TabsTrigger>
          </TabsList>

          {/* ================= ABA 1: INDICADORES ================= */}
          <TabsContent value="indicadores" className="space-y-4 mt-0">
        {loading && !dados ? (
          <div className="flex items-center justify-center py-24 text-muted-foreground">
            <Loader2 className="w-5 h-5 mr-2 animate-spin" /> Carregando indicadores...
          </div>
        ) : !dados ? (
          <Card>
            <CardContent className="py-16 text-center text-muted-foreground">
              Não foi possível carregar os indicadores do período selecionado.
            </CardContent>
          </Card>
        ) : (
          <>
            {/* ================= KPIs ================= */}
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
              <KpiCard
                titulo="Frete Total"
                valor={fmtBRL(kpis?.total_frete ?? 0)}
                sub={`Mercadoria ${fmtBRL(kpis?.total_merc ?? 0)}`}
                icon={<Truck className="w-4 h-4" />}
                accent="from-indigo-500/15 to-indigo-500/0 text-indigo-600 dark:text-indigo-300"
                onClick={() => abrirDrill('geral', '', 'Todos os CT-es do período')}
              />
              <KpiCard
                titulo="Comissão Estimada"
                valor={fmtBRL(kpis?.comissao ?? 0)}
                sub={`${fmtPct(((kpis?.comissao ?? 0) / (kpis?.total_frete || 1)) * 100)} do frete`}
                icon={<Wallet className="w-4 h-4" />}
                accent="from-emerald-500/15 to-emerald-500/0 text-emerald-600 dark:text-emerald-300"
                onClick={() =>
                  aplicado.login
                    ? abrirDrill('vendedor', aplicado.login, `Comissão — ${aplicado.login}`)
                    : abrirDrill('geral', '', 'Comissão estimada — CT-es do período')
                }
              />
              <KpiCard
                titulo="CT-es"
                valor={fmtNum(kpis?.total_ctes ?? 0)}
                sub={`Ticket ${fmtBRL(kpis?.ticket_medio ?? 0)}`}
                icon={<Package className="w-4 h-4" />}
                accent="from-sky-500/15 to-sky-500/0 text-sky-600 dark:text-sky-300"
                onClick={() => abrirDrill('geral', '', 'Todos os CT-es do período')}
              />
              <KpiCard
                titulo={visao === 'grupos' ? 'Grupos Ativos' : 'Clientes Ativos'}
                valor={fmtNum(kpis?.clientes_ativos ?? 0)}
                sub={`de ${fmtNum(kpis?.clientes_carteira ?? 0)} na carteira`}
                icon={<Users className="w-4 h-4" />}
                accent="from-violet-500/15 to-violet-500/0 text-violet-600 dark:text-violet-300"
                onClick={() => abrirDrill('geral', '', 'Clientes ativos — CT-es do período')}
              />
              <KpiCard
                titulo="Peso Total"
                valor={fmtPeso(kpis?.total_peso ?? 0)}
                sub={`${fmtBRL(kpis?.frete_por_kg ?? 0)} / kg`}
                icon={<Weight className="w-4 h-4" />}
                accent="from-amber-500/15 to-amber-500/0 text-amber-600 dark:text-amber-300"
                onClick={() => abrirDrill('geral', '', 'Peso total — CT-es do período')}
              />
              <KpiCard
                titulo="Volumes"
                valor={fmtNum(kpis?.total_volumes ?? 0)}
                sub={`${fmtNum(kpis?.total_ctes ?? 0)} documentos`}
                icon={<Building2 className="w-4 h-4" />}
                accent="from-rose-500/15 to-rose-500/0 text-rose-600 dark:text-rose-300"
                onClick={() => abrirDrill('geral', '', 'Volumes — CT-es do período')}
              />
            </div>

            {/* ================= EVOLUÇÃO + FUNIL ================= */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
              <Card className="lg:col-span-2 border-border/60 shadow-sm">
                <div className="flex items-center justify-between px-4 pt-4">
                  <div className="flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-primary" />
                    <h3 className="text-sm font-semibold text-foreground">
                      Evolução — Frete & Comissão
                    </h3>
                  </div>
                  <Badge variant="outline" className="text-[10px]">
                    {dados.periodo?.granularidade === 'dia' ? 'Diário' : 'Mensal'}
                  </Badge>
                </div>
                <CardContent className="pt-2">
                  <div style={{ width: '100%', height: 268 }}>
                    <ResponsiveContainer>
                      <AreaChart data={evolucao} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                        <defs>
                          <linearGradient id="gFrete" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#6366f1" stopOpacity={0.45} />
                            <stop offset="100%" stopColor="#6366f1" stopOpacity={0.02} />
                          </linearGradient>
                          <linearGradient id="gCom" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#10b981" stopOpacity={0.45} />
                            <stop offset="100%" stopColor="#10b981" stopOpacity={0.02} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={isDark ? '#1e293b' : '#eef2f7'} />
                        <XAxis
                          dataKey="label"
                          tick={{ fontSize: 11, fill: isDark ? '#94a3b8' : '#64748b' }}
                          tickLine={false}
                          axisLine={false}
                          minTickGap={16}
                        />
                        <YAxis
                          tick={{ fontSize: 11, fill: isDark ? '#94a3b8' : '#64748b' }}
                          tickLine={false}
                          axisLine={false}
                          width={62}
                          tickFormatter={(v) => fmtNum(Number(v))}
                        />
                        <RechartsTooltip
                          contentStyle={tooltipStyle}
                          formatter={(value: any, name: any) => [fmtBRL(Number(value)), String(name)]}
                          labelFormatter={(l) => `Período: ${l}`}
                        />
                        <Legend wrapperStyle={{ fontSize: 11 }} iconType="circle" iconSize={8} />
                        <Area
                          type="monotone"
                          dataKey="frete"
                          name="Frete"
                          stroke="#6366f1"
                          strokeWidth={2}
                          fill="url(#gFrete)"
                          style={{ cursor: 'pointer' }}
                          onClick={(d: any) => {
                            const it = d?.payload ?? d;
                            if (it?.periodo) {
                              abrirDrill('periodo', it.periodo, `Evolução — ${it.label ?? it.periodo}`);
                            }
                          }}
                        />
                        <Area
                          type="monotone"
                          dataKey="comissao"
                          name="Comissão"
                          stroke="#10b981"
                          strokeWidth={2}
                          fill="url(#gCom)"
                          style={{ cursor: 'pointer' }}
                          onClick={(d: any) => {
                            const it = d?.payload ?? d;
                            if (it?.periodo) {
                              abrirDrill('periodo', it.periodo, `Evolução — ${it.label ?? it.periodo}`);
                            }
                          }}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </CardContent>
              </Card>

              {/* FUNIL DE VENDAS */}
              <Card className="border-border/60 shadow-sm">
                <div className="flex items-center justify-between px-4 pt-4">
                  <div className="flex items-center gap-2">
                    <Target className="w-4 h-4 text-primary" />
                    <h3 className="text-sm font-semibold text-foreground">Funil de Vendas</h3>
                  </div>
                  <Badge variant="outline" className="text-[10px]">
                    {fmtNum(funilTotal)} clientes
                  </Badge>
                </div>
                <CardContent className="pt-3 space-y-2.5">
                  {funil.map((f) => {
                    const meta = STATUS_META[f.status] ?? STATUS_META.D;
                    const w = (f.clientes / maxFunilClientes) * 100;
                    return (
                      <div
                        key={f.status}
                        role="button"
                        tabIndex={0}
                        className="space-y-1 rounded-lg px-2 -mx-2 py-1 cursor-pointer hover:bg-accent/40 transition-colors"
                        onClick={() => abrirDrill('status', f.status, `Funil — ${meta.label}`)}
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="flex items-center gap-1.5 font-medium text-foreground">
                            <span className={`w-2 h-2 rounded-full ${meta.dot}`} />
                            {meta.label}
                          </span>
                          <span className="flex items-baseline gap-2">
                            <span className="font-bold text-foreground">{fmtNum(f.clientes)}</span>
                            <span className="text-muted-foreground">{fmtBRL(f.frete)}</span>
                          </span>
                        </div>
                        <div className="h-2.5 w-full rounded-full bg-muted/60 overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{ width: `${Math.max(w, f.clientes > 0 ? 4 : 0)}%`, backgroundColor: meta.bar }}
                          />
                        </div>
                        <div className="text-[10px] text-muted-foreground pl-3.5">
                          {fmtNum(f.ctes)} CT-es no período
                        </div>
                      </div>
                    );
                  })}
                </CardContent>
              </Card>
            </div>

            {/* ================= RANKING + TIPO DE FRETE ================= */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
              <Card className="lg:col-span-2 border-border/60 shadow-sm">
                <div className="flex items-center justify-between px-4 pt-4">
                  <div className="flex items-center gap-2">
                    <Award className="w-4 h-4 text-primary" />
                    <h3 className="text-sm font-semibold text-foreground">
                      Ranking de Vendedores & Comissões
                    </h3>
                  </div>
                  <Badge variant="outline" className="text-[10px]">
                    {fmtNum(ranking.length)} vendedores
                  </Badge>
                </div>
                <CardContent className="pt-3">
                  {ranking.length === 0 ? (
                    <p className="py-8 text-center text-sm text-muted-foreground">
                      Nenhum CT-e vinculado a vendedores no período.
                    </p>
                  ) : (
                    <div className="space-y-2 max-h-[320px] overflow-y-auto pr-1">
                      {ranking.map((r, i) => (
                        <div
                          key={r.login}
                          role="button"
                          tabIndex={0}
                          className="flex items-center gap-3 rounded-lg border border-border/50 px-3 py-2 hover:bg-accent/40 cursor-pointer transition-colors"
                          onClick={() =>
                            abrirDrill('vendedor', r.login, `Vendedor — ${r.nome || r.login}`)
                          }
                        >
                          <div className="w-6 shrink-0 text-center">
                            <span className={`text-xs font-bold ${i < 3 ? 'text-primary' : 'text-muted-foreground'}`}>
                              {i + 1}º
                            </span>
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <p className="truncate text-sm font-semibold text-foreground">
                                {r.nome || r.login}
                              </p>
                              <Badge
                                variant="secondary"
                                className="shrink-0 bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200 text-[10px]"
                              >
                                <Calculator className="w-3 h-3 mr-1" />
                                {fmtBRL(r.comissao)}
                              </Badge>
                            </div>
                            <div className="mt-1 h-1.5 w-full rounded-full bg-muted/60 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-sky-400"
                                style={{ width: `${Math.max((r.frete / maxRankFrete) * 100, 2)}%` }}
                              />
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                              <span className="font-semibold text-foreground">{fmtBRL(r.frete)}</span>
                              <span>{fmtPct(r.pct)} do total</span>
                              <span>{fmtNum(r.ctes)} CT-es</span>
                              <span>{fmtNum(r.clientes_ativos)} clientes</span>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card className="border-border/60 shadow-sm">
                <div className="flex items-center gap-2 px-4 pt-4">
                  <Truck className="w-4 h-4 text-primary" />
                  <h3 className="text-sm font-semibold text-foreground">CIF x FOB</h3>
                </div>
                <CardContent className="pt-2">
                  {porTp.length === 0 ? (
                    <p className="py-12 text-center text-sm text-muted-foreground">Sem dados.</p>
                  ) : (
                    <>
                      <div style={{ width: '100%', height: 200 }}>
                        <ResponsiveContainer>
                          <PieChart>
                            <Pie
                              data={porTp}
                              dataKey="frete"
                              nameKey="label"
                              innerRadius={52}
                              outerRadius={82}
                              paddingAngle={3}
                              stroke="none"
                              style={{ cursor: 'pointer' }}
                              onClick={(d: any) => {
                                const it = d?.payload ?? d;
                                if (it?.tp) {
                                  abrirDrill('tp_frete', it.tp, `Tipo de frete — ${it.label ?? it.tp}`);
                                }
                              }}
                            >
                              {porTp.map((_, i) => (
                                <Cell key={i} fill={PALETTE[i % PALETTE.length]} />
                              ))}
                            </Pie>
                            <RechartsTooltip
                              contentStyle={tooltipStyle}
                              formatter={(value: any, name: any) => [fmtBRL(Number(value)), String(name)]}
                            />
                          </PieChart>
                        </ResponsiveContainer>
                      </div>
                      <div className="mt-1 space-y-1.5">
                        {porTp.map((t, i) => (
                          <div
                            key={t.tp}
                            role="button"
                            tabIndex={0}
                            className="flex items-center justify-between text-xs rounded-md px-1.5 py-1 cursor-pointer hover:bg-accent/40 transition-colors"
                            onClick={() => abrirDrill('tp_frete', t.tp, `Tipo de frete — ${t.label}`)}
                          >
                            <span className="flex items-center gap-2 text-foreground">
                              <span
                                className="w-2.5 h-2.5 rounded-sm"
                                style={{ backgroundColor: PALETTE[i % PALETTE.length] }}
                              />
                              {t.label}
                            </span>
                            <span className="text-muted-foreground">
                              <b className="text-foreground">{fmtBRL(t.frete)}</b> · {fmtNum(t.ctes)} CT-es
                            </span>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </CardContent>
              </Card>
            </div>

            {/* ================= TOP CLIENTES + UF + MAPA ================= */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
              <Card className="border-border/60 shadow-sm">
                <div className="flex items-center gap-2 px-4 pt-4">
                  <Users className="w-4 h-4 text-primary" />
                  <h3 className="text-sm font-semibold text-foreground">{visao === 'grupos' ? 'Top Grupos' : 'Top Clientes'}</h3>
                </div>
                <CardContent className="pt-3">
                  {topClientes.length === 0 ? (
                    <p className="py-12 text-center text-sm text-muted-foreground">Sem dados.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-[340px] overflow-y-auto pr-1">
                      {topClientes.slice(0, 12).map((c, i) => (
                        <div
                          key={c.cnpj}
                          role="button"
                          tabIndex={0}
                          className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-accent/40 cursor-pointer transition-colors"
                          onClick={() => abrirDrill('cliente', c.cnpj, `${visao === 'grupos' ? 'Grupo' : 'Cliente'} — ${c.nome}`)}
                        >
                          <span className="w-5 shrink-0 text-center text-[11px] font-bold text-muted-foreground">
                            {i + 1}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-semibold text-foreground">{c.nome}</p>
                            <p className="truncate text-[10px] text-muted-foreground">
                              {fmtCnpj(c.cnpj)}
                              {c.cidade ? ` · ${c.cidade}${c.uf ? '/' + c.uf : ''}` : ''}
                            </p>
                          </div>
                          <div className="shrink-0 text-right">
                            <p className="text-xs font-bold text-foreground">{fmtBRL(c.frete)}</p>
                            <p className="text-[10px] text-muted-foreground">{fmtNum(c.ctes)} CT-es</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card className="border-border/60 shadow-sm">
                <div className="flex items-center gap-2 px-4 pt-4">
                  <MapPin className="w-4 h-4 text-primary" />
                  <h3 className="text-sm font-semibold text-foreground">Frete por UF de Entrega</h3>
                </div>
                <CardContent className="pt-2">
                  {porUf.length === 0 ? (
                    <p className="py-12 text-center text-sm text-muted-foreground">Sem dados.</p>
                  ) : (
                    <div style={{ width: '100%', height: 340 }}>
                      <ResponsiveContainer>
                        <BarChart
                          data={porUf.slice(0, 10)}
                          layout="vertical"
                          margin={{ top: 4, right: 12, left: 4, bottom: 4 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke={isDark ? '#1e293b' : '#eef2f7'} />
                          <XAxis
                            type="number"
                            tick={{ fontSize: 10, fill: isDark ? '#94a3b8' : '#64748b' }}
                            tickLine={false}
                            axisLine={false}
                            tickFormatter={(v) => fmtNum(Number(v))}
                          />
                          <YAxis
                            type="category"
                            dataKey="uf"
                            tick={{ fontSize: 11, fill: isDark ? '#cbd5e1' : '#334155' }}
                            tickLine={false}
                            axisLine={false}
                            width={34}
                          />
                          <RechartsTooltip
                            contentStyle={tooltipStyle}
                            cursor={{ fill: isDark ? 'rgba(148,163,184,0.08)' : 'rgba(100,116,139,0.06)' }}
                            formatter={(value: any) => [fmtBRL(Number(value)), 'Frete']}
                          />
                          <Bar
                            dataKey="frete"
                            radius={[0, 4, 4, 0]}
                            maxBarSize={18}
                            style={{ cursor: 'pointer' }}
                            onClick={(d: any) => {
                              const it = d?.payload ?? d;
                              if (it?.uf) abrirDrill('uf', it.uf, `UF de entrega — ${it.uf}`);
                            }}
                          >
                            {porUf.slice(0, 10).map((_, i) => (
                              <Cell key={i} fill={PALETTE[i % PALETTE.length]} />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card className="border-border/60 shadow-sm overflow-hidden">
                <div className="flex items-center justify-between px-4 pt-4 pb-2">
                  <div className="flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-primary" />
                    <h3 className="text-sm font-semibold text-foreground">Incidência por UF de Entrega</h3>
                  </div>
                  <Badge variant="outline" className="text-[10px]">
                    {fmtNum(porUf.filter((u) => u.uf && u.uf !== '??').length)} UFs
                  </Badge>
                </div>
                <CardContent className="pt-0 px-0">
                  {porUf.length === 0 ? (
                    <p className="py-16 text-center text-sm text-muted-foreground px-4">
                      Sem frete no período.
                    </p>
                  ) : (
                    <>
                      <div
                        ref={mapaRef}
                        className="w-full min-w-0"
                        style={{ width: '100%', height: 300, minHeight: 300, zIndex: 1 }}
                      />
                      {mapError && (
                        <p className="px-4 pt-2 text-center text-xs text-rose-600 dark:text-rose-400">
                          {mapError}
                        </p>
                      )}
                      <div className="flex items-center justify-center gap-2 px-4 pt-2">
                        <span className="text-[10px] text-muted-foreground">Sem frete</span>
                        <div
                          className="h-2.5 w-32 overflow-hidden rounded-sm"
                          style={{ background: `linear-gradient(to right, #ffffff, ${ESCALA_UF.join(', ')})` }}
                        >
                        </div>
                        <span className="text-[10px] text-muted-foreground">Maior frete</span>
                      </div>
                      <p className="px-4 pb-3 pt-1 text-[10px] text-muted-foreground">
                        Cor indica o frete; os números indicam CT-es. Clique em uma UF para abrir a lista.
                      </p>
                    </>
                  )}
                </CardContent>
              </Card>
            </div>
          </>
        )}
          </TabsContent>

          {/* ================= ABA 2: MAPA DE COMISSIONAMENTO ================= */}
          <TabsContent value="comissao" className="space-y-4 mt-0">
            {comLoading ? (
              <div className="flex items-center justify-center py-24 text-muted-foreground">
                <Loader2 className="w-5 h-5 mr-2 animate-spin" /> Carregando comissões...
              </div>
            ) : comErro ? (
              <Card>
                <CardContent className="flex flex-col items-center gap-3 py-16 text-center text-muted-foreground">
                  <p>Não foi possível carregar as comissões do período selecionado.</p>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      comCacheKeyRef.current = '';
                      setComRetry((n) => n + 1);
                    }}
                  >
                    Tentar novamente
                  </Button>
                </CardContent>
              </Card>
            ) : (
              <Card className="border-border/60 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4">
                  <div className="flex items-center gap-2">
                    <Calculator className="w-4 h-4 text-primary" />
                    <h3 className="text-sm font-semibold text-foreground">Mapa de Comissionamento</h3>
                    <Badge variant="outline" className="text-[10px]">
                      {fmtNum(comOrdenados.length)} vendedores
                    </Badge>
                  </div>
                  <Button
                    size="sm"
                    className="h-8 gap-2"
                    onClick={() => setExportOpen(true)}
                    disabled={comOrdenados.length === 0}
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    Exportar Excel
                  </Button>
                </div>
                <CardContent className="pt-3">
                  <div className="mb-3 flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-800 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-200">
                    <Info className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                    <span>
                      Clique na linha de um vendedor — ou na linha de totalização — para ver os CT-es que
                      compõem a comissão.
                    </span>
                  </div>

                  {comOrdenados.length === 0 ? (
                    <p className="py-12 text-center text-sm text-muted-foreground">
                      Nenhuma comissão no período para os filtros selecionados.
                    </p>
                  ) : (
                    <>
                      <div className="rounded-lg border border-border/60 overflow-hidden">
                        <div className="overflow-x-auto">
                          <table className="w-full text-sm table-fixed">
                            <thead className="bg-muted/50 border-b border-border/60">
                              <tr className="text-xs font-semibold text-muted-foreground">
                                <th className="px-3 py-2 text-left w-[18%]">
                                  <button
                                    className="hover:text-foreground transition-colors"
                                    onClick={() => comToggleSort('login', 'asc')}
                                  >
                                    Login{comSortArrow('login')}
                                  </button>
                                </th>
                                <th className="px-3 py-2 text-left w-[32%]">
                                  <button
                                    className="hover:text-foreground transition-colors"
                                    onClick={() => comToggleSort('nome', 'asc')}
                                  >
                                    Nome{comSortArrow('nome')}
                                  </button>
                                </th>
                                <th className="px-3 py-2 text-right w-[10%]">
                                  <button
                                    className="hover:text-foreground transition-colors"
                                    onClick={() => comToggleSort('ctes', 'desc')}
                                  >
                                    Qtde CT-es{comSortArrow('ctes')}
                                  </button>
                                </th>
                                <th className="px-3 py-2 text-right w-[14%]">
                                  <button
                                    className="hover:text-foreground transition-colors"
                                    onClick={() => comToggleSort('frete', 'desc')}
                                  >
                                    Frete Total (R$){comSortArrow('frete')}
                                  </button>
                                </th>
                                <th className="px-3 py-2 text-right w-[14%]">
                                  <button
                                    className="hover:text-foreground transition-colors"
                                    onClick={() => comToggleSort('base_calculo', 'desc')}
                                  >
                                    Base de Cálculo (R$){comSortArrow('base_calculo')}
                                  </button>
                                </th>
                                <th className="px-3 py-2 text-right w-[12%]">
                                  <button
                                    className="hover:text-foreground transition-colors"
                                    onClick={() => comToggleSort('comissao', 'desc')}
                                  >
                                    Comissão{comSortArrow('comissao')}
                                  </button>
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border/60">
                              {comPaginaRows.map((v) => (
                                <tr
                                  key={v.login}
                                  className="cursor-pointer hover:bg-accent/40 transition-colors"
                                  onClick={() => abrirComissaoCtes(v.login, v.nome)}
                                >
                                  <td className="px-3 py-2 font-mono text-xs text-foreground truncate">
                                    {v.login}
                                  </td>
                                  <td className="px-3 py-2 text-foreground truncate">{v.nome || '—'}</td>
                                  <td className="px-3 py-2 text-right font-mono tabular-nums text-foreground">
                                    {fmtNum(v.ctes)}
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono tabular-nums text-foreground">
                                    {fmtBRL(v.frete)}
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono tabular-nums text-foreground">
                                    {fmtBRL(v.base_calculo)}
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                                    {fmtBRL(v.comissao)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                            <tfoot>
                              <tr
                                className="cursor-pointer border-t-2 border-border bg-muted/60 hover:bg-accent/50 transition-colors text-xs font-bold text-foreground"
                                onClick={() => abrirComissaoCtes(null, 'Todos os vendedores')}
                              >
                                <td className="px-3 py-2" colSpan={2}>
                                  TOTAL · {fmtNum(comOrdenados.length)} vendedores
                                </td>
                                <td className="px-3 py-2 text-right font-mono tabular-nums">
                                  {fmtNum(comTotais.ctes)}
                                </td>
                                <td className="px-3 py-2 text-right font-mono tabular-nums">
                                  {fmtBRL(comTotais.frete)}
                                </td>
                                <td className="px-3 py-2 text-right font-mono tabular-nums">
                                  {fmtBRL(comTotais.base_calculo)}
                                </td>
                                <td className="px-3 py-2 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                                  {fmtBRL(comTotais.comissao)}
                                </td>
                              </tr>
                            </tfoot>
                          </table>
                        </div>
                      </div>

                      {comTotalPaginas > 1 && (
                        <div className="mt-3 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                          <span>
                            {comInicio + 1}–
                            {Math.min(comInicio + COM_PER_PAGE, comOrdenados.length)} de{' '}
                            {fmtNum(comOrdenados.length)}
                          </span>
                          <div className="flex items-center gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-7 gap-1"
                              disabled={comPagina <= 1}
                              onClick={() => setComPagina((p) => Math.max(1, p - 1))}
                            >
                              <ChevronLeft className="w-3.5 h-3.5" /> Anterior
                            </Button>
                            <span>
                              Página {comPagina} / {comTotalPaginas}
                            </span>
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-7 gap-1"
                              disabled={comPagina >= comTotalPaginas}
                              onClick={() => setComPagina((p) => Math.min(comTotalPaginas, p + 1))}
                            >
                              Próxima <ChevronRight className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </CardContent>
              </Card>
            )}
          </TabsContent>
        </Tabs>
      </div>

      {/* ================= DIALOG: LISTA DE CT-es (drill-down) ================= */}
      <Dialog open={drillOpen} onOpenChange={setDrillOpen}>
        <DialogContent className="max-w-7xl h-[85vh] flex flex-col overflow-hidden bg-white dark:bg-slate-900">
          <DialogHeader className="shrink-0 pr-16">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <DialogTitle className="text-slate-900 dark:text-slate-100 truncate">
                  {drillTitulo || 'CT-es'}
                </DialogTitle>
                <DialogDescription className="text-slate-600 dark:text-slate-400">
                  Lista de CT-es que compõem o indicador. Clique em um CT-e para ver os detalhes.
                </DialogDescription>
              </div>
              {drillRows.length > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={exportarDrillCSV}
                  className="gap-2 shrink-0 dark:border-slate-700"
                >
                  <Download className="w-4 h-4" />
                  Exportar CSV
                </Button>
              )}
            </div>
          </DialogHeader>

          <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 flex-1 min-h-0 overflow-hidden flex flex-col">
              <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden relative">
                {drillLoading ? (
                  <div className="flex items-center justify-center py-20 text-slate-500 dark:text-slate-400">
                    <Loader2 className="w-5 h-5 mr-2 animate-spin" /> Carregando CT-es...
                  </div>
                ) : (
                  <table className="w-full text-sm table-fixed">
                    <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 z-10">
                      <tr className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                        <th className="px-3 py-2 text-left whitespace-nowrap w-[10%]">
                          <button
                            className="text-left hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
                            onClick={() => toggleSort('cte', 'desc')}
                          >
                            CT-e{sortArrow('cte')}
                          </button>
                        </th>
                        <th className="px-3 py-2 text-left whitespace-nowrap w-[8%]">
                          <button
                            className="text-left hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
                            onClick={() => toggleSort('data_emissao', 'desc')}
                          >
                            Emissão{sortArrow('data_emissao')}
                          </button>
                        </th>
                        <th className="px-3 py-2 text-left whitespace-nowrap w-[8%]">
                          <button
                            className="text-left hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
                            onClick={() => toggleSort('data_prev_ent', 'desc')}
                          >
                            Prev.{sortArrow('data_prev_ent')}
                          </button>
                        </th>
                        <th className="px-3 py-2 text-left whitespace-nowrap w-[8%]">
                          <button
                            className="text-left hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
                            onClick={() => toggleSort('data_entrega', 'desc')}
                          >
                            Entrega{sortArrow('data_entrega')}
                          </button>
                        </th>
                        <th className="px-3 py-2 text-left whitespace-nowrap w-[22%]">
                          <button
                            className="text-left hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
                            onClick={() => toggleSort('cliente', 'asc')}
                          >
                            Cliente{sortArrow('cliente')}
                          </button>
                        </th>
                        <th className="px-3 py-2 text-left whitespace-nowrap w-[13%]">
                          <button
                            className="text-left hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
                            onClick={() => toggleSort('cidade', 'asc')}
                          >
                            Cidade/UF{sortArrow('cidade')}
                          </button>
                        </th>
                        <th className="px-3 py-2 text-right whitespace-nowrap w-[7%]">
                          <button
                            className="text-right hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
                            onClick={() => toggleSort('peso', 'desc')}
                          >
                            Peso{sortArrow('peso')}
                          </button>
                        </th>
                        <th className="px-3 py-2 text-right whitespace-nowrap w-[6%]">
                          <button
                            className="text-right hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
                            onClick={() => toggleSort('volumes', 'desc')}
                          >
                            Vol.{sortArrow('volumes')}
                          </button>
                        </th>
                        <th className="px-3 py-2 text-right whitespace-nowrap w-[9%]">
                          <button
                            className="text-right hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
                            onClick={() => toggleSort('vlr_merc', 'desc')}
                          >
                            Vlr Merc.{sortArrow('vlr_merc')}
                          </button>
                        </th>
                        <th className="px-3 py-2 text-right whitespace-nowrap w-[9%]">
                          <button
                            className="text-right hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
                            onClick={() => toggleSort('vlr_frete', 'desc')}
                          >
                            Frete{sortArrow('vlr_frete')}
                          </button>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {drillSortedRows.length === 0 ? (
                        <tr>
                          <td colSpan={10} className="px-3 py-10 text-center text-slate-400 dark:text-slate-500">
                            Nenhum CT-e neste grupo.
                          </td>
                        </tr>
                      ) : (
                        drillSortedRows.map((r) => (
                          <tr
                            key={r.seq_cte}
                            className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
                            onClick={() => openCte(r)}
                          >
                            <td className="px-3 py-2 font-mono text-slate-800 dark:text-slate-200 whitespace-nowrap">
                              <span className="inline-flex items-center gap-1.5">
                                <Info className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                {fmtCte(r.ser_cte, r.nro_cte)}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-slate-600 dark:text-slate-300 whitespace-nowrap text-xs">
                              {fmtDateShort(r.data_emissao)}
                            </td>
                            <td className="px-3 py-2 text-slate-600 dark:text-slate-300 whitespace-nowrap text-xs">
                              {fmtDateShort(r.data_prev_ent)}
                            </td>
                            <td className="px-3 py-2 text-slate-600 dark:text-slate-300 whitespace-nowrap text-xs">
                              {fmtDateShort(r.data_entrega) || '—'}
                            </td>
                            <td className="px-3 py-2 min-w-0">
                              <p className="truncate text-slate-800 dark:text-slate-200 font-medium">
                                {r.nome_pag || '—'}
                              </p>
                              <p className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                                {fmtCnpj(r.cnpj_pag)}
                              </p>
                            </td>
                            <td className="px-3 py-2 text-slate-600 dark:text-slate-300 text-xs truncate">
                              {r.cidade_entrega || '—'}
                              {r.uf_entrega ? `/${r.uf_entrega}` : ''}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                              {fmtPeso(r.peso_real)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                              {fmtNum(r.qtde_vol)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                              {fmtBRL(r.vlr_merc)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                              {fmtBRL(r.vlr_frete)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                )}
              </div>
              {!drillLoading && drillRows.length > 0 && (
                <div className="shrink-0 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80">
                  <table className="w-full text-sm table-fixed">
                    <tbody>
                      <tr className="text-[10px] font-semibold text-slate-700 dark:text-slate-200">
                        <td className="px-3 py-2 whitespace-nowrap w-[10%]">
                          TOTAL · {fmtNum(drillTotais.ctes)}
                        </td>
                        <td className="px-3 py-2 w-[8%]" />
                        <td className="px-3 py-2 w-[8%]" />
                        <td className="px-3 py-2 w-[8%]" />
                        <td className="px-3 py-2 w-[22%]" />
                        <td className="px-3 py-2 w-[13%]" />
                        <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap w-[7%]">
                          {fmtPeso(drillTotais.peso)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap w-[6%]">
                          {fmtNum(drillTotais.volumes)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap w-[9%]">
                          {fmtBRL(drillTotais.merc)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap w-[9%]">
                          {fmtBRL(drillTotais.frete)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* ================= DIALOG: CT-es DA COMISSÃO ================= */}
      <Dialog open={comCteOpen} onOpenChange={setComCteOpen}>
        <DialogContent className="max-w-7xl w-[95vw] h-[85vh] flex flex-col overflow-hidden bg-white dark:bg-slate-900">
          <DialogHeader className="shrink-0 pr-16">
            <div className="min-w-0">
              <DialogTitle className="text-slate-900 dark:text-slate-100 truncate">
                {comCteTitulo || 'CT-es da comissão'}
              </DialogTitle>
              <DialogDescription className="text-slate-600 dark:text-slate-400">
                Documentos que compõem a comissão. Ordenados por cliente e CT-e.
              </DialogDescription>
            </div>
          </DialogHeader>

          <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 flex-1 min-h-0 overflow-hidden flex flex-col">
              <div className="flex-1 min-h-0 overflow-auto relative">
                {comCteLoading ? (
                  <div className="flex items-center justify-center py-20 text-slate-500 dark:text-slate-400">
                    <Loader2 className="w-5 h-5 mr-2 animate-spin" /> Carregando CT-es...
                  </div>
                ) : comCteRows.length === 0 ? (
                  <div className="flex items-center justify-center py-20 text-slate-400 dark:text-slate-500">
                    Nenhum CT-e encontrado para os filtros selecionados.
                  </div>
                ) : (
                  <table className="w-full min-w-[1050px] table-fixed text-sm">
                    <colgroup>
                      <col className="w-[16%]" />
                      <col className="w-[9%]" />
                      <col className="w-[7%]" />
                      <col className="w-[8%]" />
                      <col className="w-[8%]" />
                      <col className="w-[8%]" />
                      <col className="w-[8%]" />
                      <col className="w-[10%]" />
                      <col className="w-[10%]" />
                      <col className="w-[7%]" />
                      <col className="w-[9%]" />
                    </colgroup>
                    <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 z-10">
                      <tr className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                        <th className="px-2 py-2 text-left whitespace-nowrap">Cliente</th>
                        <th className="px-2 py-2 text-left whitespace-nowrap">CT-e</th>
                        <th className="px-2 py-2 text-left whitespace-nowrap">NF</th>
                        <th className="px-2 py-2 text-left whitespace-nowrap">Emissão</th>
                        <th className="px-2 py-2 text-left whitespace-nowrap">Entrega</th>
                        <th className="px-2 py-2 text-left whitespace-nowrap">Liquidação</th>
                        <th className="px-2 py-2 text-right whitespace-nowrap">Peso (Kg)</th>
                        <th className="px-2 py-2 text-right whitespace-nowrap">Frete</th>
                        <th className="px-2 py-2 text-right whitespace-nowrap">Base Calc.</th>
                        <th className="px-2 py-2 text-right whitespace-nowrap">% Com.</th>
                        <th className="px-2 py-2 text-right whitespace-nowrap">Vlr. Com.</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {comCteRows.map((r) => (
                        <tr
                          key={r.seq_cte}
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
                        >
                          <td className="px-2 py-2 text-slate-800 dark:text-slate-200 truncate">
                            {r.cliente_nome || '—'}
                          </td>
                          <td className="px-2 py-2 font-mono whitespace-nowrap text-slate-800 dark:text-slate-200">
                            <span className="inline-flex items-center gap-1.5">
                              {fmtCte(r.ser_cte, r.nro_cte)}
                              <button
                                type="button"
                                className="rounded p-0.5 text-indigo-500 transition-colors hover:bg-indigo-50 hover:text-indigo-700 dark:hover:bg-indigo-950/40 dark:hover:text-indigo-300"
                                onClick={() => abrirDetalheComissaoCte(r)}
                                title="Detalhes do CT-e"
                                aria-label={`Detalhes do CT-e ${fmtCte(r.ser_cte, r.nro_cte)}`}
                              >
                                <Info className="h-3.5 w-3.5" />
                              </button>
                            </span>
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap text-slate-600 dark:text-slate-300">
                            {r.nf || '—'}
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap text-slate-600 dark:text-slate-300">
                            {fmtDateShort(r.data_emissao) || '—'}
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap text-slate-600 dark:text-slate-300">
                            {fmtDateShort(r.data_entrega) || '—'}
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap text-slate-600 dark:text-slate-300">
                            {fmtDateShort(r.data_liquidacao) || '—'}
                          </td>
                          <td className="px-2 py-2 text-right font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                            {fmtPeso(r.peso_real)}
                          </td>
                          <td className="px-2 py-2 text-right font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                            {fmtBRL(r.vlr_frete)}
                          </td>
                          <td className="px-2 py-2 text-right font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                            {fmtBRL(r.base_calculo)}
                          </td>
                          <td className="px-2 py-2 text-right font-mono tabular-nums whitespace-nowrap text-slate-500 dark:text-slate-400">
                            {r.perc_com == null ? '—' : fmtPct(r.perc_com)}
                          </td>
                          <td className="px-2 py-2 text-right font-mono tabular-nums whitespace-nowrap font-semibold text-emerald-600 dark:text-emerald-400">
                            {fmtBRL(r.comissao)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
              {!comCteLoading && comCteRows.length > 0 && (
                <div className="shrink-0 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80 overflow-x-auto">
                  <table className="w-full min-w-[1050px] table-fixed text-sm">
                    <colgroup>
                      <col className="w-[16%]" />
                      <col className="w-[9%]" />
                      <col className="w-[7%]" />
                      <col className="w-[8%]" />
                      <col className="w-[8%]" />
                      <col className="w-[8%]" />
                      <col className="w-[8%]" />
                      <col className="w-[10%]" />
                      <col className="w-[10%]" />
                      <col className="w-[7%]" />
                      <col className="w-[9%]" />
                    </colgroup>
                    <tbody>
                      <tr className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        <td className="px-2 py-2 whitespace-nowrap">
                          TOTAL · {fmtNum(comCteTotais.ctes)} CT-es
                        </td>
                        <td className="px-2 py-2" colSpan={5} />
                        <td className="px-2 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                          {fmtPeso(comCteTotais.peso)}
                        </td>
                        <td className="px-2 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                          {fmtBRL(comCteTotais.frete)}
                        </td>
                        <td className="px-2 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                          {fmtBRL(comCteTotais.base_calculo)}
                        </td>
                        <td className="px-2 py-2" />
                        <td className="px-2 py-2 text-right font-mono tabular-nums whitespace-nowrap text-emerald-600 dark:text-emerald-400">
                          {fmtBRL(comCteTotais.comissao)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* ================= DIALOG: EXPORTAR COMISSÃO ================= */}
      <Dialog
        open={exportOpen}
        onOpenChange={(o) => {
          if (!exportando) setExportOpen(o);
        }}
      >
        <DialogContent className="max-w-md bg-white dark:bg-slate-900">
          <DialogHeader>
            <DialogTitle className="text-slate-900 dark:text-slate-100">
              Exportar planilha de comissão
            </DialogTitle>
            <DialogDescription className="text-slate-600 dark:text-slate-400">
              Escolha o formato da planilha Excel. As comissões respeitam os filtros aplicados.
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <button
              type="button"
              disabled={!!exportando}
              onClick={() => exportarComissao('sintetica')}
              className="flex flex-col items-start gap-1 rounded-lg border border-border/70 p-3 text-left transition-colors hover:border-primary hover:bg-accent/40 disabled:opacity-60"
            >
              <span className="flex items-center gap-2 text-sm font-semibold text-foreground">
                {exportando === 'sintetica' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <FileSpreadsheet className="w-4 h-4 text-primary" />
                )}
                Sintética
              </span>
              <span className="text-xs text-muted-foreground">
                Uma aba com os totais por vendedor.
              </span>
            </button>
            <button
              type="button"
              disabled={!!exportando}
              onClick={() => exportarComissao('analitica')}
              className="flex flex-col items-start gap-1 rounded-lg border border-border/70 p-3 text-left transition-colors hover:border-primary hover:bg-accent/40 disabled:opacity-60"
            >
              <span className="flex items-center gap-2 text-sm font-semibold text-foreground">
                {exportando === 'analitica' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <FileSpreadsheet className="w-4 h-4 text-primary" />
                )}
                Analítica
              </span>
              <span className="text-xs text-muted-foreground">
                Uma aba por vendedor com os CT-es da comissão.
              </span>
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ================= DIALOG: DETALHES DO CT-e ================= */}
      <CteDetalhesDialog
        cte={cteDialogData}
        open={cteDialogOpen && !!cteDialogData}
        onOpenChange={(o) => {
          setCteDialogOpen(o);
          if (!o) setCteDialogData(null);
        }}
      >
        <span />
      </CteDetalhesDialog>
    </DashboardLayout>
  );
}

// ============================================================
// KPI CARD
// ============================================================
function KpiCard({
  titulo,
  valor,
  sub,
  icon,
  accent,
  onClick,
}: {
  titulo: string;
  valor: string;
  sub?: string;
  icon: React.ReactNode;
  accent: string;
  onClick?: () => void;
}) {
  return (
    <Card
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onClick={onClick}
      className={`relative overflow-hidden border-border/60 shadow-sm bg-gradient-to-br ${accent} ${
        onClick ? 'cursor-pointer hover:shadow-md transition-shadow' : ''
      }`}
    >
      <CardContent className="p-3.5">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            {titulo}
          </span>
          <span className="opacity-80">{icon}</span>
        </div>
        <div className="text-lg xl:text-xl font-bold leading-tight text-foreground break-words">
          {valor}
        </div>
        {sub && <div className="text-[11px] text-muted-foreground mt-0.5 truncate">{sub}</div>}
      </CardContent>
    </Card>
  );
}

export default BIComercial;
