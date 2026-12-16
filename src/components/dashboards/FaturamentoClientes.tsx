import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AreaChart,
  Area,
  Bar,
  BarChart,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
  Cell,
  PieChart,
  Pie,
  Legend,
} from 'recharts';
import {
  Award,
  Check,
  ChevronDown,
  ChevronRight,
  FileDown,
  Filter,
  Info,
  Loader2,
  Calculator,
  Package,
  Search,
  TrendingUp,
  Truck,
  Users,
  Wallet,
  Weight,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../contexts/AuthContext';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useTheme } from '../ThemeProvider';
import { ENVIRONMENT } from '../../config/environment';
import { apiFetch } from '../../utils/apiUtils';
import { formatCteComDv } from '../../utils/cteUtils';
import { CteDetalhesDialog, type CteDetalhesData } from './CteDetalhesDialog';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Badge } from '../ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '../ui/dialog';
import { FilterSelectUnidadeOrdered } from '../cadastros/FilterSelectUnidadeOrdered';
import { FilterSelectVendedor } from '../relatorios/FilterSelectVendedor';
import { Switch } from '../ui/switch';
import { uploadClienteLogo } from '../../services/clientesService';

function getMesAtualFechadoPeriod() {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  const last  = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  const fmt = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { inicio: fmt(first), fim: fmt(last) };
}

function formatPeriodDisplay(inicio: string, fim: string): string {
  if (!inicio && !fim) return '';
  const MONTHS = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
  const p = (s: string) => { const [y,m,d] = s.split('-'); return { year: +y, month: +m, day: +d }; };
  const s = p(inicio); const e = p(fim);
  if (s.month === e.month && s.year === e.year) return `${MONTHS[s.month-1]} ${s.year}`;
  if (s.year === e.year) return `${MONTHS[s.month-1]} – ${MONTHS[e.month-1]} ${s.year}`;
  return `${MONTHS[s.month-1]} ${s.year} – ${MONTHS[e.month-1]} ${e.year}`;
}

function fmtBRL(v: number) {
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2 });
}
function fmtBRLCompact(v: number) {
  if (v >= 1_000_000) return 'R$ ' + (v / 1_000_000).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' M';
  return fmtBRL(v);
}
function fmtNum(v: number) {
  return v.toLocaleString('pt-BR');
}
function fmtKg(v: number) {
  if (v >= 1000) return (v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' t';
  return v.toLocaleString('pt-BR', { maximumFractionDigits: 0 }) + ' kg';
}

const PALETTE = [
  '#6366f1','#3b82f6','#06b6d4','#10b981','#f59e0b',
  '#ef4444','#8b5cf6','#ec4899','#14b8a6','#f97316',
];

interface Filters {
  periodoEmissaoInicio: string;
  periodoEmissaoFim: string;
  tpFrete: string;
  siglaEmit: string[];
  siglaDest: string[];
  cnpjsPagadores: string[];
  topN: 10 | 20;
  vendedorLogin: string;
}

interface ClienteRanking {
  cnpj: string;
  nome: string;
  qtde_ctes: number;
  total_frete: number;
  total_custos?: number;
  total_resultado?: number;
  total_merc: number;
  total_peso: number;
  total_volumes: number;
  ticket_medio: number;
  qtde_cif: number;
  qtde_fob: number;
  is_grupo?: boolean;
  meta_mensal?: number;
  meta_periodo?: number;
  pct_meta?: number;
  estimativa_frete?: number;
}

type PdfClienteItem = {
  rank: number;
  cnpj: string;
  nome: string;
  qtde_ctes: number;
  total_frete: number;
  is_grupo: boolean;
  logo_url: string | null;
  uploading: boolean;
};

interface Totais {
  qtde_ctes: number;
  total_frete: number;
  meta_mensal?: number;
  meta_periodo?: number;
  pct_meta?: number;
  estimativa_frete?: number;
  total_custos?: number;
  total_resultado?: number;
  custo_seguro?: number;
  custo_icms?: number;
  custo_pis_cofins?: number;
  custo_gris?: number;
  custo_pedagio?: number;
  custo_expedicao?: number;
  custo_transferencia?: number;
  custo_transbordo?: number;
  custo_vendedor?: number;
  custo_recepcao?: number;
  custo_desp_div?: number;
  custo_transferencia_real?: number;
  total_merc: number;
  total_peso: number;
  total_volumes: number;
  qtde_clientes: number;
  qtde_cif?: number;
  qtde_fob?: number;
}

interface EvolucaoMes {
  mes: string;
  mes_label: string;
  total_frete: number;
  total_custos?: number;
  total_resultado?: number;
  custo_seguro?: number;
  custo_icms?: number;
  custo_pis_cofins?: number;
  custo_gris?: number;
  custo_pedagio?: number;
  custo_expedicao?: number;
  custo_transferencia?: number;
  custo_transbordo?: number;
  custo_vendedor?: number;
  custo_recepcao?: number;
  custo_desp_div?: number;
  custo_transferencia_real?: number;
  qtde_ctes: number;
}

interface UnidadeFat {
  sigla: string;
  total_frete: number;
  total_custos?: number;
  total_resultado?: number;
  qtde_ctes: number;
  meta_mensal?: number;
  meta_periodo?: number;
  pct_meta?: number;
  estimativa_frete?: number;
}

interface ClienteOpcao {
  cnpj: string;
  nome: string;
  total_frete: number;
  total_custos?: number;
  total_resultado?: number;
}

export function FaturamentoClientes() {
  const { user, clientConfig } = useAuth();
  const { theme } = useTheme();
  usePageTitle('Resultado de Clientes');

  // ✅ Se o login do usuário for um vendedor, o filtro de vendedor vem preenchido e bloqueado
  const usuarioEhVendedorLogado = !!user?.is_vendedor;
  const vendedorLoginLogado = String(user?.username || '');

  const defaultPeriod = getMesAtualFechadoPeriod();
  const userUnit = user?.unidade_atual || user?.unidade;

  const [filters, setFilters] = useState<Filters>({
    periodoEmissaoInicio: defaultPeriod.inicio,
    periodoEmissaoFim: defaultPeriod.fim,
    tpFrete: '',
    siglaEmit: userUnit && userUnit !== 'MTZ' ? [userUnit] : [],
    siglaDest: [],
    cnpjsPagadores: [],
    topN: 10,
    vendedorLogin: usuarioEhVendedorLogado ? vendedorLoginLogado : '',
  });
  const [tempFilters, setTempFilters] = useState<Filters>(filters);
  const [showFilters, setShowFilters] = useState(false);

  const [clientes, setClientes] = useState<ClienteRanking[]>([]);
  const [totais, setTotais] = useState<Totais | null>(null);
  const [totaisSelecionados, setTotaisSelecionados] = useState<Totais | null>(null);
  const [evolucao, setEvolucao] = useState<EvolucaoMes[]>([]);
  const [evolucaoSelecionados, setEvolucaoSelecionados] = useState<EvolucaoMes[]>([]);
  const [unidades, setUnidades] = useState<UnidadeFat[]>([]);
  const [evolClientes, setEvolClientes] = useState<any[]>([]);
  const [evolClientesKeys, setEvolClientesKeys] = useState<Record<string, string>>({});
  const [evolUnidades, setEvolUnidades] = useState<any[]>([]);
  const [evolUnidadesKeys, setEvolUnidadesKeys] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [groupBy, setGroupBy] = useState<'grupos' | 'clientes'>('grupos');

  const [clienteDialogOpen, setClienteDialogOpen] = useState(false);
  const [clienteOpcoes, setClienteOpcoes] = useState<ClienteOpcao[]>([]);
  const [clienteSearch, setClienteSearch] = useState('');
  const [loadingClientes, setLoadingClientes] = useState(false);
  const [clientesSelecionados, setClientesSelecionados] = useState<ClienteOpcao[]>([]);
  const searchTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [cteDialogOpen, setCteDialogOpen] = useState(false);
  const [cteDialogTitulo, setCteDialogTitulo] = useState('');
  const [cteDialogLista, setCteDialogLista] = useState<any[]>([]);
  const [cteDialogTotais, setCteDialogTotais] = useState<any>(null);
  const [loadingCtes, setLoadingCtes] = useState(false);
  const [cteDetalhe, setCteDetalhe] = useState<CteDetalhesData | null>(null);
  const [cteDetalheOpen, setCteDetalheOpen] = useState(false);
  const [cteDialogPage, setCteDialogPage] = useState(1);
  const [cteDialogSort, setCteDialogSort] = useState<{ key: string; dir: 'asc' | 'desc' }>({ key: 'data_emissao', dir: 'desc' });

  const [pdfDialogOpen, setPdfDialogOpen] = useState(false);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfGenerating, setPdfGenerating] = useState(false);
  const [pdfItems, setPdfItems] = useState<PdfClienteItem[]>([]);
  const [pdfShowQtdCtes, setPdfShowQtdCtes] = useState(true);
  const [pdfShowFaturamento, setPdfShowFaturamento] = useState(true);

  const [metaClientesOpen, setMetaClientesOpen] = useState(false);
  const [metaClientesSearch, setMetaClientesSearch] = useState('');
  const [metaClientesOnlyWithMeta, setMetaClientesOnlyWithMeta] = useState(false);
  const [metaClientesLoading, setMetaClientesLoading] = useState(false);
  const [metaClientesItems, setMetaClientesItems] = useState<any[]>([]);
  const [metaClientesDraft, setMetaClientesDraft] = useState<Record<string, string>>({});

  const [metaUnidadesOpen, setMetaUnidadesOpen] = useState(false);
  const [metaUnidadesSearch, setMetaUnidadesSearch] = useState('');
  const [metaUnidadesOnlyWithMeta, setMetaUnidadesOnlyWithMeta] = useState(false);
  const [metaUnidadesLoading, setMetaUnidadesLoading] = useState(false);
  const [metaUnidadesItems, setMetaUnidadesItems] = useState<any[]>([]);
  const [metaUnidadesDraft, setMetaUnidadesDraft] = useState<Record<string, string>>({});

  const parseNumBR = (v: string): number => {
    let s = String(v ?? '').trim();
    if (!s) return 0;
    s = s.replace(/[^\d,.\-]/g, '');
    if (!s) return 0;
    const hasComma = s.includes(',');
    if (hasComma) s = s.replace(/\./g, '').replace(',', '.');
    const n = Number(s);
    return Number.isFinite(n) ? n : 0;
  };

  const resolveLogoUrlAbs = (url: string) => {
    if (!url) return '';
    if (/^https?:\/\//i.test(url)) return url;
    if (/^\/\//.test(url)) return `https:${url}`;
    if (/^www\./i.test(url)) return `https://${url}`;
    if (/^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(url)) return `https://${url}`;
    const p = url.startsWith('/') ? url : `/${url}`;
    return `${window.location.origin}${p}`;
  };

  const fetchClienteLogoUrl = async (cnpj: string): Promise<string | null> => {
    const res = await apiFetch(
      `${ENVIRONMENT.apiBaseUrl}/clientes/logo_get.php`,
      { method: 'POST', body: JSON.stringify({ cnpj }) },
      true
    );
    if (!res?.success) return null;
    return res.url ? resolveLogoUrlAbs(res.url) : null;
  };

  const abrirPdfDialog = useCallback(async () => {
    if (!clientes.length) {
      toast.error('Não há clientes ranqueados para gerar o PDF.');
      return;
    }

    setPdfShowQtdCtes(true);
    setPdfShowFaturamento(true);
    setPdfDialogOpen(true);
    setPdfLoading(true);

    const baseItems: PdfClienteItem[] = clientes.map((c, i) => ({
      rank: i + 1,
      cnpj: c.cnpj,
      nome: c.nome,
      qtde_ctes: c.qtde_ctes,
      total_frete: c.total_frete,
      is_grupo: !!c.is_grupo,
      logo_url: null,
      uploading: false,
    }));
    setPdfItems(baseItems);

    try {
      const urls = await Promise.all(baseItems.map(i => fetchClienteLogoUrl(i.cnpj)));
      setPdfItems(prev => prev.map((it, idx) => ({ ...it, logo_url: urls[idx] })));
    } catch {
      setPdfItems(prev => prev);
    } finally {
      setPdfLoading(false);
    }
  }, [clientes]);

  const handleUploadLogoFromDialog = async (cnpj: string, file: File) => {
    setPdfItems(prev => prev.map(i => i.cnpj === cnpj ? { ...i, uploading: true } : i));
    try {
      const res = await uploadClienteLogo(cnpj, file);
      if (!res?.success) {
        toast.error(res?.message || 'Erro ao enviar logo.');
        return;
      }
      const url = res.url ? resolveLogoUrlAbs(res.url) : await fetchClienteLogoUrl(cnpj);
      setPdfItems(prev => prev.map(i => i.cnpj === cnpj ? { ...i, logo_url: url || null } : i));
      if (res.warning) toast.info(res.warning);
      toast.success('Logo enviada.');
    } catch (e: any) {
      toast.error(e?.message || 'Erro ao enviar logo.');
    } finally {
      setPdfItems(prev => prev.map(i => i.cnpj === cnpj ? { ...i, uploading: false } : i));
    }
  };

  const gerarPdfRanking = async () => {
    if (!pdfItems.length) {
      toast.error('Não há clientes na lista do PDF.');
      return;
    }

    const semLogo = pdfItems.filter(i => !i.logo_url);
    if (semLogo.length > 0) {
      const ok = confirm(
        `Existem ${semLogo.length} cliente(s) sem logo. Deseja gerar o PDF mesmo assim?\n\n` +
        `Nesses casos, o documento mostrará o nome do cliente estilizado no lugar da logo.`
      );
      if (!ok) return;
    }

    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      toast.error('Não foi possível abrir a janela do PDF.');
      return;
    }

    setPdfGenerating(true);
    try {
      printWindow.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Gerando PDF...</title></head><body style="font-family:Arial,sans-serif;padding:20px;">Gerando documento...</body></html>`);
      printWindow.document.close();

      const nomeEmpresa = user?.client_name || 'Transportadora';
      const logoEmpresaUrl = clientConfig?.theme?.logo_light ? resolveLogoUrlAbs(clientConfig.theme.logo_light) : '';
      const itensComLogo = pdfItems;

      const periodo = formatPeriodDisplay(filters.periodoEmissaoInicio, filters.periodoEmissaoFim) || 'Sem período';
      const agora = new Date().toLocaleString('pt-BR');
      const titulo = groupBy === 'grupos' ? 'RANKING DE GRUPOS (FATURAMENTO)' : 'RANKING DE CLIENTES (FATURAMENTO)';
      const recorteLabel = filters.cnpjsPagadores.length > 0 ? `Selecionados (${filters.cnpjsPagadores.length})` : `Top ${filters.topN}`;
      const listLayout = pdfItems.length > 10;
      const cols = listLayout ? 1 : 5;

      const gridHtml = itensComLogo.map((it) => {
        const metaParts: string[] = [];
        if (pdfShowQtdCtes) metaParts.push(`<span class="chip">${it.qtde_ctes} CT-es</span>`);
        if (pdfShowFaturamento) metaParts.push(`<span class="chip">${fmtBRL(it.total_frete)}</span>`);
        const meta = metaParts.length ? `<div class="meta">${metaParts.join('')}</div>` : '';

        const logo = it.logo_url
          ? `<img class="logo-img" src="${it.logo_url}" alt="Logo" />`
          : `<div class="logo-text">${it.nome || '-'}</div>`;

        return `
          <div class="card">
            <div class="rank">#${it.rank}</div>
            <div class="logo-box">${logo}</div>
            <div class="name" title="${(it.nome || '').replace(/"/g, '&quot;')}">${it.nome || '-'}</div>
            ${meta}
          </div>
        `;
      }).join('');

      const listHeaderCols = `
        <th class="col-rank">#</th>
        <th class="col-logo">Logo</th>
        <th class="col-name">Cliente</th>
        ${pdfShowQtdCtes ? `<th class="col-num">CT-es</th>` : ''}
        ${pdfShowFaturamento ? `<th class="col-num">Faturamento</th>` : ''}
      `;

      const listRows = itensComLogo.map((it) => {
        const logo = it.logo_url
          ? `<img class="logo-img" src="${it.logo_url}" alt="Logo" />`
          : `<div class="logo-text">${it.nome || '-'}</div>`;
        return `
          <tr>
            <td class="col-rank"><span class="rank-pill">${it.rank}</span></td>
            <td class="col-logo"><div class="logo-box">${logo}</div></td>
            <td class="col-name"><div class="name">${it.nome || '-'}</div></td>
            ${pdfShowQtdCtes ? `<td class="col-num">${fmtNum(it.qtde_ctes)}</td>` : ''}
            ${pdfShowFaturamento ? `<td class="col-num">${fmtBRL(it.total_frete)}</td>` : ''}
          </tr>
        `;
      }).join('');

      const html = `
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="UTF-8" />
          <title>${titulo}</title>
          <style>
            @page { size: ${listLayout ? 'A4' : 'A4 landscape'}; margin: ${listLayout ? '12mm' : '10mm'}; }
            * { box-sizing: border-box; }
            body { font-family: Arial, sans-serif; color: #0f172a; font-size: ${listLayout ? '9pt' : '8.7pt'}; }
            .header { display:flex; align-items:center; justify-content:space-between; border-bottom: 3px solid #4f46e5; padding-bottom: ${listLayout ? '10px' : '8px'}; margin-bottom: ${listLayout ? '12px' : '10px'}; }
            .header-left { display:flex; align-items:center; gap: 12px; }
            .logo-empresa { width: 160px; height: 44px; object-fit: contain; }
            .logo-empresa-text { font-size: 13pt; font-weight: 800; color: #1e3a8a; max-width: 260px; }
            .header-info h1 { font-size: 13pt; margin: 0; color: #111827; letter-spacing: 0.3px; }
            .header-info p { margin: 2px 0 0 0; font-size: 8.5pt; color: #475569; }
            .filters { display:flex; justify-content:space-between; gap: 10px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: ${listLayout ? '8px 10px' : '6px 10px'}; margin-bottom: ${listLayout ? '12px' : '10px'}; font-size: 8.5pt; color: #334155; }
            .filters strong { color: #0f172a; }
            .grid { display:grid; grid-template-columns: repeat(${cols}, 1fr); gap: 8px; }
            .card { border: 1px solid #e2e8f0; border-radius: 14px; padding: 7px; background: #ffffff; box-shadow: 0 1px 0 rgba(15,23,42,0.04); break-inside: avoid; }
            .rank { font-size: 9pt; font-weight: 900; color: #4f46e5; margin-bottom: 5px; }
            .logo-box { width: 100%; height: ${listLayout ? '34px' : '52px'}; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 12px; display:flex; align-items:center; justify-content:center; padding: 6px; overflow:hidden; }
            .logo-img { max-width: 100%; max-height: 100%; object-fit: contain; }
            .logo-text { font-size: 8.5pt; font-weight: 900; color: #0f172a; text-align: center; line-height: 1.05; }
            .name { margin-top: ${listLayout ? '0' : '6px'}; font-size: ${listLayout ? '9pt' : '9pt'}; font-weight: 800; color: #0f172a; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
            .meta { margin-top: 4px; display:flex; gap: 6px; flex-wrap: wrap; }
            .chip { font-size: 8.2pt; background: #eef2ff; color: #3730a3; border: 1px solid #c7d2fe; padding: 2px 8px; border-radius: 999px; }
            table { width: 100%; border-collapse: collapse; }
            thead th { text-align: left; font-size: 8pt; text-transform: uppercase; letter-spacing: 0.3px; color: #64748b; padding: 6px 6px; border-bottom: 1px solid #e2e8f0; }
            tbody td { padding: 6px 6px; border-bottom: 1px solid #f1f5f9; vertical-align: middle; }
            .col-rank { width: 42px; }
            .col-logo { width: 72px; }
            .col-num { width: 110px; text-align: right; font-variant-numeric: tabular-nums; }
            .rank-pill { display:inline-flex; align-items:center; justify-content:center; width: 26px; height: 26px; border-radius: 999px; background: #4f46e5; color: #fff; font-weight: 800; font-size: 9pt; }
            @media print {
              .no-print { display: none !important; }
            }
          </style>
        </head>
        <body>
          <div class="header">
            <div class="header-left">
              ${logoEmpresaUrl
                ? `<img src="${logoEmpresaUrl}" class="logo-empresa" onerror="this.style.display='none'; document.getElementById('logoEmpresaText').style.display='block';" />
                   <div id="logoEmpresaText" class="logo-empresa-text" style="display:none;">${nomeEmpresa}</div>`
                : `<div class="logo-empresa-text">${nomeEmpresa}</div>`
              }
              <div class="header-info">
                <h1>${titulo}</h1>
                <p>${groupBy === 'grupos' ? 'Visão por grupo (logo do CNPJ principal)' : 'Visão por cliente pagador'}</p>
              </div>
            </div>
            <div class="header-info" style="text-align:right">
              <p><strong>${recorteLabel}</strong></p>
              <p>${agora}</p>
            </div>
          </div>

          <div class="filters">
            <div><strong>Período:</strong> ${periodo}</div>
            <div><strong>Unidade(s):</strong> ${filters.siglaEmit?.length ? filters.siglaEmit.join(', ') : 'Todas'}</div>
            <div><strong>Destino(s):</strong> ${filters.siglaDest?.length ? filters.siglaDest.join(', ') : 'Todos'}</div>
          </div>

          ${listLayout ? `
            <table>
              <thead>
                <tr>${listHeaderCols}</tr>
              </thead>
              <tbody>
                ${listRows}
              </tbody>
            </table>
          ` : `
            <div class="grid">
              ${gridHtml}
            </div>
          `}

          <div class="no-print" style="margin-top:16px; font-size:10pt; color:#475569;">
            Dica: use “Salvar como PDF” na janela de impressão.
          </div>

          <script>
            function waitForImages(maxWaitMs) {
              var start = Date.now();
              var imgs = Array.prototype.slice.call(document.images || []);
              if (!imgs.length) return Promise.resolve();
              return new Promise(function(resolve) {
                var done = false;
                function finish() {
                  if (done) return;
                  done = true;
                  resolve();
                }
                var remaining = 0;
                function oneDone() {
                  remaining--;
                  if (remaining <= 0) finish();
                }
                imgs.forEach(function(img) {
                  if (img.complete) return;
                  remaining++;
                  img.addEventListener('load', oneDone, { once: true });
                  img.addEventListener('error', oneDone, { once: true });
                });
                if (remaining <= 0) return finish();
                (function tick() {
                  if (Date.now() - start >= maxWaitMs) return finish();
                  setTimeout(tick, 50);
                })();
              });
            }

            window.onload = function () {
              waitForImages(2000).then(function() {
                setTimeout(function(){ window.print(); }, 50);
              });
            };
          </script>
        </body>
      </html>
    `;

      printWindow.document.open();
      printWindow.document.write(html);
      printWindow.document.close();
    } catch (e: any) {
      toast.error(e?.message || 'Erro ao gerar PDF.');
      try { printWindow.close(); } catch {}
    } finally {
      setPdfGenerating(false);
    }
  };

  const carregarDados = useCallback(async (f: Filters, gb: 'grupos' | 'clientes' = 'grupos') => {
    setLoading(true);
    try {
      const response = await apiFetch(
        `${ENVIRONMENT.apiBaseUrl}/dashboards/faturamento-clientes/get_dados.php`,
        { method: 'POST', body: JSON.stringify({ filters: f, groupBy: gb }) },
        true
      );
      if (response.success) {
        setClientes(response.data.clientes || []);
        setTotais(response.data.totais || null);
        setTotaisSelecionados(response.data.totais_selecionados || null);
        setEvolucao(response.data.evolucao || []);
        setEvolucaoSelecionados(response.data.evolucao_selecionados || []);
        setUnidades(response.data.unidades || []);
        setEvolClientes(response.data.evol_clientes || []);
        setEvolClientesKeys(response.data.evol_clientes_keys || {});
        setEvolUnidades(response.data.evol_unidades || []);
        setEvolUnidadesKeys(response.data.evol_unidades_keys || []);
      } else {
        toast.error(response.message || 'Erro ao carregar dados');
      }
    } catch (e: any) {
      toast.error(e.message || 'Erro ao carregar dados');
    } finally {
      setLoading(false);
    }
  }, []);

  const carregarMetasClientes = useCallback(async () => {
    setMetaClientesLoading(true);
    try {
      const r = await apiFetch(
        `${ENVIRONMENT.apiBaseUrl}/dashboards/faturamento-clientes/metas_clientes_list.php`,
        { method: 'POST', body: JSON.stringify({ search: metaClientesSearch, onlyWithMeta: metaClientesOnlyWithMeta }) },
        true
      );
      if (!r?.success) {
        toast.error(r?.message || 'Erro ao carregar metas de clientes');
        setMetaClientesItems([]);
        setMetaClientesDraft({});
        return;
      }
      const items = Array.isArray(r.items) ? r.items : [];
      setMetaClientesItems(items);
      setMetaClientesDraft(() => {
        const next: Record<string, string> = {};
        for (const it of items) {
          const cnpj = String(it?.cnpj ?? '');
          const m = Number(it?.meta_mensal ?? 0) || 0;
          next[cnpj] = m > 0 ? m.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '';
        }
        return next;
      });
    } catch (e: any) {
      toast.error(e?.message || 'Erro ao carregar metas de clientes');
      setMetaClientesItems([]);
      setMetaClientesDraft({});
    } finally {
      setMetaClientesLoading(false);
    }
  }, [metaClientesSearch, metaClientesOnlyWithMeta]);

  const salvarMetaCliente = useCallback(async (cnpj: string, raw: string) => {
    const meta = parseNumBR(raw);
    try {
      const r = await apiFetch(
        `${ENVIRONMENT.apiBaseUrl}/dashboards/faturamento-clientes/meta_cliente_set.php`,
        { method: 'POST', body: JSON.stringify({ cnpj, meta_mensal: meta > 0 ? meta : null }) },
        true
      );
      if (!r?.success) {
        toast.error(r?.message || 'Erro ao salvar meta');
        return;
      }
      toast.success('Meta salva.');
      await carregarMetasClientes();
      await carregarDados(filters, groupBy);
    } catch (e: any) {
      toast.error(e?.message || 'Erro ao salvar meta');
    }
  }, [carregarMetasClientes, carregarDados, filters, groupBy]);

  const carregarMetasUnidades = useCallback(async () => {
    setMetaUnidadesLoading(true);
    try {
      const r = await apiFetch(
        `${ENVIRONMENT.apiBaseUrl}/dashboards/faturamento-clientes/metas_unidades_list.php`,
        { method: 'POST', body: JSON.stringify({ search: metaUnidadesSearch, onlyWithMeta: metaUnidadesOnlyWithMeta }) },
        true
      );
      if (!r?.success) {
        toast.error(r?.message || 'Erro ao carregar metas de unidades');
        setMetaUnidadesItems([]);
        setMetaUnidadesDraft({});
        return;
      }
      const items = Array.isArray(r.items) ? r.items : [];
      setMetaUnidadesItems(items);
      setMetaUnidadesDraft(() => {
        const next: Record<string, string> = {};
        for (const it of items) {
          const sigla = String(it?.sigla ?? '');
          const m = Number(it?.meta_mensal ?? 0) || 0;
          next[sigla] = m > 0 ? m.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '';
        }
        return next;
      });
    } catch (e: any) {
      toast.error(e?.message || 'Erro ao carregar metas de unidades');
      setMetaUnidadesItems([]);
      setMetaUnidadesDraft({});
    } finally {
      setMetaUnidadesLoading(false);
    }
  }, [metaUnidadesSearch, metaUnidadesOnlyWithMeta]);

  const salvarMetaUnidade = useCallback(async (sigla: string, raw: string) => {
    const meta = parseNumBR(raw);
    try {
      const r = await apiFetch(
        `${ENVIRONMENT.apiBaseUrl}/dashboards/faturamento-clientes/meta_unidade_set.php`,
        { method: 'POST', body: JSON.stringify({ sigla, meta_mensal: meta > 0 ? meta : null }) },
        true
      );
      if (!r?.success) {
        toast.error(r?.message || 'Erro ao salvar meta');
        return;
      }
      toast.success('Meta salva.');
      await carregarMetasUnidades();
      await carregarDados(filters, groupBy);
    } catch (e: any) {
      toast.error(e?.message || 'Erro ao salvar meta');
    }
  }, [carregarMetasUnidades, carregarDados, filters, groupBy]);

  useEffect(() => {
    carregarDados(filters, groupBy);
  }, [filters, groupBy]);

  const cteDialogListaRef = useRef<any[]>([]);
  const cteDialogTituloRef = useRef<string>('');
  const cteDialogRequestRef = useRef<any>(null);

  const exportarCteCSV = async () => {
    const req = cteDialogRequestRef.current;
    const titulo = cteDialogTituloRef.current;
    if (!req) return;
    const loadingId = toast.loading('Gerando CSV (sem limite)...');
    try {
      const response = await apiFetch(
        `${ENVIRONMENT.apiBaseUrl}/dashboards/faturamento-clientes/get_ctes.php`,
        { method: 'POST', body: JSON.stringify({ ...req, export_csv: true }) },
        true
      );
      if (!response?.success) {
        toast.dismiss(loadingId);
        toast.error(response?.message || 'Erro ao exportar CSV');
        return;
      }
      const lista = response.data?.ctes || [];
      if (!lista.length) {
        toast.dismiss(loadingId);
        toast.warning('Nenhum CT-e para exportar.');
        return;
      }
      const header = ['CT-e', 'Emissão', 'Pagador', 'Destinatário', 'Unidade', 'Vlr.Merc', 'Peso(kg)', 'Volumes', 'Frete', 'Custos', 'Resultado'];
      const rows = lista.map((c: any) => [
        formatCteComDv(c.ser_cte ?? '', c.nro_cte ?? 0),
        c.data_emissao,
        `"${(c.nome_pag || '').replace(/"/g, '""')}"`,
        `"${(c.nome_dest || '').replace(/"/g, '""')}"`,
        c.sigla_emit || '',
        Number(c.vlr_merc ?? 0).toFixed(2).replace('.', ','),
        Number(c.peso_real ?? 0).toFixed(2).replace('.', ','),
        Number(c.qtde_vol ?? 0),
        Number(c.vlr_frete ?? 0).toFixed(2).replace('.', ','),
        (Number(c.total_custos ?? 0) || 0).toFixed(2).replace('.', ','),
        (Number(c.resultado ?? 0) || 0).toFixed(2).replace('.', ','),
      ]);
      const csv = [header.join(';'), ...rows.map((r: any[]) => r.join(';'))].join('\n');
      const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ctes_${titulo.replace(/[^a-zA-Z0-9]/g, '_')}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      toast.dismiss(loadingId);
      toast.success('CSV gerado.');
    } catch (e: any) {
      toast.dismiss(loadingId);
      toast.error(e?.message || 'Erro ao exportar CSV');
    }
  };

  const abrirCteDialog = useCallback(async (
    titulo: string,
    tipo: string,
    chave: string,
    mes?: string,
    opts?: {
      excluir_cnpjs?: string[];
      excluir_grupos?: string[];
      excluir_siglas?: string[];
      filters?: Filters;
      dia?: string;
    }
  ) => {
    setCteDialogTitulo(titulo);
    cteDialogTituloRef.current = titulo;
    setCteDialogLista([]);
    cteDialogListaRef.current = [];
    setCteDialogTotais(null);
    setCteDialogPage(1);
    setCteDialogSort({ key: 'data_emissao', dir: 'desc' });
    setCteDialogOpen(true);
    setLoadingCtes(true);
    try {
      const filtersToSend = opts?.filters ?? filters;
      cteDialogRequestRef.current = { filters: filtersToSend, tipo, chave, mes: mes ?? '', ...(opts ?? {}) };
      const response = await apiFetch(
        `${ENVIRONMENT.apiBaseUrl}/dashboards/faturamento-clientes/get_ctes.php`,
        { method: 'POST', body: JSON.stringify({ filters: filtersToSend, tipo, chave, mes: mes ?? '', ...(opts ?? {}) }) },
        true
      );
      if (response.success) {
        const ctes = response.data.ctes || [];
        setCteDialogLista(ctes);
        cteDialogListaRef.current = ctes;
        setCteDialogTotais(response.data.totais || null);
      } else {
        toast.error(response.message || 'Erro ao carregar CT-es');
      }
    } catch (e: any) {
      toast.error(e.message || 'Erro ao carregar CT-es');
    } finally {
      setLoadingCtes(false);
    }
  }, [filters]);

  const abrirDetalhesCte = useCallback((cte: any) => {
    const nfs = String(cte?.nfs ?? '').split(',').map((item) => item.trim()).filter(Boolean);
    const cidadeEntrega = [String(cte?.cidade_entrega ?? '').trim(), String(cte?.uf_entrega ?? '').trim()]
      .filter(Boolean)
      .join('/');
    const cidadeEmitente = [String(cte?.cidade_emit ?? '').trim(), String(cte?.uf_emit ?? '').trim()]
      .filter(Boolean)
      .join('/');
    const serCte = String(cte?.ser_cte ?? '').trim();
    const nroCte = String(cte?.nro_cte ?? '').trim();

    setCteDetalhe({
      serCte,
      nroCte,
      ctrc: `${serCte}${nroCte.padStart(6, '0')}`,
      seqCte: Number(cte?.seq_cte ?? 0) || undefined,
      tpDocumento: cte?.tp_documento,
      emissao: cte?.data_emissao,
      chegadaUnid: cte?.data_chegada_unid,
      prevEnt: cte?.data_prev_ent,
      dataEnt: cte?.data_entrega,
      unidadeOrigem: cte?.sigla_emit,
      unidadeDest: cte?.sigla_dest,
      unidadeEntrega: cte?.sigla_dest,
      unidAtual: cte?.unid_atual,
      remetente: cte?.nome_emit,
      pagador: cte?.nome_pag,
      destinatario: cte?.nome_dest,
      cnpjEmit: cte?.cnpj_emit,
      cnpjPag: cte?.cnpj_pag,
      cnpjDest: cte?.cnpj_dest,
      cidadeEmitente,
      nfiscal: nfs[0] ?? '',
      placaColeta: cte?.placa_coleta,
      frete: cte?.vlr_frete,
      vlrMerc: cte?.vlr_merc,
      peso: cte?.peso_real,
      pesoReal: cte?.peso_real,
      pesoCalc: cte?.peso_calc,
      cubagem: cte?.cubagem,
      qtdeVol: cte?.qtde_vol,
      cidadeEntrega,
      cepEntrega: cte?.cep_entrega,
      enderecoEntrega: cte?.endereco_entrega,
      bairroEntrega: cte?.bairro_entrega,
      custoSeguro: cte?.custo_seguro,
      custoIcms: cte?.custo_icms,
      custoPisCofins: cte?.custo_pis_cofins,
      custoGris: cte?.custo_gris,
      custoPedagio: cte?.custo_pedagio,
      custoExpedicao: cte?.custo_expedicao,
      custoTransbordo: cte?.custo_transbordo,
      custoVendedor: cte?.custo_vendedor,
      custoRecepcao: cte?.custo_recepcao,
      custoDespDiv: cte?.custo_desp_div,
      custoTransferenciaReal: cte?.custo_transferencia_real,
    });
    setCteDetalheOpen(true);
  }, []);

  const buscarClientesOpcoes = useCallback(async (search: string, f: Filters) => {
    setLoadingClientes(true);
    try {
      const response = await apiFetch(
        `${ENVIRONMENT.apiBaseUrl}/dashboards/faturamento-clientes/get_top_clientes.php`,
        { method: 'POST', body: JSON.stringify({ search, filters: f }) },
        true
      );
      if (response.success) {
        setClienteOpcoes(response.clientes || []);
      }
    } catch {
    } finally {
      setLoadingClientes(false);
    }
  }, []);

  useEffect(() => {
    if (!clienteDialogOpen) return;
    if (searchTimeout.current) clearTimeout(searchTimeout.current);
    searchTimeout.current = setTimeout(() => {
      buscarClientesOpcoes(clienteSearch, tempFilters);
    }, 300);
    return () => { if (searchTimeout.current) clearTimeout(searchTimeout.current); };
  }, [clienteSearch, clienteDialogOpen, tempFilters]);

  const toggleClienteSelecionado = (c: ClienteOpcao) => {
    setClientesSelecionados(prev => {
      const exists = prev.find(x => x.cnpj === c.cnpj);
      if (exists) return prev.filter(x => x.cnpj !== c.cnpj);
      if (prev.length >= 10) { toast.warning('Máximo de 10 clientes'); return prev; }
      return [...prev, c];
    });
  };

  const confirmarClientes = () => {
    setTempFilters(prev => ({ ...prev, cnpjsPagadores: clientesSelecionados.map(c => c.cnpj) }));
    setClienteDialogOpen(false);
  };

  const applyFilters = () => {
    setFilters({ ...tempFilters });
    setShowFilters(false);
  };

  const cancelFilters = () => {
    setTempFilters({ ...filters });
    setClientesSelecionados(filters.cnpjsPagadores.map(cnpj => {
      const found = clienteOpcoes.find(c => c.cnpj === cnpj);
      return found || { cnpj, nome: cnpj, total_frete: 0 };
    }));
    setShowFilters(false);
  };

  const clearFilters = () => {
    const empty: Filters = {
      periodoEmissaoInicio: '',
      periodoEmissaoFim: '',
      tpFrete: '',
      siglaEmit: [],
      siglaDest: [],
      cnpjsPagadores: [],
      topN: 10,
      vendedorLogin: usuarioEhVendedorLogado ? vendedorLoginLogado : '',
    };
    setTempFilters(empty);
    setClientesSelecionados([]);
  };

  const totalFreteGeral = totais?.total_frete ?? 0;

  const isDark = theme === 'dark';
  const gridColor  = isDark ? '#334155' : '#e2e8f0';
  const textColor  = isDark ? '#94a3b8' : '#64748b';
  const tooltipBg  = isDark ? '#1e293b' : '#ffffff';
  const tooltipBorder = isDark ? '#334155' : '#e2e8f0';

  const CTE_PAGE_SIZE = 200;
  const cteDialogGridCols = 'grid-cols-[90px_84px_minmax(0,1fr)_100px_80px_55px_110px_110px_130px]';

  const parseDDMMYYYY = (s: string) => {
    const parts = String(s || '').split('/');
    if (parts.length !== 3) return 0;
    const d = Number(parts[0] || 0);
    const m = Number(parts[1] || 0);
    const y = Number(parts[2] || 0);
    return y * 10000 + m * 100 + d;
  };

  const cteDialogSorted = useMemo(() => {
    const dir = cteDialogSort.dir === 'asc' ? 1 : -1;
    const key = cteDialogSort.key;
    const list = [...cteDialogLista];
    list.sort((a, b) => {
      const av = a ?? {};
      const bv = b ?? {};
      let cmp = 0;
      if (key === 'cte') {
        const aa = `${av.ser_cte || ''}${String(av.nro_cte || '').padStart(6, '0')}`;
        const bb = `${bv.ser_cte || ''}${String(bv.nro_cte || '').padStart(6, '0')}`;
        cmp = aa.localeCompare(bb);
      } else if (key === 'data_emissao') {
        cmp = parseDDMMYYYY(String(av.data_emissao || '')) - parseDDMMYYYY(String(bv.data_emissao || ''));
      } else if (key === 'destinatario') {
        const aa = String(av.nome_dest || av.nome_pag || '').toUpperCase();
        const bb = String(bv.nome_dest || bv.nome_pag || '').toUpperCase();
        cmp = aa.localeCompare(bb);
      } else {
        cmp = (Number(av[key] ?? 0) || 0) - (Number(bv[key] ?? 0) || 0);
      }
      return cmp * dir;
    });
    return list;
  }, [cteDialogLista, cteDialogSort]);

  const cteDialogTotalPages = Math.max(1, Math.ceil(cteDialogSorted.length / CTE_PAGE_SIZE));

  useEffect(() => {
    if (cteDialogPage > cteDialogTotalPages) setCteDialogPage(cteDialogTotalPages);
    if (cteDialogPage < 1) setCteDialogPage(1);
  }, [cteDialogPage, cteDialogTotalPages]);

  const cteDialogPageItems = useMemo(() => {
    const start = (cteDialogPage - 1) * CTE_PAGE_SIZE;
    return cteDialogSorted.slice(start, start + CTE_PAGE_SIZE);
  }, [cteDialogSorted, cteDialogPage]);

  const toggleCteSort = (key: string) => {
    setCteDialogSort(prev => {
      if (prev.key === key) return { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' };
      return { key, dir: key === 'data_emissao' ? 'desc' : 'asc' };
    });
    setCteDialogPage(1);
  };

  const headerActions = (
    <div className="flex items-center gap-2 md:gap-4">
      <div className="text-right hidden md:block">
        <p className="text-slate-500 dark:text-slate-400 text-xs">Período</p>
        <p className="text-slate-900 dark:text-slate-100 text-sm">
          {formatPeriodDisplay(filters.periodoEmissaoInicio, filters.periodoEmissaoFim) || 'Sem período'}
        </p>
      </div>
      <Button
        variant="outline"
        size="icon"
        onClick={() => { setTempFilters({ ...filters }); setShowFilters(true); }}
        className="dark:border-slate-600 dark:hover:bg-slate-800"
      >
        <Filter className="w-4 h-4" />
      </Button>
    </div>
  );

  return (
    <DashboardLayout
      title="Resultado de Clientes"
      description={user?.client_name}
      headerActions={headerActions}
    >
      <main className="container mx-auto px-3 md:px-6 py-6 space-y-6">

        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h2 className="text-2xl font-semibold text-slate-900 dark:text-slate-100 mb-1">
              Resultado de Clientes
            </h2>
            <p className="text-slate-500 dark:text-slate-400">
              {groupBy === 'grupos'
                ? `Análise de resultado por grupo de clientes — top ${filters.topN} por valor de frete`
                : `Análise de resultado por cliente pagador — top ${filters.topN} por valor de frete`}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
            <Button
              variant="outline"
              size="sm"
              onClick={() => { setMetaClientesOpen(true); void carregarMetasClientes(); }}
              className="dark:border-slate-600 dark:hover:bg-slate-800"
            >
              Configurar Metas por Cliente
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => { setMetaUnidadesOpen(true); void carregarMetasUnidades(); }}
              className="dark:border-slate-600 dark:hover:bg-slate-800"
            >
              Configurar Metas por Unidade
            </Button>
            <div className="flex items-center bg-slate-100 dark:bg-slate-800 rounded-lg p-1 gap-1 shrink-0">
              <button
                onClick={() => setGroupBy('grupos')}
                className={`px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${
                  groupBy === 'grupos'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                }`}
              >
                Grupos
              </button>
              <button
                onClick={() => setGroupBy('clientes')}
                className={`px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${
                  groupBy === 'clientes'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                }`}
              >
                Clientes
              </button>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/30 px-5 py-3 flex items-center gap-3">
          <Info className="w-4 h-4 text-indigo-500 shrink-0" />
          <p className="text-sm text-indigo-700 dark:text-indigo-300">
            <strong>Dica:</strong> Clique em qualquer cliente no ranking, fatia dos gráficos de rosca ou ponto nos gráficos de linha para ver a lista detalhada dos CT-es.
          </p>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-24">
            <Loader2 className="h-10 w-10 animate-spin text-indigo-500" />
          </div>
        ) : (
          <>
            {totais && (
              <div className="space-y-3">
                {(() => {
                  const t = totais;
                  const filtersGeral = filters.cnpjsPagadores.length > 0 ? { ...filters, cnpjsPagadores: [] } : filters;
                  const ticket = (t?.qtde_ctes ?? 0) > 0 ? (t?.total_frete ?? 0) / (t?.qtde_ctes ?? 1) : 0;

                  const rankBase = (filters.cnpjsPagadores.length > 0)
                    ? clientes
                    : clientes.slice(0, filters.topN);
                  const rankTot = rankBase.reduce((acc, c) => {
                    acc.qtde_ctes += Number(c.qtde_ctes ?? 0) || 0;
                    acc.total_frete += Number(c.total_frete ?? 0) || 0;
                    acc.total_custos += Number(c.total_custos ?? 0) || 0;
                    acc.total_resultado += Number(c.total_resultado ?? 0) || 0;
                    return acc;
                  }, { qtde_ctes: 0, total_frete: 0, total_custos: 0, total_resultado: 0, qtde_clientes: rankBase.length });
                  const rankTicket = rankTot.qtde_ctes > 0 ? rankTot.total_frete / rankTot.qtde_ctes : 0;
                  const rankLabel = filters.cnpjsPagadores.length > 0 ? `Selecionados (${rankBase.length})` : `Top ${filters.topN}`;
                  const rankMetaPeriodo = rankBase.reduce((s, c) => s + (Number(c.meta_periodo ?? 0) || 0), 0);
                  const rankPctMeta = rankMetaPeriodo > 0 ? (rankTot.total_frete / rankMetaPeriodo) * 100 : 0;
                  const rankEstimativa = rankBase.reduce((s, c) => s + (Number(c.estimativa_frete ?? 0) || 0), 0);
                  const rankTotWithMeta = { ...rankTot, meta_periodo: rankMetaPeriodo, pct_meta: rankPctMeta, estimativa_frete: rankEstimativa };

                  const abrirPeriodoAtual = (titulo: string) => {
                    abrirCteDialog(titulo, 'periodo', '', undefined, { filters: filtersGeral });
                  };

                  const renderResumoRow = (titulo: string, tt: any, tk: number) => (
                    <div className="space-y-2">
                      <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">{titulo}</div>
                      <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-200 dark:bg-slate-800">
                        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-px">
                          <div className="relative overflow-hidden p-3 bg-gradient-to-br from-white to-indigo-50 dark:from-slate-900/90 dark:to-indigo-900/10 cursor-pointer" role="button" onClick={() => abrirPeriodoAtual(`${titulo} — Receita`)}>
                            <div className="absolute -top-10 -right-10 w-24 h-24 rounded-full blur-2xl opacity-20 bg-indigo-400" />
                            <div className="relative flex items-center gap-3">
                              <div className="p-2"><Wallet className="h-5 w-5 text-indigo-700 dark:text-indigo-300" /></div>
                              <div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">Receita</div>
                                {(() => {
                                  const v = fmtBRL(Number(tt?.total_frete ?? 0));
                                  const cls = v.length >= 18 ? 'text-sm' : 'text-base';
                                  const metaPeriodo = Number(tt?.meta_periodo ?? 0) || 0;
                                  const pctMeta = Number(tt?.pct_meta ?? 0) || 0;
                                  const est = Number(tt?.estimativa_frete ?? 0) || 0;
                                  const showEst = est > 0 && Math.abs(est - (Number(tt?.total_frete ?? 0) || 0)) > 0.01;
                                  return (
                                    <>
                                      <div className={`${cls} font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap leading-tight`}>{v}</div>
                                      {metaPeriodo > 0 && (
                                        <div className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 whitespace-nowrap leading-tight">
                                          Meta {fmtBRL(metaPeriodo)} · {Math.round(pctMeta)}%
                                        </div>
                                      )}
                                      {showEst && (
                                        <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap leading-tight">
                                          Est. {fmtBRL(est)}
                                        </div>
                                      )}
                                    </>
                                  );
                                })()}
                              </div>
                            </div>
                          </div>
                          <div className="relative overflow-hidden p-3 bg-gradient-to-br from-white to-orange-50 dark:from-slate-900/90 dark:to-orange-900/10 cursor-pointer" role="button" onClick={() => abrirPeriodoAtual(`${titulo} — Custos`)}>
                            <div className="absolute -top-10 -right-10 w-24 h-24 rounded-full blur-2xl opacity-20 bg-orange-400" />
                            <div className="relative flex items-center gap-3">
                              <div className="p-2"><Calculator className="h-5 w-5 text-orange-700 dark:text-orange-300" /></div>
                              <div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">Custos</div>
                                {(() => {
                                  const v = fmtBRL(Number(tt?.total_custos ?? 0));
                                  const cls = v.length >= 18 ? 'text-sm' : 'text-base';
                                  return <div className={`${cls} font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap`}>{v}</div>;
                                })()}
                              </div>
                            </div>
                          </div>
                          <div className="relative overflow-hidden p-3 bg-gradient-to-br from-white to-emerald-50 dark:from-slate-900/90 dark:to-emerald-900/10 cursor-pointer" role="button" onClick={() => abrirPeriodoAtual(`${titulo} — Resultado`)}>
                            <div className="absolute -top-10 -right-10 w-24 h-24 rounded-full blur-2xl opacity-20 bg-emerald-400" />
                            <div className="relative flex items-center gap-3">
                              <div className="p-2"><TrendingUp className="h-5 w-5 text-emerald-700 dark:text-emerald-300" /></div>
                              <div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">Resultado</div>
                                {(() => {
                                  const v = fmtBRL(Number(tt?.total_resultado ?? 0));
                                  const cls = v.length >= 18 ? 'text-sm' : 'text-base';
                                  const color = (Number(tt?.total_resultado ?? 0) >= 0) ? 'text-emerald-700 dark:text-emerald-200' : 'text-red-700 dark:text-red-200';
                                  return <div className={`${cls} font-bold whitespace-nowrap ${color}`}>{v}</div>;
                                })()}
                              </div>
                            </div>
                          </div>
                          <div className="relative overflow-hidden p-3 bg-gradient-to-br from-white to-cyan-50 dark:from-slate-900/90 dark:to-cyan-900/10 cursor-pointer" role="button" onClick={() => abrirPeriodoAtual(`${titulo} — Indicadores`)}>
                            <div className="absolute -top-10 -right-10 w-24 h-24 rounded-full blur-2xl opacity-20 bg-cyan-400" />
                            <div className="relative flex items-start gap-3">
                              <div className="p-2"><Truck className="h-5 w-5 text-cyan-700 dark:text-cyan-300" /></div>
                              <div className="min-w-0">
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">CT-es · Clientes · Ticket</div>
                                <div className="mt-0.5 grid grid-cols-3 gap-2">
                                  <div className="min-w-0">
                                    <div className="text-[10px] text-slate-500 dark:text-slate-400 font-semibold">CT-es</div>
                                    <div className="text-sm font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">{fmtNum(Number(tt?.qtde_ctes ?? 0))}</div>
                                  </div>
                                  <div className="min-w-0">
                                    <div className="text-[10px] text-slate-500 dark:text-slate-400 font-semibold">Clientes</div>
                                    <div className="text-sm font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                      {Number(tt?.qtde_clientes ?? 0) > 0 ? fmtNum(Number(tt?.qtde_clientes ?? 0)) : '—'}
                                    </div>
                                  </div>
                                  <div className="min-w-0">
                                    <div className="text-[10px] text-slate-500 dark:text-slate-400 font-semibold">Ticket</div>
                                    <div className="text-sm font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">{fmtBRL(tk)}</div>
                                  </div>
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  );

                  return (
                    <div className="space-y-4">
                      <div className="flex items-center justify-between gap-3">
                        <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">Resumo</div>
                      </div>

                      {renderResumoRow(rankLabel, rankTotWithMeta, rankTicket)}
                      {renderResumoRow('Total da empresa', t, ticket)}
                    </div>
                  );
                })()}
              </div>
            )}

            <div className="grid lg:grid-cols-5 gap-6">
              <div className="lg:col-span-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2">
                  <Award className="w-5 h-5 text-indigo-500" />
                  <h3 className="font-semibold text-slate-900 dark:text-slate-100">Ranking de Clientes</h3>
                  <span className="ml-auto text-xs text-slate-400 hidden sm:inline">por receita (frete)</span>
                  <Button
                    onClick={abrirPdfDialog}
                    className="bg-indigo-600 hover:bg-indigo-700 text-white gap-2 ml-2"
                    disabled={loading || clientes.length === 0}
                    title="Gerar PDF do ranking (com logos)"
                    size="sm"
                  >
                    <FileDown className="w-4 h-4" />
                    Gerar PDF
                  </Button>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {clientes.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-16 text-slate-400">
                      <Users className="w-10 h-10 mb-2" />
                      <p className="text-sm">Nenhum dado encontrado</p>
                    </div>
                  ) : (
                    <>
                      {clientes.map((c, i) => {
                        const pct = totalFreteGeral > 0 ? (c.total_frete / totalFreteGeral) * 100 : 0;
                        const color = PALETTE[i % PALETTE.length];
                        return (
                          <div
                            key={c.cnpj}
                            className="px-5 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                            onClick={() => abrirCteDialog(c.nome, c.is_grupo ? 'grupo' : 'cliente', c.cnpj)}
                          >
                            <div className="flex items-center gap-3">
                              <div
                                className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold text-white shrink-0"
                                style={{ backgroundColor: color }}
                              >
                                {i + 1}
                              </div>
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center justify-between gap-2 mb-1">
                                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate flex items-center gap-1.5">
                                    {c.nome}
                                    {c.is_grupo && <Badge variant="outline" className="text-[10px] px-1 py-0 h-4 shrink-0 border-indigo-300 text-indigo-600 dark:text-indigo-400">Grupo</Badge>}
                                  </p>
                                  <div className="flex flex-col items-end shrink-0">
                                    <p className="text-sm font-bold text-slate-900 dark:text-slate-100">{fmtBRL(c.total_frete)}</p>
                                    <p className={`text-xs font-mono font-semibold ${((c.total_resultado ?? 0) >= 0) ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}`}>
                                      {fmtBRL(c.total_resultado ?? 0)}
                                    </p>
                                  </div>
                                </div>
                                <div className="w-full bg-slate-100 dark:bg-slate-800 rounded-full h-1.5 mb-1.5">
                                  <div
                                    className="h-1.5 rounded-full transition-all duration-500"
                                    style={{ width: `${pct}%`, backgroundColor: color }}
                                  />
                                </div>
                                <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                                  <span>{c.qtde_ctes} CT-es</span>
                                  <span>·</span>
                                  <span>Ticket: {fmtBRL(c.ticket_medio)}</span>
                                  <span>·</span>
                                  <span>{pct.toFixed(1)}% do total</span>
                                  {(Number(c.meta_periodo ?? 0) || 0) > 0 && (
                                    <Badge
                                      variant="outline"
                                      className="text-[10px] px-1 py-0 h-4 border-emerald-300 text-emerald-700 dark:border-emerald-800 dark:text-emerald-300"
                                    >
                                      Meta {Math.round(Number(c.pct_meta ?? 0) || 0)}%
                                    </Badge>
                                  )}
                                  {c.qtde_cif > 0 && <Badge variant="outline" className="text-[10px] px-1 py-0 h-4">CIF {c.qtde_cif}</Badge>}
                                  {c.qtde_fob > 0 && <Badge variant="outline" className="text-[10px] px-1 py-0 h-4">FOB {c.qtde_fob}</Badge>}
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}

                      {(() => {
                        const sel = totaisSelecionados ?? { qtde_ctes: 0, total_frete: 0, total_merc: 0, total_peso: 0, total_volumes: 0, qtde_clientes: 0, qtde_cif: 0, qtde_fob: 0 };
                        const dem = {
                          qtde_ctes: Math.max(0, (totais?.qtde_ctes ?? 0) - (sel.qtde_ctes ?? 0)),
                          total_frete: Math.max(0, (totais?.total_frete ?? 0) - (sel.total_frete ?? 0)),
                          total_merc: Math.max(0, (totais?.total_merc ?? 0) - (sel.total_merc ?? 0)),
                          total_peso: Math.max(0, (totais?.total_peso ?? 0) - (sel.total_peso ?? 0)),
                          total_volumes: Math.max(0, (totais?.total_volumes ?? 0) - (sel.total_volumes ?? 0)),
                          qtde_clientes: Math.max(0, (totais?.qtde_clientes ?? 0) - (sel.qtde_clientes ?? 0)),
                          qtde_cif: Math.max(0, (totais?.qtde_cif ?? 0) - (sel.qtde_cif ?? 0)),
                          qtde_fob: Math.max(0, (totais?.qtde_fob ?? 0) - (sel.qtde_fob ?? 0)),
                        };
                        const demTicket = dem.qtde_ctes > 0 ? dem.total_frete / dem.qtde_ctes : 0;
                        const pctDem = totalFreteGeral > 0 ? (dem.total_frete / totalFreteGeral) * 100 : 0;

                        const selectionIsActive = filters.cnpjsPagadores.length > 0;
                        const excluirCnpjs = selectionIsActive
                          ? filters.cnpjsPagadores
                          : clientes.filter(c => !c.is_grupo).map(c => c.cnpj);
                        const excluirGrupos = selectionIsActive ? [] : clientes.filter(c => c.is_grupo).map(c => c.cnpj);

                        return (
                          <>
                            <div
                              className="px-5 py-3 bg-slate-50 dark:bg-slate-800/30 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800/50 transition-colors"
                              onClick={() => abrirCteDialog('Demais', 'cliente', '__demais__', '', { excluir_cnpjs: excluirCnpjs, excluir_grupos: excluirGrupos })}
                            >
                              <div className="flex items-center gap-3">
                                <div className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold text-slate-700 dark:text-slate-200 bg-slate-200 dark:bg-slate-700 shrink-0">
                                  —
                                </div>
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center justify-between gap-2 mb-1">
                                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate flex items-center gap-1.5">
                                      Demais
                                      <Badge variant="outline" className="text-[10px] px-1 py-0 h-4 shrink-0 border-slate-300 text-slate-600 dark:border-slate-600 dark:text-slate-300">RESTO</Badge>
                                    </p>
                                    <p className="text-sm font-bold text-slate-900 dark:text-slate-100 shrink-0">{fmtBRL(dem.total_frete)}</p>
                                  </div>
                                  <div className="w-full bg-slate-100 dark:bg-slate-800 rounded-full h-1.5 mb-1.5">
                                    <div className="h-1.5 rounded-full" style={{ width: `${pctDem}%`, backgroundColor: '#94a3b8' }} />
                                  </div>
                                  <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                                    <span>{dem.qtde_ctes} CT-es</span>
                                    <span>·</span>
                                    <span>Ticket: {fmtBRL(demTicket)}</span>
                                    <span>·</span>
                                    <span>{pctDem.toFixed(1)}% do total</span>
                                    {dem.qtde_cif > 0 && <Badge variant="outline" className="text-[10px] px-1 py-0 h-4">CIF {dem.qtde_cif}</Badge>}
                                    {dem.qtde_fob > 0 && <Badge variant="outline" className="text-[10px] px-1 py-0 h-4">FOB {dem.qtde_fob}</Badge>}
                                  </div>
                                </div>
                              </div>
                            </div>

                            <div
                              className="px-5 py-3 bg-indigo-50 dark:bg-indigo-950/30 cursor-pointer hover:bg-indigo-100 dark:hover:bg-indigo-950/40 transition-colors"
                              onClick={() => abrirCteDialog('Total', 'periodo', '')}
                            >
                              <div className="flex items-center gap-3">
                                <div className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold text-white bg-indigo-600 shrink-0">
                                  Σ
                                </div>
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center justify-between gap-2 mb-1">
                                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate flex items-center gap-1.5">
                                      Total
                                      <Badge variant="outline" className="text-[10px] px-1 py-0 h-4 shrink-0 border-indigo-300 text-indigo-600 dark:border-indigo-700 dark:text-indigo-300">UNIVERSO</Badge>
                                    </p>
                                    <p className="text-sm font-bold text-slate-900 dark:text-slate-100 shrink-0">{fmtBRL(totais?.total_frete ?? 0)}</p>
                                  </div>
                                  <div className="w-full bg-slate-100 dark:bg-slate-800 rounded-full h-1.5 mb-1.5">
                                    <div className="h-1.5 rounded-full bg-indigo-600" style={{ width: '100%' }} />
                                  </div>
                                  <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                                    <span>{totais?.qtde_ctes ?? 0} CT-es</span>
                                    <span>·</span>
                                    <span>Ticket: {fmtBRL((totais?.qtde_ctes ?? 0) > 0 ? (totais?.total_frete ?? 0) / (totais?.qtde_ctes ?? 1) : 0)}</span>
                                    <span>·</span>
                                    <span>100% do total</span>
                                    {(totais?.qtde_cif ?? 0) > 0 && <Badge variant="outline" className="text-[10px] px-1 py-0 h-4">CIF {totais?.qtde_cif}</Badge>}
                                    {(totais?.qtde_fob ?? 0) > 0 && <Badge variant="outline" className="text-[10px] px-1 py-0 h-4">FOB {totais?.qtde_fob}</Badge>}
                                  </div>
                                </div>
                              </div>
                            </div>
                          </>
                        );
                      })()}
                    </>
                  )}
                </div>
              </div>

              <div className="lg:col-span-2 space-y-6">
                <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5">
                  <h3 className="font-semibold text-slate-900 dark:text-slate-100 mb-4 flex items-center gap-2">
                    <Users className="w-4 h-4 text-indigo-500" />
                    Distribuição por Cliente
                  </h3>
                  {clientes.length === 0 ? (
                    <div className="flex items-center justify-center py-10 text-slate-400 text-sm">Sem dados</div>
                  ) : (() => {
                    const totalGeral = totais?.total_frete ?? 0;
                    const top5 = clientes.slice(0, 5);
                    const totalTop5 = top5.reduce((s, c) => s + c.total_frete, 0);
                    const demais = totalGeral - totalTop5;
                    const pieData = [
                      ...top5.map(c => ({
                        nome: c.nome,
                        label: c.nome.substring(0, 8),
                        value: c.total_frete,
                        tipo: c.is_grupo ? 'grupo' : 'cliente',
                        chave: c.cnpj,
                        is_grupo: !!c.is_grupo,
                      })),
                      ...(demais > 0
                        ? [{
                          nome: 'Demais',
                          label: 'Demais',
                          value: demais,
                          tipo: 'cliente',
                          chave: '__demais__',
                          is_grupo: false,
                        }]
                        : []),
                    ];
                    return (
                      <ResponsiveContainer width="100%" height={220}>
                        <PieChart>
                          <Pie
                            data={pieData}
                            dataKey="value"
                            nameKey="label"
                            cx="50%"
                            cy="50%"
                            innerRadius={55}
                            outerRadius={85}
                            paddingAngle={2}
                            stroke="none"
                            style={{ cursor: 'pointer' }}
                            onClick={(d: any) => {
                              const p = d?.payload ?? d;
                              const nome = String(p?.nome ?? '');
                              if (nome === 'Demais') {
                                const excluirGrupos = top5.filter(c => c.is_grupo).map(c => c.cnpj);
                                const excluirCnpjs = top5.filter(c => !c.is_grupo).map(c => c.cnpj);
                                abrirCteDialog('Demais', 'cliente', '__demais__', '', { excluir_cnpjs: excluirCnpjs, excluir_grupos: excluirGrupos });
                                return;
                              }
                              const tipo = p?.tipo === 'grupo' ? 'grupo' : 'cliente';
                              const chave = String(p?.chave ?? '');
                              abrirCteDialog(nome, tipo, chave);
                            }}
                          >
                            {pieData.map((_, i) => (
                              <Cell key={i} fill={i < PALETTE.length ? PALETTE[i] : '#94a3b8'} />
                            ))}
                          </Pie>
                          <RechartsTooltip
                            contentStyle={{ background: tooltipBg, border: `1px solid ${tooltipBorder}`, borderRadius: 8, fontSize: 12 }}
                            formatter={(v: number, _: any, props: any) => [`${props.payload.nome}: ${fmtBRL(v)}`]}
                          />
                          <Legend
                            iconType="circle"
                            iconSize={8}
                            formatter={(v) => <span style={{ color: textColor, fontSize: 11 }}>{v}</span>}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                    );
                  })()}
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5">
                  <h3 className="font-semibold text-slate-900 dark:text-slate-100 mb-4 flex items-center gap-2">
                    <Truck className="w-4 h-4 text-cyan-500" />
                    Distribuição por Unidade Origem
                  </h3>
                  {unidades.length === 0 ? (
                    <div className="flex items-center justify-center py-10 text-slate-400 text-sm">Sem dados</div>
                  ) : (() => {
                    const top5u = unidades.slice(0, 5);
                    const totalTop5u = top5u.reduce((s, u) => s + u.total_frete, 0);
                    const totalGeral = totais?.total_frete ?? 0;
                    const demaisU = totalGeral - totalTop5u;
                    const pieDataU = [
                      ...top5u.map(u => ({ sigla: u.sigla, value: u.total_frete, pct_meta: u.pct_meta, meta_periodo: u.meta_periodo })),
                      ...(demaisU > 0 ? [{ sigla: 'Demais', value: demaisU }] : []),
                    ];
                    return (
                      <ResponsiveContainer width="100%" height={220}>
                        <PieChart>
                          <Pie
                            data={pieDataU}
                            dataKey="value"
                            nameKey="sigla"
                            cx="50%"
                            cy="50%"
                            innerRadius={55}
                            outerRadius={85}
                            paddingAngle={2}
                            stroke="none"
                            style={{ cursor: 'pointer' }}
                            onClick={(d: any) => {
                              const p = d?.payload ?? d;
                              const sigla = String(p?.sigla ?? '');
                              if (sigla === 'Demais') {
                                abrirCteDialog('Demais Unidades', 'unidade', '__demais__', '', { excluir_siglas: top5u.map(u => u.sigla) });
                                return;
                              }
                              abrirCteDialog(`Unidade ${sigla}`, 'unidade', sigla);
                            }}
                          >
                            {pieDataU.map((_, i) => (
                              <Cell key={i} fill={i < PALETTE.length ? PALETTE[i] : '#94a3b8'} />
                            ))}
                          </Pie>
                          <RechartsTooltip
                            contentStyle={{ background: tooltipBg, border: `1px solid ${tooltipBorder}`, borderRadius: 8, fontSize: 12 }}
                            formatter={(v: number, _: any, props: any) => {
                              const p = props?.payload ?? {};
                              const sigla = String(p?.sigla ?? '');
                              const pctMeta = Number(p?.pct_meta ?? 0) || 0;
                              const metaPeriodo = Number(p?.meta_periodo ?? 0) || 0;
                              const metaTxt = metaPeriodo > 0 ? ` · Meta ${Math.round(pctMeta)}%` : '';
                              return [`${sigla}: ${fmtBRL(v)}${metaTxt}`];
                            }}
                          />
                          <Legend
                            iconType="circle"
                            iconSize={8}
                            formatter={(v) => <span style={{ color: textColor, fontSize: 11 }}>{v}</span>}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                    );
                  })()}
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5">
                  <h3 className="font-semibold text-slate-900 dark:text-slate-100 mb-4 flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-emerald-500" />
                    Meta por Unidade (período)
                  </h3>
                  {unidades.length === 0 ? (
                    <div className="flex items-center justify-center py-10 text-slate-400 text-sm">Sem dados</div>
                  ) : (() => {
                    const list = [...unidades].sort((a, b) => (b.total_frete || 0) - (a.total_frete || 0));
                    const top = list.slice(0, 10);
                    const rest = list.slice(10);
                    if (rest.length > 0) {
                      top.push({
                        sigla: 'Demais',
                        total_frete: rest.reduce((s, u) => s + (Number(u.total_frete ?? 0) || 0), 0),
                        meta_periodo: rest.reduce((s, u) => s + (Number(u.meta_periodo ?? 0) || 0), 0),
                      } as any);
                    }
                    const data = top.map((u: any) => {
                      const meta = Number(u.meta_periodo ?? 0) || 0;
                      const frete = Number(u.total_frete ?? 0) || 0;
                      return {
                        sigla: String(u.sigla ?? ''),
                        meta,
                        frete,
                        pct: meta > 0 ? (frete / meta) * 100 : 0,
                      };
                    });
                    return (
                      <ResponsiveContainer width="100%" height={260}>
                        <BarChart data={data} margin={{ top: 6, right: 14, left: 0, bottom: 20 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                          <XAxis dataKey="sigla" tick={{ fill: textColor, fontSize: 10 }} interval={0} angle={-25} textAnchor="end" height={40} />
                          <YAxis tick={{ fill: textColor, fontSize: 11 }} tickFormatter={v => `R$${(Number(v) / 1000).toFixed(0)}k`} />
                          <RechartsTooltip
                            contentStyle={{ background: tooltipBg, border: `1px solid ${tooltipBorder}`, borderRadius: 8, fontSize: 12 }}
                            formatter={(v: number, key: string, props: any) => {
                              const p = props?.payload ?? {};
                              if (key === 'meta') return [fmtBRL(Number(v) || 0), `Meta${p.meta > 0 ? '' : ' (0)'}`];
                              if (key === 'frete') {
                                const meta = Number(p.meta ?? 0) || 0;
                                const pct = Number(p.pct ?? 0) || 0;
                                const metaTxt = meta > 0 ? ` · ${Math.round(pct)}%` : '';
                                return [fmtBRL(Number(v) || 0), `Receita${metaTxt}`];
                              }
                              return [fmtBRL(Number(v) || 0), key];
                            }}
                          />
                          <Legend
                            iconType="circle"
                            iconSize={8}
                            formatter={(v) => <span style={{ color: textColor, fontSize: 11 }}>{String(v)}</span>}
                          />
                          <Bar dataKey="meta" name="Meta" fill="#94a3b8" radius={[6, 6, 0, 0]} />
                          <Bar dataKey="frete" name="Receita" fill="#06b6d4" radius={[6, 6, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    );
                  })()}
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5">
                  <h3 className="font-semibold text-slate-900 dark:text-slate-100 mb-4 flex items-center gap-2">
                    <Calculator className="w-4 h-4 text-orange-500" />
                    Distribuição de Custos
                  </h3>
                  {(() => {
                    const t = totais;
                    const filtersToSend = filters.cnpjsPagadores.length > 0 ? { ...filters, cnpjsPagadores: [] } : filters;
                    const costItems = [
                      { key: 'custo_seguro', label: 'Seguro', color: '#6366f1' },
                      { key: 'custo_icms', label: 'ICMS', color: '#f97316' },
                      { key: 'custo_pis_cofins', label: 'PIS/COFINS', color: '#14b8a6' },
                      { key: 'custo_gris', label: 'GRIS', color: '#8b5cf6' },
                      { key: 'custo_pedagio', label: 'Pedágio', color: '#eab308' },
                      { key: 'custo_expedicao', label: 'Expedição', color: '#0ea5e9' },
                      { key: 'custo_transferencia', label: 'Transferência', color: '#f43f5e' },
                      { key: 'custo_transbordo', label: 'Transbordo', color: '#22c55e' },
                      { key: 'custo_vendedor', label: 'Vendedor', color: '#a855f7' },
                      { key: 'custo_recepcao', label: 'Recepção', color: '#64748b' },
                      { key: 'custo_desp_div', label: 'Desp. div.', color: '#ef4444' },
                      { key: 'custo_transferencia_real', label: 'Transf. real', color: '#06b6d4' },
                    ] as const;
                    const dist = costItems
                      .map((it) => ({ name: it.label, key: it.key, value: Number((t as any)?.[it.key] ?? 0) || 0, color: it.color }))
                      .filter((d) => d.value > 0)
                      .sort((a, b) => b.value - a.value);

                    if (dist.length === 0) {
                      return <div className="h-[220px] flex items-center justify-center text-sm text-slate-500 dark:text-slate-400">Sem custos no período.</div>;
                    }
                    return (
                      <ResponsiveContainer width="100%" height={220}>
                        <PieChart>
                          <RechartsTooltip
                            contentStyle={{ background: tooltipBg, border: `1px solid ${tooltipBorder}`, borderRadius: 8, fontSize: 12 }}
                            formatter={(v: number, n: string) => [fmtBRL(v), n]}
                          />
                          <Legend iconType="circle" iconSize={8} formatter={(v) => <span style={{ color: textColor, fontSize: 11 }}>{String(v)}</span>} />
                          <Pie
                            data={dist}
                            dataKey="value"
                            nameKey="name"
                            innerRadius={55}
                            outerRadius={85}
                            paddingAngle={2}
                            stroke="transparent"
                            strokeWidth={0}
                            style={{ cursor: 'pointer' }}
                            onClick={() => abrirCteDialog('Período — Custos', 'periodo', '', undefined, { filters: filtersToSend })}
                          >
                            {dist.map((entry, idx) => (
                              <Cell key={`cell-${idx}`} fill={entry.color} stroke="transparent" strokeWidth={0} />
                            ))}
                          </Pie>
                        </PieChart>
                      </ResponsiveContainer>
                    );
                  })()}
                </div>


              </div>
            </div>

            <div className="mt-6 space-y-6">
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5">
                {(() => {
                  const data = evolucao;

                  const isDia = (data?.[0]?.mes?.length ?? 0) === 10;
                  const granLabel = isDia ? 'por dia' : 'por mês';
                  const filtersToSend = filters.cnpjsPagadores.length > 0 ? { ...filters, cnpjsPagadores: [] } : filters;

                  const openPeriodo = (mesIso: string, mesLabel: string) => {
                    if (!mesIso) return;
                    if (mesIso.length === 10) {
                      abrirCteDialog(`Período — ${mesLabel}`, 'periodo', '', undefined, { dia: mesIso, filters: filtersToSend });
                      return;
                    }
                    abrirCteDialog(`Período — ${mesLabel}`, 'periodo', '', mesIso, { filters: filtersToSend });
                  };

                  return (
                    <>
                      <div className="mb-4 flex items-start justify-between gap-4 flex-wrap">
                        <div>
                          <h3 className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                            <TrendingUp className="w-5 h-5 text-emerald-500" />
                            Linha do Resultado
                          </h3>
                          <p className="text-xs text-slate-400 mt-0.5">{granLabel} (clique no ponto para abrir os CT-es)</p>
                        </div>
                      </div>

                      {(!data || data.length === 0) ? (
                        <div className="h-[320px] flex items-center justify-center text-sm text-slate-500 dark:text-slate-400">Sem dados no período.</div>
                      ) : (
                        <ResponsiveContainer width="100%" height={320}>
                          <AreaChart
                            data={data}
                            margin={{ top: 8, right: 16, left: 0, bottom: 16 }}
                            onClick={(e: any) => {
                              if (!e?.activePayload?.[0]) {
                                abrirCteDialog('Período', 'periodo', '', undefined, { filters: filtersToSend });
                                return;
                              }
                              const mesLabel = String(e.activeLabel ?? '');
                              const mesIso = data.find(d => d.mes_label === mesLabel)?.mes ?? '';
                              if (!mesIso) {
                                abrirCteDialog('Período', 'periodo', '', undefined, { filters: filtersToSend });
                                return;
                              }
                              openPeriodo(mesIso, mesLabel);
                            }}
                            style={{ cursor: 'pointer' }}
                          >
                            <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                            <XAxis dataKey="mes_label" tick={{ fill: textColor, fontSize: 10 }} interval={0} angle={-25} textAnchor="end" height={40} />
                            <YAxis tick={{ fill: textColor, fontSize: 11 }} tickFormatter={v => `R$${(v / 1000).toFixed(0)}k`} />
                            <RechartsTooltip
                              contentStyle={{ background: tooltipBg, border: `1px solid ${tooltipBorder}`, borderRadius: 8, fontSize: 12 }}
                              formatter={(v: number, key: string) => {
                                if (key === 'total_frete') return [fmtBRL(v), 'Receita'];
                                if (key === 'total_custos') return [fmtBRL(v), 'Custos'];
                                if (key === 'total_resultado') return [fmtBRL(v), 'Resultado'];
                                return [fmtBRL(v), key];
                              }}
                            />
                            <Legend
                              iconType="circle"
                              iconSize={8}
                              formatter={(v) => {
                                const key = String(v);
                                const label = key === 'total_frete'
                                  ? 'Receita'
                                  : key === 'total_custos'
                                    ? 'Custos'
                                    : key === 'total_resultado'
                                      ? 'Resultado'
                                      : key;
                                return <span style={{ color: textColor, fontSize: 11 }}>{label}</span>;
                              }}
                            />
                            <Area
                              type="monotone"
                              dataKey="total_frete"
                              stroke="#3b82f6"
                              fill="#3b82f6"
                              fillOpacity={0.12}
                              strokeWidth={2}
                              dot={false}
                              activeDot={{
                                r: 5,
                                cursor: 'pointer',
                                onClick: (_: any, payload: any) => {
                                  const mesIso = payload?.payload?.mes ?? '';
                                  const mesLabel = payload?.payload?.mes_label ?? mesIso;
                                  openPeriodo(mesIso, mesLabel);
                                },
                              }}
                            />
                            <Area
                              type="monotone"
                              dataKey="total_custos"
                              stroke="#f97316"
                              fill="#f97316"
                              fillOpacity={0.10}
                              strokeWidth={2}
                              dot={false}
                              activeDot={{
                                r: 5,
                                cursor: 'pointer',
                                onClick: (_: any, payload: any) => {
                                  const mesIso = payload?.payload?.mes ?? '';
                                  const mesLabel = payload?.payload?.mes_label ?? mesIso;
                                  openPeriodo(mesIso, mesLabel);
                                },
                              }}
                            />
                            <Area
                              type="monotone"
                              dataKey="total_resultado"
                              stroke="#10b981"
                              fill="#10b981"
                              fillOpacity={0.10}
                              strokeWidth={2}
                              dot={false}
                              activeDot={{
                                r: 5,
                                cursor: 'pointer',
                                onClick: (_: any, payload: any) => {
                                  const mesIso = payload?.payload?.mes ?? '';
                                  const mesLabel = payload?.payload?.mes_label ?? mesIso;
                                  openPeriodo(mesIso, mesLabel);
                                },
                              }}
                            />
                          </AreaChart>
                        </ResponsiveContainer>
                      )}
                    </>
                  );
                })()}
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5">
                {(() => {
                  const data = evolucao;

                  const isDia = (data?.[0]?.mes?.length ?? 0) === 10;
                  const granLabel = isDia ? 'por dia' : 'por mês';
                  const filtersToSend = filters.cnpjsPagadores.length > 0 ? { ...filters, cnpjsPagadores: [] } : filters;

                  const costItems = [
                    { key: 'custo_seguro', label: 'Seguro', color: '#6366f1' },
                    { key: 'custo_icms', label: 'ICMS', color: '#f97316' },
                    { key: 'custo_pis_cofins', label: 'PIS/COFINS', color: '#14b8a6' },
                    { key: 'custo_gris', label: 'GRIS', color: '#8b5cf6' },
                    { key: 'custo_pedagio', label: 'Pedágio', color: '#eab308' },
                    { key: 'custo_expedicao', label: 'Expedição', color: '#0ea5e9' },
                    { key: 'custo_transferencia', label: 'Transferência', color: '#f43f5e' },
                    { key: 'custo_transbordo', label: 'Transbordo', color: '#22c55e' },
                    { key: 'custo_vendedor', label: 'Vendedor', color: '#a855f7' },
                    { key: 'custo_recepcao', label: 'Recepção', color: '#64748b' },
                    { key: 'custo_desp_div', label: 'Desp. div.', color: '#ef4444' },
                    { key: 'custo_transferencia_real', label: 'Transf. real', color: '#06b6d4' },
                  ] as const;

                  const series = costItems
                    .map((it) => ({
                      ...it,
                      total: (data ?? []).reduce((s, row) => s + (Number((row as any)?.[it.key] ?? 0) || 0), 0),
                    }))
                    .filter(s => s.total > 0);

                  const openPeriodo = (mesIso: string, mesLabel: string) => {
                    if (!mesIso) return;
                    if (mesIso.length === 10) {
                      abrirCteDialog(`Período — ${mesLabel}`, 'periodo', '', undefined, { dia: mesIso, filters: filtersToSend });
                      return;
                    }
                    abrirCteDialog(`Período — ${mesLabel}`, 'periodo', '', mesIso, { filters: filtersToSend });
                  };

                  return (
                    <>
                      <div className="mb-4 flex items-start justify-between gap-4 flex-wrap">
                        <div>
                          <h3 className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                            <Calculator className="w-5 h-5 text-orange-500" />
                            Custos por Parcela (Tempo)
                          </h3>
                          <p className="text-xs text-slate-400 mt-0.5">{granLabel} (clique no ponto para abrir os CT-es)</p>
                        </div>
                      </div>

                      {(!data || data.length === 0 || series.length === 0) ? (
                        <div className="h-[320px] flex items-center justify-center text-sm text-slate-500 dark:text-slate-400">Sem custos no período.</div>
                      ) : (
                        <ResponsiveContainer width="100%" height={320}>
                          <AreaChart
                            data={data}
                            margin={{ top: 8, right: 16, left: 0, bottom: 16 }}
                            onClick={(e: any) => {
                              if (!e?.activePayload?.[0]) {
                                abrirCteDialog('Período', 'periodo', '', undefined, { filters: filtersToSend });
                                return;
                              }
                              const mesLabel = String(e.activeLabel ?? '');
                              const mesIso = data.find(d => d.mes_label === mesLabel)?.mes ?? '';
                              if (!mesIso) {
                                abrirCteDialog('Período', 'periodo', '', undefined, { filters: filtersToSend });
                                return;
                              }
                              openPeriodo(mesIso, mesLabel);
                            }}
                            style={{ cursor: 'pointer' }}
                          >
                            <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                            <XAxis dataKey="mes_label" tick={{ fill: textColor, fontSize: 10 }} interval={0} angle={-25} textAnchor="end" height={40} />
                            <YAxis tick={{ fill: textColor, fontSize: 11 }} tickFormatter={v => `R$${(v / 1000).toFixed(0)}k`} />
                            <RechartsTooltip
                              contentStyle={{ background: tooltipBg, border: `1px solid ${tooltipBorder}`, borderRadius: 8, fontSize: 12 }}
                              formatter={(v: number, key: string) => {
                                const s = series.find(x => x.key === key);
                                return [fmtBRL(v), s?.label || key];
                              }}
                            />
                            <Legend
                              iconType="circle"
                              iconSize={8}
                              formatter={(v) => {
                                const s = series.find(x => x.key === v);
                                return <span style={{ color: textColor, fontSize: 11 }}>{(s?.label || String(v)).substring(0, 12)}</span>;
                              }}
                            />
                            {series.map((s) => (
                              <Area
                                key={s.key}
                                type="monotone"
                                dataKey={s.key}
                                stackId="1"
                                stroke={s.color}
                                fill={s.color}
                                fillOpacity={0.14}
                                strokeWidth={1.5}
                                dot={false}
                                activeDot={{
                                  r: 5,
                                  cursor: 'pointer',
                                  onClick: (_: any, payload: any) => {
                                    const mesIso = payload?.payload?.mes ?? '';
                                    const mesLabel = payload?.payload?.mes_label ?? mesIso;
                                    openPeriodo(mesIso, mesLabel);
                                  },
                                }}
                              />
                            ))}
                          </AreaChart>
                        </ResponsiveContainer>
                      )}
                    </>
                  );
                })()}
              </div>
            </div>

            

            {evolClientes.length > 1 && (() => {
              const totaisPorCnpj: Record<string, number> = {};
              evolClientes.forEach(row => {
                Object.entries(evolClientesKeys).forEach(([cnpj]) => {
                  if (row[cnpj]) totaisPorCnpj[cnpj] = (totaisPorCnpj[cnpj] || 0) + row[cnpj];
                });
              });
              const allKeys = Object.keys(totaisPorCnpj);
              const baseKeys = (() => {
                if (filters.cnpjsPagadores.length > 0 && groupBy === 'clientes') {
                  const inter = filters.cnpjsPagadores.filter(k => allKeys.includes(k));
                  return inter.length > 0 ? inter : allKeys;
                }
                const rankKeys = clientes.map(c => c.cnpj);
                const inter = rankKeys.filter(k => allKeys.includes(k));
                return inter.length > 0 ? inter : allKeys;
              })();

              const top5cnpjs = baseKeys
                .slice()
                .sort((a, b) => (totaisPorCnpj[b] || 0) - (totaisPorCnpj[a] || 0))
                .slice(0, 5);

              const demaisCnpjs = allKeys.filter(c => !top5cnpjs.includes(c));
              const dataComDemais = evolClientes.map(row => {
                const novo: any = { mes: row.mes, mes_label: row.mes_label };
                top5cnpjs.forEach(cnpj => { novo[cnpj] = row[cnpj] ?? null; });
                if (demaisCnpjs.length > 0) {
                  novo['__demais__'] = demaisCnpjs.reduce((s, c) => s + (row[c] ?? 0), 0) || null;
                }
                return novo;
              });
              const linhas = [
                ...top5cnpjs.map((cnpj, i) => ({ key: cnpj, label: evolClientesKeys[cnpj] || cnpj, color: PALETTE[i % PALETTE.length] })),
                ...(demaisCnpjs.length > 0 ? [{ key: '__demais__', label: 'Demais', color: '#94a3b8' }] : []),
              ];
              return (
                <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5">
                  <div className="mb-4">
                    <h3 className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                      <Users className="w-5 h-5 text-indigo-500" />
                      Evolução por Cliente — Últimos 12 Meses
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">Independente do período selecionado nos filtros</p>
                  </div>
                  <ResponsiveContainer width="100%" height={260}>
                    <LineChart
                      data={dataComDemais}
                      margin={{ top: 4, right: 16, left: 0, bottom: 16 }}
                      onClick={(e: any) => {
                        if (!e?.activePayload?.[0]) return;
                        const mes = e.activeLabel;
                        const mesIso = dataComDemais.find(d => d.mes_label === mes)?.mes ?? '';
                        const key = e.activePayload[0].dataKey;
                        const l = linhas.find(l => l.key === key);
                        if (!l) return;
                        if (key === '__demais__') {
                          if (groupBy === 'grupos') {
                            abrirCteDialog(`Demais — ${mes}`, 'cliente', '__demais__', mesIso, { excluir_grupos: top5cnpjs });
                          } else {
                            abrirCteDialog(`Demais — ${mes}`, 'cliente', '__demais__', mesIso, { excluir_cnpjs: top5cnpjs });
                          }
                          return;
                        }
                        if (groupBy === 'grupos') {
                          abrirCteDialog(`${l.label} — ${mes}`, 'grupo', key, mesIso);
                        } else {
                          abrirCteDialog(`${l.label} — ${mes}`, 'cliente', key, mesIso);
                        }
                      }}
                      style={{ cursor: 'pointer' }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                    <XAxis dataKey="mes_label" tick={{ fill: textColor, fontSize: 10 }} interval={0} angle={-35} textAnchor="end" height={45} />
                    <YAxis tick={{ fill: textColor, fontSize: 11 }} tickFormatter={v => `R$${(v/1000).toFixed(0)}k`} />
                    <RechartsTooltip
                      contentStyle={{ background: tooltipBg, border: `1px solid ${tooltipBorder}`, borderRadius: 8, fontSize: 12 }}
                      formatter={(v: number, key: string) => {
                        const l = linhas.find(l => l.key === key);
                        return [fmtBRL(v), l?.label || key];
                      }}
                    />
                      <Legend
                        iconType="circle"
                        iconSize={8}
                        formatter={(v) => {
                          const l = linhas.find(l => l.key === v);
                          const label = l?.label || v;
                          return <span style={{ color: textColor, fontSize: 11 }}>{label.substring(0, 8)}</span>;
                        }}
                      />
                      {linhas.map(({ key, label, color }) => (
                      <Line
                        key={key}
                        type="monotone"
                        dataKey={key}
                        name={key}
                        stroke={color}
                        strokeWidth={2}
                        dot={false}
                        activeDot={{
                          r: 5,
                          cursor: 'pointer',
                          onClick: (_: any, payload: any) => {
                            const mesIso = payload?.payload?.mes ?? '';
                            const mesLabel = payload?.payload?.mes_label ?? mesIso;
                            if (key === '__demais__') {
                              if (groupBy === 'grupos') {
                                abrirCteDialog(`Demais — ${mesLabel}`, 'cliente', '__demais__', mesIso, { excluir_grupos: top5cnpjs });
                              } else {
                                abrirCteDialog(`Demais — ${mesLabel}`, 'cliente', '__demais__', mesIso, { excluir_cnpjs: top5cnpjs });
                              }
                              return;
                            }
                            if (groupBy === 'grupos') {
                              abrirCteDialog(`${label} — ${mesLabel}`, 'grupo', key, mesIso);
                            } else {
                              abrirCteDialog(`${label} — ${mesLabel}`, 'cliente', key, mesIso);
                            }
                          },
                        }}
                        connectNulls
                      />
                    ))}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              );
            })()}

            {evolUnidades.length > 1 && (() => {
              const totaisPorSigla: Record<string, number> = {};
              evolUnidades.forEach(row => {
                evolUnidadesKeys.forEach(sigla => {
                  if (row[sigla]) totaisPorSigla[sigla] = (totaisPorSigla[sigla] || 0) + row[sigla];
                });
              });
              const top5siglas = Object.entries(totaisPorSigla)
                .sort((a, b) => b[1] - a[1])
                .slice(0, 5)
                .map(([s]) => s);
              const demaisSiglas = evolUnidadesKeys.filter(s => !top5siglas.includes(s));
              const dataUnidComDemais = evolUnidades.map(row => {
                const novo: any = { mes: row.mes, mes_label: row.mes_label };
                top5siglas.forEach(s => { novo[s] = row[s] ?? null; });
                if (demaisSiglas.length > 0) {
                  novo['__demais__'] = demaisSiglas.reduce((sum, s) => sum + (row[s] ?? 0), 0) || null;
                }
                return novo;
              });
              const linhasU = [
                ...top5siglas.map((s, i) => ({ key: s, label: s, color: PALETTE[i % PALETTE.length] })),
                ...(demaisSiglas.length > 0 ? [{ key: '__demais__', label: 'Demais', color: '#94a3b8' }] : []),
              ];
              return (
                <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5">
                  <div className="mb-4">
                    <h3 className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                      <Truck className="w-5 h-5 text-cyan-500" />
                      Evolução por Unidade Origem — Últimos 12 Meses
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">Independente do período selecionado nos filtros</p>
                  </div>
                  <ResponsiveContainer width="100%" height={260}>
                    <LineChart
                      data={dataUnidComDemais}
                      margin={{ top: 4, right: 16, left: 0, bottom: 16 }}
                      onClick={(e: any) => {
                        if (!e?.activePayload?.[0]) return;
                        const mes = e.activeLabel;
                        const mesIso = dataUnidComDemais.find(d => d.mes_label === mes)?.mes ?? '';
                        const key = e.activePayload[0].dataKey;
                        const l = linhasU.find(l => l.key === key);
                        if (!l) return;
                        if (key === '__demais__') {
                          abrirCteDialog(`Demais Unidades — ${mes}`, 'unidade', '__demais__', mesIso, { excluir_siglas: top5siglas });
                          return;
                        }
                        abrirCteDialog(`Unidade ${l.label} — ${mes}`, 'unidade', key, mesIso);
                      }}
                      style={{ cursor: 'pointer' }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                    <XAxis dataKey="mes_label" tick={{ fill: textColor, fontSize: 10 }} interval={0} angle={-35} textAnchor="end" height={45} />
                    <YAxis tick={{ fill: textColor, fontSize: 11 }} tickFormatter={v => `R$${(v/1000).toFixed(0)}k`} />
                    <RechartsTooltip
                      contentStyle={{ background: tooltipBg, border: `1px solid ${tooltipBorder}`, borderRadius: 8, fontSize: 12 }}
                      formatter={(v: number, key: string) => {
                        const l = linhasU.find(l => l.key === key);
                        return [fmtBRL(v), l?.label || key];
                      }}
                    />
                      <Legend
                        iconType="circle"
                        iconSize={8}
                        formatter={(v) => {
                          const l = linhasU.find(l => l.key === v);
                          return <span style={{ color: textColor, fontSize: 11 }}>{l?.label || v}</span>;
                        }}
                      />
                      {linhasU.map(({ key, label, color }) => (
                      <Line
                        key={key}
                        type="monotone"
                        dataKey={key}
                        name={key}
                        stroke={color}
                        strokeWidth={2}
                        dot={false}
                        activeDot={{
                          r: 5,
                          cursor: 'pointer',
                          onClick: (_: any, payload: any) => {
                            const mesIso = payload?.payload?.mes ?? '';
                            const mesLabel = payload?.payload?.mes_label ?? mesIso;
                            if (key === '__demais__') {
                              abrirCteDialog(`Demais Unidades — ${mesLabel}`, 'unidade', '__demais__', mesIso, { excluir_siglas: top5siglas });
                              return;
                            }
                            abrirCteDialog(`Unidade ${label} — ${mesLabel}`, 'unidade', key, mesIso);
                          },
                        }}
                        connectNulls
                      />
                    ))}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              );
            })()}
          </>
        )}
      </main>

      <Dialog open={pdfDialogOpen} onOpenChange={setPdfDialogOpen}>
        <DialogContent className="sm:max-w-[900px] h-[calc(100vh-80px)] overflow-hidden flex flex-col">
          <DialogHeader className="shrink-0">
            <DialogTitle>Gerar PDF do Ranking</DialogTitle>
            <DialogDescription>
              O PDF será gerado somente com os clientes do ranking atual (recorte do painel).
              {groupBy === 'grupos' ? ' Em visão por grupo, a logo usada é do CNPJ principal.' : ''}
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto overscroll-contain pr-1 space-y-4">
            <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/40 p-3">
              <div className="flex items-center justify-between gap-4 flex-wrap">
                <div className="flex items-center gap-2">
                  <Switch checked={pdfShowQtdCtes} onCheckedChange={setPdfShowQtdCtes} />
                  <span className="text-sm text-slate-700 dark:text-slate-300">Exibir quantidade de CT-es</span>
                </div>
                <div className="flex items-center gap-2">
                  <Switch checked={pdfShowFaturamento} onCheckedChange={setPdfShowFaturamento} />
                  <span className="text-sm text-slate-700 dark:text-slate-300">Exibir receita (frete)</span>
                </div>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden">
              <div className="px-4 py-3 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between">
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Clientes no PDF ({pdfItems.length})
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {pdfLoading ? 'Lendo logos...' : 'PNG prioritário, depois JPG'}
                </div>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {pdfItems.length === 0 ? (
                  <div className="py-10 text-center text-sm text-slate-500">Nenhum cliente no ranking.</div>
                ) : (
                  pdfItems.map((it) => (
                    <div key={it.cnpj} className="px-4 py-3 bg-white dark:bg-slate-900 flex items-center gap-3">
                      <div className="w-8 h-8 rounded-full bg-indigo-600 text-white flex items-center justify-center text-xs font-bold shrink-0">
                        {it.rank}
                      </div>
                      <div className="w-[84px] h-[52px] rounded-md border border-slate-200 dark:border-slate-700 bg-white flex items-center justify-center overflow-hidden shrink-0">
                        {it.logo_url ? (
                          <img src={it.logo_url} className="max-w-full max-h-full object-contain" />
                        ) : (
                          <span className="text-[11px] text-slate-400">Sem logo</span>
                        )}
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {it.nome}
                          </div>
                          {it.is_grupo && (
                            <Badge variant="outline" className="text-[10px] px-1 py-0 h-4 shrink-0 border-indigo-300 text-indigo-600 dark:text-indigo-400">
                              Grupo
                            </Badge>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          CNPJ/CPF: {it.cnpj}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <Input
                          type="file"
                          accept="image/png,image/jpeg"
                          disabled={it.uploading}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void handleUploadLogoFromDialog(it.cnpj, f);
                            e.currentTarget.value = '';
                          }}
                          className="w-[210px]"
                        />
                        {it.uploading && <Loader2 className="w-4 h-4 animate-spin text-slate-400" />}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          <DialogFooter className="shrink-0 border-t border-slate-200 dark:border-slate-700 pt-4">
            <Button variant="outline" onClick={() => setPdfDialogOpen(false)} disabled={pdfGenerating}>
              Fechar
            </Button>
            <Button
              onClick={() => void gerarPdfRanking()}
              className="bg-indigo-600 hover:bg-indigo-700 text-white gap-2"
              disabled={pdfGenerating || pdfLoading || pdfItems.length === 0}
            >
              {pdfGenerating ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileDown className="w-4 h-4" />}
              {pdfGenerating ? 'Gerando...' : 'Gerar PDF'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={cteDialogOpen} onOpenChange={setCteDialogOpen}>
        <DialogContent className="max-w-5xl h-[85vh] grid-rows-[auto_minmax(0,1fr)] overflow-hidden">
          <DialogHeader className="shrink-0 pr-20">
            <DialogTitle>{cteDialogTitulo}</DialogTitle>
            <DialogDescription>Lista de CT-es</DialogDescription>
          </DialogHeader>
          {cteDialogLista.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={exportarCteCSV}
              className="absolute top-4 right-10 gap-1.5 z-10"
            >
              <FileDown className="w-4 h-4" />
              Exportar CSV
            </Button>
          )}

          <div className="grid grid-rows-[minmax(0,1fr)_auto_auto] gap-3 min-h-0 overflow-hidden">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 grid grid-rows-[auto_minmax(0,1fr)] min-h-0 overflow-hidden">
              <div className="min-h-0 overflow-y-auto">
                <div className={`sticky top-0 z-10 grid ${cteDialogGridCols} items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3 text-xs font-semibold text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400`}>
                  <button
                    type="button"
                    onClick={() => toggleCteSort('cte')}
                    className="text-left flex items-center gap-1 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    CT-e
                    {cteDialogSort.key === 'cte' && <ChevronDown className={`w-3 h-3 ${cteDialogSort.dir === 'asc' ? 'rotate-180' : ''}`} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleCteSort('data_emissao')}
                    className="text-left flex items-center gap-1 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    Emissão
                    {cteDialogSort.key === 'data_emissao' && <ChevronDown className={`w-3 h-3 ${cteDialogSort.dir === 'asc' ? 'rotate-180' : ''}`} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleCteSort('destinatario')}
                    className="text-left flex items-center gap-1 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    Destinatário
                    {cteDialogSort.key === 'destinatario' && <ChevronDown className={`w-3 h-3 ${cteDialogSort.dir === 'asc' ? 'rotate-180' : ''}`} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleCteSort('vlr_merc')}
                    className="text-right flex items-center justify-end gap-1 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    Vlr. Merc.
                    {cteDialogSort.key === 'vlr_merc' && <ChevronDown className={`w-3 h-3 ${cteDialogSort.dir === 'asc' ? 'rotate-180' : ''}`} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleCteSort('peso_real')}
                    className="text-right flex items-center justify-end gap-1 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    Peso
                    {cteDialogSort.key === 'peso_real' && <ChevronDown className={`w-3 h-3 ${cteDialogSort.dir === 'asc' ? 'rotate-180' : ''}`} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleCteSort('qtde_vol')}
                    className="text-right flex items-center justify-end gap-1 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    Vol.
                    {cteDialogSort.key === 'qtde_vol' && <ChevronDown className={`w-3 h-3 ${cteDialogSort.dir === 'asc' ? 'rotate-180' : ''}`} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleCteSort('vlr_frete')}
                    className="text-right flex items-center justify-end gap-1 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    Frete
                    {cteDialogSort.key === 'vlr_frete' && <ChevronDown className={`w-3 h-3 ${cteDialogSort.dir === 'asc' ? 'rotate-180' : ''}`} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleCteSort('total_custos')}
                    className="text-right flex items-center justify-end gap-1 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    Custos
                    {cteDialogSort.key === 'total_custos' && <ChevronDown className={`w-3 h-3 ${cteDialogSort.dir === 'asc' ? 'rotate-180' : ''}`} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleCteSort('resultado')}
                    className="text-right flex items-center justify-end gap-1 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    Resultado
                    {cteDialogSort.key === 'resultado' && <ChevronDown className={`w-3 h-3 ${cteDialogSort.dir === 'asc' ? 'rotate-180' : ''}`} />}
                  </button>
                </div>
                {loadingCtes ? (
                  <div className="flex h-40 items-center justify-center gap-2 text-sm text-slate-500">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Carregando CT-es...
                  </div>
                ) : cteDialogLista.length === 0 ? (
                  <div className="flex h-40 flex-col items-center justify-center gap-2 text-sm text-slate-500">
                    <Package className="h-6 w-6" />
                    Nenhum CT-e encontrado.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {cteDialogPageItems.map((cte, idx) => (
                      <div
                          key={idx}
                          className={`grid ${cteDialogGridCols} items-center gap-2 px-4 py-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-900/50`}
                        >
                          <span className="font-mono text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            <span className="inline-flex items-center gap-1.5">
                              {cte.ser_cte}{String(cte.nro_cte).padStart(6, '0')}
                              <button
                                type="button"
                                className="p-0.5 rounded hover:bg-indigo-50 dark:hover:bg-indigo-950/40 text-indigo-500 hover:text-indigo-700 dark:hover:text-indigo-300 transition-colors shrink-0"
                                onClick={(e) => { e.stopPropagation(); abrirDetalhesCte(cte); }}
                                title="Detalhes do CT-e"
                              >
                                <Info className="w-3.5 h-3.5" />
                              </button>
                            </span>
                          </span>
                          <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap">{cte.data_emissao}</span>
                          <span className="truncate text-slate-700 dark:text-slate-300">{cte.nome_dest || cte.nome_pag || '-'}</span>
                          <span className="text-right font-mono text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap tabular-nums">{fmtBRL(cte.vlr_merc)}</span>
                          <span className="text-right font-mono text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap tabular-nums">{fmtKg(cte.peso_real)}</span>
                          <span className="text-right font-mono text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap tabular-nums">{fmtNum(cte.qtde_vol)}</span>
                          <span className="text-right font-mono text-xs font-semibold text-indigo-700 dark:text-indigo-300 whitespace-nowrap tabular-nums">{fmtBRL(cte.vlr_frete)}</span>
                          <span className="text-right font-mono text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap tabular-nums">{fmtBRL(cte.total_custos ?? 0)}</span>
                          <span className={`text-right font-mono text-xs font-semibold whitespace-nowrap tabular-nums ${(Number(cte.resultado ?? 0) >= 0) ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}`}>{fmtBRL(cte.resultado ?? 0)}</span>
                        </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {cteDialogSorted.length > 0 && (
              <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2.5 text-sm shrink-0">
                <div className="text-slate-600 dark:text-slate-300">
                  {(() => {
                    const start = (cteDialogPage - 1) * CTE_PAGE_SIZE + 1;
                    const end = Math.min(cteDialogPage * CTE_PAGE_SIZE, cteDialogSorted.length);
                    return `${start}-${end} de ${cteDialogSorted.length}`;
                  })()}
                </div>
                <div className="flex items-center gap-2">
                  <Button variant="outline" size="sm" onClick={() => setCteDialogPage(1)} disabled={cteDialogPage <= 1}>
                    «
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setCteDialogPage(p => Math.max(1, p - 1))} disabled={cteDialogPage <= 1}>
                    Anterior
                  </Button>
                  <div className="text-slate-500 dark:text-slate-400 text-xs whitespace-nowrap">
                    Página {cteDialogPage} / {cteDialogTotalPages}
                  </div>
                  <Button variant="outline" size="sm" onClick={() => setCteDialogPage(p => Math.min(cteDialogTotalPages, p + 1))} disabled={cteDialogPage >= cteDialogTotalPages}>
                    Próxima
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setCteDialogPage(cteDialogTotalPages)} disabled={cteDialogPage >= cteDialogTotalPages}>
                    »
                  </Button>
                </div>
              </div>
            )}

            {cteDialogTotais && (
              <div className={`grid ${cteDialogGridCols} items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 px-4 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 shrink-0`}>
                <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap">{cteDialogSorted.length} CT-es</span>
                <span />
                <span />
                <span className="text-right font-mono whitespace-nowrap tabular-nums">{fmtBRL(cteDialogTotais.vlr_merc)}</span>
                <span className="text-right font-mono whitespace-nowrap tabular-nums">{fmtKg(cteDialogTotais.peso_real)}</span>
                <span className="text-right font-mono whitespace-nowrap tabular-nums">{fmtNum(cteDialogTotais.qtde_vol)}</span>
                <span className="text-right font-mono text-indigo-700 dark:text-indigo-300 whitespace-nowrap tabular-nums">{fmtBRL(cteDialogTotais.vlr_frete)}</span>
                <span className="text-right font-mono whitespace-nowrap tabular-nums">{fmtBRL(cteDialogTotais.total_custos ?? 0)}</span>
                <span className={`text-right font-mono font-semibold whitespace-nowrap tabular-nums ${(Number(cteDialogTotais.total_resultado ?? 0) >= 0) ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}`}>{fmtBRL(cteDialogTotais.total_resultado ?? 0)}</span>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <CteDetalhesDialog
        cte={cteDetalhe}
        open={cteDetalheOpen && !!cteDetalhe}
        onOpenChange={(open) => {
          setCteDetalheOpen(open);
          if (!open) setCteDetalhe(null);
        }}
      >
        <span />
      </CteDetalhesDialog>

      <Dialog open={showFilters} onOpenChange={setShowFilters}>
        <DialogContent className="sm:max-w-[680px] bg-white dark:bg-slate-900 max-h-[90vh] overflow-y-auto overscroll-contain">
          <DialogHeader>
            <DialogTitle className="text-slate-900 dark:text-slate-100">Filtros</DialogTitle>
            <DialogDescription className="text-slate-500 dark:text-slate-400">
              Personalize a visualização do resultado
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-5 py-2">
            <div className="space-y-3">
              <Label className="text-slate-900 dark:text-slate-100">Período de Emissão</Label>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs text-slate-500">Início</Label>
                  <Input
                    type="date"
                    value={tempFilters.periodoEmissaoInicio}
                    onChange={e => setTempFilters({ ...tempFilters, periodoEmissaoInicio: e.target.value })}
                    className="dark:bg-slate-800 dark:border-slate-700 dark:[color-scheme:dark]"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-slate-500">Fim</Label>
                  <Input
                    type="date"
                    value={tempFilters.periodoEmissaoFim}
                    onChange={e => setTempFilters({ ...tempFilters, periodoEmissaoFim: e.target.value })}
                    className="dark:bg-slate-800 dark:border-slate-700 dark:[color-scheme:dark]"
                  />
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-slate-900 dark:text-slate-100">Tipo de Frete</Label>
              <div className="flex gap-2">
                {[{ v: '', l: 'Todos' }, { v: 'C', l: 'CIF' }, { v: 'F', l: 'FOB' }].map(({ v, l }) => (
                  <button
                    key={v}
                    onClick={() => setTempFilters({ ...tempFilters, tpFrete: v })}
                    className={`px-4 py-1.5 rounded-full text-sm font-medium border transition-colors ${
                      tempFilters.tpFrete === v
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {l}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-slate-900 dark:text-slate-100">Unidade(s) Origem</Label>
              <FilterSelectUnidadeOrdered
                value={tempFilters.siglaEmit}
                onChange={v => setTempFilters({ ...tempFilters, siglaEmit: v })}
                disabled={userUnit && userUnit !== 'MTZ'} // Desabilita se a unidade do usuário for diferente de MTZ
              />
            </div>

            <div className="space-y-2">
              <Label className="text-slate-900 dark:text-slate-100">Unidade(s) Destino</Label>
              <FilterSelectUnidadeOrdered
                value={tempFilters.siglaDest}
                onChange={v => setTempFilters({ ...tempFilters, siglaDest: v })}
              />
            </div>

            <div className="space-y-2">
              <Label className="text-slate-900 dark:text-slate-100">Vendedor</Label>
              <FilterSelectVendedor value={tempFilters.vendedorLogin} onChange={(v) => setTempFilters({ ...tempFilters, vendedorLogin: v })} includeSemVendedor disabled={usuarioEhVendedorLogado} />
            </div>

            <div className="space-y-2">
              <Label className="text-slate-900 dark:text-slate-100">Clientes Pagadores</Label>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Por padrão exibe os {tempFilters.topN} maiores. Selecione até 10 clientes específicos.
              </p>
              <div className="space-y-2 pt-1">
                <Label className="text-xs text-slate-500">Tamanho do ranking</Label>
                <div className="flex gap-2">
                  {([
                    { v: 10 as const, l: 'Top 10' },
                    { v: 20 as const, l: 'Top 20' },
                  ]).map(({ v, l }) => (
                    <button
                      key={v}
                      onClick={() => setTempFilters({ ...tempFilters, topN: v })}
                      className={`px-4 py-1.5 rounded-full text-sm font-medium border transition-colors ${
                        tempFilters.topN === v
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {l}
                    </button>
                  ))}
                </div>
              </div>
              <Button
                variant="outline"
                className="w-full justify-between dark:border-slate-600 dark:hover:bg-slate-800"
                onClick={() => {
                  setClienteSearch('');
                  setClientesSelecionados(
                    tempFilters.cnpjsPagadores.map(cnpj => {
                      const found = clienteOpcoes.find(c => c.cnpj === cnpj);
                      return found || { cnpj, nome: cnpj, total_frete: 0 };
                    })
                  );
                  setClienteDialogOpen(true);
                }}
              >
                <span className="text-slate-600 dark:text-slate-300">
                  {tempFilters.cnpjsPagadores.length === 0
                    ? `Top ${tempFilters.topN} automático`
                    : `${tempFilters.cnpjsPagadores.length} cliente(s) selecionado(s)`}
                </span>
                <ChevronDown className="w-4 h-4 text-slate-400" />
              </Button>
              {tempFilters.cnpjsPagadores.length > 0 && (
                <button
                  className="text-xs text-red-500 hover:underline"
                  onClick={() => setTempFilters({ ...tempFilters, cnpjsPagadores: [] })}
                >
                  Limpar seleção (voltar ao top {tempFilters.topN})
                </button>
              )}
            </div>
          </div>

          <div className="flex justify-between gap-2 pt-4 border-t border-slate-200 dark:border-slate-700">
            <Button variant="outline" onClick={clearFilters} className="dark:border-slate-700 dark:hover:bg-slate-800">
              <X className="w-4 h-4 mr-2" />
              Limpar Tudo
            </Button>
            <div className="flex gap-2">
              <Button variant="outline" onClick={cancelFilters} className="dark:border-slate-700 dark:hover:bg-slate-800">
                Cancelar
              </Button>
              <Button onClick={applyFilters} className="bg-indigo-600 hover:bg-indigo-700 text-white">
                <Check className="w-4 h-4 mr-2" />
                Aplicar
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={clienteDialogOpen} onOpenChange={setClienteDialogOpen}>
        <DialogContent className="sm:max-w-[520px] max-h-[80vh] grid-rows-[auto_minmax(0,1fr)] overflow-hidden bg-white dark:bg-slate-900">
          <DialogHeader className="shrink-0">
            <DialogTitle className="text-slate-900 dark:text-slate-100">Selecionar Clientes</DialogTitle>
            <DialogDescription className="text-slate-500 dark:text-slate-400">
              Selecione até 10 clientes. Ordenados por receita (frete) no período.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-rows-[auto_auto_minmax(0,1fr)_auto] gap-3 min-h-0 overflow-hidden">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
              <Input
                value={clienteSearch}
                onChange={e => setClienteSearch(e.target.value)}
                placeholder="Buscar por nome..."
                className="pl-9 dark:bg-slate-800 dark:border-slate-700"
              />
            </div>

            {clientesSelecionados.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {clientesSelecionados.map(c => (
                  <Badge
                    key={c.cnpj}
                    variant="secondary"
                    className="gap-1 cursor-pointer hover:bg-red-100 dark:hover:bg-red-900/30"
                    onClick={() => toggleClienteSelecionado(c)}
                  >
                    {c.nome.split(' ').slice(0, 2).join(' ')}
                    <X className="w-3 h-3" />
                  </Badge>
                ))}
              </div>
            )}

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-y-auto min-h-0">
              {loadingClientes ? (
                <div className="flex items-center justify-center py-10 gap-2 text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span className="text-sm">Carregando...</span>
                </div>
              ) : clienteOpcoes.length === 0 ? (
                <div className="flex items-center justify-center py-10 text-slate-400 text-sm">
                  Nenhum cliente encontrado
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {clienteOpcoes.map((c, i) => {
                    const selected = clientesSelecionados.some(x => x.cnpj === c.cnpj);
                    return (
                      <div
                        key={c.cnpj}
                        onClick={() => toggleClienteSelecionado(c)}
                        className={`flex items-center gap-3 px-4 py-2.5 cursor-pointer transition-colors ${
                          selected
                            ? 'bg-indigo-50 dark:bg-indigo-950/40'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                        }`}
                      >
                        <div
                          className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold text-white shrink-0"
                          style={{ backgroundColor: PALETTE[i % PALETTE.length] }}
                        >
                          {i + 1}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">{c.nome}</p>
                          <div className="text-xs text-slate-400 flex items-center gap-2">
                            <span>{fmtBRL(c.total_frete)}</span>
                            <span>•</span>
                            <span className={`font-mono font-semibold ${((c.total_resultado ?? 0) >= 0) ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}`}>
                              {fmtBRL(c.total_resultado ?? 0)}
                            </span>
                          </div>
                        </div>
                        {selected && <Check className="w-4 h-4 text-indigo-600 shrink-0" />}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex justify-between items-center pt-2 border-t border-slate-200 dark:border-slate-700">
              <span className="text-xs text-slate-500">{clientesSelecionados.length}/10 selecionados</span>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => setClienteDialogOpen(false)} className="dark:border-slate-700">
                  Cancelar
                </Button>
                <Button size="sm" onClick={confirmarClientes} className="bg-indigo-600 hover:bg-indigo-700 text-white">
                  <Check className="w-3.5 h-3.5 mr-1" />
                  Confirmar
                </Button>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={metaClientesOpen} onOpenChange={setMetaClientesOpen}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto overscroll-contain bg-white dark:bg-slate-900">
          <DialogHeader>
            <DialogTitle className="text-slate-900 dark:text-slate-100">Configurar Metas por Cliente</DialogTitle>
            <DialogDescription className="text-slate-500 dark:text-slate-400">
              Metas são mensais. Em visão por grupo, configure a meta no CNPJ principal do grupo.
            </DialogDescription>
          </DialogHeader>

          <div className="flex items-center gap-3 flex-wrap">
            <div className="relative flex-1 min-w-[240px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
              <Input
                value={metaClientesSearch}
                onChange={(e) => setMetaClientesSearch(e.target.value)}
                placeholder="Buscar cliente/grupo..."
                className="pl-9 dark:bg-slate-800 dark:border-slate-700"
              />
            </div>
            <div className="flex items-center gap-2">
              <Switch checked={metaClientesOnlyWithMeta} onCheckedChange={setMetaClientesOnlyWithMeta} />
              <span className="text-sm text-slate-700 dark:text-slate-300">Somente com meta</span>
            </div>
            <Button variant="outline" onClick={() => void carregarMetasClientes()} className="dark:border-slate-700 dark:hover:bg-slate-800">
              Buscar
            </Button>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
            {metaClientesLoading ? (
              <div className="flex items-center justify-center py-10 gap-2 text-slate-400">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span className="text-sm">Carregando...</span>
              </div>
            ) : metaClientesItems.length === 0 ? (
              <div className="flex items-center justify-center py-10 text-slate-400 text-sm">Nenhum registro</div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {metaClientesItems.map((it: any) => {
                  const cnpj = String(it?.cnpj ?? '');
                  const nome = String(it?.nome ?? '');
                  const isPrincipal = Boolean(it?.is_principal_grupo);
                  const v = metaClientesDraft[cnpj] ?? '';
                  return (
                    <div key={cnpj} className="px-4 py-3 bg-white dark:bg-slate-900 flex items-center gap-3">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">{nome || cnpj}</div>
                          {isPrincipal && (
                            <Badge variant="outline" className="text-[10px] px-1 py-0 h-4 shrink-0 border-indigo-300 text-indigo-600 dark:text-indigo-400">
                              Grupo
                            </Badge>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 truncate">CNPJ: {cnpj}</div>
                      </div>
                      <Input
                        value={v}
                        onChange={(e) => setMetaClientesDraft((prev) => ({ ...prev, [cnpj]: e.target.value }))}
                        placeholder="0,00"
                        className="w-[160px] dark:bg-slate-800 dark:border-slate-700 text-right font-mono"
                      />
                      <Button size="sm" onClick={() => void salvarMetaCliente(cnpj, metaClientesDraft[cnpj] ?? '')} className="bg-indigo-600 hover:bg-indigo-700 text-white">
                        Salvar
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setMetaClientesDraft((prev) => ({ ...prev, [cnpj]: '' }));
                          void salvarMetaCliente(cnpj, '');
                        }}
                        className="dark:border-slate-700"
                        title="Remover meta"
                      >
                        <X className="w-4 h-4" />
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={metaUnidadesOpen} onOpenChange={setMetaUnidadesOpen}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto overscroll-contain bg-white dark:bg-slate-900">
          <DialogHeader>
            <DialogTitle className="text-slate-900 dark:text-slate-100">Configurar Metas por Unidade</DialogTitle>
            <DialogDescription className="text-slate-500 dark:text-slate-400">
              Metas são mensais. No painel, a meta da empresa é a soma das metas das unidades.
            </DialogDescription>
          </DialogHeader>

          <div className="flex items-center gap-3 flex-wrap">
            <div className="relative flex-1 min-w-[240px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
              <Input
                value={metaUnidadesSearch}
                onChange={(e) => setMetaUnidadesSearch(e.target.value)}
                placeholder="Buscar unidade..."
                className="pl-9 dark:bg-slate-800 dark:border-slate-700"
              />
            </div>
            <div className="flex items-center gap-2">
              <Switch checked={metaUnidadesOnlyWithMeta} onCheckedChange={setMetaUnidadesOnlyWithMeta} />
              <span className="text-sm text-slate-700 dark:text-slate-300">Somente com meta</span>
            </div>
            <Button variant="outline" onClick={() => void carregarMetasUnidades()} className="dark:border-slate-700 dark:hover:bg-slate-800">
              Buscar
            </Button>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
            {metaUnidadesLoading ? (
              <div className="flex items-center justify-center py-10 gap-2 text-slate-400">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span className="text-sm">Carregando...</span>
              </div>
            ) : metaUnidadesItems.length === 0 ? (
              <div className="flex items-center justify-center py-10 text-slate-400 text-sm">Nenhum registro</div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {metaUnidadesItems.map((it: any) => {
                  const sigla = String(it?.sigla ?? '');
                  const nome = String(it?.nome ?? '');
                  const v = metaUnidadesDraft[sigla] ?? '';
                  return (
                    <div key={sigla} className="px-4 py-3 bg-white dark:bg-slate-900 flex items-center gap-3">
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {sigla} — {nome || 'Sem nome'}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 truncate">CNPJ: {String(it?.cnpj ?? '')}</div>
                      </div>
                      <Input
                        value={v}
                        onChange={(e) => setMetaUnidadesDraft((prev) => ({ ...prev, [sigla]: e.target.value }))}
                        placeholder="0,00"
                        className="w-[160px] dark:bg-slate-800 dark:border-slate-700 text-right font-mono"
                      />
                      <Button size="sm" onClick={() => void salvarMetaUnidade(sigla, metaUnidadesDraft[sigla] ?? '')} className="bg-indigo-600 hover:bg-indigo-700 text-white">
                        Salvar
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setMetaUnidadesDraft((prev) => ({ ...prev, [sigla]: '' }));
                          void salvarMetaUnidade(sigla, '');
                        }}
                        className="dark:border-slate-700"
                        title="Remover meta"
                      >
                        <X className="w-4 h-4" />
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </DashboardLayout>
  );
}
