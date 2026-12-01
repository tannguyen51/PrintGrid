import { Accordion, AccordionDetails, AccordionSummary, Box, Divider, FormControlLabel, IconButton, Radio, Stack, Table, TableBody,
  TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material'
import ExpandMoreRounded from '@mui/icons-material/ExpandMoreRounded'
import { AddRounded, RemoveRounded } from '@mui/icons-material'
import type { Quote } from './quoteTypes'
import { colorGroupNumber, PRINT_COLORS } from '../../shared/threeMf/colorGroups'
import { normalizeMaterialColor } from '../../shared/materialColors'
import { toUnitQuote } from './repeatQuote'

const fmt = (amount: number) => amount.toLocaleString('vi-VN')

interface Props {
  quote: Quote
  collapsibleDetails?: boolean
  unitQuote?: Quote
  optionQuantities?: { automatic: number; pinned: number }
  onQuantityChange?: (quantity: number, pinned: boolean) => void
  onOptionChange?: (pinned: boolean) => void
  checking?: boolean
  showMachineOptions?: boolean
}

export function QuotePriceDetails({ quote, collapsibleDetails = false, unitQuote, optionQuantities,
  onQuantityChange, onOptionChange, checking = false, showMachineOptions = true }: Props) {
  const hubReadyDate = quote.estimatedHubReadyDate || quote.promisedDeliveryDate
  const parsedHubDate = hubReadyDate ? new Date(hubReadyDate.includes('T') ? hubReadyDate : `${hubReadyDate}T00:00:00`) : null
  const hubDateLabel = parsedHubDate && Number.isFinite(parsedHubDate.getTime())
    ? parsedHubDate.toLocaleDateString('vi-VN') : checking ? 'Đang kiểm tra…' : 'Chưa có dự kiến'
  const pinnedName = quote.items.find(item => item.calculation?.requirements?.pinnedModelName)?.calculation?.requirements?.pinnedModelName

  const summary = <Box sx={{ bgcolor: 'rgba(111,85,255,0.06)', borderRadius: 2.5, p: 2 }}>
    <Stack spacing={.75}>
      <Typography variant="body2" color="text.secondary">Giá in phương án đang chọn</Typography>
      <Typography component="p" sx={{ fontWeight: 800, fontSize: { xs: '1.9rem', sm: '2.25rem' }, lineHeight: 1.2, letterSpacing: '-0.035em', overflowWrap: 'anywhere' }}>
        {fmt(quote.totalPrice)} <Typography component="span" sx={{ fontSize: '1rem', fontWeight: 650, letterSpacing: 0 }}>{quote.currency}</Typography>
      </Typography>
      <Typography variant="caption" color="text.secondary">Chưa bao gồm VAT và phí giao hàng</Typography>
      {collapsibleDetails && <Box sx={{ pt: .5 }}>
        <Typography variant="body2" fontWeight={650}>{pinnedName ?? 'Hệ thống tự chọn máy phù hợp'}</Typography>
        <Typography variant="body2" color="text.secondary">
          {[...new Set(quote.items.map(item => item.materialCode))].join(', ')} · {quote.items.reduce((sum, item) => sum + item.quantity, 0)} sản phẩm
        </Typography>
      </Box>}
      <Divider sx={{ my: '8px !important' }} />
      <Stack direction="row" gap={2} justifyContent="space-between" alignItems="baseline">
        <Typography variant="body2" color="text.secondary">Dự kiến sẵn sàng tại Hub</Typography>
        <Typography fontWeight={750} sx={{ whiteSpace: 'nowrap' }}>{hubDateLabel}</Typography>
      </Stack>
      <Typography variant="caption" color="text.secondary">Ngày giao đến địa chỉ nhận được kiểm tra ở bước thông tin nhận hàng.</Typography>
    </Stack>
  </Box>

  const details = <Stack spacing={2.5}>
    {quote.items.map(item => {
      const calculation = item.calculation
      return <Box key={item.id}>
        <Stack spacing={1}>
          <Row label="Vật liệu / màu" value={`${item.materialCode} · ${calculation?.colors.map(c => c.colorCode).join(', ') ?? item.colorCode}`} />
          {calculation?.colorAssignments?.map((assignment, index) => <Row key={assignment.groupId}
            label={`Nhóm màu gốc ${colorGroupNumber(assignment.groupId, index + 1)}${assignment.originalColorHex ? ` (${assignment.originalColorHex})` : ''}`}
            value={PRINT_COLORS.find(c => c.code === normalizeMaterialColor(assignment.colorCode))?.label ?? assignment.colorCode} />)}
          {calculation?.requirements?.pinnedModelName && <Row label="Model máy bắt buộc" value={calculation.requirements.pinnedModelName} />}
          {calculation ? <>
            <Row label="Kích thước sau điều chỉnh" value={`${fmt(calculation.widthMm)} × ${fmt(calculation.depthMm)} × ${fmt(calculation.heightMm)} mm`} />
            <Row label="Thời gian in cả đơn (ước tính)" value={`${fmt(calculation.printMinutes / 60)} giờ`} />
            {!!calculation.toolChangeCount && <Row label="Số lần đổi màu" value={fmt(calculation.toolChangeCount)} />}
            {(calculation.sourcePlateCount ?? 1) > 1 && <Row label="Số bàn in trong file" value={fmt(calculation.sourcePlateCount!)} />}
            {calculation.colors.map(color => <Row key={color.colorCode}
              label={color.pricePerKg != null ? `${color.colorCode}: ${fmt(color.grams)} g × ${fmt(color.pricePerKg)} đ/kg` : `Vật liệu ${color.colorCode}`}
              value={color.amount != null ? `${fmt(color.amount)} đ` : `${fmt(color.grams)} g`} />)}
            <Row label="Vật liệu cả đơn" value={`${fmt(calculation.materialAmount)} đ`} />
            <Row label={calculation.pricePerHour != null ? `Giờ máy (${fmt(calculation.pricePerHour)} đ/giờ)` : 'Giờ máy'} value={`${fmt(calculation.machineAmount)} đ`} />
            {!!calculation.setupAmount && <Row label={`Chuẩn bị ${calculation.plateCount ?? 1} bàn in`} value={`${fmt(calculation.setupAmount)} đ`} />}
            <Row label={calculation.failureRate != null ? `Dự phòng lỗi (${fmt(calculation.failureRate * 100)}%)` : 'Dự phòng lỗi'} value={`${fmt(calculation.failureAllowance)} đ`} />
            <Row label={calculation.polishingPerUnit != null ? `Đánh bóng (${fmt(calculation.polishingPerUnit)} đ/sản phẩm)` : 'Đánh bóng'} value={`${fmt(calculation.serviceAmount)} đ`} />
            {!!calculation.hubAmount && <Row label="Xử lý tại Hub" value={`${fmt(calculation.hubAmount)} đ`} />}
            {(calculation.pinSurchargeCoefficient ?? 1) > 1 && <Row label={`Phụ phí chỉ định model (×${calculation.pinSurchargeCoefficient})`}
              value={`${fmt(calculation.pinSurchargeAmount ?? 0)} đ`} />}
            <Row label="Giá trung bình / sản phẩm" value={`${fmt(calculation.totalAmount / item.quantity)} đ`} />
          </> : <>
            <Row label="Phân tích" value={`${item.estimatedPrintMinutes} phút · ${item.estimatedMaterialGrams} g vật liệu`} />
            <Row label="Đơn giá" value={`${fmt(item.unitPrice)} đ`} />
            <Row label="— vật liệu" value={`${fmt(item.materialCostAmount)} đ`} />
            <Row label="— giờ máy" value={`${fmt(item.machineTimeCostAmount)} đ`} />
          </>}
          <Row label="Số lượng" value={`${item.quantity}`} />
        </Stack>
      </Box>
    })}
    <Typography variant="caption" color="text.secondary">Kỳ giá {quote.pricingVersion}</Typography>
  </Stack>

  const basis = quote.items[0]?.calculation?.configurationBasis
  const comparisonSource = unitQuote ?? (basis?.pinned ? toUnitQuote(quote) : quote)
  const hasAlternative = showMachineOptions && comparisonSource.isPinnedModelQuote && comparisonSource.unpinnedPriceVnd != null
  const editable = !!onQuantityChange && unitQuote?.items[0]?.quantity === 1
  const quantities = optionQuantities ?? { automatic: basis?.automaticQuantity ?? quote.items[0]?.quantity ?? 1,
    pinned: basis?.pinnedQuantity ?? quote.items[0]?.quantity ?? 1 }
  const showQuantity = editable || !!basis
  const options = hasAlternative ? [false, true] : [!!quote.isPinnedModelQuote]
  const comparison = (hasAlternative || editable) && <Box>
    <Typography variant="body2" fontWeight={750} mb={1}>So sánh phương án in</Typography>
    <TableContainer role={onOptionChange && hasAlternative ? 'radiogroup' : undefined}
      aria-label={onOptionChange && hasAlternative ? 'Phương án đặt in' : undefined}>
      <Table size="small" aria-label="So sánh báo giá theo model máy" sx={{ minWidth: editable ? { xs: 0, sm: 490 } : undefined,
      '& .MuiTableCell-root': { px: { xs: .75, sm: 1.5 }, whiteSpace: 'normal', overflowWrap: 'anywhere' },
      ...(editable ? {
        display: { xs: 'block', sm: 'table' },
        '& .MuiTableBody-root': { display: { xs: 'block', sm: 'table-row-group' } },
        '& .MuiTableBody-root .MuiTableRow-root': { display: { xs: 'grid', sm: 'table-row' }, gridTemplateColumns: 'minmax(0, 1fr) auto', p: { xs: 1.25, sm: 0 } },
        '& .MuiTableBody-root .MuiTableCell-root': { borderBottom: { xs: 0, sm: '1px solid' }, borderColor: 'divider', py: { xs: .5, sm: 1 } },
        '& .MuiTableBody-root .MuiTableCell-root:first-of-type': { gridColumn: '1 / -1' },
        '& .MuiTableBody-root .MuiTableCell-root:nth-of-type(2)': { gridColumn: 1, gridRow: 2, textAlign: { xs: 'left', sm: 'right' } },
        '& .MuiTableBody-root .MuiTableCell-root:nth-of-type(3)': { gridColumn: 1, gridRow: 3 },
        '& .MuiTableBody-root .MuiTableCell-root:nth-of-type(4)': { gridColumn: 2, gridRow: '2 / 4', alignSelf: 'center' },
      } : {}) }}>
      <TableHead sx={{ display: editable ? { xs: 'none', sm: 'table-header-group' } : undefined }}><TableRow><TableCell>Phương án</TableCell><TableCell align="right">Giá in</TableCell><TableCell>Dự kiến tại Hub</TableCell>{showQuantity && <TableCell align="center">Số lượng</TableCell>}</TableRow></TableHead>
      <TableBody>{options.map(pinned => {
        const selected = pinned === !!quote.isPinnedModelQuote
        const quantity = pinned ? quantities.pinned : quantities.automatic
        const sourceItem = comparisonSource.items[0]
        const optionCalculation = pinned ? sourceItem?.calculation?.configurationBasis?.pinned ?? sourceItem?.calculation
          : sourceItem?.calculation?.configurationBasis?.automatic ?? sourceItem?.calculation?.unpinnedCalculation
        const unitPrice = optionCalculation ? optionCalculation.totalAmount / (optionCalculation.quantity ?? 1)
          : (pinned ? comparisonSource.totalPrice : comparisonSource.unpinnedPriceVnd!) / (sourceItem?.quantity ?? 1)
        const price = selected ? quote.totalPrice : unitPrice * quantity
        const automaticDateMatches = quantities.automatic === (basis?.automaticQuantity ?? quote.items[0]?.quantity)
        const date = !pinned && quote.isPinnedModelQuote && automaticDateMatches ? quote.unpinnedDeliveryDay
          : quantity === 1 ? pinned ? comparisonSource.estimatedHubReadyDate : comparisonSource.unpinnedDeliveryDay : null
        const dateLabel = selected ? hubDateLabel : date ? new Date(`${date.split('T')[0]}T00:00:00`).toLocaleDateString('vi-VN') : onOptionChange ? 'Chọn để kiểm tra lịch' : 'Chưa có dự kiến'
        const label = pinned ? 'Model đã chỉ định' : 'Hệ thống tự chọn máy'
        const optionLabel = <Box><Typography component="span" variant="body2">{label}</Typography>
          {selected && <Typography variant="caption" display="block" color="primary.main">Đang chọn</Typography>}</Box>
        return <TableRow key={String(pinned)} selected={selected}>
          <TableCell>{onOptionChange && hasAlternative ? <FormControlLabel sx={{ m: 0, alignItems: 'center' }}
            control={<Radio name={`print-option-${quote.id}`} checked={selected} value={String(pinned)}
              onChange={() => onOptionChange(pinned)} slotProps={{ input: { 'aria-label': `Đặt in: ${label}` } }} />}
            label={optionLabel} /> : optionLabel}</TableCell>
          <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{editable && <Typography variant="caption" color="text.secondary" display={{ xs: 'block', sm: 'none' }}>Giá in</Typography>}{fmt(price)} đ</TableCell>
          <TableCell>{editable && <Typography variant="caption" color="text.secondary" display={{ xs: 'block', sm: 'none' }}>Dự kiến tại Hub</Typography>}{dateLabel}</TableCell>
          {editable && <TableCell><Typography variant="caption" color="text.secondary" textAlign="center" display={{ xs: 'block', sm: 'none' }}>Số lượng</Typography><Stack direction="row" alignItems="center" justifyContent="center">
            <IconButton size="small" aria-label={`Giảm số lượng · ${label}`} disabled={quantity <= 1} onClick={() => onQuantityChange!(quantity - 1, pinned)}><RemoveRounded fontSize="small" /></IconButton>
            <TextField size="small" type="number" value={quantity} sx={{ width: 56, '& input': { px: .5, textAlign: 'center', MozAppearance: 'textfield', '&::-webkit-inner-spin-button, &::-webkit-outer-spin-button': { WebkitAppearance: 'none', m: 0 } } }}
              slotProps={{ htmlInput: { min: 1, max: 100, 'aria-label': `Số lượng · ${label}` } }}
              onChange={event => { const value = Number(event.target.value); if (Number.isFinite(value)) onQuantityChange!(Math.min(100, Math.max(1, Math.floor(value))), pinned) }} />
            <IconButton size="small" aria-label={`Tăng số lượng · ${label}`} disabled={quantity >= 100} onClick={() => onQuantityChange!(quantity + 1, pinned)}><AddRounded fontSize="small" /></IconButton>
          </Stack></TableCell>}
          {showQuantity && !editable && <TableCell align="center">{quantity}</TableCell>}
        </TableRow>
      })}</TableBody>
    </Table></TableContainer>
  </Box>

  return <Stack spacing={collapsibleDetails ? 2 : 2.5}>
    {collapsibleDetails ? <>
      {summary}
      {comparison}
      <Accordion key={unitQuote?.id ?? quote.id} disableGutters elevation={0} sx={{ border: '1px solid', borderColor: 'divider',
        borderRadius: '12px !important', '&::before': { display: 'none' } }}>
        <AccordionSummary expandIcon={<ExpandMoreRounded />} aria-controls={`quote-cost-${quote.id}`}>
          <Typography variant="body2" fontWeight={650}>Chi tiết chi phí</Typography>
        </AccordionSummary>
        <AccordionDetails id={`quote-cost-${quote.id}`}>{details}</AccordionDetails>
      </Accordion>
    </> : <>{details}{comparison}<Divider />{summary}</>}
  </Stack>
}

function Row({ label, value }: { label: string; value: string }) {
  return <Stack direction="row" justifyContent="space-between" spacing={2}>
    <Typography variant="body2" color="text.secondary" sx={{ flex: 1, minWidth: 0 }}>{label}</Typography>
    <Typography variant="body2" sx={{ flex: 1, minWidth: 0, fontWeight: 600, textAlign: 'right', overflowWrap: 'anywhere' }}>{value}</Typography>
  </Stack>
}
