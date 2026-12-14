import { useEffect } from 'react'
import { Box, Button, Chip, CircularProgress, Divider, Drawer, Stack, Typography } from '@mui/material'
import { CloseRounded, DeleteOutlineRounded, DescriptionRounded, DownloadRounded, EditRounded, LocalShippingOutlined, ViewInArRounded } from '@mui/icons-material'
import type { ThreeDModel } from '../modelTypes'
import { useModelFileUrl } from '../useModelFile'
import { ModelViewer } from '../../../shared/components/ModelViewer'

interface ModelDetailDrawerProps {
  model: ThreeDModel | null
  onClose: () => void
  onEdit: (model: ThreeDModel) => void
  onDelete: (model: ThreeDModel) => void
  onOrder: (model: ThreeDModel) => void
  /** Full-page 3D viewer (`/models/:id/preview`) — the drawer preview is a small canvas. */
  onPreview: (model: ThreeDModel) => void
}

/** Formats the in-browser viewer can render — 3MF is unzipped by three's 3MFLoader. */
const PREVIEWABLE_FORMATS = ['GLB', 'GLTF', 'STL', 'OBJ', '3MF']

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${bytes} B`
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

export function ModelDetailDrawer({ model, onClose, onEdit, onDelete, onOrder, onPreview }: ModelDetailDrawerProps) {
  const format = (model?.fileFormat ?? '').toUpperCase()
  const previewable = PREVIEWABLE_FORMATS.includes(format)
  const { url, failed } = useModelFileUrl(model?.id ?? null, Boolean(model) && Boolean(model?.hasFile) && previewable)

  // Diagnostic trace: shows exactly which branch the drawer takes for the 3D preview.
  useEffect(() => {
    console.info('[preview3d] drawer state', {
      modelId: model?.id ?? null,
      format,
      previewable,
      hasFile: model?.hasFile ?? null,
      urlReady: Boolean(url),
      failed,
    })
  }, [model?.id, model?.hasFile, format, previewable, url, failed])

  return (
    <Drawer
      anchor="right"
      open={model !== null}
      onClose={onClose}
      PaperProps={{ sx: { width: { xs: 320, sm: 400 }, bgcolor: 'background.paper', backgroundImage: 'none' } }}
    >
      {model && (
        <Stack sx={{ height: '100%' }}>
          <Box sx={{ p: 3, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <Box>
              <Typography sx={{ fontSize: '1.3rem', fontWeight: 800, color: 'text.primary' }}>{model.name}</Typography>
              <Typography variant="caption" color="text.secondary">
                {model.fileFormat} · {formatSize(model.sizeBytes)}
              </Typography>
            </Box>
            <Button onClick={onClose} color="inherit" size="small" sx={{ color: 'text.secondary', minWidth: 0 }} aria-label="Đóng">
              <CloseRounded />
            </Button>
          </Box>

          <Divider sx={{ borderColor: 'divider' }} />

          <Box sx={{ p: 3, flex: 1, overflowY: 'auto' }}>
            <Stack spacing={3}>
              {/* ── 3D preview of the actual uploaded file ── */}
              <Box>
                <Typography sx={{ fontSize: '0.75rem', fontWeight: 700, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.08em', mb: 1 }}>
                  Xem trước 3D
                </Typography>
                {!previewable ? (
                  <Typography color="text.secondary" sx={{ fontSize: '0.85rem' }}>
                    Chưa xem trước được định dạng {model.fileFormat}. Kích thước và thể tích vẫn được đo chính xác ở mục bên dưới.
                  </Typography>
                ) : failed ? (
                  <Typography color="text.secondary" sx={{ fontSize: '0.85rem' }}>
                    Không tải được file để xem trước.
                  </Typography>
                ) : url ? (
                  <Box sx={{ borderRadius: 3, overflow: 'hidden', border: '1px solid #E8EBF2' }}>
                    <ModelViewer url={url} format={format} fit height={240} background="#F5F2FF" />
                  </Box>
                ) : (
                  <Box sx={{ height: 240, display: 'grid', placeItems: 'center', borderRadius: 3, border: '1px solid #E8EBF2' }}>
                    <CircularProgress size={32} />
                  </Box>
                )}
              </Box>

              <Box>
                <Typography sx={{ fontSize: '0.75rem', fontWeight: 700, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                  File
                </Typography>
                <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.75 }}>
                  <DescriptionRounded fontSize="small" color="action" />
                  <Typography color="text.primary" sx={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{model.fileName}</Typography>
                </Stack>
                {url && (
                  <Button
                    component="a"
                    href={url}
                    download={model.fileName}
                    size="small"
                    startIcon={<DownloadRounded fontSize="small" />}
                    sx={{ mt: 1, color: 'text.secondary', '&:hover': { color: 'text.primary' } }}
                  >
                    Tải file về
                  </Button>
                )}
              </Box>

              <Box>
                <Typography sx={{ fontSize: '0.75rem', fontWeight: 700, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                    Phiếu yêu cầu gửi Ops
                </Typography>
                <Typography color="text.secondary" sx={{ mt: 0.75, whiteSpace: 'pre-wrap' }}>
                  {model.description?.trim() || '—'}
                </Typography>
              </Box>

              <Box>
                <Typography sx={{ fontSize: '0.75rem', fontWeight: 700, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                  Tags
                </Typography>
                {model.tags.length > 0 ? (
                  <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 0.75 }}>
                    {model.tags.map((tag) => (
                      <Chip key={tag} label={tag} size="small" sx={{ bgcolor: 'rgba(111,85,255,0.10)', color: '#4933B8' }} />
                    ))}
                  </Stack>
                ) : (
                  <Typography color="text.secondary" sx={{ mt: 0.75 }}>—</Typography>
                )}
              </Box>

              <Box>
                <Typography sx={{ fontSize: '0.75rem', fontWeight: 700, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                  Phân tích hình học
                </Typography>
                {model.geometryStatus === 'Pending' && (
                  <Typography color="text.secondary" sx={{ mt: 0.75 }}>Đang phân tích (xử lý nền)…</Typography>
                )}
                {model.geometryStatus === 'Failed' && (
                  <Typography color="#ff453a" sx={{ mt: 0.75 }}>Không phân tích được: {model.geometryMessage ?? 'lỗi không xác định'}</Typography>
                )}
                {model.geometryStatus === 'Ready' && (
                  <Box sx={{ mt: 0.75 }}>
                    <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap>
                      <Box>
                        <Typography variant="caption" color="text.disabled">Kích thước</Typography>
                        <Typography color="text.primary" sx={{ fontSize: '0.9rem' }}>
                          {[model.boundingWidthMm, model.boundingDepthMm, model.boundingHeightMm]
                            .filter((v): v is number => v != null)
                            .map((v) => v.toFixed(0))
                            .join(' × ') || '—'} mm
                        </Typography>
                      </Box>
                      <Box>
                        <Typography variant="caption" color="text.disabled">Thể tích</Typography>
                        <Typography color="text.primary" sx={{ fontSize: '0.9rem' }}>
                          {model.volumeCm3 != null ? `${model.volumeCm3.toFixed(1)} cm³` : '—'}
                        </Typography>
                      </Box>
                      <Box>
                        <Typography variant="caption" color="text.disabled">Ước tính in</Typography>
                        <Typography color="text.primary" sx={{ fontSize: '0.9rem' }}>
                          {model.estimatedPrintMinutes != null ? `${model.estimatedPrintMinutes} phút` : '—'}
                          {model.estimatedMaterialGrams != null ? ` · ${model.estimatedMaterialGrams.toFixed(1)} g` : ''}
                        </Typography>
                      </Box>
                    </Stack>
                    <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
                      <Chip size="small" color={model.isWatertight ? 'success' : 'warning'} label={model.isWatertight ? 'Kín' : 'Không kín'} />
                      <Chip size="small" color={model.isManifold ? 'success' : 'warning'} label={model.isManifold ? 'Manifold' : 'Non-manifold'} />
                    </Stack>
                    {model.geometryMessage && (
                      <Typography color="warning.main" sx={{ mt: 1.5 }}>{model.geometryMessage} — Cần kiểm tra kết quả slice trước khi xác nhận in.</Typography>
                    )}
                  </Box>
                )}
              </Box>

              <Box>
                <Typography sx={{ fontSize: '0.75rem', fontWeight: 700, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                  Thông tin khác
                </Typography>
                <Typography color="text.secondary" sx={{ mt: 0.75 }}>
                  Tạo lúc: {formatDate(model.createdAt)} · Cập nhật: {formatDate(model.updatedAt)}
                </Typography>
              </Box>
            </Stack>
          </Box>

          <Divider sx={{ borderColor: 'divider' }} />
          <Stack direction="row" spacing={1.5} sx={{ p: 3 }}>
            <Button
              variant="contained"
              color="primary"
              fullWidth
              startIcon={<LocalShippingOutlined />}
              onClick={() => onOrder(model)}
              disabled={model.geometryStatus !== 'Ready' || (model.isPrintable === false && model.isWatertight !== false && model.isManifold !== false) || model.reviewStatus !== 'Approved'}
            >
              Đặt in
            </Button>
            <Button variant="outlined" color="inherit" fullWidth startIcon={<EditRounded />} onClick={() => onEdit(model)} sx={{ color: 'text.primary', borderColor: 'divider' }}>
              Sửa
            </Button>
            <Button
              variant="outlined"
              color="inherit"
              fullWidth
              startIcon={<ViewInArRounded />}
              onClick={() => onPreview(model)}
              disabled={!PREVIEWABLE_FORMATS.includes(model.fileFormat.toUpperCase())}
              sx={{ color: 'text.primary', borderColor: 'divider' }}
            >
              Xem 3D
            </Button>
            <Button variant="contained" color="error" fullWidth startIcon={<DeleteOutlineRounded />} onClick={() => onDelete(model)}>
              Xóa
            </Button>
          </Stack>
        </Stack>
      )}
    </Drawer>
  )
}
