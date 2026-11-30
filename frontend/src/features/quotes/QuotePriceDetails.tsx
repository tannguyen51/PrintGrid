import { Box, Chip, Divider, Stack, Typography } from '@mui/material'
import { getColorLabel, getColorOption, type Quote } from './quoteTypes'

const fmt = (amount: number) => amount.toLocaleString('vi-VN')

function ColorSwatch({ code }: { code: string }) {
  const opt = getColorOption(code)
  return (
    <Box
      component="span"
      sx={{
        display: 'inline-block',
        width: 12,
        height: 12,
        borderRadius: '50%',
        bgcolor: opt?.hex ?? '#9CA3AF',
        border: opt?.lightBorder ? '1px solid #CBD5E1' : '1px solid rgba(0,0,0,0.12)',
        flexShrink: 0,
      }}
    />
  )
}

export function QuotePriceDetails({ quote }: { quote: Quote }) {
  // Older API deployments used promisedDeliveryDate for this same hub-ready estimate.
  // Neither that legacy field nor entering an address establishes a shipping promise.
  const hubReadyDate = quote.estimatedHubReadyDate || quote.promisedDeliveryDate
  const parsedHubDate = hubReadyDate ? new Date(hubReadyDate.includes('T') ? hubReadyDate : `${hubReadyDate}T00:00:00`) : null
  const hubDateLabel = parsedHubDate && Number.isFinite(parsedHubDate.getTime())
    ? parsedHubDate.toLocaleDateString('vi-VN') : 'Chưa có dự kiến'
  return <Stack spacing={3}>
    {quote.items.map(item => {
      const calculation = item.calculation
      const colorList = calculation?.colors && calculation.colors.length > 0
        ? calculation.colors.map(c => c.colorCode)
        : [item.colorCode]
      return <Box key={item.id}>
        <Typography variant="caption" color="text.disabled">CHI TIẾT</Typography>
        <Stack spacing={0.5} sx={{ mt: 0.5 }}>
          <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={2}>
            <Typography variant="body2" color="text.secondary">Vật liệu / màu</Typography>
            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap justifyContent="flex-end" alignItems="center">
              <Typography variant="body2" color="text.primary" sx={{ fontWeight: 600 }}>{item.materialCode} ·</Typography>
              {colorList.map((code, idx) => (
                <Chip
                  key={`${idx}-${code}`}
                  size="small"
                  variant="outlined"
                  icon={<ColorSwatch code={code} />}
                  label={colorList.length > 1 ? `Vùng ${idx + 1}: ${getColorLabel(code)}` : getColorLabel(code)}
                  sx={{ height: 24, '& .MuiChip-icon': { ml: 0.75 } }}
                />
              ))}
            </Stack>
          </Stack>
          {calculation ? <>
            <Row label="Kích thước sau điều chỉnh" value={`${fmt(calculation.widthMm)} × ${fmt(calculation.depthMm)} × ${fmt(calculation.heightMm)} mm`} />
            <Row label="Thời gian in cả đơn (ước tính)" value={`${fmt(calculation.printMinutes / 60)} giờ`} />
            {calculation.colors.map((color, idx) => (
              <Stack key={`${idx}-${color.colorCode}`} direction="row" justifyContent="space-between" alignItems="center" spacing={2}>
                <Stack direction="row" spacing={0.75} alignItems="center">
                  <ColorSwatch code={color.colorCode} />
                  <Typography variant="body2" color="text.secondary">
                    {color.pricePerKg != null
                      ? `${calculation.colors.length > 1 ? `Vùng ${idx + 1} · ` : ''}${getColorLabel(color.colorCode)}: ${fmt(color.grams)} g × ${fmt(color.pricePerKg)} đ/kg`
                      : `Vật liệu ${getColorLabel(color.colorCode)}`}
                  </Typography>
                </Stack>
                <Typography variant="body2" color="text.primary" sx={{ fontWeight: 600, textAlign: 'right' }}>
                  {color.amount != null ? `${fmt(color.amount)} đ` : `${fmt(color.grams)} g`}
                </Typography>
              </Stack>
            ))}
            <Row label="Vật liệu cả đơn" value={`${fmt(calculation.materialAmount)} đ`} />
            <Row label={calculation.pricePerHour != null ? `Giờ máy (${fmt(calculation.pricePerHour)} đ/giờ)` : 'Giờ máy'} value={`${fmt(calculation.machineAmount)} đ`} />
            <Row label={calculation.failureRate != null ? `Dự phòng lỗi (${fmt(calculation.failureRate * 100)}%)` : 'Dự phòng lỗi'} value={`${fmt(calculation.failureAllowance)} đ`} />
            <Row label={calculation.polishingPerUnit != null ? `Đánh bóng (${fmt(calculation.polishingPerUnit)} đ/sản phẩm)` : 'Đánh bóng'} value={`${fmt(calculation.serviceAmount)} đ`} />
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
    <Divider />
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} justifyContent="space-between"
      sx={{ bgcolor: 'rgba(111,85,255,0.07)', borderRadius: 2, p: 2 }}>
      <Box sx={{ flexShrink: 0 }}>
        <Typography variant="caption" color="text.disabled">TỔNG GIÁ IN</Typography>
        <Typography sx={{ fontWeight: 800, fontSize: '1.4rem', color: 'text.primary', whiteSpace: 'nowrap' }}>
          {fmt(quote.totalPrice)} {quote.currency}
        </Typography>
        <Typography variant="caption" color="text.secondary">Chưa bao gồm phí giao hàng</Typography>
      </Box>
      <Box textAlign={{ xs: 'left', sm: 'right' }}>
        <Typography variant="caption" color="text.disabled">DỰ KIẾN SẴN SÀNG TẠI HUB</Typography>
        <Typography sx={{ fontWeight: 700, color: 'text.primary' }}>
          {hubDateLabel}
        </Typography>
        <Typography component="p" variant="caption" color="text.secondary">
          {quote.customerPlacementSummary ?? 'tính theo lịch máy thật của mạng lưới'}
        </Typography>
        <Typography component="p" variant="caption" color="text.secondary">
          Chưa có ngày giao cam kết tới địa chỉ nhận. Dự kiến trên chưa tính chặng giao từ hub tới khách.
        </Typography>
        <Typography variant="caption" color="text.disabled">Kỳ giá {quote.pricingVersion}</Typography>
      </Box>
    </Stack>
  </Stack>
}

function Row({ label, value }: { label: string; value: string }) {
  return <Stack direction="row" justifyContent="space-between" spacing={2}>
    <Typography variant="body2" color="text.secondary">{label}</Typography>
    <Typography variant="body2" color="text.primary" sx={{ fontWeight: 600, textAlign: 'right' }}>{value}</Typography>
  </Stack>
}
