import { useMemo, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider,
  InputAdornment, Paper, Skeleton, Stack, Tab, Table, TableBody, TableCell, TableContainer, TableHead,
  TableRow, Tabs, TextField, Typography,
} from '@mui/material'
import {
  AccountBalanceRounded, CheckRounded, EngineeringRounded, PaymentsRounded, ReceiptLongRounded,
  ReplayRounded, SearchRounded, StorefrontRounded, SyncRounded,
} from '@mui/icons-material'
import { apiClient } from '../../shared/api/apiClient'
import { getApiErrorMessage } from '../../shared/api/apiError'
import { ClientPaginationBar } from '../../shared/components/ClientPaginationBar'
import { OpsEmptyState, OpsPageHeader, OpsStatCard } from './OpsComponents'

type Transaction = {
  id: string; orderId: string; orderNumber: string | null; type: string; amount: number
  reference: string; note: string | null; confirmedAtUtc: string
}
type Report = {
  customerReceipts: { totalReceived: number; totalRefunded: number; netReceived: number }
  labPayments: { totalPayable: number; totalPaid: number; outstanding: number }
  business: { revenueAfterRefunds: number; labCostsRecognized: number; remainingCash: number }
  transactions: Transaction[]
}
type PayableStatus = 'Eligible' | 'Approved' | 'Paid'
type Payable = {
  id: string; jobId: string; orderId: string; orderNumber: string | null; labId: string; labName: string | null
  grossAmount: number; deductionAmount: number; netAmount: number; status: PayableStatus; eligibleAtUtc: string
  paidAtUtc: string | null; paymentReference: string | null
}

const money = (n: number) => new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(n)
const date = (d: string) => new Date(d).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })
const dateTime = (d: string) => new Date(d).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' })
const shortId = (id: string) => id.slice(0, 8).toUpperCase()

const PAYABLE_STATUS: Record<PayableStatus, { label: string; color: 'warning' | 'info' | 'success' }> = {
  Eligible: { label: 'Chờ duyệt chi', color: 'warning' },
  Approved: { label: 'Chờ chuyển khoản', color: 'info' },
  Paid: { label: 'Đã chi', color: 'success' },
}
const TX_TYPE: Record<string, { label: string; sign: '+' | '−' | '' }> = {
  Receipt: { label: 'Thu tiền khách', sign: '+' },
  Refund: { label: 'Hoàn tiền khách', sign: '−' },
  LabCorrection: { label: 'Điều chỉnh công nợ lab', sign: '' },
}

const PAYABLE_TABS = [
  { value: 'all', label: 'Tất cả' },
  { value: 'Eligible', label: 'Chờ duyệt chi' },
  { value: 'Approved', label: 'Chờ chuyển khoản' },
  { value: 'Paid', label: 'Đã chi' },
] as const
const TX_TABS = [
  { value: 'all', label: 'Tất cả' },
  { value: 'Receipt', label: 'Thu' },
  { value: 'Refund', label: 'Hoàn' },
] as const

function invalidateFinance(qc: ReturnType<typeof useQueryClient>) {
  for (const key of ['lab-payables', 'finance-report', 'lab-finance', 'ops-lab-summary']) qc.invalidateQueries({ queryKey: [key] })
}

/**
 * Ops finance & reconciliation: KPIs, a cash-flow statement, the lab payable workflow
 * (approve → pay with a bank reference) and the transaction ledger. Every total traces back to
 * confirmed transactions and accepted-job payables.
 */
export default function FinancePage() {
  const qc = useQueryClient()
  const report = useQuery({ queryKey: ['finance-report'], queryFn: () => apiClient.get<Report>('/finance/reports').then(r => r.data) })
  const payables = useQuery({ queryKey: ['lab-payables'], queryFn: () => apiClient.get<Payable[]>('/finance/lab-payables').then(r => r.data) })
  const sync = useMutation({
    mutationFn: () => apiClient.post<{ created: number; corrected: number }>('/finance/lab-payables/sync').then(r => r.data),
    onSuccess: () => invalidateFinance(qc),
  })
  const change = useMutation({
    mutationFn: ({ id, reference }: { id: string; reference?: string }) => reference
      ? apiClient.post(`/finance/lab-payables/${id}/pay`, { reference })
      : apiClient.post(`/finance/lab-payables/${id}/approve`),
    onSettled: () => invalidateFinance(qc),
  })

  const [payTarget, setPayTarget] = useState<Payable | null>(null)
  const [reference, setReference] = useState('')

  const r = report.data
  const rows = useMemo(() => payables.data ?? [], [payables.data])
  const transactions = useMemo(() => r?.transactions ?? [], [r])
  const loading = report.isLoading || payables.isLoading

  const stats = useMemo(() => {
    const count = (s: PayableStatus) => rows.filter(p => p.status === s).length
    return {
      receipts: transactions.filter(t => t.type === 'Receipt').length,
      refunds: transactions.filter(t => t.type === 'Refund').length,
      eligible: count('Eligible'), approved: count('Approved'), paid: count('Paid'),
    }
  }, [rows, transactions])

  const refundShare = r && r.customerReceipts.totalReceived > 0
    ? Math.round((r.customerReceipts.totalRefunded / r.customerReceipts.totalReceived) * 1000) / 10
    : 0

  async function confirmPaid() {
    if (!payTarget || !reference.trim()) return
    await change.mutateAsync({ id: payTarget.id, reference: reference.trim() })
    setPayTarget(null)
  }

  return <Box className="ops-page"><Stack className="ops-page-body" spacing={3}>
    <OpsPageHeader
      eyebrow="Đối soát & báo cáo"
      title="Tài chính & đối soát"
      description="Theo dõi dòng tiền thu, hoàn và chi trả cho lab. Mọi số tổng hợp đều truy ngược được về giao dịch và công nợ theo job."
      actions={<Button variant="contained" startIcon={sync.isPending ? <CircularProgress size={16} color="inherit" /> : <SyncRounded />}
        onClick={() => sync.mutate()} disabled={sync.isPending}>Đồng bộ công nợ nghiệm thu</Button>}
    />

    {(report.isError || payables.isError) && <Alert severity="error">Không tải được dữ liệu tài chính. Vui lòng tải lại trang.</Alert>}
    {sync.isError && <Alert severity="error">{getApiErrorMessage(sync.error, 'Không đồng bộ được công nợ nghiệm thu.')}</Alert>}
    {sync.isSuccess && <Alert severity="success" onClose={() => sync.reset()}>
      {sync.data.created + sync.data.corrected === 0
        ? 'Công nợ đã khớp với các job nghiệm thu, không có thay đổi.'
        : `Đã tạo ${sync.data.created} khoản công nợ mới và điều chỉnh ${sync.data.corrected} khoản.`}
    </Alert>}
    {change.isError && !payTarget && <Alert severity="error" onClose={() => change.reset()}>{getApiErrorMessage(change.error, 'Không thể cập nhật khoản công nợ.')}</Alert>}

    <Box className="ops-overview-grid">
      <OpsStatCard label="Thực thu khách hàng" icon={<PaymentsRounded />} loading={loading}
        value={money(r?.customerReceipts.totalReceived ?? 0)} hint={`${stats.receipts} giao dịch thu đã xác nhận`} />
      <OpsStatCard label="Đã hoàn khách" icon={<ReplayRounded />} tone="error" loading={loading}
        value={money(r?.customerReceipts.totalRefunded ?? 0)} hint={`${refundShare}% thực thu · ${stats.refunds} giao dịch hoàn`} />
      <OpsStatCard label="Đã chi trả lab" icon={<AccountBalanceRounded />} tone="success" loading={loading}
        value={money(r?.labPayments.totalPaid ?? 0)} hint={`${stats.paid} khoản đã chuyển khoản`} />
      <OpsStatCard label="Còn phải trả lab" icon={<EngineeringRounded />} tone="warning" loading={loading}
        value={money(r?.labPayments.outstanding ?? 0)} hint={`${stats.eligible} chờ duyệt · ${stats.approved} chờ chuyển khoản`} />
    </Box>

    <Box className="ops-board-grid">
      <PayablesPanel rows={rows} loading={payables.isLoading} busyId={change.isPending ? change.variables?.id : undefined}
        onApprove={p => change.mutate({ id: p.id })}
        onPay={p => { change.reset(); setReference(''); setPayTarget(p) }} />
      <Stack spacing={2.75} sx={{ minWidth: 0 }}>
        <CashFlowPanel report={r} loading={report.isLoading} />
        <LabBalancesPanel rows={rows} loading={payables.isLoading} />
      </Stack>
    </Box>

    <TransactionsPanel transactions={transactions} loading={report.isLoading} />
  </Stack>

  <Dialog open={payTarget !== null} onClose={() => !change.isPending && setPayTarget(null)} fullWidth maxWidth="xs">
    <DialogTitle>Xác nhận đã chi trả lab</DialogTitle>
    <DialogContent>
      {payTarget && <Stack spacing={2} sx={{ pt: 0.5 }}>
        <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 1.5 }}>
          <StatementLine label="Lab" value={payTarget.labName ?? shortId(payTarget.labId)} />
          <StatementLine label="Đơn hàng" value={payTarget.orderNumber ?? shortId(payTarget.orderId)} />
          <StatementLine label="Số tiền chuyển khoản" value={money(payTarget.netAmount)} strong />
        </Box>
        <TextField autoFocus required label="Mã giao dịch ngân hàng" value={reference}
          onChange={e => setReference(e.target.value)} inputProps={{ maxLength: 100 }}
          helperText="Dùng để đối soát với sao kê ngân hàng." />
        {change.isError && <Alert severity="error">{getApiErrorMessage(change.error, 'Không thể ghi nhận khoản chi.')}</Alert>}
      </Stack>}
    </DialogContent>
    <DialogActions sx={{ px: 3, pb: 2 }}>
      <Button onClick={() => setPayTarget(null)} disabled={change.isPending}>Hủy</Button>
      <Button variant="contained" color="success" onClick={confirmPaid} disabled={change.isPending || !reference.trim()}
        startIcon={change.isPending ? <CircularProgress size={16} color="inherit" /> : <CheckRounded />}>
        Xác nhận đã chi
      </Button>
    </DialogActions>
  </Dialog>
  </Box>
}

function PanelHeading({ icon, title, description, action }: { icon: ReactNode; title: string; description: string; action?: ReactNode }) {
  return <Box className="ops-panel-heading">
    <Box sx={{ minWidth: 0 }}>
      <Box className="ops-panel-title"><Box sx={{ color: '#8C7CAF', display: 'flex', '& svg': { fontSize: 19 } }}>{icon}</Box><h2>{title}</h2></Box>
      <p>{description}</p>
    </Box>
    {action}
  </Box>
}

function PayablesPanel({ rows, loading, busyId, onApprove, onPay }: {
  rows: Payable[]; loading: boolean; busyId?: string; onApprove: (p: Payable) => void; onPay: (p: Payable) => void
}) {
  const [tab, setTab] = useState<(typeof PAYABLE_TABS)[number]['value']>('all')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState(10)

  const term = search.trim().toLowerCase()
  const filtered = rows.filter(p => (tab === 'all' || p.status === tab)
    && (!term || [p.orderNumber, p.labName, p.jobId, p.orderId].some(v => v?.toLowerCase().includes(term))))
  const visible = filtered.slice(page * pageSize, page * pageSize + pageSize)
  const countFor = (value: string) => value === 'all' ? rows.length : rows.filter(p => p.status === value).length

  return <Paper variant="outlined" className="ops-panel">
    <PanelHeading icon={<StorefrontRounded />} title="Công nợ lab"
      description="Mỗi job nghiệm thu đạt tạo một khoản phải trả. Duyệt chi rồi xác nhận khi đã chuyển khoản." />
    <Box className="ops-filter-bar">
      <Tabs value={tab} onChange={(_, v) => { setTab(v); setPage(0) }} variant="scrollable" sx={{ minHeight: 36, '& .MuiTab-root': { minHeight: 36, fontSize: 12, textTransform: 'none' } }}>
        {PAYABLE_TABS.map(t => <Tab key={t.value} value={t.value} label={`${t.label} (${countFor(t.value)})`} />)}
      </Tabs>
      <TextField size="small" placeholder="Tìm mã đơn, lab…" value={search} onChange={e => { setSearch(e.target.value); setPage(0) }}
        InputProps={{ startAdornment: <InputAdornment position="start"><SearchRounded fontSize="small" /></InputAdornment> }} sx={{ width: { xs: '100%', sm: 220 } }} />
    </Box>
    {loading ? <Box sx={{ p: 2.5 }}>{[0, 1, 2, 3].map(i => <Skeleton key={i} height={44} />)}</Box>
      : filtered.length === 0 ? <OpsEmptyState icon={<StorefrontRounded />} title="Không có khoản công nợ nào"
        description={rows.length === 0 ? 'Bấm “Đồng bộ công nợ nghiệm thu” để tạo công nợ từ các job đã nghiệm thu.' : 'Không có khoản nào khớp bộ lọc hiện tại.'} />
      : <TableContainer>
        <Table size="small">
          <TableHead><TableRow>
            <TableCell>Đơn hàng / job</TableCell><TableCell>Lab</TableCell><TableCell>Nghiệm thu</TableCell>
            <TableCell align="right">Tiền công</TableCell><TableCell align="right">Khấu trừ</TableCell>
            <TableCell align="right">Thực trả</TableCell><TableCell>Trạng thái</TableCell><TableCell align="right">Thao tác</TableCell>
          </TableRow></TableHead>
          <TableBody>{visible.map(p => {
            const status = PAYABLE_STATUS[p.status] ?? { label: p.status, color: 'info' as const }
            const busy = busyId === p.id
            return <TableRow key={p.id} hover>
              <TableCell>
                <Typography sx={{ fontSize: 12, fontWeight: 650 }}>{p.orderNumber ?? shortId(p.orderId)}</Typography>
                <Typography sx={{ fontSize: 11, color: 'text.secondary', fontFamily: 'monospace' }}>Job {shortId(p.jobId)}</Typography>
              </TableCell>
              <TableCell>{p.labName ?? shortId(p.labId)}</TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{date(p.eligibleAtUtc)}</TableCell>
              <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{money(p.grossAmount)}</TableCell>
              <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', color: p.deductionAmount > 0 ? 'text.primary' : 'text.disabled' }}>
                {p.deductionAmount > 0 ? `−${money(p.deductionAmount)}` : '—'}
              </TableCell>
              <TableCell align="right" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{money(p.netAmount)}</TableCell>
              <TableCell><Chip size="small" variant="outlined" color={status.color} label={status.label} /></TableCell>
              <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                {p.status === 'Eligible' && <Button size="small" variant="outlined" disabled={busy} onClick={() => onApprove(p)}>{busy ? 'Đang duyệt…' : 'Duyệt chi'}</Button>}
                {p.status === 'Approved' && <Button size="small" variant="contained" color="success" disabled={busy} onClick={() => onPay(p)}>Xác nhận đã chi</Button>}
                {p.status === 'Paid' && <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>
                  {p.paidAtUtc ? date(p.paidAtUtc) : ''}{p.paymentReference ? ` · ${p.paymentReference}` : ''}
                </Typography>}
              </TableCell>
            </TableRow>
          })}</TableBody>
        </Table>
        <ClientPaginationBar count={filtered.length} page={page} pageSize={pageSize} onPageChange={setPage}
          onPageSizeChange={size => { setPageSize(size); setPage(0) }} />
      </TableContainer>}
  </Paper>
}

function StatementLine({ label, value, strong = false, muted = false }: { label: string; value: string; strong?: boolean; muted?: boolean }) {
  return <Stack direction="row" justifyContent="space-between" alignItems="baseline" gap={2} sx={{ py: 0.75 }}>
    <Typography sx={{ fontSize: strong ? 13 : 12, fontWeight: strong ? 700 : 400, color: muted ? 'text.secondary' : 'text.primary' }}>{label}</Typography>
    <Typography sx={{ fontSize: strong ? 15 : 13, fontWeight: strong ? 750 : 500, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', color: muted ? 'text.secondary' : 'text.primary' }}>{value}</Typography>
  </Stack>
}

function CashFlowPanel({ report, loading }: { report?: Report; loading: boolean }) {
  return <Paper variant="outlined" className="ops-panel">
    <PanelHeading icon={<AccountBalanceRounded />} title="Báo cáo dòng tiền" description="Từ tiền thực thu đến số dư sau khi tất toán lab." />
    <Box sx={{ px: 2.75, py: 1.5 }}>
      {loading || !report ? [0, 1, 2, 3, 4].map(i => <Skeleton key={i} height={32} />) : <>
        <StatementLine label="Thực thu khách hàng" value={money(report.customerReceipts.totalReceived)} />
        <StatementLine label="Hoàn tiền khách" value={`−${money(report.customerReceipts.totalRefunded)}`} muted />
        <Divider sx={{ my: 0.5 }} />
        <StatementLine label="Thu thuần" value={money(report.customerReceipts.netReceived)} strong />
        <StatementLine label="Đã chi trả lab" value={`−${money(report.labPayments.totalPaid)}`} muted />
        <Divider sx={{ my: 0.5 }} />
        <StatementLine label="Dòng tiền hiện có" value={money(report.business.remainingCash)} strong />
        <StatementLine label="Còn phải trả lab" value={`−${money(report.labPayments.outstanding)}`} muted />
        <Divider sx={{ my: 0.5 }} />
        <StatementLine label="Số dư sau khi tất toán lab" value={money(report.business.remainingCash - report.labPayments.outstanding)} strong />
        <Typography sx={{ fontSize: 11, color: 'text.secondary', mt: 1 }}>
          Tính trên giao dịch đã xác nhận và công nợ của các job đã nghiệm thu.
        </Typography>
      </>}
    </Box>
  </Paper>
}

function LabBalancesPanel({ rows, loading }: { rows: Payable[]; loading: boolean }) {
  const labs = useMemo(() => {
    const byLab = new Map<string, { id: string; name: string; total: number; outstanding: number; count: number }>()
    for (const p of rows) {
      const lab = byLab.get(p.labId) ?? { id: p.labId, name: p.labName ?? shortId(p.labId), total: 0, outstanding: 0, count: 0 }
      lab.total += p.netAmount
      lab.count += 1
      if (p.status !== 'Paid') lab.outstanding += p.netAmount
      byLab.set(p.labId, lab)
    }
    return [...byLab.values()].sort((a, b) => b.outstanding - a.outstanding || b.total - a.total)
  }, [rows])

  return <Paper variant="outlined" className="ops-panel">
    <PanelHeading icon={<StorefrontRounded />} title="Công nợ theo lab" description="Tổng phải trả và phần còn nợ của từng lab." />
    {loading ? <Box sx={{ p: 2.5 }}>{[0, 1].map(i => <Skeleton key={i} height={40} />)}</Box>
      : labs.length === 0 ? <Typography sx={{ p: 2.75, fontSize: 12, color: 'text.secondary' }}>Chưa có công nợ lab.</Typography>
      : labs.map(lab => <Box key={lab.id} className="ops-lab-load">
        <Stack direction="row" justifyContent="space-between" alignItems="baseline" gap={2}>
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontSize: 13, fontWeight: 650 }} noWrap>{lab.name}</Typography>
            <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>{lab.count} khoản · tổng {money(lab.total)}</Typography>
          </Box>
          <Box sx={{ textAlign: 'right', flexShrink: 0 }}>
            <Typography sx={{ fontSize: 13, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{money(lab.outstanding)}</Typography>
            <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>{lab.outstanding > 0 ? 'còn phải trả' : 'đã tất toán'}</Typography>
          </Box>
        </Stack>
      </Box>)}
  </Paper>
}

function TransactionsPanel({ transactions, loading }: { transactions: Transaction[]; loading: boolean }) {
  const [tab, setTab] = useState<(typeof TX_TABS)[number]['value']>('all')
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState(10)
  const filtered = transactions.filter(t => tab === 'all' || t.type === tab)
  const visible = filtered.slice(page * pageSize, page * pageSize + pageSize)

  return <Paper variant="outlined" className="ops-panel">
    <PanelHeading icon={<ReceiptLongRounded />} title="Sổ giao dịch" description="Các khoản thu, hoàn và điều chỉnh đã xác nhận, mới nhất trước." />
    <Box className="ops-filter-bar">
      <Tabs value={tab} onChange={(_, v) => { setTab(v); setPage(0) }} sx={{ minHeight: 36, '& .MuiTab-root': { minHeight: 36, fontSize: 12, textTransform: 'none' } }}>
        {TX_TABS.map(t => <Tab key={t.value} value={t.value} label={t.label} />)}
      </Tabs>
      <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{filtered.length} giao dịch</Typography>
    </Box>
    {loading ? <Box sx={{ p: 2.5 }}>{[0, 1, 2].map(i => <Skeleton key={i} height={44} />)}</Box>
      : filtered.length === 0 ? <OpsEmptyState icon={<ReceiptLongRounded />} title="Chưa có giao dịch" description="Giao dịch thu và hoàn tiền đã xác nhận sẽ hiển thị tại đây." />
      : <TableContainer>
        <Table size="small">
          <TableHead><TableRow>
            <TableCell>Thời gian</TableCell><TableCell>Đơn hàng</TableCell><TableCell>Loại</TableCell>
            <TableCell>Mã tham chiếu</TableCell><TableCell>Ghi chú</TableCell><TableCell align="right">Số tiền</TableCell>
          </TableRow></TableHead>
          <TableBody>{visible.map(t => {
            const type = TX_TYPE[t.type] ?? { label: t.type, sign: '' as const }
            return <TableRow key={t.id} hover>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{dateTime(t.confirmedAtUtc)}</TableCell>
              <TableCell sx={{ fontWeight: 650 }}>{t.orderNumber ?? shortId(t.orderId)}</TableCell>
              <TableCell><Chip size="small" variant="outlined" label={type.label} /></TableCell>
              <TableCell sx={{ fontFamily: 'monospace', fontSize: '11px !important', maxWidth: 220, overflowWrap: 'anywhere' }}>{t.reference}</TableCell>
              <TableCell sx={{ color: 'text.secondary', maxWidth: 280 }}>{t.note && !t.note.startsWith('{') ? t.note : '—'}</TableCell>
              <TableCell align="right" sx={{ fontWeight: 700, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{type.sign}{money(t.amount)}</TableCell>
            </TableRow>
          })}</TableBody>
        </Table>
        <ClientPaginationBar count={filtered.length} page={page} pageSize={pageSize} onPageChange={setPage}
          onPageSizeChange={size => { setPageSize(size); setPage(0) }} />
      </TableContainer>}
  </Paper>
}
