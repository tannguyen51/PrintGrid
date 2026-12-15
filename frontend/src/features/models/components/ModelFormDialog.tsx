import { useEffect, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { SaveRounded, UploadFileRounded } from '@mui/icons-material'
import type { ThreeDModel } from '../modelTypes'
import { modelSchema, type ModelFormValues } from '../modelSchema'
import { ModelViewer } from '../../../shared/components/ModelViewer'
import type { ModelUploadProgress } from '../useModels'

/** Formats the in-browser viewer can render — 3MF is unzipped by three's 3MFLoader. */
const PREVIEWABLE_FORMATS = ['STL', 'OBJ', 'GLB', 'GLTF', '3MF']
const MAX_AUTO_PREVIEW_BYTES = 20 * 1024 * 1024
const REQUEST_FIELDS = [
  ['purpose', 'Mục đích sử dụng', 'VD: mô hình trưng bày, chi tiết lắp ráp'],
  ['quantity', 'Số lượng sản phẩm', 'VD: 2'],
  ['dimensions', 'Kích thước và đơn vị', 'VD: giữ nguyên file, đơn vị mm; hoặc dài × rộng × cao'],
  ['material', 'Vật liệu mong muốn', 'VD: PLA; hoặc cần Ops tư vấn'],
  ['color', 'Màu sắc', 'VD: trắng; hoặc cần Ops tư vấn'],
  ['finish', 'Bề mặt và yêu cầu kỹ thuật', 'VD: đánh bóng, dung sai lắp ráp; hoặc không yêu cầu thêm'],
  ['delivery', 'Thời gian mong muốn', 'VD: nhận trước một ngày cụ thể; hoặc linh hoạt'],
] as const

interface ModelFormDialogProps {
  open: boolean
  onClose: () => void
  editing: ThreeDModel | null
  onSubmit: (values: ModelFormValues, file?: File) => Promise<void>
  submitting: boolean
  uploadProgress?: ModelUploadProgress | null
  error?: string | null
  /** Create mode: a file chosen elsewhere (guest instant quote), selected as if picked here. */
  initialFile?: File | null
  /** Create mode: pre-filled request form fields, keyed like REQUEST_FIELDS. */
  initialRequirements?: Record<string, string>
}

function defaultsFor(editing: ThreeDModel | null): ModelFormValues {
  if (editing) {
    return {
      name: editing.name,
      description: editing.description ?? '',
      fileName: editing.fileName,
      fileFormat: editing.fileFormat,
      sizeBytes: editing.sizeBytes,
      tags: editing.tags.join(', '),
    }
  }
  return { name: '', description: '', fileName: '', fileFormat: 'STL', sizeBytes: 0, tags: '' }
}

/**
 * Create / edit dialog for a 3D model.
 * - Create mode: pick a real STL/OBJ/3MF/GLB file to upload (name auto-fills from the file).
 * - Edit mode: edit metadata only.
 */
export function ModelFormDialog({ open, onClose, editing, onSubmit, submitting, uploadProgress, error, initialFile, initialRequirements }: ModelFormDialogProps) {
  const [requirements, setRequirements] = useState<Record<string, string>>(() => initialRequirements ?? {})
  const [requestError, setRequestError] = useState<string | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const isCreate = !editing

  // Preview the picked file locally (blob URL) before it is uploaded — the upload
  // itself only happens on Save, which previously left the dialog with no 3D view.
  const previewFormat = file ? (file.name.split('.').pop() ?? '').toUpperCase() : ''
  const previewable = PREVIEWABLE_FORMATS.includes(previewFormat) && Boolean(file && file.size <= MAX_AUTO_PREVIEW_BYTES)

  useEffect(() => {
    if (!file || !previewable) {
      setPreviewUrl(null)
      if (file) {
        console.info('[preview3d] form file NOT previewable', {
          name: file.name,
          format: previewFormat,
        })
      }
      return
    }

    const url = URL.createObjectURL(file)
    setPreviewUrl(url)
    console.info('[preview3d] form preview URL ready', {
      name: file.name,
      format: previewFormat,
      bytes: file.size,
    })

    return () => {
      URL.revokeObjectURL(url)
      console.info('[preview3d] form preview URL revoked', { name: file.name })
    }
  }, [file, previewable, previewFormat])

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    formState: { errors },
  } = useForm<ModelFormValues>({
    resolver: zodResolver(modelSchema),
    defaultValues: defaultsFor(editing),
  })

  useEffect(() => {
    if (open) {
      reset(defaultsFor(editing))
    }
    // Note: file state resets via the dialog `key` prop in ModelLibraryPage on each open.
  }, [open, editing, reset])

  function handleFileChange(next: File | null) {
    setFileError(null)
    if (next) {
      const extension = next.name.split('.').pop()?.toLowerCase()
      console.info('[preview3d] form file selected', {
        name: next.name,
        sizeBytes: next.size,
        extension,
      })
      if (!extension || !['stl', 'obj', '3mf', 'glb'].includes(extension)) {
        setFile(null)
        setFileError('Chỉ chấp nhận file STL, OBJ, 3MF hoặc GLB.')
        return
      }
      if (next.size > 100 * 1024 * 1024) {
        setFile(null)
        setFileError('Kích thước file vượt giới hạn 100 MiB.')
        return
      }
    }
    setFile(next)
    if (next && isCreate) {
      // Auto-fill name + fileName + format from the chosen file.
      const base = next.name.replace(/\.(stl|obj|3mf|glb)$/i, '')
      setValue('name', base, { shouldValidate: true })
      setValue('fileName', next.name, { shouldValidate: true })
      setValue(
        'fileFormat',
        (next.name.split('.').pop() ?? 'STL').toUpperCase(),
        { shouldValidate: true },
      )
      setValue('sizeBytes', next.size, { shouldValidate: true })
    }
  }

  // Select a handed-over file once, after the form reset above has run for this opening.
  const initialFileApplied = useRef(false)
  useEffect(() => {
    if (!open || !initialFile || editing || initialFileApplied.current) return
    initialFileApplied.current = true
    handleFileChange(initialFile)
    // handleFileChange only reads stable form setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialFile, editing])

  const submit = handleSubmit(async (values: ModelFormValues) => {
    if (isCreate) {
      if (REQUEST_FIELDS.some(([key]) => !requirements[key]?.trim())) {
        setRequestError('Vui lòng điền đủ phiếu yêu cầu. Có thể ghi cần tư vấn nếu chưa xác định.')
        return
      }
      if (!/^[1-9]\d*$/.test(requirements.quantity.trim()) || !Number.isSafeInteger(Number(requirements.quantity))) {
        setRequestError('Số lượng phải là số nguyên dương.')
        return
      }
      const description = [...REQUEST_FIELDS.map(([key, label]) => `${label}: ${requirements[key].trim()}`),
        `Ghi chú bổ sung: ${values.description?.trim() || 'Không có'}`].join('\n')
      if (description.length > 2000) {
        setRequestError('Tổng nội dung phiếu yêu cầu tối đa 2000 ký tự. Vui lòng rút gọn.')
        return
      }
      setRequestError(null)
      await onSubmit({ ...values, description }, file ?? undefined)
      return
    }
    await onSubmit(values, file ?? undefined)
  })

  return (
    <Dialog open={open} onClose={submitting ? undefined : onClose} fullWidth maxWidth="sm"
      PaperProps={{ sx: { bgcolor: 'background.paper', backgroundImage: 'none', border: '1px solid #E8EBF2' } }}>
      <DialogTitle sx={{ color: 'text.primary', fontWeight: 700 }}>
        {editing ? 'Sửa phiếu yêu cầu' : 'Gửi model và phiếu yêu cầu'}
      </DialogTitle>
      <DialogContent>
        <Box component="form" id="model-form" onSubmit={submit} noValidate>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {error && <Alert severity="error">{error}</Alert>}
            {submitting && isCreate && uploadProgress != null && (
              <Box role="status" aria-label={`Đang tải lên ${uploadProgress.percent}%`}>
                <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.75 }}>
                  <Typography variant="body2" fontWeight={700}>Đang tải file lên</Typography>
                  <Typography variant="body2" color="text.secondary">
                    {(uploadProgress.loaded / 1024 / 1024).toFixed(1)}
                    {uploadProgress.total ? ` / ${(uploadProgress.total / 1024 / 1024).toFixed(1)} MB` : ' MB'}
                    {` (${uploadProgress.percent}%)`}
                  </Typography>
                </Stack>
                <Box sx={{ height: 8, borderRadius: 999, bgcolor: 'background.secondary', overflow: 'hidden' }}>
                  <Box sx={{ width: `${uploadProgress.percent}%`, height: '100%', borderRadius: 'inherit', background: 'linear-gradient(90deg, #6F55FF, #FFB347)', transition: 'width 120ms ease' }} />
                </Box>
                {uploadProgress.percent >= 100 && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75 }}>Đã gửi xong, đang lưu file…</Typography>}
              </Box>
            )}

            {/* ── File picker (create mode) ── */}
            {isCreate && (
              <Box>
                <input
                  id="model-file-input"
                  type="file"
                  accept=".stl,.obj,.3mf,.glb"
                  hidden
                  onChange={(e) => handleFileChange(e.target.files?.[0] ?? null)}
                />
                <Button
                  component="label"
                  htmlFor="model-file-input"
                  variant="outlined"
                  color="inherit"
                  fullWidth
                  startIcon={<UploadFileRounded />}
                  sx={{ py: 1.5, color: file ? 'text.primary' : 'text.secondary', borderColor: file ? 'rgba(255,120,80,0.5)' : 'divider', borderStyle: 'dashed' }}
                >
                  {file ? `Đã chọn: ${file.name} (${(file.size / 1024).toFixed(1)} KB)` : 'Chọn file STL / OBJ / 3MF / GLB để tải lên'}
                </Button>
                {fileError && <Typography variant="caption" color="error" sx={{ display: 'block', mt: 0.75 }}>{fileError}</Typography>}

                {/* ── Local 3D preview as soon as a file is picked ── */}
                {file && previewable && previewUrl && (
                  <Box
                    sx={{
                      mt: 2,
                      height: 260,
                      borderRadius: 3,
                      overflow: 'hidden',
                      border: '1px solid #E8EBF2',
                    }}
                  >
                    <ModelViewer
                      url={previewUrl}
                      format={previewFormat}
                      fit
                      height={260}
                      background="#F5F2FF"
                    />
                  </Box>
                )}
                {file && !previewable && (
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
                    {file.size > MAX_AUTO_PREVIEW_BYTES
                      ? 'Đã tắt xem trước để file lớn không làm chậm trình duyệt — file vẫn được tải lên và phân tích bình thường.'
                      : `Định dạng ${previewFormat || 'này'} chưa xem trước 3D được trong trình duyệt — file vẫn được tải lên và phân tích hình học bình thường.`}
                  </Typography>
                )}
              </Box>
            )}

            <TextField
              label="Tên model"
              placeholder={isCreate ? 'Tự điền khi chọn file (có thể sửa)' : 'VD: Bình hoa PLA'}
              fullWidth
              autoFocus={!isCreate}
              slotProps={{ inputLabel: { shrink: true } }}
              {...register('name')}
              error={Boolean(errors.name)}
              helperText={errors.name?.message}
            />

            {isCreate && <>
              <Alert severity="info">Điền yêu cầu rồi gửi model cho Ops xem xét trước khi tiếp tục báo giá.</Alert>
              {requestError && <Alert severity="error">{requestError}</Alert>}
              {REQUEST_FIELDS.map(([key, label, placeholder]) => (
                <TextField key={key} label={label} placeholder={placeholder} required fullWidth
                  value={requirements[key] ?? ''} disabled={submitting}
                  onChange={event => setRequirements(current => ({ ...current, [key]: event.target.value }))}
                  slotProps={{ htmlInput: { maxLength: 400 } }} />
              ))}
            </>}
            {editing && <Alert severity="info">Thay đổi nội dung yêu cầu sẽ gửi lại phiếu cho Ops duyệt.</Alert>}
            {(
              <>
                <TextField
                  label={isCreate ? 'Ghi chú bổ sung' : 'Nội dung phiếu yêu cầu'}
                  placeholder="Mô tả ngắn về model..."
                  fullWidth
                  multiline
                  minRows={2}
                  {...register('description')}
                  error={Boolean(errors.description)}
                  helperText={errors.description?.message}
                />

                {!isCreate && (
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                    <TextField
                      label="Tên file"
                      placeholder="vase.stl"
                      fullWidth
                      {...register('fileName')}
                      error={Boolean(errors.fileName)}
                      helperText={errors.fileName?.message}
                    />
                    <TextField
                      label="Định dạng"
                      placeholder="STL / OBJ / 3MF / GLB"
                      sx={{ width: { xs: '100%', sm: 140 } }}
                      {...register('fileFormat')}
                      error={Boolean(errors.fileFormat)}
                      helperText={errors.fileFormat?.message}
                    />
                  </Stack>
                )}

                {!isCreate && (
                  <TextField
                    label="Kích thước (bytes)"
                    type="number"
                    inputProps={{ min: 0 }}
                    fullWidth
                    {...register('sizeBytes', { valueAsNumber: true })}
                    error={Boolean(errors.sizeBytes)}
                    helperText={errors.sizeBytes?.message}
                  />
                )}
              </>
            )}

            <Box>
              <TextField
                label="Tags"
                placeholder="trang-tri, pla, gift — cách nhau bằng dấu phẩy"
                fullWidth
                {...register('tags')}
                error={Boolean(errors.tags)}
                helperText={errors.tags?.message ?? 'Gõ các tag cách nhau bằng dấu phẩy'}
              />
            </Box>

            {isCreate && !file && (
              <Typography variant="caption" color={fileError ? 'error' : 'text.secondary'}>
                Hãy chọn một file model hợp lệ để tiếp tục.
              </Typography>
            )}
          </Stack>
        </Box>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5 }}>
        <Button onClick={onClose} disabled={submitting} color="inherit" sx={{ color: 'text.secondary' }}>
          Hủy
        </Button>
        <Button type="submit" form="model-form" variant="contained" color="primary" disabled={submitting || (isCreate && !file)} startIcon={<SaveRounded />}>
          {submitting ? (uploadProgress != null && uploadProgress.percent < 100 ? `Đang tải ${uploadProgress.percent}%` : 'Đang lưu…') : isCreate ? 'Gửi Ops duyệt' : 'Lưu thay đổi'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
